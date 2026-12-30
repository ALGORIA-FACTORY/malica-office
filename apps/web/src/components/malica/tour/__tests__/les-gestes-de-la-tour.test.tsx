// @vitest-environment jsdom
/**
 * Tour › ce que chaque geste doit à l'opérateur : son refus se voit là où il a cliqué, une ligne qui
 * s'ouvre part vide, un montant se lit avec sa virgule, et une date se lit en clair.
 *
 * Rendus avec le dictionnaire français réel ; données d'essai fictives.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { MESSAGES } from "@malica/socle/messages";
import { remplirLeGabarit } from "@malica/socle/gabarit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", async () => {
  const { MESSAGES: M } = await import("@malica/socle/messages");
  const { remplirLeGabarit: remplir } = await import("@malica/socle/gabarit");
  return {
    useI18n: () => ({
      t: (cle: string, v?: Record<string, string | number>) =>
        remplir((M.fr as Record<string, string>)[cle] ?? cle, v ?? {}),
      locale: "fr",
      dir: "ltr",
    }),
    localeRangee: () => "fr",
  };
});
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#lien">{children}</a>,
}));

type Porte = ReturnType<typeof vi.fn>;
/** Chaque porte de la tour, née à sa première lecture. */
const tour = vi.hoisted(
  () =>
    new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
      get: (portes, nom: string) => (portes[nom] ??= vi.fn()),
    }),
);
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ tour, facturation: { catalogueDesOffres: async () => [] }, referential: tour }),
}));

import { ErreurApi } from "@/lib/transport/erreurs";

import { LesChosesATraiter } from "../a-traiter";
import { CHAMP } from "../commun";
import { LeReglageDuConseil } from "../conseil-cite";
import { LaFacturationAutomatique } from "../facturation-automatique";
import { LesFacturesEmises, LesRelevesAEncaisser, LesSoldesCrediteurs } from "../factures";
import { LaGrille } from "../grille";
import { LesLicences } from "../licences";
import { LaPasseDeNuit } from "../passe-de-nuit";
import { ReglerLePlafondIa } from "../plafond-des-modeles";
import { LeSupport } from "../support";

const porte = (nom: string) => tour[nom] as Porte;
const dit = (cle: string, v?: Record<string, string | number>) =>
  remplirLeGabarit((MESSAGES.fr as Record<string, string>)[cle] ?? cle, v ?? {});
const nu = (s: string | null | undefined) => (s ?? "").replace(/[\u2066-\u2069]/gu, "");

function monter(Ecran: ComponentType) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Ecran />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const champ = (racine: HTMLElement, libelle: string) =>
  within(racine).getByLabelText(libelle) as HTMLInputElement;
const taper = (racine: HTMLElement, libelle: string, valeur: string) =>
  fireEvent.change(champ(racine, libelle), { target: { value: valeur } });
const bouton = (racine: HTMLElement, nom: string) =>
  within(racine).getByRole("button", { name: nom }) as HTMLButtonElement;

// ------------------------------------------------------------------ les quatre longues listes -- //
const virement = (id: string) => ({
  famille: "releve_partiel",
  objet_id: id,
  societe: null,
  montant: "1500.500",
  devise: "TND",
  depuis: "2026-12-01",
  cle_du_refus: null,
  porte: "plateforme.virement_constater",
});
const solde = (id: string) => ({
  licence_id: id,
  cabinet_id: null,
  societe: `Société ${id}`,
  titulaire: "Titulaire",
  solde: "12.000",
  devise: "TND",
  doubles: 0,
  avoirs: [],
  depuis: null,
});
const releve = (id: string) => ({
  releve_id: id,
  cabinet: `Cabinet ${id}`,
  periode: "2026-11-01",
  montant_ttc: "1500.500",
  devise: "TND",
  etabli_le: "2026-12-01",
  bloque_le: null,
  suspendu_le: null,
});
const licence = (id: string) => ({
  licence_id: id,
  titulaire: "u",
  titulaire_nom: `Titulaire ${id}`,
  titulaire_email: null,
  offre_code: "solo",
  statut: "active",
  motif_suspension: null,
  nee_le: "2026-01-01T00:00:00Z",
  etat_societes: "servie",
  societes: [],
  demandes: [],
  lectures_droit: null,
  lectures_consommees: null,
  sieges_occupes: null,
  recharges_disponibles: null,
  essai_fin: null,
});

