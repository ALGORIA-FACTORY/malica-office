/**
 * La bibliothèque du cabinet rangée par mois — ordre, trous, total et état.
 *
 * Garantit que les mois vont du plus récent au plus ancien, y compris au changement
 * d'année, que les mois sans pièce se regroupent sans trou avant la première ni après
 * la dernière pièce, que le total est une addition exacte qui refuse d'être faux
 * (montant manquant, devises mêlées), que l'état d'un groupe vient du statut du Socle,
 * et qu'un type inconnu du référentiel est rangé avec les autres.
 */
import { describe, expect, it } from "vitest";

import { MESSAGES } from "@malica/socle/messages";

import {
  AUTRES,
  compter,
  etatDu,
  moisPrecedent,
  partDeLEtat,
  partSansMontant,
  rangerParMois,
  totalDu,
  typeRange,
  sansMontantAttendu,
} from "./bibliotheque-par-mois";

const piece = (date: string, extra: Record<string, unknown> = {}) => ({
  dateDeClassement: date,
  montant: "10.000" as string | null,
  devise: "TND",
  statut: "validee" as const,
  ...extra,
});

describe("la bibliothèque rangée par mois", () => {
  it("passe d'un mois au précédent, même en janvier", () => {
    expect(moisPrecedent("2026-06")).toBe("2026-05");
    expect(moisPrecedent("2026-01")).toBe("2025-12");
  });

  it("range du plus récent au plus ancien et regroupe les mois sans pièce", () => {
    const r = rangerParMois([
      piece("2026-01-15"),
      piece("2026-06-03"),
      piece("2026-02-10"),
      piece("2026-06-20"),
    ]);
    expect(
      r.map((x) =>
        x.genre === "mois" ? `${x.mois}:${x.pieces.length}` : `${x.du}>${x.au}:${x.n}`,
      ),
    ).toEqual(["2026-06:2", "2026-05>2026-03:3", "2026-02:1", "2026-01:1"]);
  });

  it("ne signale aucun trou avant la première pièce ni après la dernière", () => {
    expect(rangerParMois([piece("2026-03-01")])).toHaveLength(1);
    expect(rangerParMois([])).toEqual([]);
  });

  it("traverse le changement d'année", () => {
    const r = rangerParMois([piece("2026-02-01"), piece("2025-11-01")]);
    expect(r[1]).toEqual({ genre: "trou", du: "2026-01", au: "2025-12", n: 2 });
  });

  it("additionne exactement, et refuse un total faux", () => {
    expect(
      totalDu([
        piece("2026-01-01", { montant: "278.687" }),
        piece("2026-01-02", { montant: "0.313" }),
      ]),
    ).toEqual({ genre: "montant", montant: "279.000", devise: "TND" });
    // Recette du 15/12 : un mois qui ne tient qu'une note justificative affichait « 0 undefined TTC ».
    expect(totalDu([])).toEqual({ genre: "aucun" });
    expect(totalDu([piece("2026-01-01", { montant: null }), piece("2026-01-02")])).toEqual({
      genre: "a_saisir",
      manquants: 1,
    });
    expect(
      totalDu([piece("2026-01-01"), piece("2026-01-02", { devise: "EUR", montant: "1.00" })]).genre,
    ).toBe("devises");
  });

  it("dit l'état d'un groupe depuis le statut du Socle", () => {
    expect(etatDu([piece("2026-01-01"), piece("2026-01-02", { statut: "vue" })])).toBe("a_valider");
    expect(etatDu([piece("2026-01-01", { statut: "retournee" })])).toBe("chez_le_client");
    expect(etatDu([piece("2026-01-01"), piece("2026-01-02", { statut: "forcee" })])).toBe("pret");
    expect(etatDu([piece("2026-01-01", { statut: undefined })])).toBe("neutre");
  });

  /*
   * CAB-49 (recette du 27 novembre 2026) : « Chez le client · TTC à saisir ·
   * 3 pièces » sur un mois dont deux pièces étaient validées avec leur TTC.
   * L'état d'un mois reste celui de sa pièce la plus pressante, mais il dit
   * COMBIEN de pièces le portent : un mois ne se dit pas tout entier chez le
   * client quand une seule l'est.
   */
  it("dit combien de pièces portent l'état du groupe quand ce n'est pas toutes", () => {
    const mois = [
      piece("2026-11-01", { statut: "validee" }),
      piece("2026-11-02", { statut: "forcee" }),
      piece("2026-11-03", { statut: "retournee", montant: null }),
    ];
    expect(etatDu(mois)).toBe("chez_le_client");
    expect(partDeLEtat(mois)).toEqual({ n: 1, sur: 3 });
    expect(partSansMontant(mois)).toEqual({ n: 1, sur: 3 });
  });

  it("ne compte rien quand toutes les pièces portent l'état, ou qu'il n'y en a qu'une", () => {
    const toutes = [
      piece("2026-11-01", { statut: "retournee" }),
      piece("2026-11-02", { statut: "retournee" }),
    ];
    expect(partDeLEtat(toutes)).toBeNull();
    expect(partDeLEtat([piece("2026-11-01", { statut: "vue" })])).toBeNull();
    expect(partDeLEtat([piece("2026-11-01"), piece("2026-11-02")])).toBeNull(); // prêt : tout est pris
    expect(partDeLEtat([piece("2026-11-01", { statut: undefined })])).toBeNull(); // neutre
    expect(partSansMontant([piece("2026-11-01", { montant: null })])).toBeNull();
    expect(partSansMontant([piece("2026-11-01"), piece("2026-11-02")])).toBeNull();
  });

  it("compte les pièces à valider quand le groupe est à valider", () => {
    const mois = [
      piece("2026-11-01", { statut: "vue" }),
      piece("2026-11-02", { statut: "recue" }),
      piece("2026-11-03", { statut: "retournee" }),
      piece("2026-11-04", { statut: "validee" }),
    ];
    expect(etatDu(mois)).toBe("a_valider");
    expect(partDeLEtat(mois)).toEqual({ n: 2, sur: 4 });
  });

  it("compte ce qui attend, les mois vides et les mois prêts", () => {
    const r = rangerParMois([
      piece("2026-06-03", { statut: "vue", montant: null }),
      piece("2026-02-10"),
      piece("2026-01-15"),
    ]);
    expect(compter(r)).toEqual({ aValider: 1, moisSansPiece: 3, moisPrets: 2 });
  });

  it("range un type inconnu du référentiel avec les autres", () => {
    const connus = new Set(["facture_achat"]);
    expect(typeRange("facture_achat", connus)).toBe("facture_achat");
    expect(typeRange("inconnu", connus)).toBe(AUTRES);
    expect(typeRange(null, connus)).toBe(AUTRES);
  });
});

