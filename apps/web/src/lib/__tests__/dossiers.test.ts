/**
 * Les dossiers de la bibliothèque — dans quel dossier va une pièce, et quelle période.
 *
 * Garantit que le dossier d'une pièce vient de son type (un avoir suit le sens lu,
 * achats ou ventes), qu'aucun dossier n'est deviné sans type, et que choisir un dossier
 * écrit le bon type sans réécrire un avoir en facture. La période d'une carte dit vrai :
 * le mois le plus récent qui a des pièces le 1er du mois, jamais un mois à venir, et
 * une date illisible ne fait pas disparaître la pièce.
 */
import { describe, expect, it } from "vitest";

import {
  choixPrecisDuDossier,
  dansLaPeriodeMontree,
  dossierDeLaPiece,
  etendueDesPeriodes,
  periodeMontree,
  tuileDuDossier,
  typePourLeDossier,
  typesASaisir,
  typesDeDepot,
  typesDeLaChemise,
  type Dossier,
} from "../dossiers";

const types = [
  { code: "facture_achat", dossier: "achats", dossierSiVente: null },
  { code: "avoir", dossier: "achats", dossierSiVente: "ventes" },
  { code: "ticket_caisse", dossier: "tickets_recus", dossierSiVente: null },
  { code: "recu_de_paiement", dossier: "tickets_recus", dossierSiVente: null },
];
const tickets: Dossier = {
  code: "tickets_recus",
  libelle: "Tickets et reçus",
  teinte: "tickets",
  periode: "mois",
  typeParDefaut: "ticket_caisse",
};

describe("le dossier d'une pièce", () => {
  it("vient de son type", () => {
    expect(dossierDeLaPiece({ typeDeDocument: "recu_de_paiement", kind: null }, types)).toBe(
      "tickets_recus",
    );
  });

  it("un avoir suit le sens lu", () => {
    expect(dossierDeLaPiece({ typeDeDocument: "avoir", kind: "facture_achat" }, types)).toBe(
      "achats",
    );
    expect(dossierDeLaPiece({ typeDeDocument: "avoir", kind: "facture_vente" }, types)).toBe(
      "ventes",
    );
  });

  it("sans type, aucun dossier n'est deviné", () => {
    expect(dossierDeLaPiece({ typeDeDocument: null, kind: "facture_achat" }, types)).toBeNull();
  });
});

describe("le type qu'écrit le choix d'un dossier", () => {
  it("à la capture : le type par défaut du dossier", () => {
    expect(typePourLeDossier(tickets, null, types)).toBe("ticket_caisse");
  });

  it("en correction, le même dossier garde le type précis lu", () => {
    expect(
      typePourLeDossier(tickets, { typeDeDocument: "recu_de_paiement", kind: null }, types),
    ).toBe("recu_de_paiement");
  });

  it("en correction vers un autre dossier : son type par défaut", () => {
    expect(typePourLeDossier(tickets, { typeDeDocument: "facture_achat", kind: null }, types)).toBe(
      "ticket_caisse",
    );
  });
});

describe("un avoir garde son type entre achats et ventes", () => {
  const ventes: Dossier = { ...tickets, code: "ventes", typeParDefaut: "facture_vente" };
  it("le choix de Ventes ne le réécrit pas en facture de vente", () => {
    expect(
      typePourLeDossier(ventes, { typeDeDocument: "avoir", kind: "facture_achat" }, types),
    ).toBe("avoir");
  });
});

