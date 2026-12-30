/**
 * Les soldes et les lignes d'un relevé, les résolutions et les voix d'un procès-verbal se VOIENT
 * (OCR-26, OCR-27, recette du 27 novembre 2026).
 *
 * Le moteur inscrit ce qu'il a lu champ par champ ; l'écran « Vérifier la lecture » n'en montrait
 * que l'en-tête. La vue regroupe ces champs par RÔLE (`ref.grille_vue`) et dit si le relevé se
 * ferme — ancien solde + crédits − débits = nouveau solde, totaux imprimés = sommes des lignes —
 * ou, sinon, ce qui ne se ferme pas et la ligne en cause. Aucun verdict : une arithmétique.
 *
 * Montants en unités mineures (3 décimales), noms et chiffres fictifs.
 */
import { describe, expect, it } from "vitest";

import {
  construireLaVue,
  masquer,
  type ChampLuPourLaVue,
  type EcranDeLaFamille,
  type RoleDeVue,
} from "../vue-de-la-lecture.ts";

const montant = (m: string) => {
  const n = BigInt(m);
  const abs = n < 0n ? -n : n;
  const s = abs.toString().padStart(4, "0");
  return `${n < 0n ? "-" : ""}${s.slice(0, -3)}.${s.slice(-3)}`;
};

let ordre = 0;
const r = (
  section: RoleDeVue["section"],
  groupe: string | null,
  role: string,
  champ: string,
  type = "montant",
  sensChamp: string | null = null,
): RoleDeVue => ({ section, groupe, role, champ, sensChamp, ordre: ++ordre, type });

const ROLES_RELEVE: RoleDeVue[] = [
  r("resume", "soldes", "solde_initial", "solde_initial", "montant", "solde_initial_sens"),
  r("resume", "soldes", "total_credits", "total_credits"),
  r("resume", "soldes", "total_debits", "total_debits"),
  r("resume", "soldes", "solde_final", "solde_final", "montant", "solde_final_sens"),
  r("rangee", null, "date", "ligne_date_operation", "date"),
  r("rangee", null, "libelle", "ligne_libelle", "texte"),
  r("rangee", null, "debit", "ligne_debit"),
  r("rangee", null, "credit", "ligne_credit"),
  r("rangee", null, "solde", "ligne_solde_apres"),
  r("rangee", null, "facture", "ligne_lien_piece", "identifiant"),
];

const champ = (
  c: string,
  valeur: string | null,
  rang: number | null = null,
  statut: ChampLuPourLaVue["statut"] = "prouve",
): ChampLuPourLaVue => ({ champ: c, rang, valeur, statut });

/** Un relevé fictif qui se ferme : 1 000,000 + 300,000 − 100,000 = 1 200,000 (créditeur). */
function releveQuiSeFerme(): ChampLuPourLaVue[] {
  return [
    champ("solde_initial", "1000000"),
    champ("solde_initial_sens", "C", null, "conforme"),
    champ("total_credits", "300000"),
    champ("total_debits", "100000"),
    champ("solde_final", "1200000"),
    champ("solde_final_sens", "C", null, "conforme"),
    champ("ligne_date_operation", "2026-04-02", 1),
    champ("ligne_libelle", "VIR CLIENT", 1),
    champ("ligne_credit", "300000", 1),
    champ("ligne_solde_apres", "1300000", 1),
    champ("ligne_date_operation", "2026-04-09", 2),
    champ("ligne_libelle", "REGLEMENT FOURNISSEUR", 2),
    champ("ligne_debit", "100000", 2),
    champ("ligne_solde_apres", "1200000", 2),
    champ("ligne_lien_piece", "0711", 2),
  ];
}

const vue = (lus: ChampLuPourLaVue[], roles = ROLES_RELEVE, grille = "releve_bancaire") =>
  construireLaVue(grille, roles, lus, { montant });