/** Une longue liste de la tour : ses lignes, le geste qui les ouvre, ce qui se tape, ce qui valide. */
const LISTES: ReadonlyArray<{
  nom: string;
  Ecran: ComponentType;
  preparer: () => void;
  ligne: string;
  ouvrir: string;
  saisies: Array<[string, string]>;
  valider: string;
  geste: string;
}> = [
  {
    nom: "À traiter",
    Ecran: LesChosesATraiter,
    preparer: () => porte("aTraiter").mockResolvedValue([virement("v-1"), virement("v-2")]),
    ligne: "[data-a-traiter-ligne]",
    ouvrir: dit("tour.atraiter.geste.constater_virement"),
    saisies: [
      [dit("tour.atraiter.montant"), "1500,5"],
      [dit("tour.atraiter.date"), "2026-12-02"],
      [dit("tour.atraiter.reference"), "VIR-1"],
      [dit("common.motif"), "reçu en banque"],
    ],
    valider: dit("tour.atraiter.valider"),
    geste: "virementConstater",
  },
  {
    nom: "Soldes",
    Ecran: LesSoldesCrediteurs,
    preparer: () => porte("soldesCrediteurs").mockResolvedValue([solde("s-1"), solde("s-2")]),
    ligne: "[data-solde]",
    ouvrir: dit("tour.soldes.rembourser"),
    saisies: [
      [dit("tour.soldes.reference"), "REF-1"],
      [dit("common.motif"), "payé deux fois"],
    ],
    valider: dit("tour.soldes.inscrire"),
    geste: "rembourserSolde",
  },
  {
    nom: "Relevés",
    Ecran: LesRelevesAEncaisser,
    preparer: () => porte("relevesAEncaisser").mockResolvedValue([releve("r-1"), releve("r-2")]),
    ligne: "[data-releve]",
    ouvrir: dit("tour.releves.virement"),
    saisies: [
      [dit("tour.releves.montant"), "1 500,5"],
      [dit("tour.releves.date"), "2026-12-02"],
      [dit("tour.releves.reference"), "VIR-1"],
    ],
    valider: dit("tour.releves.encaisser"),
    geste: "encaisserVirement",
  },
  {
    nom: "Licences",
    Ecran: LesLicences,
    preparer: () => porte("licences").mockResolvedValue([licence("l-1"), licence("l-2")]),
    ligne: "[data-licence]",
    ouvrir: dit("tour.atraiter.geste.suspendre"),
    saisies: [[dit("common.motif"), "impayé"]],
    valider: dit("tour.licences.confirmer"),
    geste: "suspendre",
  },
];

async function deuxLignes(l: (typeof LISTES)[number]) {
  l.preparer();
  const { container } = monter(l.Ecran);
  await waitFor(() => expect(container.querySelectorAll(l.ligne)).toHaveLength(2));
  return [...container.querySelectorAll<HTMLElement>(l.ligne)] as [HTMLElement, HTMLElement];
}

describe("le refus d'un geste de la tour", () => {
  for (const l of LISTES)
    it(`${l.nom} : le refus se dit dans la ligne ouverte, comme une erreur`, async () => {
      const [premiere] = await deuxLignes(l);
      porte(l.geste).mockRejectedValue(new ErreurApi("refus.introuvable", 404));
      fireEvent.click(bouton(premiere, l.ouvrir));
      for (const [libelle, valeur] of l.saisies) taper(premiere, libelle, valeur);
      fireEvent.click(bouton(premiere, l.valider));
      const refus = await within(premiere).findByRole("alert");
      expect(refus.className).toContain("text-etat-stop");
      expect(screen.getAllByRole("alert")).toHaveLength(1);
    });

  it("chaque carte de la tour montre un retour avec le style et le rôle de son sens", () => {
    const dossier = resolve(import.meta.dirname, "..");
    for (const fichier of readdirSync(dossier).filter((f) => f.endsWith(".tsx"))) {
      const source = readFileSync(resolve(dossier, fichier), "utf8");
      for (const [pris] of source.matchAll(/const \{[^}]*\} = useRetour\(\);/gu)) {
        expect(pris, fichier).toMatch(/\bclasse\b/u);
        expect(pris, fichier).toMatch(/\brole\b/u);
      }
      // « polite » contredit l'annonce immédiate d'une erreur : le rôle suffit.
      expect(source, fichier).not.toMatch(/role=\{role\}[^>]*aria-live/u);
    }
  });
});

