// @vitest-environment jsdom
/**
 * L'aiguillage de l'écran d'une pièce : une pièce dont la vue porte un écran de famille
 * (`ref.grille_ecran`) a son écran ; une facture (aucun écran) garde l'écran commun, tel quel.
 * La carte fiscale dont le matricule diffère de la fiche propose « Corriger la fiche » ; les
 * données personnelles d'une CNSS arrivent masquées. Des statuts se lisent sans un mot de facture ;
 * une pièce lue sans grille dit qu'elle n'est pas reconnue et propose de choisir son type. Noms et
 * numéros fictifs.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
    confusions: [{ chiffre: "0", glyphe: "O" }],
  },
  /** Le dossier de la pièce, tel que la base le lit. */
  dossier: null as unknown,
  /** Les droits de la personne (`useMonAcces`) : ce que le Socle lui offre. */
  droits: [] as string[],
  /** Le cabinet engagé, ou `null`. */
  cabinet: null as { name: string; tientLesLivres: boolean } | null,
  /** Ce que la comptabilité a dit en retournant la pièce. */
  retour: null as unknown,
  /** La note de la pièce, telle que la base la rend. */
  note: null as unknown,
  /** Les portes appelées, dans l'ordre (`office().capture.supprimer`, …). */
  appels: [] as string[],
  /** La porte qui refuse, quand l'essai le demande. */
  refusee: null as string | null,
}));

/** Le dossier d'une pièce d'essai : lue, et ses faits du circuit. */
const dossierDe = (piece: Record<string, unknown>, faits: Record<string, unknown> = {}) => ({
  piece: {
    id: "p1",
    vis: "personnel",
    status: "lue",
    documentKind: "document_fiscal_social",
    gardeeLe: null,
    createdAt: "2026-12-01T09:00:00Z",
    ...piece,
  },
  suivi: null,
  circuit: null,
  lectureRefusee: null,
  precisions: {},
  contenu: null,
  ...faits,
});

