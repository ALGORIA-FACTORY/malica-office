/**
 * ANO-025 — Un émetteur mal lu ne s'affiche plus avec la coche « source ».
 *
 * Le contrôle `confiance_lecture` nommait déjà, dans ses preuves, les champs
 * lus sous le seuil de réserve ; l'écran ne le recevait pas. `champsAVerifier`
 * rend ces champs tels que le dernier jugement de la dernière lecture les a
 * posés — sans rien recalculer.
 *
 *   node --experimental-strip-types --test src/scan/champs-a-verifier.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Requete } from "../db.ts";

import { champsAVerifier, lectureDesChamps } from "./proposition.ts";

/** Une base qui rend une seule ligne d'analyse, ou aucune. */
const base = (controles: unknown): Requete =>
  ({
    query: async () => ({ rows: controles === undefined ? [] : [{ controles }] }),
  }) as unknown as Requete;

const confiance = (statut: string, champs: unknown) => ({
  code: "confiance_lecture",
  statut,
  motif: "…",
  preuves: { champs },
});

describe("ANO-025 — les champs à vérifier", () => {
  it("une réserve de lecture nomme ses champs", async () => {
    const champs = await champsAVerifier(
      base([{ code: "date_plausible", statut: "conforme" }, confiance("reserve", ["issuer"])]),
      "p",
    );
    assert.deepEqual(champs, ["issuer"]);
  });

  it("une anomalie de lecture les nomme aussi", async () => {
    const champs = await champsAVerifier(
      base([confiance("anomalie", ["issuer", "totals.ttc"])]),
      "p",
    );
    assert.deepEqual(champs, ["issuer", "totals.ttc"]);
  });

  it("une anomalie rend aussi les champs seulement en réserve (`aRelire`)", async () => {
    const champs = await champsAVerifier(
      base([
        {
          code: "confiance_lecture",
          statut: "anomalie",
          preuves: { champs: ["totals.ttc"], aRelire: ["totals.ttc", "issuer"] },
        },
      ]),
      "p",
    );
    assert.deepEqual(champs, ["totals.ttc", "issuer"]);
  });

  it("une lecture conforme ne signale rien", async () => {
    assert.deepEqual(await champsAVerifier(base([confiance("conforme", [])]), "p"), []);
  });

  it("sans jugement de la dernière lecture, rien n'est affirmé", async () => {
    assert.deepEqual(await champsAVerifier(base(undefined), "p"), []);
  });

  it("des preuves mal formées ne font rien inventer", async () => {
    assert.deepEqual(await champsAVerifier(base([confiance("reserve", "issuer")]), "p"), []);
    assert.deepEqual(await champsAVerifier(base([confiance("reserve", [42, "issuer"])]), "p"), [
      "issuer",
    ]);
    assert.deepEqual(await champsAVerifier(base("pas une liste"), "p"), []);
  });
});

/**
 * Pilote, « Facture achat 2026/142 » : la confiance globale de la désignation (0,50) faisait marquer
 * quinze champs, dont l'émetteur, la date et la TVA, qui étaient justes. Le jugement dit désormais
 * l'état de CHAQUE champ (`etats`) et la confiance globale (`globale`) : l'écran ne reçoit que ce qui
 * est réellement douteux, avec sa raison, et la confiance globale une fois.
 */
describe("la lecture champ par champ", () => {
  const avecEtats = (statut: string, preuves: Record<string, unknown>) => ({
    code: "confiance_lecture",
    statut,
    motif: "…",
    preuves,
  });
  const quinze = Array.from({ length: 15 }, (_, i) => `champ${i}`);

  it("ne rend que les champs que le jugement dit « à vérifier », avec leur raison", async () => {
    const l = await lectureDesChamps(
      base([
        avecEtats("reserve", {
          champs: ["issuer", "document_date", "totals.vat", ...quinze],
          globale: null,
          etats: {
            issuer: { etat: "a_verifier", raison: "lecture_peu_sure" },
            document_date: { etat: "prouve", preuve: "periode" },
            "totals.vat": { etat: "prouve", preuve: "calcul" },
          },
        }),
      ]),
      "p",
    );
    assert.deepEqual(l.champsAVerifier, ["issuer"]);
    assert.deepEqual(l.raisons, { issuer: "lecture_peu_sure" });
    assert.equal(l.confianceGlobale, null);
  });

  it("une confiance seulement globale ne marque aucun champ et se dit une fois", async () => {
    const l = await lectureDesChamps(
      base([
        avecEtats("reserve", {
          champs: quinze,
          globale: 0.5,
          etats: { issuer: { etat: "prouve", preuve: "source" } },
        }),
      ]),
      "p",
    );
    assert.deepEqual(l.champsAVerifier, []);
    assert.equal(l.confianceGlobale, 0.5);
  });

  it("une anomalie garde ses champs à vérifier, mais plus ceux que la confiance globale abaissait", async () => {
    const l = await lectureDesChamps(
      base([
        avecEtats("anomalie", {
          champs: ["issuer"],
          aRelire: ["issuer", ...quinze],
          globale: 0.5,
          etats: {
            issuer: { etat: "a_verifier", raison: "lecture_peu_sure" },
            champ0: { etat: "prouve", preuve: "source" },
          },
        }),
      ]),
      "p",
    );
    assert.deepEqual(l.champsAVerifier, ["issuer"]);
    assert.equal(l.confianceGlobale, 0.5);
  });

  it("un jugement d'avant (sans `etats`) garde sa liste : par prudence, rien n'est caché", async () => {
    const l = await lectureDesChamps(base([confiance("reserve", ["issuer", "totals.vat"])]), "p");
    assert.deepEqual(l.champsAVerifier, ["issuer", "totals.vat"]);
    assert.deepEqual(l.raisons, {});
    assert.equal(l.confianceGlobale, null);
  });

  it("une lecture conforme dit ses états : un montant que le total ne ferme pas reste à vérifier", async () => {
    // 8 décembre 2026 : bien lus, ces montants passaient pour « lus sur la pièce ».
    const l = await lectureDesChamps(
      base([
        avecEtats("conforme", {
          champs: [],
          etats: {
            issuer: { etat: "prouve", preuve: "source" },
            "totals.vat": { etat: "a_verifier", raison: "ne_ferme_pas" },
          },
        }),
      ]),
      "p",
    );
    assert.deepEqual(l, {
      champsAVerifier: ["totals.vat"],
      raisons: { "totals.vat": "ne_ferme_pas" },
      confianceGlobale: null,
    });
  });

  it("une lecture conforme posée sans états ne dit rien", async () => {
    const l = await lectureDesChamps(base([avecEtats("conforme", { champs: [] })]), "p");
    assert.deepEqual(l, { champsAVerifier: [], raisons: {}, confianceGlobale: null });
  });

  it("une raison inconnue ne s'invente pas : le champ reste à vérifier, sans raison", async () => {
    const l = await lectureDesChamps(
      base([
        avecEtats("reserve", {
          champs: ["issuer"],
          etats: { issuer: { etat: "a_verifier", raison: "autre_chose" } },
        }),
      ]),
      "p",
    );
    assert.deepEqual(l.champsAVerifier, ["issuer"]);
    assert.deepEqual(l.raisons, {});
  });

  it("des états mal formés ne font rien inventer : la liste du jugement fait foi", async () => {
    const l = await lectureDesChamps(
      base([avecEtats("reserve", { champs: ["issuer"], etats: "pas un objet", globale: "x" })]),
      "p",
    );
    assert.deepEqual(l.champsAVerifier, ["issuer"]);
    assert.equal(l.confianceGlobale, null);
  });
});
