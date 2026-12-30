/**
 * La simulation : le modèle écrit les formules, le serveur calcule, et la personne change les valeurs
 * sans qu'aucun modèle ne soit rappelé.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import type { BlocDeSimulation } from "@malica/socle/ports/assistant";

import { emettreJeton } from "../../auth.ts";
import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "../../circuit-d-essai.ts";
import type { AppelApi } from "../appel-local.ts";
import { executerOutil, type ContexteDesOutils } from "./outils.ts";

const ctx = (admis: string[]): ContexteDesOutils => ({
  api: {
    rpc: async (_porte: string, geste: string) =>
      geste === "activePack" ? { id: "essai" } : { moneyDecimals: 3 },
    contenu: async () => {
      throw new Error("une simulation ne lit aucun fichier");
    },
  } as unknown as AppelApi,
  tenantId: "11111111-1111-4111-8111-111111111111",
  locale: "fr",
  organisation: { jurisdiction: "TN", currency: "TND" },
  aujourdhui: "2026-11-11",
  conseil: async () => {
    throw new Error("une simulation ne consulte pas le droit");
  },
  idProposition: () => "p",
  nombresAdmis: () => new Set(admis),
});

/** Des honoraires, un impôt retenu sur le montant taxe comprise, et ce qui reste au consultant. */
const DEMANDE = {
  titre: "Honoraires d'un consultant étranger",
  variables: [{ id: "honoraires", libelle: "Honoraires hors taxe", valeur: "10000" }],
  cas: [
    {
      libelle: "Avec retenue",
      parts: [
        { libelle: "Au consultant", formule: "honoraires - honoraires * (1 + 19 %) * 15 %" },
        { libelle: "Impôt retenu", formule: "honoraires * (1 + 19 %) * 15 %" },
        { libelle: "Taxe récupérée", formule: "honoraires * 19 %" },
      ],
      total: { libelle: "Coût réel", formule: "honoraires" },
    },
    { libelle: "Sans retenue", parts: [{ libelle: "Au consultant", formule: "honoraires" }] },
  ],
};
const ADMIS = ["10000", "19", "15"];

const simulation = async (): Promise<BlocDeSimulation> => {
  const r = await executerOutil(ctx(ADMIS), "simuler", DEMANDE);
  assert.ok(r.ok);
  const bloc = r.visuels?.[0]?.bloc;
  assert.ok(bloc?.type === "simulation");
  return bloc;
};

describe("l'outil simuler", () => {
  it("compose la barre, ses montants et ses proportions, aux décimales du dossier", async () => {
    const bloc = await simulation();
    assert.deepEqual(
      bloc.cas[0]!.parts.map((p) => [p.libelle, p.valeur.replace(/\s/gu, " "), p.part]),
      [
        ["Au consultant", "8 215,000", 0.69],
        ["Impôt retenu", "1 785,000", 0.15],
        ["Taxe récupérée", "1 900,000", 0.16],
      ],
    );
    assert.equal(bloc.cas[0]!.total?.valeur.replace(/\s/gu, " "), "10 000,000");
    assert.equal(bloc.cas[1]!.total, null);
    assert.equal(bloc.unite, "TND");
    // Le classeur porte aussi ce qui a été simulé.
    assert.deepEqual(bloc.feuille?.lignes[0]?.[2], { montant: "10000" });
  });

  it("remet ses résultats au modèle comme une source de calcul, sans formule", async () => {
    const r = await executerOutil(ctx(ADMIS), "simuler", DEMANDE);
    assert.ok(r.ok);
    assert.equal(r.sources[0]!.genre, "calcul");
    assert.match(r.sources[0]!.texte.replace(/\s/gu, " "), /Impôt retenu : 1 785,000 TND/);
    assert.doesNotMatch(`${r.sources[0]!.texte}${r.sources[0]!.extrait}`, /\*|honoraires -/);
  });

  it("refuse un nombre que ni la personne ni un outil n'a donné, en formule comme en valeur", async () => {
    for (const admis of [
      ["10000", "19"],
      ["19", "15"],
    ]) {
      const r = await executerOutil(ctx(admis), "simuler", DEMANDE);
      assert.equal(r.ok, false);
    }
  });

  it("refuse un libellé qui porte un chiffre, un nom inconnu et une division par zéro", async () => {
    const avec = (part: { libelle: string; formule: string }) => ({
      ...DEMANDE,
      cas: [{ libelle: "Un cas", parts: [part] }],
    });
    for (const part of [
      { libelle: "Impôt de 15 %", formule: "honoraires" },
      { libelle: "ضريبة ١٥", formule: "honoraires" },
      { libelle: "Impôt", formule: "inconnu * 15 %" },
      { libelle: "Impôt", formule: "honoraires / (honoraires - honoraires)" },
    ]) {
      const r = await executerOutil(ctx(ADMIS), "simuler", avec(part));
      assert.equal(r.ok, false, part.formule);
    }
  });
});

describe("la route qui refait une simulation", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let base = "";
  let jeton = "";
  let arret: (() => Promise<void>) | null = null;

  before(async () => {
    s = await monterUneSociete(`simulation-${Date.now()}`);
    jeton = emettreJeton(s.gens.amel, new Date());
    const { app } = await import("../../app.ts");
    const serveur = app.listen(0);
    await new Promise((r) => serveur.once("listening", r));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((r) => serveur.close(() => r()));
  });

  after(async () => {
    await arret?.();
    await s.fermer();
  });

  const refaire = (corps: unknown, avecJeton = true) =>
    fetch(`${base}/malica/simulation`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(avecJeton ? { authorization: `Bearer ${jeton}` } : {}),
      },
      body: JSON.stringify(corps),
    });

  it("refait chaque montant à la valeur écrite, dans la langue de la personne", async () => {
    const corps = { simulation: await simulation(), valeurs: { honoraires: "20000.5" } };
    const r = await refaire({ ...corps, locale: "en" });
    assert.equal(r.status, 200);
    const bloc = (await r.json()) as BlocDeSimulation;
    assert.equal(bloc.variables[0]!.valeur, "20000.5");
    assert.equal(bloc.cas[0]!.parts[1]!.valeur, "3,570.089");
    assert.equal(bloc.cas[0]!.total?.valeur, "20,000.500");
  });

  it("refuse sans identité, une valeur illisible, et une valeur qui divise par zéro", async () => {
    const bloc = await simulation();
    const corps = { simulation: bloc, valeurs: { honoraires: "1" }, locale: "fr" };
    assert.equal((await refaire(corps, false)).status, 401);
    const division = {
      ...bloc,
      cas: [
        {
          libelle: "Un cas",
          parts: [{ libelle: "Part", formule: "100 / honoraires", valeur: "", part: 0 }],
          total: null,
        },
      ],
    };
    for (const mauvais of [
      {},
      { ...corps, valeurs: { honoraires: "abc" } },
      { ...corps, simulation: division, valeurs: { honoraires: "0" } },
    ]) {
      const r = await refaire(mauvais);
      assert.equal(r.status, 400);
      assert.deepEqual(await r.json(), { erreur: "refus.saisie.mal_formee" });
    }
  });
});