vi.mock("@tanstack/react-query", () => ({
  useQuery: (o: { queryKey: unknown[] }) => {
    const [k, , sous] = o.queryKey;
    if (k === "vue-de-la-lecture") return { isPending: false, data: etat.vue };
    if (k === "format-du-matricule") return { isPending: false, data: etat.format };
    if (k === "piece" && sous === "retour") return { isPending: false, data: etat.retour };
    if (k === "piece") return { isPending: false, data: etat.dossier };
    if (k === "note-de-la-piece") return { isPending: false, data: etat.note };
    if (k === "demandes-piece") return { isPending: false, data: [] };
    return { isPending: false, data: undefined };
  },
  // La mutation appelle sa porte : le test lit `etat.appels`.
  useMutation: (o: {
    mutationFn?: (v: unknown) => unknown;
    onError?: (e: unknown, v: unknown, contexte: undefined) => unknown;
  }) => ({
    mutate: (v: unknown) =>
      void Promise.resolve(o.mutationFn?.(v)).catch((e: unknown) => o.onError?.(e, v, undefined)),
    isPending: false,
    isSuccess: false,
    isError: false,
    isIdle: true,
    submittedAt: 0,
  }),
  useQueryClient: () => ({
    invalidateQueries: vi.fn(),
    getQueryData: vi.fn(),
    setQueryData: vi.fn(),
  }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "pme",
    jurisdiction: "TN",
    currency: "TND",
    matricule: etat.matricule,
    reprendreLaPhoto: vi.fn(),
  }),
}));
vi.mock("@/hooks/use-dossiers", () => ({
  useDossiers: () => ({
    types: [{ code: "document_fiscal_social", libelle: "Document fiscal ou social" }],
    parCode: () => ({ libelle: "Fiscal et social" }),
    inconnu: { code: "autres", typeParDefaut: "autre_document" },
  }),
}));
vi.mock("@/hooks/use-mon-cabinet", () => ({
  useMonCabinet: () => ({ data: etat.cabinet, isSuccess: true }),
}));
vi.mock("@/hooks/use-mon-acces", () => ({
  useMonAcces: () => ({ data: { droits: etat.droits } }),
  aLeDroit: (a: { droits: string[] } | null | undefined, d: string) =>
    Boolean(a?.droits.includes(d)),
}));
vi.mock("@/hooks/use-destination-de-l-envoi", () => ({
  useDestinationDeLEnvoi: () => ({ quiPour: (x: string) => `qui:${x}` }),
}));
vi.mock("@/hooks/use-decimales", () => ({ useDecimales: () => 3 }));
vi.mock("@/hooks/use-revenir", () => ({ useRevenir: () => vi.fn() }));
vi.mock("@/components/malica/document-view", () => ({ DocumentView: () => null }));
vi.mock("@/components/malica/apercu-de-piece", () => ({ ApercuDePiece: () => null }));
vi.mock("@/components/malica/office-ui", () => ({ MalicaAvatar: () => null }));
vi.mock("@/components/malica/demande-du-siege", () => ({ DemandeDuSiege: () => null }));
vi.mock("@/components/malica/retourner-au-client", () => ({ RetournerAuClient: () => null }));
vi.mock("@/components/malica/DemandeDeSuppression", () => ({
  DemandeDeSuppression: () => createElement("span", null, "demande-de-suppression"),
}));
/** La carte d'un retour du comptable, réduite à ses sorties offertes. */
vi.mock("@/components/malica/retour-du-cabinet", () => ({
  CarteDuRetour: (p: { renvoyer: unknown; garder: unknown; supprimer: unknown }) =>
    createElement(
      "div",
      { "data-carte-du-retour": true },
      [
        p.renvoyer ? "retour:renvoyer" : "",
        p.garder ? "retour:garder" : "",
        p.supprimer ? "retour:supprimer" : "",
      ].join(" "),
    ),
}));
vi.mock("@/verticals/malica-office/composition", () => {
  // Chaque porte appelée s'inscrit : `capture.supprimer`, `collab.envoyer`…
  const porte = (chemin: string): unknown =>
    new Proxy(() => {}, {
      get: (_c, nom) => porte(chemin ? `${chemin}.${String(nom)}` : String(nom)),
      apply: () => {
        etat.appels.push(chemin);
        return etat.refusee === chemin ? Promise.reject(new Error("refus")) : new Promise(() => {});
      },
    });
  return { office: () => porte("") };
});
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
  sensLibelle: null,
  libelle: null,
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
    onglets: ["lecture", "suivi"],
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
  beforeEach(() => {
    etat.dossier = dossierDe({});
    etat.droits = [];
    etat.cabinet = null;
    etat.note = null;
  });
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

  it("la carte : la vignette ouvre la pièce, et l'onglet « Pièce » n'existe plus", () => {
    etat.vue = CARTE;
    const html = rendre();
    expect(html).toContain('class="f-vign"');
    expect(html).toContain("pme.famille.voirLaPiece");
    expect(html).not.toContain('id="onglet-piece"');
    expect(html).toContain('id="onglet-lecture"');
  });

  it("la carte sans matricule lu dit « pas trouvé », avec celui de la fiche", () => {
    etat.vue = {
      ...CARTE,
      groupes: CARTE.groupes.map((g) =>
        g.code === "matricule"
          ? { ...g, valeurs: [v("matricule_fiscal", "identifiant", null)] }
          : g,
      ),
    };
    const html = rendre();
    expect(html).toContain("pme.famille.controle.pasTrouve");
    expect(html).toContain("<bdi>fiche.mf.illisible</bdi>");
  });

  it("le nom et l'adresse de la carte se corrigent au crayon, tant qu'elle n'est pas engagée", () => {
    etat.vue = {
      ...CARTE,
      groupes: [
        {
          code: "titre",
          valeurs: [v("raison_sociale", "texte", "SOC.I.ETE FICTIVE", { champ: "raison_sociale" })],
        },
        CARTE.groupes[1]!,
        {
          code: "titulaire",
          valeurs: [v("adresse", "adresse", "1 RUE FICTIVE", { champ: "adresse" })],
        },
      ],
    };
    const crayons = (html: string) => html.split('class="f-crayon"').length - 1;
    expect(crayons(rendre())).toBe(2);
    etat.dossier = dossierDe({ status: "engagee" });
    expect(crayons(rendre())).toBe(0);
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

  it("des statuts : un écran sobre — le nom du type, aucune date, aucun champ, aucun mot de facture", () => {
    etat.vue = SOBRE("statuts", "juridique");
    const html = rendre();
    expect(html).not.toContain('id="commun"');
    expect(html).toContain("pme.famille.titre.statuts");
    // La puce « famille · type » porte le crayon du type ; le nom n'en a pas.
    expect(html).toContain("pme.famille.juridique · pme.famille.titre.statuts");
    expect(html).toContain("pme.piece.type.modifier");
    expect(html).not.toContain("f-crayon");
    expect(html).toContain("pme.piece.plusDActions");
    expect(html).not.toContain("fam-pastille");
    expect(html).not.toContain("pme.capture.lu.nonLu");
    expect(html).not.toContain("pme.vue.role.");
    expect(html).not.toContain("fam-cle");
    expect(html).not.toContain("pme.famille.echeance");
    for (const mot of MOTS_DE_FACTURE) expect(html).not.toContain(mot);
  });

  it.each([
    ["extrait_rne", "juridique"],
    ["certificat_affiliation_cnss", "social"],
    ["contrat_commercial", "contrat"],
    ["bail_commercial", "contrat"],
  ])("%s : le même écran sobre, sans date ni champ", (grille, famille) => {
    etat.vue = SOBRE(grille, famille);
    const html = rendre();
    expect(html).toContain(`pme.famille.titre.${grille}`);
    expect(html).toContain(`pme.famille.${famille} · pme.famille.titre.${grille}`);
    expect(html).not.toContain("pme.vue.role.");
    expect(html).not.toContain("fam-sous");
  });

  const RECU = (statut: ValeurDeLaVue["statut"]): VueDeLaLecture => ({
    grille: "recu_quittance",
    groupes: [{ code: "montant", valeurs: [v("montant_recu", "montant", "1234.500", { statut })] }],
    colonnes: [],
    rangees: [],
    fermeture: null,
    ecran: {
      famille: "reglement",
      groupeCle: "montant",
      controle: "moteur",
      onglets: ["piece", "suivi"],
      echeancePosee: false,
    },
  });

  it("un reçu : seul « Montant reçu » ; lu sans preuve du moteur, il est « à vérifier sur la pièce »", () => {
    etat.vue = RECU("deduit");
    const html = rendre();
    expect(html).toContain("pme.vue.role.montant_recu");
    expect(html).toContain("pme.famille.montantSurLaPiece");
    expect(html).not.toContain("1234");
    expect(html).not.toContain("234,5");
    expect(html).not.toContain("pme.vue.role.paye_le");
  });

  it("un montant que le moteur n'a pas lu se lit sur la pièce, jamais « je n'ai pas lu »", () => {
    etat.vue = {
      ...RECU("prouve"),
      groupes: [
        { code: "montant", valeurs: [v("montant_recu", "montant", null, { statut: "absent" })] },
      ],
    };
    const html = rendre();
    expect(html).toContain("pme.famille.montantSurLaPiece");
    expect(html).not.toContain("pme.capture.lu.nonLu");
  });

  it("un reçu : le montant prouvé par le moteur s'affiche", () => {
    etat.vue = RECU("prouve");
    const html = rendre();
    expect(html).not.toContain("pme.famille.montantSurLaPiece");
    expect(html).toMatch(/1[\s\u202f\u00a0.,]?234/u);
  });

  it("lue sans grille : l'écran dit le type choisi par la personne, jamais « non reconnu », et les gestes restent", () => {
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
    expect(html).toContain("Document fiscal ou social");
    expect(html).toContain("Fiscal et social");
    expect(html).not.toContain("nonReconnu");
    expect(html).not.toContain("pme.famille.titre.sans_grille");
    expect(html).not.toContain("pme.famille.ranger");
    for (const mot of MOTS_DE_FACTURE) expect(html).not.toContain(mot);
  });
});