describe("les frais d'un relevé, additionnés depuis ses lignes", () => {
  const roles: RoleDeVue[] = [
    ...ROLES_RELEVE,
    { ...r("resume", "frais", "lignes_commissions", "ligne_debit"), grandeurs: ["commission"] },
    { ...r("resume", "frais", "lignes_tva", "ligne_debit"), grandeurs: ["tva"] },
    { ...r("resume", "frais", "lignes_total", "ligne_debit"), grandeurs: ["commission", "tva"] },
  ];
  const libelles = [
    { motif: "^TVA\\b", grandeur: "tva" },
    { motif: "^COMMISSIONS?\\b", grandeur: "commission" },
  ];
  const ligne = (rang: number, libelle: string, sens: "debit" | "credit", v: string) => [
    champ("ligne_libelle", libelle, rang),
    champ(`ligne_${sens}`, v, rang, rang === 2 ? "conforme" : "prouve"),
  ];
  const frais = (lus: ChampLuPourLaVue[]) =>
    construireLaVue("releve_bancaire", roles, lus, { montant }, null, libelles).groupes.find(
      (g) => g.code === "frais",
    )?.valeurs;

  it("somme les sorties par grandeur, compte ses lignes et ne se dit pas plus sûre qu'elles", () => {
    const vues = frais([
      ...ligne(1, "Commission de tenue", "debit", "12000"),
      ...ligne(2, "COMMISSIONS VIR", "debit", "8000"),
      ...ligne(3, "TVA SUR COMMISSION", "debit", "2280"),
      ...ligne(4, "COMMISSION REMBOURSEE", "credit", "5000"),
      ...ligne(5, "VIR CLIENT", "credit", "300000"),
    ]);
    expect(vues?.map((x) => [x.role, x.valeur, x.lignes, x.statut])).toEqual([
      ["lignes_commissions", "20.000", 2, "conforme"],
      ["lignes_tva", "2.280", 1, "prouve"],
      ["lignes_total", "22.280", 3, "conforme"],
    ]);
    // Une somme se corrige sur ses lignes.
    expect(vues?.every((x) => !("champ" in x))).toBe(true);
  });

  it("une TVA sans commission le même jour ne gonfle pas les frais", () => {
    const seule = { motif: "^TVA\\b", grandeur: "tva", avecUnFraisDuJour: true };
    const du = (jour: string, rang: number, libelle: string, v: string) => [
      champ("ligne_date_operation", jour, rang),
      ...ligne(rang, libelle, "debit", v),
    ];
    const vues = construireLaVue(
      "releve_bancaire",
      roles,
      [
        ...du("2026-04-02", 1, "COMMISSION DE TENUE", "5000"),
        ...du("2026-04-02", 3, "TVA", "950"),
        ...du("2026-04-02", 4, "TVA", "12450000"),
        ...du("2026-04-28", 5, "TVA", "950"),
      ],
      { montant },
      null,
      [seule, libelles[1]!],
    ).groupes.find((g) => g.code === "frais")?.valeurs;
    expect(vues?.map((x) => [x.role, x.valeur, x.lignes])).toEqual([
      ["lignes_commissions", "5.000", 1],
      ["lignes_tva", "0.950", 1],
      ["lignes_total", "5.950", 2],
    ]);
  });

  it("une commission au montant non lu rend la somme à vérifier : elle ne se dit pas prouvée", () => {
    const vues = frais([
      ...ligne(1, "COMMISSION DE TENUE", "debit", "5000"),
      champ("ligne_libelle", "COMMISSION VIREMENT", 3),
      champ("ligne_debit", null, 3, "signale"),
    ]);
    const somme = vues?.find((x) => x.role === "lignes_commissions");
    expect(somme?.valeur).toBe("5.000");
    expect(somme?.statut).toBe("signale");
    expect([somme?.lignes, somme?.manquantes]).toEqual([1, 1]);
  });

  it("quand aucun montant de frais n'est lu, les frais restent à lire", () => {
    const vues = frais([
      champ("ligne_libelle", "COMMISSION VIREMENT", 3),
      champ("ligne_debit", null, 3, "signale"),
    ]);
    expect(vues?.map((x) => [x.role, x.valeur, x.manquantes, x.statut])).toEqual([
      ["lignes_commissions", null, 1, "signale"],
      ["lignes_total", null, 1, "signale"],
    ]);
  });

  it("sans aucun frais, ne montre rien : jamais zéro, jamais « non lu »", () => {
    expect(frais(releveQuiSeFerme())).toBeUndefined();
  });
});