describe("la période d'une carte dit vrai", () => {
  const piece = (dateDocument: string | null, createdAt = "2026-10-20T10:00:00Z") => ({
    dateDocument,
    createdAt,
  });

  it("le mois en cours, par la date de la pièce", () => {
    expect(dansLaPeriodeMontree(piece("2026-10-03"), "2026-10")).toBe(true);
    expect(dansLaPeriodeMontree(piece("2026-06-02"), "2026-10")).toBe(false);
  });

  it("l'année, pour un PV ou une déclaration", () => {
    expect(dansLaPeriodeMontree(piece("2026-02-15"), "2026")).toBe(true);
    expect(dansLaPeriodeMontree(piece("2025-12-31"), "2026")).toBe(false);
  });

  it("une date illisible ne fait pas disparaître la pièce : la date de la photo", () => {
    expect(dansLaPeriodeMontree(piece("20/10/2026"), "2026-10")).toBe(true);
  });

  it("sans date lue, la date de la photo", () => {
    expect(dansLaPeriodeMontree(piece(null), "2026-10")).toBe(true);
  });

  // 1er novembre 2026 : Achats et Ventes « vides » le 1er du mois, sur un dossier plein.
  it("le 1er du mois, la carte montre le mois le plus récent qui a des pièces", () => {
    const octobre = [piece("2026-10-27"), piece("2026-09-25"), piece("2026-10-03")];
    expect(periodeMontree(octobre, "mois", "2026-11")).toBe("2026-10");
  });

  it("le mois en cours dès qu'il a une pièce ; jamais un mois à venir", () => {
    expect(periodeMontree([piece("2026-10-27"), piece("2026-11-01")], "mois", "2026-11")).toBe(
      "2026-11",
    );
    expect(periodeMontree([piece("2026-12-15"), piece("2026-10-02")], "mois", "2026-11")).toBe(
      "2026-10",
    );
  });

  it("un dossier vide montre la période en cours", () => {
    expect(periodeMontree([], "mois", "2026-11")).toBe("2026-11");
    expect(periodeMontree([], "annee", "2026-11")).toBe("2026");
  });

  it("l'année la plus récente pour un dossier annuel", () => {
    expect(periodeMontree([piece("2025-06-30")], "annee", "2026-11")).toBe("2025");
  });
});

describe("l'en-tête d'un dossier dit toute l'étendue de ses périodes", () => {
  const nom = (cle: string, avecAnnee: boolean) => (avecAnnee ? `m${cle}` : `m${cle.slice(5)}`);
  it("octobre et novembre : « Octobre – Novembre », pas la seule période ouverte", () => {
    expect(etendueDesPeriodes(["2026-11", "2026-10"], false, nom)).toBe("m10 – m11");
  });
  it("une seule période : son nom", () => {
    expect(etendueDesPeriodes(["2026-10"], false, nom)).toBe("m10");
  });
  it("à cheval sur deux années : l'année est nommée", () => {
    expect(etendueDesPeriodes(["2026-01", "2025-12"], false, nom)).toBe("m2025-12 – m2026-01");
  });
  it("aucune pièce : rien", () => {
    expect(etendueDesPeriodes([], false, nom)).toBe("");
  });
});

describe("le second niveau du crayon, au plus précis", () => {
  const precis = [
    {
      code: "ticket_caisse",
      dossier: "tickets_recus",
      dossierSiVente: null,
      proposeALaCapture: true,
    },
    {
      code: "justificatif_paiement",
      dossier: "tickets_recus",
      dossierSiVente: null,
      proposeEnCorrection: true,
    },
    {
      code: "recu_de_paiement",
      dossier: "tickets_recus",
      dossierSiVente: null,
      proposeEnCorrection: true,
    },
  ];
  const grilles = [
    { grille: "cheque", type: "justificatif_paiement" },
    { grille: "virement", type: "justificatif_paiement" },
    { grille: "recu_quittance", type: "recu_de_paiement" },
  ];
  it("un type que plusieurs grilles lisent s'ouvre sur elles ; un type d'une grille reste lui-même", () => {
    const choix = choixPrecisDuDossier(tickets, precis, grilles).map(
      (c) => c.grille ?? c.type.code,
    );
    expect(choix).toEqual(["ticket_caisse", "cheque", "virement", "recu_de_paiement"]);
  });
  it("chaque grille part avec le type qui la range", () => {
    const cheque = choixPrecisDuDossier(tickets, precis, grilles).find(
      (c) => c.grille === "cheque",
    );
    expect(cheque?.type.code).toBe("justificatif_paiement");
  });
});

