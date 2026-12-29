/**
 * Une valeur fausse ne part pas en écriture sans alerte (audit du 1er décembre 2026).
 *
 * Le bouton « C'est bon » de la vérification ne posait aucune condition : un total non lu, un
 * total que rien ne prouve, un avoir lu comme un achat — tout passait, et la pièce partait chez
 * le cabinet comme « prête ». Cette règle, déterministe, dit pour UNE pièce ce qui doit se voir ;
 * aucun modèle n'y entre (R3).
 */
import { describe, expect, it } from "vitest";

import { alerteDeLecture, type FaitsDeLecture } from "../alerte-de-lecture.ts";

const lue = (sur: Partial<FaitsDeLecture> = {}): FaitsDeLecture => ({
  total: "119.000",
  emetteur: "Sismara Plasturgie SA",
  dateDocument: "2026-11-10",
  totalDitParLaPersonne: false,
  priseEnCharge: false,
  jugement: { etat: "tranche", avoir: false },
  ...sur,
});

describe("l'alerte de lecture d'une pièce", () => {
  it("ne dit rien d'une pièce dont le total est prouvé par le calcul", () => {
    expect(alerteDeLecture(lue())).toBeNull();
  });

  it("demande de contrôler une pièce que le moteur n'a pas pu contrôler, même au total dit", () => {
    const seule = { code: "non_controlee", niveau: "confirmer" };
    expect(alerteDeLecture(lue({ nonControlee: true }))).toEqual(seule);
    expect(alerteDeLecture(lue({ nonControlee: true, jugement: null }))).toEqual(seule);
    expect(alerteDeLecture(lue({ nonControlee: true, totalDitParLaPersonne: true }))).toEqual(
      seule,
    );
    expect(alerteDeLecture(lue({ nonControlee: true, typeSansTotal: true }))).toEqual(seule);
    // Une alerte plus précise, ou qui bloque, passe devant ; une prise en charge la lève.
    expect(alerteDeLecture(lue({ nonControlee: true, total: null }))?.niveau).toBe("bloque");
    expect(
      alerteDeLecture(lue({ nonControlee: true, jugement: { etat: "incoherent", avoir: false } })),
    ).toEqual({ code: "total_en_ecart", niveau: "confirmer" });
    expect(alerteDeLecture(lue({ nonControlee: true, priseEnCharge: true }))).toBeNull();
  });

  it("bloque une pièce où rien n'a été lu : elle ne se dit pas « lue »", () => {
    expect(
      alerteDeLecture(lue({ total: null, emetteur: null, dateDocument: null, jugement: null })),
    ).toEqual({ code: "non_lue", niveau: "bloque" });
  });

  it("bloque un total absent, même quand l'émetteur a été lu", () => {
    expect(alerteDeLecture(lue({ total: null }))).toEqual({
      code: "total_absent",
      niveau: "bloque",
    });
  });

  it("demande confirmation d'un total que le calcul contredit, ou qu'il admet plusieurs fois", () => {
    for (const etat of ["incoherent", "ambigu"]) {
      expect(alerteDeLecture(lue({ jugement: { etat, avoir: false } }))).toEqual({
        code: "total_en_ecart",
        niveau: "confirmer",
      });
    }
  });

  it("un montant illisible dit « calcul incomplet », pas un écart (pilote du 12 décembre 2026)", () => {
    expect(alerteDeLecture(lue({ jugement: { etat: "illisible", avoir: false } }))).toEqual({
      code: "calcul_incomplet",
      niveau: "confirmer",
    });
  });

  it("demande confirmation d'un total que rien ne permet de vérifier", () => {
    expect(alerteDeLecture(lue({ jugement: { etat: "non_verifie", avoir: false } }))).toEqual({
      code: "total_non_verifie",
      niveau: "confirmer",
    });
  });

  it("dit l'avoir, que le total soit positif ou imprimé en négatif", () => {
    expect(alerteDeLecture(lue({ jugement: { etat: "avoir", avoir: true } }))).toEqual({
      code: "avoir",
      niveau: "confirmer",
    });
    expect(alerteDeLecture(lue({ jugement: { etat: "tranche", avoir: true } }))).toEqual({
      code: "avoir",
      niveau: "confirmer",
    });
  });

  it("laisse passer un total que la personne a dit elle-même : elle l'a vérifié sur la pièce", () => {
    expect(
      alerteDeLecture(
        lue({ totalDitParLaPersonne: true, jugement: { etat: "incoherent", avoir: false } }),
      ),
    ).toBeNull();
  });

  it("ne rend pas muette une pièce dont le total manque, même dit par la personne", () => {
    expect(alerteDeLecture(lue({ total: null, totalDitParLaPersonne: true }))?.code).toBe(
      "total_absent",
    );
  });

  it("se tait sur chaque désaccord du calcul quand une personne a donné le total", () => {
    for (const etat of ["incoherent", "ambigu", "illisible", "non_verifie"]) {
      const jugement = { etat, avoir: false };
      expect(alerteDeLecture(lue({ jugement }))).not.toBeNull();
      expect(alerteDeLecture(lue({ totalDitParLaPersonne: true, jugement }))).toBeNull();
    }
  });

  it("la comptabilité a le mot final : une pièce prise en charge ne redit plus sa lecture", () => {
    const muettes: Array<Partial<FaitsDeLecture>> = [
      { typeNonReconnu: true },
      { total: null, emetteur: null, dateDocument: null },
      { total: null },
      { jugement: { etat: "incoherent", avoir: false } },
    ];
    for (const m of muettes) {
      expect(alerteDeLecture(lue(m))).not.toBeNull();
      expect(alerteDeLecture(lue({ ...m, priseEnCharge: true }))).toBeNull();
    }
  });

  it("un avoir le reste, même pris en charge : aucune valeur ne change sa nature", () => {
    const jugement = { etat: "avoir", avoir: true };
    expect(alerteDeLecture(lue({ jugement, priseEnCharge: true }))?.code).toBe("avoir");
  });

  it("une pièce d'une autre société le reste, même prise en charge", () => {
    expect(alerteDeLecture(lue({ autreSociete: true, priseEnCharge: true }))?.code).toBe(
      "autre_societe",
    );
  });

  it("n'invente aucune alerte sur une pièce sans jugement mais au total lu", () => {
    expect(alerteDeLecture(lue({ jugement: null }))).toBeNull();
  });

  it("un type sans total (relevé, procès-verbal) ne réclame pas de total quand il a lu autre chose", () => {
    expect(
      alerteDeLecture(lue({ total: null, jugement: null, typeSansTotal: true, emetteur: null })),
    ).toBeNull();
  });

  it("un type sans total dont RIEN n'a été lu reste « non lu »", () => {
    expect(
      alerteDeLecture(
        lue({
          total: null,
          emetteur: null,
          dateDocument: null,
          jugement: null,
          typeSansTotal: true,
        }),
      ),
    ).toEqual({ code: "non_lue", niveau: "bloque" });
  });

  describe("un type hors facture dit le même état que sa fiche (27 décembre 2026)", () => {
    const carte = (grille: { lu: boolean; sansCle: boolean; signale: boolean }) =>
      alerteDeLecture(
        lue({
          total: null,
          emetteur: null,
          dateDocument: null,
          jugement: null,
          typeSansTotal: true,
          grille,
        }),
      );
    it("rien de lu : « non lue »", () => {
      expect(carte({ lu: false, sansCle: true, signale: false })?.code).toBe("non_lue");
    });
    it("lue, sauf son information clé : « lue en partie », à confirmer", () => {
      expect(carte({ lu: true, sansCle: true, signale: false })).toEqual({
        code: "lue_en_partie",
        niveau: "confirmer",
      });
    });
    it("une valeur signalée passe avant l'information clé absente", () => {
      expect(carte({ lu: true, sansCle: true, signale: true })).toEqual({
        code: "valeur_a_verifier",
        niveau: "confirmer",
      });
    });
    it("tout est lu : rien à dire, même sans émetteur ni date", () => {
      expect(carte({ lu: true, sansCle: false, signale: false })).toBeNull();
    });
  });

  it("un type qui attend un total (quittance) le réclame toujours", () => {
    expect(alerteDeLecture(lue({ total: null, typeSansTotal: false }))?.code).toBe("total_absent");
  });

  describe("une pièce dont le type n'est pas reconnu (lue sans grille)", () => {
    it("bloque, et dit la cause : le type est à préciser, pas un total perdu", () => {
      expect(
        alerteDeLecture(
          lue({
            total: null,
            emetteur: null,
            dateDocument: null,
            jugement: null,
            typeNonReconnu: true,
          }),
        ),
      ).toEqual({ code: "type_non_reconnu", niveau: "bloque" });
    });

    it("ne se relâche pas sur un total qu'une lecture antérieure aurait laissé", () => {
      expect(alerteDeLecture(lue({ typeNonReconnu: true }))).toEqual({
        code: "type_non_reconnu",
        niveau: "bloque",
      });
    });
  });

  describe("une pièce au nom d'une autre société (OCR-38)", () => {
    it("demande confirmation d'une quittance dont le titulaire n'est pas la société, total lu et prouvé", () => {
      expect(alerteDeLecture(lue({ autreSociete: true }))).toEqual({
        code: "autre_societe",
        niveau: "confirmer",
      });
    });

    it("le dit aussi d'un type sans total (procès-verbal, relevé)", () => {
      expect(
        alerteDeLecture(
          lue({ total: null, jugement: null, typeSansTotal: true, autreSociete: true }),
        ),
      ).toEqual({ code: "autre_societe", niveau: "confirmer" });
    });

    it("le dit même quand la personne a dit le total : c'est le titulaire qui est en cause", () => {
      expect(alerteDeLecture(lue({ totalDitParLaPersonne: true, autreSociete: true }))?.code).toBe(
        "autre_societe",
      );
    });

    it("ne cache pas qu'un total manque : « bloque » passe avant", () => {
      expect(alerteDeLecture(lue({ total: null, autreSociete: true }))?.code).toBe("total_absent");
      expect(
        alerteDeLecture(
          lue({
            total: null,
            emetteur: null,
            dateDocument: null,
            jugement: null,
            autreSociete: true,
          }),
        )?.code,
      ).toBe("non_lue");
    });

    it("ne cache pas un avoir : la nature de la pièce reste dite avant le titulaire", () => {
      expect(
        alerteDeLecture(lue({ autreSociete: true, jugement: { etat: "tranche", avoir: true } }))
          ?.code,
      ).toBe("avoir");
    });

    it("ne dit rien quand le titulaire est la société ou qu'on ne sait pas", () => {
      expect(alerteDeLecture(lue({ autreSociete: false }))).toBeNull();
      expect(alerteDeLecture(lue())).toBeNull();
    });
  });
});
