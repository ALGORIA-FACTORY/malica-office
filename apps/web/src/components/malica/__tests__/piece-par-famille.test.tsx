/**
 * L'aiguillage de l'écran d'une pièce : une pièce dont la vue porte un écran de famille
 * (`ref.grille_ecran`) a son écran ; une facture (aucun écran) garde l'écran commun, tel quel.
 * La carte fiscale dont le matricule diffère de la fiche propose « Corriger la fiche » ; les
 * données personnelles d'une CNSS arrivent masquées. Des statuts se lisent sans un mot de facture ;
 * une pièce lue sans grille dit qu'elle n'est pas reconnue et propose de choisir son type. Noms et
 * numéros fictifs.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { ValeurDeLaVue, VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";

const etat = vi.hoisted(() => ({
  vue: null as unknown,
  matricule: "0000001A/A/M/000",
  /** Une forme de lecture d'essai, au gabarit de celle que le pack porte. */
  format: {
    noyau: 7,
    groupes: ["lettre", "lettre", 3],
    separateur: "/",
    etiquettes: [],
    controle: {
      poids: [7, 6, 5, 4, 3, 2, 1],
      modulo: 23,
      alphabet: "ABCDEFGHJKLMNPQRSTVWXYZ",
      effet: "avertit",
    },
  },
}));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (o: { queryKey: unknown[] }) =>
    o.queryKey[0] === "vue-de-la-lecture"
      ? { isPending: false, data: etat.vue }
      : o.queryKey[0] === "format-du-matricule"
        ? { isPending: false, data: etat.format }
        : {
            isPending: false,
            data: {
              piece: {
                id: "p1",
                vis: "personnel",
                status: "lue",
                documentKind: "document_fiscal_social",
              },
              suivi: null,
              circuit: null,
              lectureRefusee: null,
            },
          },
  useMutation: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "pme",
    jurisdiction: "TN",
    currency: "TND",
    matricule: etat.matricule,
  }),
}));
vi.mock("@/hooks/use-dossiers", () => ({
  useDossiers: () => ({ types: [], parCode: () => ({ libelle: "Fiscal et social" }) }),
}));
vi.mock("@/hooks/use-mon-cabinet", () => ({ useMonCabinet: () => ({ data: null }) }));
vi.mock("@/hooks/use-revenir", () => ({ useRevenir: () => vi.fn() }));
vi.mock("@/hooks/use-gestes-du-circuit", () => ({
  useEnvoyer: () => null,
  useGarder: () => null,
  useSupprimer: () => null,
  useResteAEnvoyer: () => () => null,
}));
vi.mock("@/components/malica/document-view", () => ({ DocumentView: () => null }));
vi.mock("@/components/malica/office-ui", () => ({ MalicaAvatar: () => null }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (k: string, p?: Record<string, unknown>) => (p ? `${k}${JSON.stringify(p)}` : k),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/styles-pme-famille.css", () => ({}));
vi.mock("@/components/malica/question-du-type", () => ({ QuestionDuType: () => null }));

import { EcranSelonLaFamille } from "../piece-par-famille";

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
  statut: valeur === null ? null : "conforme",
  masquee: false,
  domaine: null,
  citation: null,
  ...extra,
});

const CARTE: VueDeLaLecture = {
  grille: "carte_identification_fiscale",
  groupes: [
    { code: "titre", valeurs: [v("raison_sociale", "texte", "SOCIETE FICTIVE SARL")] },
    { code: "matricule", valeurs: [v("matricule_fiscal", "identifiant", "0000002B/A/M/000")] },
    { code: "titulaire", valeurs: [v("forme_juridique", "texte", null)] },
  ],
  colonnes: [],
  rangees: [],
  fermeture: null,
  ecran: {
    famille: "fiscal",
    groupeCle: "matricule",
    controle: "matricule",
    onglets: ["lecture", "piece", "suivi"],
    echeancePosee: false,
  },
};

const rendre = () =>
  renderToStaticMarkup(
    createElement(EcranSelonLaFamille, {
      pieceId: "p1",
      commun: createElement("p", { id: "commun" }, "écran commun"),
    }),
  );