describe("les mentions « n sur total » du mois se disent dans les trois langues", () => {
  const CLES = [
    "cab.biblio.etat.aValider.part",
    "cab.biblio.etat.chezLeClient.part",
    "cab.biblio.ttcASaisir.part",
  ] as const;

  it("chaque langue porte les trois mentions, avec les mêmes variables", () => {
    for (const langue of ["fr", "en", "ar"] as const) {
      for (const cle of CLES) {
        const texte = MESSAGES[langue][cle];
        expect(texte, `${langue} ${cle}`).toBeTruthy();
        expect(texte.match(/\{[a-z]+\}/g)?.sort(), `${langue} ${cle}`).toEqual(["{n}", "{total}"]);
      }
    }
  });

  it("l'arabe dit la mention en arabe, sans reste de français ni d'anglais", () => {
    for (const cle of CLES)
      expect(MESSAGES.ar[cle].replace(/\{[a-z]+\}/g, "")).not.toMatch(/[A-Za-z]{2,}/);
  });
});

describe("sansMontantAttendu", () => {
  it("une note justificative et un document non comptable n'attendent aucun montant", () => {
    expect(sansMontantAttendu({ famille: "comptable", etabliParMalica: true })).toBe(true);
    expect(sansMontantAttendu({ famille: "non_comptable", etabliParMalica: false })).toBe(true);
    expect(sansMontantAttendu({ famille: "comptable", etabliParMalica: false })).toBe(false);
    expect(sansMontantAttendu(undefined)).toBe(false);
  });
});