/** Un écran sobre (statuts, contrat, attestation…) : rien à relire, la pièce et son suivi. */
const SOBRE = (grille: string, famille: string): VueDeLaLecture => ({
  grille,
  groupes: [],
  colonnes: [],
  rangees: [],
  fermeture: null,
  ecran: {
    famille,
    groupeCle: null,
    controle: "moteur",
    onglets: ["piece", "suivi"],
    echeancePosee: false,
  },
});

/** Le passage interne d'une pièce : la mienne, rien d'envoyé au propriétaire. */
const CIRCUIT = {
  recoit: false,
  dernier: null,
  envoyeeLe: null,
  vueLe: null,
  vuePar: null,
  retourneeLe: null,
  retourPar: null,
  corrigeeLe: null,
  auteur: null,
  mienne: true,
};
const DIRIGEANT = ["envoi.cabinet", "piece.garder"];
const CABINET = { name: "CABINET D'ESSAI", tientLesLivres: true };

const monter = () =>
  render(
    createElement(EcranSelonLaFamille, {
      pieceId: "p1",
      commun: createElement("p", { id: "commun" }, "écran commun"),
    }),
  );
/** Les libellés des boutons de la carte des gestes, dans l'ordre de l'écran. */
const gestesAffiches = (c: HTMLElement) =>
  [...c.querySelectorAll(".f-dec-gestes button")].map((b) => b.textContent ?? "");