describe("la vue d'un relevé : soldes, lignes, fermeture", () => {
  it("montre les soldes du résumé par rôle, montants en décimal, sens avec le solde", () => {
    const v = vue(releveQuiSeFerme());
    const soldes = v.groupes.find((g) => g.code === "soldes")!;
    expect(soldes.valeurs.map((x) => [x.role, x.valeur])).toEqual([
      ["solde_initial", "1000.000"],
      ["total_credits", "300.000"],
      ["total_debits", "100.000"],
      ["solde_final", "1200.000"],
    ]);
    expect(soldes.valeurs[0]!.sens).toBe("C");
  });

  it("dit le type de chaque valeur : l'écran met en forme un montant, une date, un texte", () => {
    const v = vue(releveQuiSeFerme());
    expect(v.groupes[0]!.valeurs.map((x) => x.type)).toEqual([
      "montant",
      "montant",
      "montant",
      "montant",
    ]);
    expect(v.rangees[0]!.valeurs.map((x) => x.type)).toEqual([
      "date",
      "texte",
      "montant",
      "montant",
      "montant",
      "identifiant",
    ]);
  });

  it("montre chaque ligne dans l'ordre des rangs, avec le numéro de facture quand il est lu", () => {
    const v = vue(releveQuiSeFerme());
    expect(v.colonnes).toEqual(["date", "libelle", "debit", "credit", "solde", "facture"]);
    expect(v.rangees.map((x) => x.rang)).toEqual([1, 2]);
    const l2 = v.rangees[1]!;
    expect(l2.valeurs.map((x) => x.valeur)).toEqual([
      "2026-04-09",
      "REGLEMENT FOURNISSEUR",
      "100.000",
      null,
      "1200.000",
      "0711",
    ]);
  });

  it("un solde dit le champ de son sens, et une ligne à ajouter porte chaque colonne, vide", () => {
    const v = vue([]);
    const soldes = v.groupes.find((g) => g.code === "soldes")!;
    expect(soldes.valeurs.map((x) => x.sensChamp)).toEqual([
      "solde_initial_sens",
      null,
      null,
      "solde_final_sens",
    ]);
    expect(v.rangeeVide?.map((x) => x.role)).toEqual(v.colonnes);
    expect(v.rangeeVide?.every((x) => x.valeur === null && !x.masquee)).toBe(true);
  });

  it("dit la fermeture PROUVÉE quand tout se recoupe", () => {
    expect(vue(releveQuiSeFerme()).fermeture).toEqual({
      statut: "prouvee",
      rang: null,
      motif: null,
    });
  });

  it("un débit corrigé avec un signe reste un débit, et la vue se ferme comme sans signe", () => {
    const signe = releveQuiSeFerme().map((c) =>
      c.champ === "ligne_debit" ? { ...c, valeur: `-${c.valeur}` } : c,
    );
    const v = vue(signe);
    const temoin = vue(releveQuiSeFerme());
    expect(v.calcul).toEqual(temoin.calcul);
    expect(v.fermeture).toEqual(temoin.fermeture);
    expect(v.rangees[1]!.valeurs.find((v) => v.role === "debit")?.valeur).toBe("-100.000");
  });

  it("signale la ligne en cause quand son solde ne se déduit pas du précédent", () => {
    const lus = releveQuiSeFerme().map((c) =>
      c.rang === 2 ? { ...c, statut: "signale" as const } : c,
    );
    const v = vue(lus);
    expect(v.fermeture).toMatchObject({ statut: "signalee", rang: 2, motif: "ligne" });
    expect(v.rangees.map((x) => x.statut)).toEqual(["prouve", "signale"]);
  });

  it("signale des totaux imprimés qui ne sont pas la somme des lignes", () => {
    const lus = releveQuiSeFerme().map((c) =>
      c.champ === "total_debits" ? { ...c, valeur: "150000" } : c,
    );
    expect(vue(lus).fermeture).toMatchObject({ statut: "signalee", rang: null, motif: "totaux" });
  });

  it("un relevé dont les totaux reprennent l'ancien solde ne signale aucun écart", () => {
    // « TOTAUX » : 100,000 au débit ; 1 000,000 d'ancien solde + 300,000 au crédit.
    const lus = releveQuiSeFerme().map((c) =>
      c.champ === "total_credits" ? { ...c, valeur: "1300000" } : c,
    );
    expect(vue(lus).fermeture).toEqual({ statut: "prouvee", rang: null, motif: null });
  });

  it("un ancien solde débiteur se reprend au débit, jamais au crédit", () => {
    // −500,000 + 300,000 − 100,000 = −300,000 (débiteur)
    const lus = (debits: string, credits: string) =>
      releveQuiSeFerme().map((c) => {
        if (c.champ === "solde_initial") return { ...c, valeur: "500000" };
        if (c.champ === "solde_initial_sens") return { ...c, valeur: "D" };
        if (c.champ === "solde_final") return { ...c, valeur: "300000" };
        if (c.champ === "solde_final_sens") return { ...c, valeur: "D" };
        if (c.champ === "total_debits") return { ...c, valeur: debits };
        if (c.champ === "total_credits") return { ...c, valeur: credits };
        return c;
      });
    expect(vue(lus("600000", "300000")).fermeture?.statut).toBe("prouvee");
    expect(vue(lus("100000", "800000")).fermeture).toMatchObject({ motif: "totaux" });
  });

  it("signale des totaux qui mêlent les deux lectures", () => {
    // Le crédit reprend l'ancien solde, le débit n'est la somme de rien.
    const lus = releveQuiSeFerme().map((c) => {
      if (c.champ === "total_credits") return { ...c, valeur: "1300000" };
      if (c.champ === "total_debits") return { ...c, valeur: "1100000" };
      return c;
    });
    expect(vue(lus).fermeture).toMatchObject({ statut: "signalee", motif: "totaux" });
  });

  it("signale un nouveau solde que les lignes ne donnent pas, avec l'attendu et le calculé", () => {
    const lus = releveQuiSeFerme().map((c) =>
      c.champ === "solde_final" ? { ...c, valeur: "1250000" } : c,
    );
    expect(vue(lus).fermeture).toEqual({
      statut: "signalee",
      rang: null,
      motif: "solde",
      attendu: "1250.000",
      calcule: "1200.000",
    });
  });

  it("lit un ancien solde débiteur comme un nombre négatif", () => {
    // −500,000 + 300,000 − 100,000 = −300,000 (débiteur)
    const lus = releveQuiSeFerme().map((c) => {
      if (c.champ === "solde_initial") return { ...c, valeur: "500000" };
      if (c.champ === "solde_initial_sens") return { ...c, valeur: "D" };
      if (c.champ === "solde_final") return { ...c, valeur: "300000" };
      if (c.champ === "solde_final_sens") return { ...c, valeur: "D" };
      return c;
    });
    expect(vue(lus).fermeture?.statut).toBe("prouvee");
  });

  it("ne dit pas « prouvée » sans l'ancien solde : la fermeture n'est pas établie", () => {
    const lus = releveQuiSeFerme().filter((c) => c.champ !== "solde_initial");
    expect(vue(lus).fermeture).toEqual({ statut: "non_prouvee", rang: null, motif: null });
  });

  it("une valeur non lue reste nulle : jamais zéro, jamais le silence", () => {
    const lus = releveQuiSeFerme().filter((c) => c.champ !== "total_debits");
    const v = vue(lus);
    const d = v.groupes[0]!.valeurs.find((x) => x.role === "total_debits")!;
    expect(d.valeur).toBeNull();
    expect(d.statut).toBeNull();
  });

  it("ignore une rangée où rien n'a été lu et n'invente aucune fermeture sans ligne", () => {
    const v = vue([champ("solde_final", "1200000")]);
    expect(v.rangees).toEqual([]);
    expect(v.fermeture).toBeNull();
  });
});

