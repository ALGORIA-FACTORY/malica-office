/**
 * Une date lue dix ans trop tôt ne se range pas dans un mois de 2016.
 *
 * Recette du 27 novembre 2026, ligne OCR-42 (vente arabe, photo) : date lue
 * 19/06/2016 pour 19/02/2026 — le mois 02 lu 06 et l'année 2026 lue 2016. Le
 * jugement ne posait qu'une RÉSERVE (« à vérifier avant de la ranger dans un
 * mois »), l'écriture se proposait à la date de 2016, et la bibliothèque
 * rangeait la pièce en « Juin 2016 ».
 *
 * Un dirigeant qui rattrape six mois de factures est légitime : la réserve
 * d'un écart de quelques mois reste (`controles.test.ts`). Dix ans ne sont pas
 * un rattrapage, c'est une date mal lue, ou un exercice clos : la date se
 * demande, l'écriture ne se propose pas. Le seuil vient du pack
 * (`piece.ecart_date_max_jours`), il se change sans déploiement.
 *
 * Fixture synthétique : seuls les montants et dates du constat, des tiers fictifs.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/scan/une-date-aberrante-ne-se-range-pas.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { facture, jouer, juger, type CasDeMesure } from "./mesure-des-propositions.ts";
import { PARAMETRES_D_ESSAI } from "./referentiel-d-essai.ts";

const SIMPLE = {
  lignes: [{ code: "TVA19" as string | null, ht: "1 234,560" }],
  droits: [{ code: "DROIT_TIMBRE", montant: "1,000" }],
  ht: "1 234,560",
  tva: "234,566",
  ttc: "1 470,126",
};

const cas = (date: string, recueLe: string): CasDeMesure => ({
  nom: `date ${date}`,
  provenance: "constat OCR-42 (27 novembre 2026), fixture synthétique",
  lecture: facture({ ...SIMPLE, date, recueLe }),
  attendu: null,
});

const dates = (c: CasDeMesure) => juger(c).motifs.find((m) => m.code === "coherence_dates") ?? null;

describe("OCR-42 — la date lue 19/06/2016 pour une pièce reçue le 27/11/2026", () => {
  it("le seuil est au pack, pas dans le code", () => {
    assert.equal(typeof PARAMETRES_D_ESSAI["piece.ecart_date_max_jours"], "number");
  });

  it("est une anomalie : la date se demande", () => {
    const m = dates(cas("2016-06-19", "2026-11-27"));
    assert.equal(m?.statut, "anomalie", JSON.stringify(m));
    assert.match(m!.motif, /2016-06-19/);
    assert.match(m!.motif, /à préciser/);
  });

  it("aucune écriture ne se propose à cette date", () => {
    const issue = jouer({ ...cas("2016-06-19", "2026-11-27"), attendu: null });
    assert.equal(issue.type, "refus_juste", JSON.stringify(issue));
  });

  it("le verdict n'est pas « à comptabiliser »", () => {
    assert.equal(juger(cas("2016-06-19", "2026-11-27")).verdict, "anomalie à signaler");
  });
});

describe("le rattrapage légitime reste une réserve, jamais un refus", () => {
  it("six mois de retard : réserve, comme avant", () => {
    const m = dates(cas("2026-05-20", "2026-11-27"));
    assert.equal(m?.statut, "reserve", JSON.stringify(m));
  });

  it("dans le seuil : conforme", () => {
    const m = dates(cas("2026-11-10", "2026-11-27"));
    assert.equal(m?.statut, "conforme");
  });

  it("le jour du seuil exactement : réserve ; un jour de plus : anomalie", () => {
    const max = PARAMETRES_D_ESSAI["piece.ecart_date_max_jours"] as number;
    const recue = "2026-11-27";
    const jour = (retard: number) =>
      new Date(Date.parse(`${recue}T00:00:00Z`) - retard * 86_400_000).toISOString().slice(0, 10);
    assert.equal(dates(cas(jour(max), recue))?.statut, "reserve");
    assert.equal(dates(cas(jour(max + 1), recue))?.statut, "anomalie");
  });
});
