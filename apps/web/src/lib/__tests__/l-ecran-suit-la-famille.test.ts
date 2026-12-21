/**
 * L'écran d'une pièce suit sa famille (carte fiscale, déclaration CNSS, PV d'AGO, relevé) : les
 * onglets viennent de la base, l'information clé et son contrôle restent ceux du moteur, rien de
 * non lu ne se dit « lu ». Textes du dictionnaire français, interpolés. Noms et montants fictifs.
 */
import { describe, expect, it } from "vitest";

import { fr } from "@malica/socle/messages-fr";
import type { ValeurDeLaVue, VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";

import {
  controleDeLaFamille,
  ecranSobre,
  etatDeLaTete,
  groupesDeLaLecture,
  ligneDeRangee,
  ongletsDeLaFamille,
  rendreLaValeur,
  teteDeLaFamille,
  type MiseEnForme,
} from "@/lib/ecran-de-la-famille";

const t = ((k: string, p?: Record<string, string | number>) =>
  ((fr as Record<string, string>)[k] ?? k).replace(/\{(\w+)\}/g, (_, c) =>
    String(p?.[c] ?? ""),
  )) as MiseEnForme["t"];
const M: MiseEnForme = {
  t,
  locale: "fr",
  devise: "TND",
  jour: (iso) => iso?.split("-").reverse().join("/") ?? null,
};

const v = (
  role: string,
  type: string,
  valeur: string | null,
  extra: Partial<ValeurDeLaVue> = {},
): ValeurDeLaVue => ({
  role,
  type,
  valeur,
  sens: null,
  sensLibelle: null,
  libelle: null,
  statut: valeur === null ? null : "conforme",
  masquee: false,
  domaine: null,
  citation: null,
  ...extra,
});

const CNSS: VueDeLaLecture = {
  grille: "declaration_cnss_trimestrielle",
  groupes: [
    { code: "titre", valeurs: [v("trimestre", "texte", null)] },
    {
      code: "sous_titre",
      valeurs: [v("affiliation", "identifiant", "••• 306", { masquee: true })],
    },
    {
      code: "masse",
      valeurs: [v("masse_salariale", "montant", null), v("nombre_salaries", "nombre", null)],
    },
    { code: "declaration", valeurs: [v("nature", "liste", null)] },
  ],
  colonnes: ["numero", "cin"],
  rangees: [],
  fermeture: null,
  ecran: {
    famille: "social",
    groupeCle: "masse",
    controle: "moteur",
    onglets: ["lecture", "rangees", "piece", "suivi"],
    echeancePosee: true,
  },
};

const RELEVE: VueDeLaLecture = {
  grille: "releve_bancaire",
  groupes: [
    { code: "soldes", valeurs: [v("solde_initial", "montant", "1000.000", { statut: "prouve" })] },
    { code: "frais", valeurs: [v("commissions", "montant", "12.500")] },
  ],
  colonnes: ["libelle", "debit", "credit", "facture"],
  rangees: [
    {
      rang: 1,
      statut: "lu",
      valeurs: [
        v("libelle", "texte", "VIR RECU SOCIETE FICTIVE"),
        v("debit", "montant", null),
        v("credit", "montant", "75.000"),
        v("facture", "identifiant", "F-0001"),
      ],
    },
  ],
  fermeture: { statut: "prouvee", rang: null, motif: null },
  ecran: {
    famille: "banque",
    groupeCle: "soldes",
    controle: "fermeture",
    onglets: ["rangees", "frais", "piece", "suivi"],
    echeancePosee: false,
  },
};

describe("l'écran d'une pièce suit sa famille", () => {
  it("les onglets sont ceux de la base, un groupe devient un onglet nommé par son groupe", () => {
    expect(ongletsDeLaFamille(RELEVE).map((o) => [o.code, t(o.libelle)])).toEqual([
      ["rangees", "Mouvements"],
      ["frais", t("pme.vue.groupe.frais")],
      ["piece", "Pièce"],
      ["suivi", "Suivi"],
    ]);
    expect(ongletsDeLaFamille({ ...RELEVE, ecran: null })).toEqual([]);
  });

  it("l'onglet Lecture ne répète ni la tête, ni l'information clé, ni un groupe qui a son onglet", () => {
    expect(groupesDeLaLecture(CNSS).map((g) => g.code)).toEqual(["declaration"]);
    expect(groupesDeLaLecture(RELEVE)).toEqual([]);
  });

  it("une CNSS dont la masse salariale n'est pas lue se dit « lue en partie », jamais « lue »", () => {
    expect(etatDeLaTete(CNSS).cle).toBe("pme.famille.etat.partielle");
    expect(controleDeLaFamille(CNSS, M, { etat: null, inscrit: null })).toBeNull();
  });

  it("la tête ne dit que ce qui est lu, et la valeur masquée reste masquée", () => {
    const tete = teteDeLaFamille(CNSS, M);
    expect(tete.titre).toBeNull();
    expect(tete.sous).toContain("••• 306");
  });

  it("le relevé : la fermeture du moteur en vert, les mouvements à rapprocher en azur", () => {
    expect(controleDeLaFamille(RELEVE, M, { etat: null, inscrit: null })).toEqual({
      ton: "ok",
      texte: t("pme.vue.fermeture.prouvee.releve_bancaire"),
    });
    expect(etatDeLaTete(RELEVE)).toEqual({
      ton: "az",
      cle: "pme.famille.etat.aRapprocher",
      count: 1,
    });
    const l = ligneDeRangee(RELEVE, RELEVE.rangees[0]!, M);
    expect(l.titre).toBe("VIR RECU SOCIETE FICTIVE");
    expect(l.montant?.startsWith("+ ")).toBe(true);
    expect(l.facture).toBe("F-0001");
  });

  it("une valeur se rend sans rien inventer : nulle reste nulle, un code inconnu se dit tel quel", () => {
    expect(rendreLaValeur(v("nature", "liste", null), M)).toBeNull();
    expect(
      rendreLaValeur(v("regime", "liste", "inconnu_ici", { domaine: "regime_imposition" }), M),
    ).toBe("inconnu_ici");
    expect(rendreLaValeur(v("quitus", "booleen", "true"), M)).toBe(t("pme.famille.oui"));
    expect(rendreLaValeur(v("quorum", "taux", "100"), M)).toBe("100 %");
  });

  it("le matricule : conforme en vert, différent en ambre avec celui de la fiche", () => {
    const CARTE: VueDeLaLecture = {
      ...CNSS,
      grille: "carte_identification_fiscale",
      ecran: { ...CNSS.ecran!, famille: "fiscal", groupeCle: "matricule", controle: "matricule" },
    };
    expect(
      controleDeLaFamille(CARTE, M, {
        etat: { statut: "conforme" } as never,
        inscrit: "0000000A/A/M/000",
      })?.ton,
    ).toBe("ok");
    const diff = controleDeLaFamille(CARTE, M, {
      etat: { statut: "different" } as never,
      inscrit: "0000000A/A/M/000",
    });
    expect(diff?.ton).toBe("am");
    expect(diff?.texte).toContain("0000000A/A/M/000");
  });

  it("un écran est sobre quand la base ne lui donne que la pièce et son suivi", () => {
    const sobre = (onglets: string[]): VueDeLaLecture => ({
      ...CNSS,
      groupes: [],
      ecran: { ...CNSS.ecran!, groupeCle: null, onglets },
    });
    expect(ecranSobre(sobre(["piece", "suivi"]))).toBe(true);
    expect(ecranSobre(sobre(["suivi"]))).toBe(true);
    // Une lecture ou des rangées à relire : l'écran de la famille, tel quel.
    expect(ecranSobre(CNSS)).toBe(false);
    expect(ecranSobre(RELEVE)).toBe(false);
    expect(ecranSobre(sobre(["lecture", "piece", "suivi"]))).toBe(false);
    // Aucun onglet n'est pas un écran.
    expect(ecranSobre(sobre([]))).toBe(false);
    expect(ecranSobre({ ...CNSS, ecran: null })).toBe(false);
  });
});
