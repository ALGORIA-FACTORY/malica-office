/**
 * EXO et EXPORT valent tous deux zéro : une facture à TVA nulle tient sous les deux, et
 * l'arithmétique ne les sépare jamais. La mention imprimée les sépare (décision du dirigeant
 * du 5 novembre 2026, `ref.grille_preuves` P03 `groupe_taux`) ; sans mention, ou avec deux
 * mentions de codes différents, le taux reste à préciser.
 *
 * Pilote, 23 décembre 2026 : une « FACTURE EXPORT » de prestation de services, TVA 0 %,
 * restait « taux de TVA à préciser : EXO, EXPORT », et son doute « Ligne TVA 1 · Base HT » ne
 * se réglait pas (la ligne n'était pas gardée). Pièce synthétique : aucun nom, aucun montant
 * ni aucun numéro de la pièce réelle.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { surLesLignesLues } from "./analyse.ts";
import { facture, juger } from "./mesure-des-propositions.ts";
import { codeNommeParLaMention } from "./mention-du-taux-nul.ts";
import { MENTIONS_DU_TAUX_NUL_D_ESSAI } from "./referentiel-d-essai.ts";

const aTauxNul = (titre: string, textePage: string | null = null) => ({
  nom: titre,
  provenance: "synthétique",
  lecture: {
    ...facture({
      sens: "facture_vente",
      titre,
      lignes: [{ code: null, ht: "1 250,000", tva: "0,000" }],
      ht: "1 250,000",
      tva: "0,000",
      ttc: "1 250,000",
    }),
    textePage,
  },
  attendu: null,
});

const codeDeduit = (j: ReturnType<typeof juger>) =>
  j.normalisation.etat === "tranche"
    ? (j.normalisation.deduits ?? []).find((d) => d.champ === "lines[0].tax_code")?.valeur
    : undefined;

describe("le taux nul suit la mention imprimée", () => {
  it("les repères du référentiel nomment EXO et EXPORT", () => {
    const codes = new Set(MENTIONS_DU_TAUX_NUL_D_ESSAI.map((m) => m.code));
    assert.deepEqual([...codes].sort(), ["EXO", "EXPORT"]);
  });

  it("une mention d'un seul code le nomme, accents et casse oubliés", () => {
    assert.equal(
      codeNommeParLaMention("FACTURE EXPORT", MENTIONS_DU_TAUX_NUL_D_ESSAI)?.code,
      "EXPORT",
    );
    assert.equal(
      codeNommeParLaMention("TVA : exoneree", MENTIONS_DU_TAUX_NUL_D_ESSAI)?.code,
      "EXO",
    );
    assert.equal(
      codeNommeParLaMention("Vente en suspension de TVA", MENTIONS_DU_TAUX_NUL_D_ESSAI)?.code,
      "EXPORT",
    );
  });

  it("deux mentions de codes différents ne nomment rien", () => {
    assert.equal(
      codeNommeParLaMention("TVA : exoneration - prestation export", MENTIONS_DU_TAUX_NUL_D_ESSAI),
      null,
    );
  });

  it("aucune mention : rien n'est nommé", () => {
    assert.equal(codeNommeParLaMention("FACTURE", MENTIONS_DU_TAUX_NUL_D_ESSAI), null);
    assert.equal(codeNommeParLaMention(null, MENTIONS_DU_TAUX_NUL_D_ESSAI), null);
  });

  it("« FACTURE EXPORT » : le titre nomme EXPORT, même si le pied dit aussi « exonération »", () => {
    const j = juger(
      aTauxNul("FACTURE EXPORT", "FACTURE EXPORT ... TVA : exoneration - prestation exportee"),
    );
    assert.equal(codeDeduit(j), "EXPORT", j.normalisation.raison);
  });

  it("« Facture d'export » : la mention qui suit l'intitulé le qualifie", () => {
    const j = juger(aTauxNul("Facture d'export N° 12"));
    assert.equal(codeDeduit(j), "EXPORT", j.normalisation.raison);
  });

  it("une raison sociale « IMPORT EXPORT » dans l'en-tête ne fait pas une facture d'export", () => {
    // Revue de la PR 627 : le haut de la page porte aussi l'émetteur. La mention n'y qualifie
    // aucun intitulé ; elle se lit avec la page, où « Exonéré de TVA » nomme un autre code.
    const j = juger(
      aTauxNul("ACME IMPORT EXPORT SARL FACTURE N° 12", "ACME IMPORT EXPORT ... Exonéré de TVA"),
    );
    assert.equal(codeDeduit(j), undefined, j.normalisation.raison);
    assert.deepEqual([...(j.normalisation.tauxAChoisir ?? [])].sort(), ["EXO", "EXPORT"]);
  });

  it("le titre muet, la page nomme EXO", () => {
    const j = juger(aTauxNul("FACTURE", "FACTURE ... Exonéré de TVA"));
    assert.equal(codeDeduit(j), "EXO", j.normalisation.raison);
  });

  it("sans mention, le taux reste à préciser", () => {
    const j = juger(aTauxNul("FACTURE"));
    assert.equal(codeDeduit(j), undefined);
    assert.match(j.normalisation.raison ?? "", /taux de TVA à préciser : EXO, EXPORT/);
    // l'écran offre le choix : les codes qui tiennent, tels que le référentiel les nomme
    assert.deepEqual([...(j.normalisation.tauxAChoisir ?? [])].sort(), ["EXO", "EXPORT"]);
  });
});

describe("sans mention, le code donné par la personne aux articles départage", () => {
  const avecArticle = (code: string, donne: boolean) => {
    const c = aTauxNul("FACTURE");
    const lecture = {
      ...c.lecture,
      payload: {
        ...c.lecture.payload,
        articles: [{ designation: "Prestation", total_ht: "1 250,000", tax_code: code }],
      },
      donnes: donne ? ["articles[0].tax_code"] : [],
    };
    return { ...c, lecture };
  };

  it("la personne a donné EXPORT : EXPORT est retenu", () => {
    const j = juger(avecArticle("EXPORT", true));
    assert.equal(codeDeduit(j), "EXPORT", j.normalisation.raison);
  });

  it("un code seulement lu ne départage pas", () => {
    const j = juger(avecArticle("EXPORT", false));
    assert.equal(codeDeduit(j), undefined);
  });

  it("un code donné qui ne fait pas tenir la facture ne départage pas", () => {
    const j = juger(avecArticle("TVA19", true));
    assert.equal(codeDeduit(j), undefined);
  });
});

describe("un doute ne désigne que ce que la lecture porte", () => {
  it("le champ d'une ligne non gardée ne reste pas un doute de ligne", () => {
    const c = surLesLignesLues(
      { "lines[0].base_ht": 0.4, "lines[0].vat_amount": 0.3, "totals.ttc": 0.9 },
      0,
    );
    assert.deepEqual(c, { "totals.base_ht": 0.4, "totals.vat": 0.3, "totals.ttc": 0.9 });
  });

  it("un champ du pied déjà cité garde sa confiance", () => {
    const c = surLesLignesLues({ "lines[0].base_ht": 0.4, "totals.base_ht": 0.95 }, 0);
    assert.deepEqual(c, { "totals.base_ht": 0.95 });
  });

  it("au-delà des lignes gardées, le champ tombe ; en deçà, il reste", () => {
    const c = surLesLignesLues({ "lines[0].base_ht": 0.9, "lines[1].base_ht": 0.4 }, 1);
    assert.deepEqual(c, { "lines[0].base_ht": 0.9 });
  });
});
