/**
 * Un champ n'est « à vérifier » que s'il l'est vraiment (pilote, « Facture achat 2026/142 »).
 *
 * La confiance de la DÉSIGNATION (le modèle qui dit quel jeton est l'émetteur, la date, le TTC) était
 * minimisée avec celle de chaque jeton : à 0,50 sous la réserve de 0,70, quinze champs sortaient « à
 * vérifier », dont l'émetteur, la date et la TVA, qui étaient justes. L'écran collait l'étiquette sur
 * chaque ligne sans dire laquelle était douteuse.
 *
 * Cette règle est déterministe (R3, aucun modèle) : un champ est PROUVÉ par le calcul, recoupé, ou
 * cité d'un jeton bien lu ; sinon il est « à vérifier », avec sa raison. Une confiance qui n'est que
 * GLOBALE se dit une fois, à part.
 */
import { describe, expect, it } from "vitest";

import { controlesNonTranches, etatsDeLecture, type FaitsParChamp } from "../lecture-par-champ.ts";

const RESERVE = 0.7;

/** Le cas du pilote : une désignation à 0,50, des jetons que le relevé a bien lus. */
const globalementPeuSure = (sur: Partial<FaitsParChamp> = {}): FaitsParChamp => ({
  confiance: {
    issuer: 0.5,
    document_date: 0.5,
    "totals.vat": 0.5,
    "totals.ttc": 0.5,
  },
  propres: { issuer: 0.98, document_date: 0.97, "totals.vat": 1, "totals.ttc": 1 },
  reserve: RESERVE,
  fermes: ["totals.base_ht", "totals.vat", "totals.ttc"],
  arithmetique: "tranche",
  date: "dans_la_periode",
  emetteurRecoupe: false,
  ...sur,
});