describe("chaque geste que le circuit permet est sur l'écran sobre (gestesDuCircuit)", () => {
  beforeEach(() => {
    etat.vue = SOBRE("statuts", "juridique");
    etat.droits = DIRIGEANT;
    etat.cabinet = CABINET;
    etat.note = { texte: null, ecriteLe: null, modifiable: true, longueurMax: 280 };
    etat.retour = null;
    etat.appels = [];
  });
  afterEach(cleanup);

  it("la vignette ouvre la pièce en plein écran, comme sur la facture ; le retour la referme", () => {
    etat.dossier = dossierDe({ vis: "entite" });
    const { container } = monter();
    fireEvent.click(screen.getByLabelText("pme.famille.voirLaPiece"));
    expect(container.querySelector(".fixed.inset-0")).not.toBeNull();
    fireEvent.click(screen.getByLabelText("pme.piece.retour"));
    expect(container.querySelector(".fixed.inset-0")).toBeNull();
    expect(screen.getByLabelText("pme.famille.voirLaPiece")).toBeTruthy();
  });

  it("privée, avec un comptable : Transmettre (après confirmation), puis Classer", () => {
    etat.dossier = dossierDe({ vis: "personnel" });
    const { container } = monter();
    expect(gestesAffiches(container)).toEqual([
      "pme.famille.geste.transmettre",
      "pme.famille.geste.classer",
    ]);
    fireEvent.click(screen.getByText("pme.famille.geste.transmettre"));
    // Rien ne part avant le « oui » : elle quitte l'espace privé.
    expect(etat.appels).not.toContain("collab.envoyer");
    expect(screen.getByTestId("confirmer-le-geste")).toBeTruthy();
    fireEvent.click(screen.getByText("pme.famille.prive.transmettre.oui"));
    expect(etat.appels).toContain("collab.envoyer");
  });

  it("privée : la confirmation s'annule, et rien ne part", () => {
    etat.dossier = dossierDe({ vis: "personnel" });
    monter();
    fireEvent.click(screen.getByText("pme.famille.geste.transmettre"));
    fireEvent.click(screen.getByText("common.cancel"));
    expect(screen.queryByTestId("confirmer-le-geste")).toBeNull();
    expect(etat.appels).not.toContain("collab.envoyer");
  });

  it("privée, sans comptable : Classer seul, et l'écran dit qu'aucun comptable n'est lié", () => {
    etat.cabinet = null;
    etat.dossier = dossierDe({ vis: "personnel" });
    const { container } = monter();
    expect(gestesAffiches(container)).toEqual(["pme.famille.geste.classer"]);
    expect(screen.getByTestId("aucun-comptable").textContent).toBe("pme.famille.sansComptable");
    fireEvent.click(screen.getByText("pme.famille.geste.classer"));
    expect(etat.appels).toContain("collab.setPieceVis");
  });

  it("dans la société, sans comptable : Garder en privé, et la ligne « Aucun comptable lié »", () => {
    etat.cabinet = null;
    etat.dossier = dossierDe({ vis: "entite" }, { circuit: CIRCUIT });
    const { container } = monter();
    expect(gestesAffiches(container)).toEqual(["pme.famille.geste.prive"]);
    expect(screen.getByTestId("aucun-comptable")).toBeTruthy();
  });

  it("dans la société, avec un cabinet : Transmettre au comptable, Classer dans la société, Garder en privé — dans cet ordre", () => {
    etat.dossier = dossierDe({ vis: "entite" }, { circuit: CIRCUIT });
    const { container } = monter();
    expect(gestesAffiches(container)).toEqual([
      "pme.famille.geste.transmettre",
      "pme.famille.geste.classer",
      "pme.famille.geste.prive",
    ]);
    expect(container.querySelector(".f-dec-gestes button.pr")?.textContent).toBe(
      "pme.famille.geste.transmettre",
    );
    fireEvent.click(screen.getByText("pme.famille.geste.transmettre"));
    expect(etat.appels).toContain("collab.envoyer");
  });

  it("garder et privé : chacun sa porte", () => {
    etat.dossier = dossierDe({ vis: "entite" }, { circuit: CIRCUIT });
    monter();
    fireEvent.click(screen.getByText("pme.famille.geste.classer"));
    expect(etat.appels).toContain("collab.garderPiece");
    cleanup();
    etat.appels = [];
    monter();
    fireEvent.click(screen.getByText("pme.famille.geste.prive"));
    expect(etat.appels).toContain("collab.setPieceVis");
  });

  it("partagée (transmise) : « Transmise à {cabinet} », le rappel ; au suivi, la demande de suppression", () => {
    etat.dossier = dossierDe(
      { vis: "partage" },
      {
        circuit: CIRCUIT,
        suivi: { prise: null, envoyeeLe: "2026-12-02T09:00:00Z", vueLe: null, corrigeeLe: null },
      },
    );
    const { container } = monter();
    expect(gestesAffiches(container)).toEqual([]);
    expect(container.textContent).toContain("pme.transmettre.faite");
    fireEvent.click(screen.getByText(/pme\.transmettre\.rappeler/));
    expect(etat.appels).toContain("collab.demanderSurPiece");
    // Écran sobre : pas d'onglets, le suivi est sous les gestes.
    expect(container.querySelector("#onglet-suivi")).toBeNull();
    expect(container.textContent).toContain("demande-de-suppression");
    expect(container.textContent).not.toContain("pme.supprimer.action");
  });

  it("retournée par le comptable : la carte du retour et ses sorties — renvoyer, garder, supprimer", () => {
    etat.dossier = dossierDe({ vis: "partage", status: "retournee" }, { circuit: CIRCUIT });
    etat.retour = { motif: "illisible" };
    const { container } = monter();
    const carte = container.querySelector("[data-carte-du-retour]");
    expect(carte?.textContent).toContain("retour:renvoyer");
    expect(carte?.textContent).toContain("retour:garder");
    expect(carte?.textContent).toContain("retour:supprimer");
    expect(gestesAffiches(container)).not.toContain("pme.famille.geste.transmettre");
  });

  it("le siège : « Envoyer » au propriétaire, un seul geste", () => {
    etat.droits = ["envoi.proprietaire", "piece.garder"];
    etat.cabinet = null;
    etat.dossier = dossierDe({ vis: "entite" }, { circuit: CIRCUIT });
    const { container } = monter();
    expect(gestesAffiches(container)).toEqual(["circuit.envoyer"]);
    fireEvent.click(screen.getByText("circuit.envoyer"));
    expect(etat.appels).toContain("collab.envoyer");
  });

  it("le propriétaire, pour la pièce d'un siège : la transmettre, ou la retourner au siège", () => {
    etat.droits = ["envoi.cabinet", "circuit.recevoir", "piece.garder"];
    etat.dossier = dossierDe(
      { vis: "entite" },
      {
        circuit: {
          ...CIRCUIT,
          recoit: true,
          dernier: "envoyee",
          envoyeeLe: "2026-12-02T09:00:00Z",
          auteur: "Sami",
          mienne: false,
        },
      },
    );
    const { container } = monter();
    expect(gestesAffiches(container)).toEqual([
      "pme.transmettre.action",
      'circuit.retourner{"qui":"Sami"}',
    ]);
  });

  it("« Supprimer cette pièce » reste au bas du suivi, avec sa confirmation", () => {
    etat.dossier = dossierDe({ vis: "personnel" });
    const { container } = monter();
    // Écran sobre : pas d'onglets, le suivi est sous les gestes.
    expect(container.querySelector("#onglet-suivi")).toBeNull();
    fireEvent.click(screen.getByText("pme.supprimer.action"));
    expect(container.textContent).toContain("pme.supprimer.sur");
    expect(etat.appels).not.toContain("capture.supprimer");
    fireEvent.click(screen.getByText("pme.supprimer.oui"));
    expect(etat.appels).toContain("capture.supprimer");
  });

  it("une suppression refusée le dit dans la confirmation, une fois, et s'annonce", async () => {
    etat.dossier = dossierDe({ vis: "personnel" });
    etat.refusee = "capture.supprimer";
    try {
      monter();
      fireEvent.click(screen.getByText("pme.supprimer.action"));
      fireEvent.click(screen.getByText("pme.supprimer.oui"));
      const refus = await screen.findByRole("alert");
      expect(screen.getByTestId("confirmer-la-suppression").contains(refus)).toBe(true);
      fireEvent.click(screen.getByText("common.cancel"));
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      etat.refusee = null;
    }
  });

  it("sans droit lu, rien n'est promis : aucun geste", () => {
    etat.droits = [];
    etat.dossier = dossierDe({ vis: "entite" }, { circuit: CIRCUIT });
    const { container } = monter();
    expect(gestesAffiches(container)).toEqual([]);
  });
});