const ROLES_PV: RoleDeVue[] = [
  r("resume", "quorum", "quorum_taux", "quorum_taux", "taux"),
  r("resume", "quorum", "titres_presents", "titres_presents_representes", "nombre"),
  r("resume", "affectation", "dividendes", "dividendes_total"),
  r("rangee", null, "numero", "resolution_numero", "nombre"),
  r("rangee", null, "objet", "resolution_objet", "liste"),
  r("rangee", null, "resultat", "resultat", "liste"),
  r("rangee", null, "pour", "votes_pour", "nombre"),
  r("rangee", null, "contre", "votes_contre", "nombre"),
  r("rangee", null, "abstentions", "abstentions", "nombre"),
];

describe("la vue d'un procès-verbal : résolutions, voix, affectation", () => {
  const resolution = (
    n: number,
    pour: string,
    contre: string,
    statut: ChampLuPourLaVue["statut"],
  ) => [
    champ("resolution_numero", String(n), n, "conforme"),
    champ("resolution_objet", "approbation des comptes", n, "conforme"),
    champ("resultat", "adoptée", n, "conforme"),
    champ("votes_pour", pour, n, statut),
    champ("votes_contre", contre, n, statut),
    champ("abstentions", "0", n, statut),
  ];

  it("montre chaque résolution avec ses voix, et l'affectation lue, sans verdict", () => {
    const v = vue(
      [
        champ("quorum_taux", "100"),
        champ("titres_presents_representes", "2000", null, "conforme"),
        champ("dividendes_total", "14000000", null, "conforme"),
        ...resolution(1, "2000", "0", "prouve"),
        ...resolution(2, "1500", "500", "prouve"),
      ],
      ROLES_PV,
      "pv_ago",
    );
    expect(v.groupes.map((g) => g.code)).toEqual(["quorum", "affectation"]);
    expect(v.groupes[1]!.valeurs[0]).toMatchObject({ role: "dividendes", valeur: "14000.000" });
    expect(v.rangees.map((x) => x.valeurs.map((y) => y.valeur))).toEqual([
      ["1", "approbation des comptes", "adoptée", "2000", "0", "0"],
      ["2", "approbation des comptes", "adoptée", "1500", "500", "0"],
    ]);
    expect(v.fermeture).toEqual({ statut: "prouvee", rang: null, motif: null });
  });

  it("signale la résolution dont les voix ne se recoupent pas sur les titres", () => {
    const v = vue(
      [...resolution(1, "2000", "0", "prouve"), ...resolution(2, "1500", "600", "signale")],
      ROLES_PV,
      "pv_ago",
    );
    expect(v.fermeture).toMatchObject({ statut: "signalee", rang: 2, motif: "ligne" });
  });

  it("des voix lues derrière leur phrase, sans preuve, ne sont pas dites prouvées", () => {
    const v = vue(resolution(1, "2000", "0", "conforme"), ROLES_PV, "pv_ago");
    expect(v.fermeture).toEqual({ statut: "non_prouvee", rang: null, motif: null });
    expect(v.rangees[0]!.statut).toBe("lu");
  });
});