describe("une ligne qui s'ouvre dans la tour", () => {
  for (const l of LISTES)
    it(`${l.nom} : rien de ce qui a été tapé sur une ligne ne passe à la suivante`, async () => {
      const [premiere, seconde] = await deuxLignes(l);
      porte(l.geste).mockRejectedValue(new ErreurApi("refus.introuvable", 404));
      fireEvent.click(bouton(premiere, l.ouvrir));
      for (const [libelle, valeur] of l.saisies) taper(premiere, libelle, valeur);
      fireEvent.click(bouton(premiere, l.valider));
      await screen.findByRole("alert");
      fireEvent.click(bouton(seconde, l.ouvrir));
      for (const [libelle] of l.saisies) expect(champ(seconde, libelle).value, libelle).toBe("");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(bouton(seconde, l.valider).disabled).toBe(true);
    });

  it("Support : le motif d'une consultation ne passe pas à la société suivante", async () => {
    porte("chercherOrganisations").mockResolvedValue(
      ["Alpha", "Bravo"].map((nom, i) => ({
        organisation_id: `o-${i}`,
        nom,
        matricule: null,
        juridiction: "TN",
        genre: "entreprise",
      })),
    );
    const { container } = monter(LeSupport);
    const choisir = async (nom: string) => {
      fireEvent.change(container.querySelector("input")!, { target: { value: nom } });
      fireEvent.click(await screen.findByRole("button", { name: new RegExp(nom, "u") }));
    };
    await choisir("Alpha");
    taper(container, dit("common.motif"), "appel d'Alpha");
    const changer = screen.queryByRole("button", { name: dit("common.changer") });
    if (changer) fireEvent.click(changer);
    await choisir("Bravo");
    expect(champ(container, dit("common.motif")).value).toBe("");
  });
});