describe("l'écran d'une famille à relire (carte fiscale) porte les mêmes gestes", () => {
  beforeEach(() => {
    etat.vue = CARTE;
    etat.matricule = "0000002B/A/M/000";
    etat.droits = DIRIGEANT;
    etat.cabinet = CABINET;
    etat.note = { texte: null, ecriteLe: null, modifiable: true, longueurMax: 280 };
    etat.appels = [];
  });
  afterEach(() => {
    cleanup();
    etat.matricule = "0000001A/A/M/000";
  });

  it("dans la société : la décision de la facture — transmettre ou garder — et la note avant elle", () => {
    etat.dossier = dossierDe({ vis: "entite" }, { circuit: CIRCUIT });
    const { container } = monter();
    expect(gestesAffiches(container)).toEqual(["pme.transmettre.action", "pme.garder.action"]);
    expect(screen.getByLabelText("pme.note.ajouter")).toBeTruthy();
    // L'en-tête de la famille ne change pas.
    expect(container.querySelector(".fam-pastille")).not.toBeNull();
  });

  it("au suivi, la question de l'envoi ne se pose pas une seconde fois", () => {
    etat.dossier = dossierDe({ vis: "entite" }, { circuit: CIRCUIT });
    const { container } = monter();
    fireEvent.click(container.querySelector("#onglet-suivi")!);
    expect(screen.getAllByText(/pme\.transmettre\.question/)).toHaveLength(1);
    // Le mot court garde son nom entier pour un lecteur d'écran.
    expect(screen.getByRole("button", { name: "pme.famille.geste.classer" })).toBeTruthy();
  });

  it("transmise : au suivi, « Transmise à {cabinet} », le rappel et la demande de suppression", () => {
    etat.dossier = dossierDe(
      { vis: "partage" },
      {
        circuit: CIRCUIT,
        suivi: { prise: null, envoyeeLe: "2026-12-02T09:00:00Z", vueLe: null, corrigeeLe: null },
      },
    );
    const { container } = monter();
    fireEvent.click(container.querySelector("#onglet-suivi")!);
    expect(container.textContent).toContain("pme.transmettre.faite");
    expect(screen.getByText(/pme\.transmettre\.rappeler/)).toBeTruthy();
    expect(container.textContent).toContain("demande-de-suppression");
  });
});