describe("typesDeDepot", () => {
  it("les types sans écriture des dossiers qui reçoivent les dépôts", () => {
    const dossiers = [
      {
        code: "achats",
        libelle: "Achats",
        teinte: "a",
        periode: "mois" as const,
        typeParDefaut: "f",
      },
      {
        code: "fiscal_social",
        libelle: "Fiscal et social",
        teinte: "b",
        periode: "annee" as const,
        typeParDefaut: "d",
        recoitLesDepots: true,
      },
    ];
    const types = [
      { code: "facture_achat", dossier: "achats", porteEcriture: true },
      { code: "contrat", dossier: "achats", porteEcriture: false },
      { code: "declaration_tva", dossier: "fiscal_social", porteEcriture: false },
      { code: "quittance", dossier: "fiscal_social", porteEcriture: true },
    ];
    expect(typesDeDepot(dossiers, types).map((t) => t.code)).toEqual(["declaration_tva"]);
  });
});

describe("une chemise saisit ses types", () => {
  const dossier = (code: string, gesteComptable: Dossier["gesteComptable"]): Dossier => ({
    code,
    libelle: code,
    teinte: "",
    periode: "mois",
    typeParDefaut: `autre_${code}`,
    gesteComptable: gesteComptable ?? null,
  });
  const gouvernance = dossier("gouvernance", "ecriture_libre");
  const banque = dossier("banque", "rapprochement");
  const type = (code: string, dossier: string, famille: string, issue: string) => ({
    code,
    dossier,
    famille,
    issue,
  });
  const types = [
    type("facture_achat", "achats", "comptable", "proposee"),
    type("pv", "gouvernance", "juridique", "libre"),
    type("extrait", "gouvernance", "juridique", "jamais"),
    type("autre_gouvernance", "gouvernance", "juridique", "libre"),
    type("releve_libre", "banque", "juridique", "libre"),
    { ...type("note", "gouvernance", "comptable", "libre"), etabliParMalica: true },
  ];

  it("ceux d'un dossier à écriture libre, jamais un type sans écriture ni la note", () => {
    expect(typesASaisir([gouvernance, banque], types).map((t) => t.code)).toEqual([
      "facture_achat",
      "pv",
      "autre_gouvernance",
    ]);
  });

  it("propose les types précis ; le type par défaut seulement s'il est seul", () => {
    const aSaisir = typesASaisir([gouvernance, banque], types);
    expect(typesDeLaChemise(gouvernance, aSaisir).map((t) => t.code)).toEqual(["pv"]);
    const seul = aSaisir.filter((t) => t.code !== "pv");
    expect(typesDeLaChemise(gouvernance, seul).map((t) => t.code)).toEqual(["autre_gouvernance"]);
  });
});

describe("tuileDuDossier", () => {
  it("compte tout le dossier et nomme son étendue", () => {
    const tuile = tuileDuDossier(
      "mois",
      [
        { mois: "2026-10", n: 3, faites: 1 },
        { mois: "2026-12", n: 1, faites: 1 },
      ],
      "2026-12",
      "fr",
      true,
    );
    expect(tuile).toEqual({ total: 4, faites: 2, part: 50, etiquette: "oct. – déc." });
  });

  it("vide, elle nomme la période en cours", () => {
    expect(tuileDuDossier("annee", [], "2026-12", "fr")).toEqual({
      total: 0,
      faites: 0,
      part: 0,
      etiquette: "2026",
    });
  });

  it("des comptes sans statut ne prétendent aucun avancement", () => {
    const tuile = tuileDuDossier(
      "annee",
      [{ mois: "2025-03", n: 9, faites: null }],
      "2026-12",
      "fr",
    );
    expect(tuile).toEqual({ total: 9, faites: null, part: null, etiquette: "2025" });
  });
});