// ------------------------------------------------------------------------------- les montants -- //
describe("un montant tapé dans la tour", () => {
  for (const [index, attendu] of [
    [0, ["v-1", "1500.5", "2026-12-02", "VIR-1", "reçu en banque"]],
    [2, ["r-1", "1500.5", "2026-12-02", "VIR-1"]],
  ] as const) {
    const l = LISTES[index]!;
    it(`${l.nom} : la virgule et les espaces se lisent, un texte illisible ne part pas`, async () => {
      const [premiere] = await deuxLignes(l);
      porte(l.geste).mockResolvedValue({ numero: "F-1" });
      fireEvent.click(bouton(premiere, l.ouvrir));
      for (const [libelle, valeur] of l.saisies) taper(premiere, libelle, valeur);
      const montant = l.saisies[0]![0];
      taper(premiere, montant, "mille");
      expect(bouton(premiere, l.valider).disabled).toBe(true);
      taper(premiere, montant, l.saisies[0]![1]);
      fireEvent.click(bouton(premiere, l.valider));
      await waitFor(() => expect(porte(l.geste)).toHaveBeenCalledWith(...attendu));
    });
  }

  const FACTURE = {
    facture_id: "f-1",
    numero: "MO-1",
    emise_le: "2026-12-01",
    destinataire: "Alpha",
    payeur_type: "titulaire",
    montant_ttc: "100.000",
    devise: "TND",
    avoir_de: null,
    etat: null,
    decimales: 3,
    en_cours_du: null,
    en_cours_au: null,
    reste_a_crediter: null,
  };

  it("Avoir : un montant illisible ne devient jamais un avoir total", async () => {
    porte("facturesEmises").mockResolvedValue([FACTURE]);
    porte("emettreAvoir").mockResolvedValue({ numero: "AV-1", en_attente: false });
    const { container } = monter(LesFacturesEmises);
    fireEvent.click(await screen.findByRole("button", { name: dit("tour.factures.avoir") }));
    const emettre = () =>
      screen.getAllByRole("button", { name: dit("tour.factures.avoir") }).at(-1)!;
    taper(container, dit("tour.factures.avoir.raison"), "erreur de prix");
    taper(container, dit("tour.factures.avoir.erreur"), "oui");
    taper(container, dit("tour.factures.avoir.montant"), "12,5 dt");
    expect((emettre() as HTMLButtonElement).disabled).toBe(true);
    taper(container, dit("tour.factures.avoir.montant"), "1 012,5");
    fireEvent.click(emettre());
    await waitFor(() =>
      expect(porte("emettreAvoir")).toHaveBeenCalledWith("f-1", "erreur de prix", "1012.5", {
        erreur_de_notre_part: true,
        suite: null,
        arret_le: null,
      }),
    );
  });

  it("Avoir : la liste se relit après l'émission", async () => {
    porte("facturesEmises")
      .mockResolvedValueOnce([FACTURE])
      .mockResolvedValue([
        FACTURE,
        { ...FACTURE, facture_id: "f-2", numero: "AV-1", avoir_de: "f-1" },
      ]);
    porte("emettreAvoir").mockResolvedValue({ numero: "AV-1", en_attente: false });
    const { container } = monter(LesFacturesEmises);
    fireEvent.click(await screen.findByRole("button", { name: dit("tour.factures.avoir") }));
    taper(container, dit("tour.factures.avoir.raison"), "erreur de prix");
    taper(container, dit("tour.factures.avoir.erreur"), "oui");
    fireEvent.click(screen.getAllByRole("button", { name: dit("tour.factures.avoir") }).at(-1)!);
    expect(await screen.findByText("AV-1")).toBeTruthy();
  });

  it("Plafond des modèles : la virgule se lit", async () => {
    porte("reglageIa").mockResolvedValue({
      plafond_usd_par_org_mois: 5,
      decide_le: null,
      atteints: [],
    });
    porte("reglerIa").mockResolvedValue({});
    const { container } = monter(ReglerLePlafondIa);
    await waitFor(() => expect(champ(container, dit("tour.ia.plafond")).value).toBe("5"));
    taper(container, dit("tour.ia.plafond"), "7,5");
    taper(container, dit("common.motif"), "essai");
    fireEvent.click(bouton(container, dit("tour.enregistrer")));
    await waitFor(() => expect(porte("reglerIa")).toHaveBeenCalledWith("7.5", "essai"));
  });

  it("Passe de nuit : les plafonds et la part se lisent avec leur virgule", async () => {
    porte("reglageRelectureNuit").mockResolvedValue({
      reglage: {
        actif: true,
        fenetre_debut: "01:00:00",
        fenetre_fin: "05:00:00",
        plafond_usd_24h_plateforme: 10,
        plafond_usd_24h_dossier: 1,
        relectures_max_24h_dossier: 20,
        part_max_plafond_mensuel: 0.5,
        alerte_retard_nuits: 2,
        decide_le: "2026-12-01T00:00:00Z",
      },
      compte: null,
    });
    porte("relecturesDeNuit").mockResolvedValue({ passages: [], lignes: [] });
    porte("reglerRelectureNuit").mockResolvedValue({});
    const { container } = monter(LaPasseDeNuit);
    await waitFor(() => expect(champ(container, dit("tour.nuit.part")).value).toBe("0.5"));
    taper(container, dit("tour.nuit.plafondPlateforme"), "12,5");
    taper(container, dit("tour.nuit.plafondDossier"), "1,25");
    taper(container, dit("tour.nuit.part"), "0,25");
    taper(container, dit("common.motif"), "essai");
    fireEvent.click(bouton(container, dit("tour.enregistrer")));
    await waitFor(() =>
      expect(porte("reglerRelectureNuit")).toHaveBeenCalledWith(
        expect.objectContaining({
          plafondUsd24hPlateforme: "12.5",
          plafondUsd24hDossier: "1.25",
          partMaxPlafondMensuel: "0.25",
        }),
        "essai",
      ),
    );
  });

  it("Conseil cité : les distances se lisent avec leur virgule", async () => {
    porte("conseilCiteEtat").mockResolvedValue({
      consignes: [],
      modeles: ["m-1"],
      mois: { appels: 0, cout: 0 },
      reglage: {
        modele_courant: "m-1",
        modele_difficile: "m-1",
        longueur_difficile: 200,
        mots_difficiles: [],
        corpus_distincts_difficile: 2,
        passages_max: 8,
        distance_max: 0.5,
        distance_max_mots: 0.6,
        sortie_max_jetons: 900,
      },
    });
    porte("reglerConseilCite").mockResolvedValue({});
    const { container } = monter(LeReglageDuConseil);
    await screen.findByLabelText(dit("tour.conseilCite.distanceMax"));
    taper(container, dit("tour.conseilCite.distanceMax"), "0,45");
    taper(container, dit("common.motif"), "essai");
    fireEvent.click(bouton(container, dit("tour.enregistrer")));
    await waitFor(() =>
      expect(porte("reglerConseilCite")).toHaveBeenCalledWith(
        expect.objectContaining({ distanceMax: "0.45", distanceMaxMots: "0.6" }),
        "essai",
      ),
    );
  });

  it("aucune carte de la tour ne réécrit la lecture d'une virgule", () => {
    const dossier = resolve(import.meta.dirname, "..");
    for (const fichier of readdirSync(dossier).filter((f) => /\.tsx?$/u.test(f)))
      expect(readFileSync(resolve(dossier, fichier), "utf8"), fichier).not.toMatch(
        /replace\((?:","|\/,\/g?u?), "\."\)|\\\.\\d\{1,\d\}/u,
      );
  });
});