describe("l'état de lecture de chaque champ", () => {
  it("ne marque rien « à vérifier » quand seule la désignation est peu sûre", () => {
    const r = etatsDeLecture(globalementPeuSure());
    expect(Object.values(r.champs).filter((c) => c.etat === "a_verifier")).toEqual([]);
  });

  it("dit la confiance globale UNE fois, avec sa valeur", () => {
    expect(etatsDeLecture(globalementPeuSure()).globale).toBe(0.5);
  });

  it("prouve par le calcul un montant que l'arithmétique ferme, même sous la réserve", () => {
    const r = etatsDeLecture(globalementPeuSure());
    expect(r.champs["totals.vat"]).toEqual({ etat: "prouve", preuve: "calcul" });
    expect(r.champs["totals.ttc"]).toEqual({ etat: "prouve", preuve: "calcul" });
  });

  it("prouve une date dans la période quand son jeton est bien lu", () => {
    expect(etatsDeLecture(globalementPeuSure()).champs["document_date"]).toEqual({
      etat: "prouve",
      preuve: "periode",
    });
  });

  it("prouve l'émetteur par son matricule quand il est recoupé", () => {
    expect(etatsDeLecture(globalementPeuSure({ emetteurRecoupe: true })).champs["issuer"]).toEqual({
      etat: "prouve",
      preuve: "matricule",
    });
  });

  it("prouve par sa source un champ cité d'un jeton bien lu", () => {
    expect(etatsDeLecture(globalementPeuSure()).champs["issuer"]).toEqual({
      etat: "prouve",
      preuve: "source",
    });
  });

  it("marque « à vérifier » un champ dont le jeton lui-même est mal lu, et dit pourquoi", () => {
    const r = etatsDeLecture(
      globalementPeuSure({
        confiance: { issuer: 0.4, document_date: 0.5 },
        propres: { issuer: 0.4, document_date: 0.97 },
      }),
    );
    expect(r.champs["issuer"]).toEqual({ etat: "a_verifier", raison: "lecture_peu_sure" });
    expect(r.champs["document_date"]?.etat).toBe("prouve");
  });

  it("marque « à vérifier » une date hors de la période, même bien lue", () => {
    const r = etatsDeLecture(globalementPeuSure({ date: "hors_periode" }));
    expect(r.champs["document_date"]).toEqual({ etat: "a_verifier", raison: "date_hors_periode" });
  });

  it("ne prouve pas une date dans la période dont le jeton est mal lu", () => {
    const r = etatsDeLecture(
      globalementPeuSure({
        confiance: { document_date: 0.3 },
        propres: { document_date: 0.3 },
      }),
    );
    expect(r.champs["document_date"]).toEqual({ etat: "a_verifier", raison: "lecture_peu_sure" });
  });

  it("marque « à vérifier » tout montant quand les montants ne ferment pas le total", () => {
    const r = etatsDeLecture(globalementPeuSure({ arithmetique: "incoherent", fermes: [] }));
    expect(r.champs["totals.vat"]).toEqual({ etat: "a_verifier", raison: "ne_ferme_pas" });
    expect(r.champs["totals.ttc"]).toEqual({ etat: "a_verifier", raison: "ne_ferme_pas" });
    // L'émetteur n'est pas un montant : le total en écart ne le met pas en cause.
    expect(r.champs["issuer"]?.etat).toBe("prouve");
  });

  it("ne dit pas « globalement peu sûre » quand la désignation passe la réserve", () => {
    const r = etatsDeLecture(
      globalementPeuSure({
        confiance: { issuer: 0.9, document_date: 0.9 },
        propres: { issuer: 0.98, document_date: 0.97 },
      }),
    );
    expect(r.globale).toBeNull();
  });

  it("ne dit pas « globalement » quand chaque champ est limité par son propre jeton", () => {
    const r = etatsDeLecture(
      globalementPeuSure({
        confiance: { issuer: 0.4 },
        propres: { issuer: 0.4 },
      }),
    );
    expect(r.globale).toBeNull();
  });

  it("sans confiance des jetons seule, la confiance du champ est prise pour la sienne (prudence)", () => {
    const r = etatsDeLecture({
      confiance: { issuer: 0.5, "totals.vat": 0.9 },
      reserve: RESERVE,
      fermes: [],
      arithmetique: "non_verifie",
      date: null,
      emetteurRecoupe: false,
    });
    expect(r.champs["issuer"]).toEqual({ etat: "a_verifier", raison: "lecture_peu_sure" });
    expect(r.champs["totals.vat"]).toEqual({ etat: "prouve", preuve: "source" });
    expect(r.globale).toBeNull();
  });

  it("un seuil de réserve plus haut (paramètre en base) marque plus de champs", () => {
    const r = etatsDeLecture(
      globalementPeuSure({
        reserve: 0.99,
        propres: { issuer: 0.98, document_date: 0.97, "totals.vat": 1, "totals.ttc": 1 },
      }),
    );
    expect(r.champs["issuer"]).toEqual({ etat: "a_verifier", raison: "lecture_peu_sure" });
  });

  describe("la correction au crayon valide (décision du 3 décembre 2026)", () => {
    const malLu = {
      confiance: { issuer: 0.3, document_date: 0.3 },
      propres: { issuer: 0.3, document_date: 0.3 },
    };

    it("un nom d'émetteur donné par la personne est prouvé, même si le logo était mal lu", () => {
      const r = etatsDeLecture(globalementPeuSure({ ...malLu, donnes: ["issuer"] }));
      expect(r.champs["issuer"]).toEqual({ etat: "prouve", preuve: "personne" });
    });

    it("sans correction, le même nom mal lu reste à vérifier", () => {
      const r = etatsDeLecture(globalementPeuSure(malLu));
      expect(r.champs["issuer"]).toEqual({ etat: "a_verifier", raison: "lecture_peu_sure" });
    });

    it("une date donnée hors de la période est validée : le contrôle des dates juge la pièce", () => {
      // Règle générale du 10 décembre 2026 : la case touchée par la personne n'est plus « à
      // vérifier ». `coherence_dates` garde son verdict sur la pièce.
      const r = etatsDeLecture(
        globalementPeuSure({ ...malLu, date: "hors_periode", donnes: ["document_date"] }),
      );
      expect(r.champs["document_date"]).toEqual({ etat: "prouve", preuve: "personne" });
    });

    it("sans geste de la personne, une date hors de la période reste à vérifier", () => {
      const r = etatsDeLecture(globalementPeuSure({ ...malLu, date: "hors_periode" }));
      expect(r.champs["document_date"]).toEqual({
        etat: "a_verifier",
        raison: "date_hors_periode",
      });
    });

    it("une date donnée dans la période est prouvée par la personne", () => {
      const r = etatsDeLecture(globalementPeuSure({ ...malLu, donnes: ["document_date"] }));
      expect(r.champs["document_date"]).toEqual({ etat: "prouve", preuve: "personne" });
    });

    it("un montant corrigé que le calcul ne ferme pas est validé", () => {
      const r = etatsDeLecture(
        globalementPeuSure({
          confiance: { "totals.ttc": 0.3 },
          propres: { "totals.ttc": 0.3 },
          fermes: [],
          arithmetique: "incoherent",
          donnes: ["totals.ttc"],
        }),
      );
      // La case touchée est validée (10 décembre 2026) ; le total qui ne ferme pas se dit par le
      // contrôle de la pièce et par les montants qu'on n'a pas touchés.
      expect(r.champs["totals.ttc"]).toEqual({ etat: "prouve", preuve: "personne" });
    });

    it("un montant corrigé que le calcul ferme est prouvé par la personne, pas par le calcul", () => {
      const r = etatsDeLecture(globalementPeuSure({ donnes: ["totals.vat"] }));
      expect(r.champs["totals.vat"]).toEqual({ etat: "prouve", preuve: "personne" });
      // Les autres montants que la facture ferme restent prouvés par le calcul.
      expect(r.champs["totals.ttc"]).toEqual({ etat: "prouve", preuve: "calcul" });
    });

    it("un montant corrigé sans jeton lu a son état, lui aussi", () => {
      const r = etatsDeLecture(
        globalementPeuSure({ fermes: ["totals.vat"], donnes: ["other_charges[0].amount"] }),
      );
      expect(r.champs["other_charges[0].amount"]).toEqual({ etat: "prouve", preuve: "personne" });
    });

    it("la faible lecture du jeton remplacé ne rend pas « à vérifier » un montant corrigé", () => {
      const r = etatsDeLecture(
        globalementPeuSure({
          confiance: { "totals.vat": 0.2 },
          propres: { "totals.vat": 0.2 },
          donnes: ["totals.vat"],
        }),
      );
      expect(r.champs["totals.vat"]).toEqual({ etat: "prouve", preuve: "personne" });
    });
  });
  /*
   * Décision du dirigeant (9 décembre 2026) : le moteur échoue, un modèle de vision lit la zone,
   * le moteur vérifie. Prouvé par le calcul ou un recoupement : on écrit. Sinon : affiché, mais
   * « à vérifier · lu par l'IA ». La personne le confirme ou le corrige au crayon.
   */
  describe("un champ lu par l'IA", () => {
    it("que le calcul ferme est prouvé par le calcul", () => {
      const r = etatsDeLecture(globalementPeuSure({ luParIa: ["totals.ttc"] }));
      expect(r.champs["totals.ttc"]).toEqual({ etat: "prouve", preuve: "calcul" });
    });

    it("que rien ne prouve reste à vérifier, même bien lu", () => {
      const r = etatsDeLecture(globalementPeuSure({ luParIa: ["issuer"] }));
      expect(r.champs["issuer"]).toEqual({ etat: "a_verifier", raison: "lecture_peu_sure" });
    });

    it("une date lue par l'IA dans la période reste à vérifier : la période prouve le mois, pas le jour", () => {
      const r = etatsDeLecture(globalementPeuSure({ luParIa: ["document_date"] }));
      expect(r.champs["document_date"]).toEqual({ etat: "a_verifier", raison: "lecture_peu_sure" });
    });

    it("hors période, elle reste à vérifier pour sa date", () => {
      const r = etatsDeLecture(
        globalementPeuSure({ luParIa: ["document_date"], date: "hors_periode" }),
      );
      expect(r.champs["document_date"]).toEqual({
        etat: "a_verifier",
        raison: "date_hors_periode",
      });
    });

    it("un émetteur recoupé par le matricule du dossier est prouvé", () => {
      const r = etatsDeLecture(globalementPeuSure({ luParIa: ["issuer"], emetteurRecoupe: true }));
      expect(r.champs["issuer"]).toEqual({ etat: "prouve", preuve: "matricule" });
    });

    it("un montant lu par l'IA que le total ne ferme pas dit le total, pas l'IA", () => {
      const r = etatsDeLecture(
        globalementPeuSure({ luParIa: ["totals.ttc"], fermes: [], arithmetique: "incoherent" }),
      );
      expect(r.champs["totals.ttc"]).toEqual({ etat: "a_verifier", raison: "ne_ferme_pas" });
    });

    it("confirmé au crayon, il est prouvé par la personne", () => {
      const r = etatsDeLecture(globalementPeuSure({ luParIa: ["issuer"], donnes: ["issuer"] }));
      expect(r.champs["issuer"]).toEqual({ etat: "prouve", preuve: "personne" });
    });
  });
});

describe("ce que le jugement met encore en défaut après la main d'une personne", () => {
  it("un montant donné tranche l'arithmétique, une date donnée tranche la période", () => {
    expect(controlesNonTranches(["coherence_arithmetique"], ["lines[0].vat_amount"])).toEqual([]);
    expect(controlesNonTranches(["coherence_dates"], ["document_date"])).toEqual([]);
  });

  it("un chiffre d'article tranche l'arithmétique, sa désignation non", () => {
    for (const cle of ["quantity", "unit_price_ht", "total_ht", "tax_code"])
      expect(controlesNonTranches(["coherence_arithmetique"], [`articles[0].${cle}`])).toEqual([]);
    expect(controlesNonTranches(["coherence_arithmetique"], ["articles[0].designation"])).toEqual([
      "coherence_arithmetique",
    ]);
  });

  it("une valeur ne tranche que ce qu'elle met en cause", () => {
    expect(controlesNonTranches(["coherence_arithmetique"], ["issuer", "document_date"])).toEqual([
      "coherence_arithmetique",
    ]);
    expect(
      controlesNonTranches(["coherence_arithmetique", "sens_de_la_piece"], ["totals.ttc"]),
    ).toEqual(["sens_de_la_piece"]);
  });
});
