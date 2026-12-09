/**
 * L'aiguillage de l'écran d'une pièce : une pièce dont la vue porte un écran de famille
 * (`ref.grille_ecran`) a son écran ; une facture (aucun écran) garde l'écran commun, tel quel.
 * La carte fiscale dont le matricule diffère de la fiche propose « Corriger la fiche » ; les
 * données personnelles d'une CNSS arrivent masquées. Noms et numéros fictifs.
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
});