describe("une valeur masquée ne quitte jamais le serveur en clair (écran de famille, 8 décembre 2026)", () => {
  it("garde les derniers signes visibles, et masque tout ce qui est trop court", () => {
    expect(masquer("99418273-06", 3)).toBe("••• 306");
    expect(masquer("0001834526710", 4)).toBe("••• 6710");
    expect(masquer("12345678", 0)).toBe("•••");
    expect(masquer("12", 3)).toBe("•••");
  });

  it("masque l'affiliation de l'employeur et la CIN d'une ligne, garde la masse salariale en clair", () => {
    const roles: RoleDeVue[] = [
      {
        ...r("resume", "sous_titre", "affiliation", "employeur_numero_cnss", "identifiant"),
        masque: 3,
      },
      r("resume", "masse", "masse_salariale", "masse_salariale_declaree"),
      { ...r("rangee", null, "cin", "ligne_cin", "identifiant"), masque: 0 },
      r("rangee", null, "salaire_trimestre", "ligne_salaire_trimestre"),
    ];
    const citation = { page: 1, bbox: { x0: 0.1, y0: 0.2, x1: 0.3, y1: 0.25 } };
    const ecran: EcranDeLaFamille = {
      famille: "social",
      groupeCle: "masse",
      controle: "moteur",
      onglets: ["lecture", "rangees", "piece", "suivi"],
      echeancePosee: true,
    };
    const v = construireLaVue(
      "declaration_cnss_trimestrielle",
      roles,
      [
        { ...champ("employeur_numero_cnss", "99418273-06", null, "conforme"), citation },
        champ("masse_salariale_declaree", "12450000", null, "conforme"),
        champ("ligne_cin", "08123456", 1, "conforme"),
        champ("ligne_salaire_trimestre", "3112500", 1, "conforme"),
      ],
      { montant },
      ecran,
    );
    const affiliation = v.groupes[0]!.valeurs[0]!;
    expect(affiliation).toMatchObject({ valeur: "••• 306", masquee: true, citation });
    expect(v.groupes[1]!.valeurs[0]).toMatchObject({ valeur: "12450.000", masquee: false });
    expect(v.rangees[0]!.valeurs.map((x) => x.valeur)).toEqual(["•••", "3112.500"]);
    expect(JSON.stringify(v)).not.toContain("08123456");
    expect(JSON.stringify(v)).not.toContain("99418273");
    expect(v.ecran).toEqual(ecran);
  });

  it("une valeur non lue n'a ni masque ni citation", () => {
    const roles: RoleDeVue[] = [
      { ...r("resume", "titre", "compte", "compte_numero", "identifiant"), masque: 4 },
    ];
    const v = construireLaVue("releve_bancaire", roles, [], { montant });
    expect(v.groupes[0]!.valeurs[0]).toMatchObject({
      valeur: null,
      masquee: false,
      citation: null,
    });
    expect(v.ecran).toBeNull();
  });
});
