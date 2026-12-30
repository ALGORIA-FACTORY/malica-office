/**
 * Une demande mal remplie reçoit un refus de saisie (400, `refus.saisie.mal_formee`), jamais
 * « erreur interne » ; une panne du serveur, elle, le reste. Par le réseau, contre la vraie
 * application.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, describe, it, mock } from "node:test";

import { creerCompte, emettreJeton } from "./auth.ts";
import { fermerLePool } from "./db.ts";
import { signalements } from "./depots/signalements.ts";
import { contratRpc } from "./rpc.ts";

process.env["RPC_APPELS_PAR_MINUTE"] = "5000";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

describe("une demande mal remplie n'est pas une panne", { skip: !BASE_CONFIGUREE }, () => {
  let base = "";
  let jeton = "";
  let arret: (() => Promise<void>) | null = null;

  before(async () => {
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((r) => serveur.once("listening", r));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((r) => serveur.close(() => r()));
    const u = await creerCompte(`saisie-${Date.now()}@essai.local`, "MotDePasseTresLong2026!");
    jeton = `Bearer ${emettreJeton(u!, new Date())}`;
  });

  after(async () => {
    mock.restoreAll();
    await arret?.();
    await fermerLePool();
  });

  async function rpc(depot: string, methode: string, args: unknown[]) {
    const r = await fetch(`${base}/rpc`, {
      method: "POST",
      headers: { authorization: jeton, "content-type": "application/json" },
      body: JSON.stringify({ depot, methode, args }),
    });
    return { statut: r.status, corps: (await r.json()) as { erreur?: string } };
  }

  const MAL_FORMEE = { statut: 400, corps: { erreur: "refus.saisie.mal_formee" } };
  const id = randomUUID;
  const releve = (montant: unknown) => ({
    tenantId: id(),
    compteId: id(),
    batchId: id(),
    lines: [{ at: "2026-06-30", label: "Virement", montant, reference: null }],
  });
  const cas: Array<[string, string, string, () => unknown[]]> = [
    [
      "un texte trop long",
      "signalements",
      "deposer",
      () => [{ versionClient: "web/1.0.0", message: "x".repeat(2_001) }],
    ],
    ["un identifiant faux", "supervision", "moisDuDossier", () => ["pas-un-identifiant", id()]],
    ["une période fausse", "supervision", "documents", () => [id(), id(), "2026-13"]],
    [
      "trop de pièces à la fois",
      "supervision",
      "documentsLies",
      () => [id(), id(), Array.from({ length: 2_001 }, id)],
    ],
    ["une fenêtre inconnue", "supervision", "indicateurs", () => [id(), 12]],
    [
      "une société mal nommée",
      "capture",
      "listAvecLectureDesSocietes",
      () => [["pas-un-identifiant"]],
    ],
    ["des recettes sans identifiant", "fabrique", "piecesLuesParRecette", () => ["rien"]],
    ["une note qui n'est pas un texte", "capture", "ecrireLaNote", () => [id(), 12]],
    ["un rayon vide", "capture", "rangerPrive", () => [id(), "", null]],
    ["des alertes hors forme", "collab", "markAllRead", () => ["toutes"]],
    ["un import sans rien", "banque", "importLines", () => []],
    ["un import nul", "banque", "importLines", () => [null]],
    ["une ligne d'import au montant illisible", "banque", "importLines", () => [releve("12,5x")]],
    ["une ligne d'import sans montant", "banque", "importLines", () => [releve(undefined)]],
    ...(["lire", "arreter", "exporter"] as const).map(
      (methode): [string, string, string, () => unknown[]] => [
        "un solde qui n'est pas un nombre",
        "rapprochement",
        methode,
        () => [
          {
            tenantId: id(),
            compteId: id(),
            au: "2026-06-30",
            saisi: { depart: "2026-06-01", soldeDepart: "abc", soldeBanque: "0" },
            justification: null,
          },
        ],
      ],
    ),
    [
      "un sens inconnu",
      "tiers",
      "lignesDuCompte",
      () => [{ tenantId: id(), sens: "ailleurs", lettrages: 10 }],
    ],
  ];
  for (const [nom, depot, methode, args] of cas)
    it(`${nom} : ${depot}.${methode} refuse la saisie`, async () => {
      assert.deepEqual(await rpc(depot, methode, args()), MAL_FORMEE);
    });

  it("aucune porte n'appelle panne une demande sans arguments", async () => {
    const pannes: string[] = [];
    for (const [depot, methodes] of Object.entries(contratRpc()))
      for (const methode of methodes)
        if ((await rpc(depot, methode, [])).statut >= 500) pannes.push(`${depot}.${methode}`);
    assert.deepEqual(pannes, []);
  });

  it("une panne du serveur reste une panne, même quand elle ressemble à une saisie", async () => {
    const complet = [{ versionClient: "web/1.0.0", message: "Un message" }];
    for (const erreur of [
      new TypeError("Cannot read properties of undefined"),
      new Error("connexion perdue"),
    ]) {
      const double = mock.method(signalements, "deposer", async (_db: unknown, _s: unknown) => {
        throw erreur;
      });
      const r = await rpc("signalements", "deposer", complet);
      double.mock.restore();
      assert.equal(r.statut, 500, erreur.name);
      assert.deepEqual(r.corps, { erreur: "erreur interne" });
    }
  });
});