// --------------------------------------------------------------------------- les dates, les codes -- //
describe("ce que la tour donne à lire", () => {
  it("Grille : les annonces de prix écrivent leurs dates en clair", async () => {
    porte("grilleEnVigueur").mockResolvedValue({ offres: [], recharges: [] });
    porte("annoncesDePrix").mockResolvedValue([
      {
        grille_id: "g-1",
        effective_from: "2027-02-01",
        a_annoncer_avant: "2027-01-01",
        annoncee_le: null,
        restants: 3,
        en_retard: false,
      },
    ]);
    const { container } = monter(LaGrille);
    await waitFor(() => expect(nu(container.textContent)).toContain("01/02/2027"));
    expect(nu(container.textContent)).toContain("01/01/2027");
    expect(container.textContent).not.toContain("2027-02-01");
  });

  it("Grille : le détail d'un trou ne montre qu'une date, dans la phrase de l'écran", async () => {
    porte("grilleEnVigueur").mockResolvedValue({ offres: [], recharges: [] });
    porte("annoncesDePrix").mockResolvedValue([]);
    porte("trousDeLaGrille").mockResolvedValue([
      { code: "preavis_insuffisant", detail: "2027-02-01" },
    ]);
    const { container } = monter(LaGrille);
    fireEvent.click(await screen.findByText(dit("tour.grille.verifier")));
    await waitFor(() => expect(nu(container.textContent)).toContain("01/02/2027."));
  });

  it("Grille : la publication dit sa date en clair", async () => {
    porte("grilleEnVigueur").mockResolvedValue({ offres: [], recharges: [] });
    porte("annoncesDePrix").mockResolvedValue([]);
    porte("trousDeLaGrille").mockResolvedValue([]);
    porte("publierGrille").mockResolvedValue({});
    const { container } = monter(LaGrille);
    fireEvent.change(await screen.findByLabelText(dit("tour.grille.date")), {
      target: { value: "2027-02-01" },
    });
    fireEvent.click(bouton(container, dit("tour.grille.verifier")));
    await screen.findByText(dit("tour.grille.sansTrou"));
    taper(container, dit("common.motif"), "nouveaux prix");
    fireEvent.click(bouton(container, dit("tour.grille.publier")));
    await waitFor(() => expect(nu(container.textContent)).toContain("01/02/2027"));
    expect(container.textContent).not.toContain("2027-02-01");
  });

  it("Facturation automatique : une erreur se dit par sa phrase, sa période en clair", async () => {
    const perimetre = {
      reglage: null,
      dernier: {
        jour: "2026-12-01",
        passee_le: "2026-12-01T02:00:00Z",
        emises: 0,
        deja_emises: 0,
        demandes: 0,
        rien_a_facturer: 0,
        erreurs: 1,
        detail_erreurs: [
          { cabinet: "c-1", periode: "2026-11-01", cle: "refus.introuvable", etat: "P0001" },
        ],
      },
    };
    porte("reglageFacturationAuto").mockResolvedValue({ cabinets: perimetre, pme: null });
    const { container } = monter(LaFacturationAutomatique);
    await waitFor(() => expect(container.textContent).toContain(dit("refus.introuvable")));
    expect(nu(container.textContent)).toContain("01/11/2026");
    expect(container.textContent).not.toContain("refus.introuvable");
    expect(container.textContent).not.toContain("2026-11-01");
  });
});

describe("un champ de la tour", () => {
  it("garde sa hauteur dans une colonne : sa base de flex est sa hauteur, jamais zéro", () => {
    const hauteur = /(?:^| )h-\[(\d+px)\]/.exec(CHAMP)?.[1];
    expect(CHAMP).toContain(` flex-[1_1_${hauteur}] `);
    expect(CHAMP).not.toMatch(/ flex-1 /);
  });
});
