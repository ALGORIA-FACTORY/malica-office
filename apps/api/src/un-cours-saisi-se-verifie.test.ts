/**
 * Un cours de change saisi se vérifie : proche du dernier cours connu du couple, il passe ; écarté,
 * il demande un motif et se retape ; hors de proportion, il se refuse ; sans repère récent, il se
 * retape. Un cours futur n'existe pas.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-cours-saisi-se-verifie.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

describe("un cours saisi se vérifie", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  const saisir = (devise: string, date: string, taux: string, plus: Record<string, unknown> = {}) =>
    s.fait("expert", "office.saisirUnCours", {
      orgId: s.cabinet,
      devise,
      versDevise: "TND",
      date,
      taux,
      unite: 1,
      source: "BCT",
      ...plus,
    });
  const refuse = (essai: Promise<unknown>, cle: RegExp) => assert.rejects(essai, { message: cle });

  before(async () => {
    s = await monterUneSociete(`cours-${Date.now()}`);
    await saisir("EUR", "2026-03-02", "3.3000", { tauxConfirme: "3.3000" });
  });
  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("sans repère récent, le taux se retape, à l'identique", async () => {
    await refuse(saisir("USD", "2026-03-02", "3.1000"), /^refus\.cours\.a_retaper$/);
    await refuse(
      saisir("USD", "2026-03-02", "3.1000", { tauxConfirme: "3.0100" }),
      /^refus\.cours\.confirmation_differente$/,
    );
    await assert.doesNotReject(saisir("USD", "2026-03-02", "3.1000", { tauxConfirme: "3.10" }));
    // Le même geste deux fois n'ajoute rien et ne redemande rien.
    await assert.doesNotReject(saisir("USD", "2026-03-02", "3.1000"));
  });

  it("à dix pour cent au plus du dernier cours, il passe sans rien demander", () =>
    assert.doesNotReject(saisir("EUR", "2026-03-03", "3.6300")));

  it("au-delà, il demande un motif et une seconde frappe, et dit l'écart", async () => {
    await refuse(
      saisir("EUR", "2026-03-04", "4.3560"),
      /^refus\.cours\.ecart_a_confirmer\?ecart=20&cours=3\.63&date=03%2F03%2F2026$/,
    );
    await refuse(
      saisir("EUR", "2026-03-04", "4.3560", { tauxConfirme: "4.3560" }),
      /^refus\.cours\.ecart_a_confirmer/,
    );
    await refuse(
      saisir("EUR", "2026-03-04", "4.3560", { motif: "Cours de la banque" }),
      /^refus\.cours\.ecart_a_confirmer/,
    );
    await assert.doesNotReject(
      saisir("EUR", "2026-03-04", "4.3560", {
        motif: "Cours de la banque",
        tauxConfirme: "4.3560",
      }),
    );
  });

  it("au-delà de cinq fois, ou sous un cinquième, il se refuse même confirmé", async () => {
    for (const taux of ["99999999", "0.4"])
      await refuse(
        saisir("EUR", "2026-03-05", taux, { motif: "Essai", tauxConfirme: taux }),
        /^refus\.cours\.erreur_d_unite/,
      );
  });

  it("il se compare pour une même unité : 435,60 pour 100 vaut 4,3560 pour 1", () =>
    assert.doesNotReject(saisir("EUR", "2026-03-06", "435.60", { unite: 100 })));

  it("un repère de plus de trente jours ne compte plus", () =>
    refuse(saisir("EUR", "2026-05-20", "3.4000"), /^refus\.cours\.a_retaper$/));

  it("une unité au-delà de mille n'est pas un cours", () =>
    refuse(
      saisir("EUR", "2026-03-06", "33000", { unite: 10_000, tauxConfirme: "33000" }),
      /^refus\.cours\.invalide$/,
    ));
});