describe("la note de la pièce, sur l'écran sobre", () => {
  beforeEach(() => {
    etat.vue = SOBRE("contrat_commercial", "contrat");
    etat.droits = DIRIGEANT;
    etat.cabinet = CABINET;
    etat.appels = [];
  });
  afterEach(cleanup);

  it("repliée en « ＋ Note », elle s'ouvre en un champ borné par la base, AVANT les gestes", () => {
    etat.note = { texte: null, ecriteLe: null, modifiable: true, longueurMax: 280 };
    etat.dossier = dossierDe({ vis: "entite" }, { circuit: CIRCUIT });
    const { container } = monter();
    const ajout = screen.getByLabelText("pme.note.ajouter");
    const gestes = container.querySelector(".f-dec-gestes")!;
    expect(ajout.compareDocumentPosition(gestes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(ajout);
    const champ = container.querySelector("textarea")!;
    expect(champ.maxLength).toBe(280);
    fireEvent.change(champ, { target: { value: "Loyer de décembre" } });
    fireEvent.click(screen.getByText("pme.note.enregistrer"));
    expect(etat.appels).toContain("capture.ecrireLaNote");
  });

  it("transmise : la note se lit, elle ne se change plus", () => {
    etat.note = {
      texte: "Loyer de décembre",
      ecriteLe: "2026-12-02T09:00:00Z",
      modifiable: false,
      longueurMax: 280,
    };
    etat.dossier = dossierDe(
      { vis: "partage" },
      {
        circuit: CIRCUIT,
        suivi: { prise: null, envoyeeLe: "2026-12-02T09:00:00Z", vueLe: null, corrigeeLe: null },
      },
    );
    const { container } = monter();
    expect(container.querySelector("[data-lecture-seule]")?.textContent).toContain(
      "Loyer de décembre",
    );
    expect(container.querySelector("textarea")).toBeNull();
    expect(screen.queryByLabelText("pme.note.ajouter")).toBeNull();
  });
});