describe("l'écran d'une pièce selon sa famille", () => {
  it("une facture (aucun écran de famille) garde l'écran commun", () => {
    etat.vue = { ...CARTE, grille: "facture", ecran: null };
    expect(rendre()).toContain('id="commun"');
  });

  it("une vue illisible (aucune vue) garde aussi l'écran commun", () => {
    etat.vue = null;
    expect(rendre()).toContain('id="commun"');
  });

  it("la carte fiscale : sa famille, son matricule, et « Corriger la fiche » s'il diffère", () => {
    etat.vue = CARTE;
    const html = rendre();
    expect(html).not.toContain('id="commun"');
    expect(html).toContain("pme.famille.titre.carte_identification_fiscale");
    expect(html).toContain("0000002B/A/M/000");
    expect(html).toContain("pme.famille.controle.different");
    expect(html).toContain("pme.famille.matricule.corriger");
  });

  it("la carte conforme ne propose aucune correction", () => {
    etat.vue = CARTE;
    etat.matricule = "0000002B/A/M/000";
    const html = rendre();
    expect(html).toContain("pme.famille.controle.conforme");
    expect(html).not.toContain("pme.famille.matricule.corriger");
    etat.matricule = "0000001A/A/M/000";
  });

  /** Ce que l'écran d'une facture dit, et qu'aucune pièce hors facture ne doit dire. */
  const MOTS_DE_FACTURE = ["pme.extract.ttc", "pme.extract.base", "pme.extract.vat", "TTC", "TVA"];

  it("des statuts : la tête, la société en information clé, aucun montant, chaque champ lu ou « je n'ai pas lu », aucun mot de facture", () => {
    etat.vue = {
      grille: "statuts",
      groupes: [
        { code: "titre", valeurs: [v("denomination", "texte", "SOCIETE FICTIVE SARL")] },
        { code: "sous_titre", valeurs: [v("acte_du", "date", "2024-03-15")] },
        {
          code: "societe",
          valeurs: [v("siege", "adresse", "1 rue Fictive, Tunis"), v("gerants", "texte", null)],
        },
      ],
      colonnes: [],
      rangees: [],
      fermeture: null,
      ecran: {
        famille: "juridique",
        groupeCle: "societe",
        controle: "moteur",
        onglets: ["lecture", "piece", "suivi"],
        echeancePosee: false,
      },
    } satisfies VueDeLaLecture;
    const html = rendre();
    expect(html).not.toContain('id="commun"');
    expect(html).toContain("pme.famille.juridique");
    expect(html).toContain("SOCIETE FICTIVE SARL");
    expect(html).toContain("1 rue Fictive, Tunis");
    expect(html).toContain("pme.capture.lu.nonLu");
    expect(html).toContain("pme.famille.controle.lu");
    expect(html).not.toContain("pme.famille.echeance");
    expect(html).not.toContain('data-type="montant"');
    for (const mot of MOTS_DE_FACTURE) expect(html).not.toContain(mot);
  });

  it("un reçu : le montant lu sans preuve du moteur ne s'affiche pas, il est « à vérifier sur la pièce »", () => {
    etat.vue = {
      grille: "recu_quittance",
      groupes: [
        { code: "titre", valeurs: [v("creancier", "texte", "BAILLEUR FICTIF")] },
        {
          code: "montant",
          valeurs: [
            v("montant_recu", "montant", "1234.500", { statut: "deduit" }),
            v("mode_reglement", "texte", "virement"),
          ],
        },
      ],
      colonnes: [],
      rangees: [],
      fermeture: null,
      ecran: {
        famille: "reglement",
        groupeCle: "montant",
        controle: "moteur",
        onglets: ["lecture", "piece", "suivi"],
        echeancePosee: false,
      },
    } satisfies VueDeLaLecture;
    const html = rendre();
    expect(html).toContain("pme.famille.montantSurLaPiece");
    expect(html).not.toContain("1234");
    expect(html).not.toContain("234,5");
  });

  it("un reçu : le montant prouvé par le moteur s'affiche", () => {
    etat.vue = {
      grille: "recu_quittance",
      groupes: [
        {
          code: "montant",
          valeurs: [v("montant_recu", "montant", "1234.500", { statut: "prouve" })],
        },
      ],
      colonnes: [],
      rangees: [],
      fermeture: null,
      ecran: {
        famille: "reglement",
        groupeCle: "montant",
        controle: "moteur",
        onglets: ["lecture", "piece", "suivi"],
        echeancePosee: false,
      },
    } satisfies VueDeLaLecture;
    const html = rendre();
    expect(html).not.toContain("pme.famille.montantSurLaPiece");
    expect(html).toMatch(/1[\s\u202f\u00a0.,]?234/u);
  });

  it("lue sans grille : « je n'ai pas reconnu ce document », le choix du type, rien d'affirmé", () => {
    etat.vue = {
      grille: "sans_grille",
      groupes: [],
      colonnes: [],
      rangees: [],
      fermeture: null,
      ecran: {
        famille: "non_reconnu",
        groupeCle: null,
        controle: "type",
        onglets: ["piece", "suivi"],
        echeancePosee: false,
      },
    } satisfies VueDeLaLecture;
    const html = rendre();
    expect(html).not.toContain('id="commun"');
    expect(html).toContain("pme.famille.nonReconnu.titre");
    expect(html).toContain("pme.famille.etat.nonReconnue");
    expect(html).toContain("pme.famille.nonReconnu.choisir");
    expect(html).not.toContain("pme.famille.etat.lue");
    expect(html).not.toContain("pme.famille.ranger");
    for (const mot of MOTS_DE_FACTURE) expect(html).not.toContain(mot);
  });
});
