// @vitest-environment jsdom
/**
 * Tour › les cinq écrans de contrôle (TOU-10 à TOU-14, recette du 27 novembre 2026) : le journal d'audit, les
 * gabarits de courriel, les opérateurs, le support (voir un client sans le devenir) et le catalogue des références.
 *
 * Rendus en français, en anglais et en arabe (RTL) ; aucune clé de message brute ; dates et nombres lus de
 * gauche à droite ; cibles de 44 px. Ils ne montrent que ce que la base rend : l'incertain s'affiche tel quel
 * (« à confirmer », « non trouvé »), un pack non ratifié se dit non ratifié. Données d'essai FICTIVES.
 */
import { MESSAGES } from "@malica/socle/messages";
import { remplirLeGabarit } from "@malica/socle/gabarit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const langue = vi.hoisted(() => ({ courante: "fr" as "fr" | "en" | "ar" }));

vi.mock("@/i18n", async () => {
  const { MESSAGES: M } = await import("@malica/socle/messages");
  const { remplirLeGabarit: remplir } = await import("@malica/socle/gabarit");
  return {
    useI18n: () => ({
      t: (cle: string, v?: Record<string, string | number>) =>
        remplir((M[langue.courante] as Record<string, string>)[cle] ?? cle, v ?? {}),
      locale: langue.courante,
      dir: langue.courante === "ar" ? "rtl" : "ltr",
    }),
    localeRangee: () => langue.courante,
  };
});

const tour = vi.hoisted(() => ({
  journal: vi.fn(),
  gabarits: vi.fn(),
  operateurs: vi.fn(),
  catalogue: vi.fn(),
  chercherOrganisations: vi.fn(),
  consulterUnClient: vi.fn(),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { chargerLaLangue } from "@/i18n/dictionnaires";
import { ErreurApi } from "@/lib/transport/erreurs";

import { LeCatalogueDeReferences } from "../catalogue";
import { LesGabaritsDeCourriel } from "../gabarits";
import { LeJournalDAudit } from "../journal";
import { LesOperateurs } from "../operateurs";
import { LeSupport } from "../support";

function monter(Ecran: () => React.JSX.Element) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Ecran />
    </QueryClientProvider>,
  );
}

beforeAll(async () => {
  await chargerLaLangue("en");
  await chargerLaLangue("ar");
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  langue.courante = "fr";
});

const LANGUES = ["fr", "en", "ar"] as const;
const dit = (cle: string, v?: Record<string, string | number>) =>
  remplirLeGabarit((MESSAGES[langue.courante] as Record<string, string>)[cle] ?? cle, v ?? {});

/** Aucune clé de message ne reste affichée telle quelle. */
const sansCleBrute = (conteneur: HTMLElement) =>
  expect(conteneur.textContent ?? "").not.toMatch(
    /\btour\.(journal|gabarits|operateurs|support|catalogue)\./,
  );

// ------------------------------------------------------------------------------------------ journal
const LIGNES = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    le: "2026-12-01T09:30:00.000Z",
    source: "tour" as const,
    action: "acces_total.accorde",
    par_email: "operatrice@essai.local",
    par_nom: "Opératrice d'essai",
    objet: "plateforme.acces_total",
    motif: "Astreinte du week-end",
    detail: {},
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    le: "2026-11-30T08:00:00.000Z",
    source: "licence" as const,
    action: "licence.suspension",
    par_email: "operatrice@essai.local",
    par_nom: null,
    objet: "licence 1",
    motif: "Impayé de deux mois",
    detail: {},
  },
];

describe("TOU-10 · le journal d'audit", () => {
  for (const l of LANGUES) {
    it(`${l} : les gestes, leur auteur et leur motif, du plus récent ; aucune action de modification`, async () => {
      langue.courante = l;
      tour.journal.mockResolvedValue(LIGNES);
      const { container } = monter(LeJournalDAudit);
      expect(await screen.findByText("acces_total.accorde")).toBeTruthy();
      expect(screen.getByText("licence.suspension")).toBeTruthy();
      expect(screen.getByText("Astreinte du week-end")).toBeTruthy();
      expect(screen.getByText(dit("tour.journal.source.licence"))).toBeTruthy();
      const lignes = container.querySelectorAll("[data-journal-ligne]");
      expect(lignes[0]?.textContent).toContain("acces_total.accorde");
      // La date se lit de gauche à droite, en chiffres latins, même en arabe.
      expect(lignes[0]?.textContent).toContain("01/12/2026");
      sansCleBrute(container);
      // Lecture seule : aucun bouton ne modifie, ne supprime, n'efface.
      const boutons = within(container)
        .queryAllByRole("button")
        .map((b) => b.textContent ?? "");
      expect(boutons.join("|")).not.toMatch(/supprim|modifi|effac|delete|edit|حذف|تعديل/i);
    });
  }

  it("filtre par préfixe d'action et demande la page des gestes plus anciens", async () => {
    // Une page pleine (50) : il y a peut-être plus ancien ; la page suivante part de la dernière ligne lue.
    const pleine = Array.from({ length: 50 }, (_, i) => ({
      ...LIGNES[0]!,
      id: `l-${i}`,
      le:
        i === 49
          ? "2026-11-30T08:00:00.000001Z"
          : `2026-12-01T09:${String(59 - i).padStart(2, "0")}:00.000Z`,
      action: i === 0 ? "acces_total.accorde" : `licence.suspension.${i}`,
    }));
    tour.journal.mockResolvedValue(pleine);
    monter(LeJournalDAudit);
    await screen.findByText("acces_total.accorde");
    fireEvent.change(screen.getByLabelText(dit("tour.journal.filtre")), {
      target: { value: "licence." },
    });
    await waitFor(() => expect(tour.journal).toHaveBeenLastCalledWith(null, 50, "licence."));
    fireEvent.click(await screen.findByRole("button", { name: dit("tour.journal.plusAncien") }));
    await waitFor(() =>
      expect(tour.journal).toHaveBeenLastCalledWith(
        { le: "2026-11-30T08:00:00.000001Z", id: "l-49" },
        50,
        "licence.",
      ),
    );
  });

  it("un journal vide le dit ; une panne se dit, sous une référence, sans le détail du moteur", async () => {
    tour.journal.mockResolvedValueOnce([]);
    const { unmount } = monter(LeJournalDAudit);
    expect(await screen.findByText(dit("tour.journal.vide"))).toBeTruthy();
    unmount();
    tour.journal.mockRejectedValue(new ErreurApi("moteur : relation audit.xyz", 500));
    const rendu = monter(LeJournalDAudit);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(rendu.container.textContent).not.toContain("audit.xyz");
  });
});

// ------------------------------------------------------------------------------------------ gabarits
const GABARITS = [
  {
    cle: "essai.titre",
    locale: "fr" as const,
    texte: "Bonjour {nom}",
    depuis: "2026-02-01",
    versions: 2,
  },
  {
    cle: "essai.titre",
    locale: "en" as const,
    texte: "Hello {nom} {societe}",
    depuis: "2026-01-01",
    versions: 1,
  },
  {
    cle: "essai.seul",
    locale: "fr" as const,
    texte: "Rien à dire",
    depuis: "2026-01-01",
    versions: 1,
  },
  { cle: "essai.seul", locale: "ar" as const, texte: "لا شيء", depuis: "2026-01-01", versions: 1 },
];

describe("TOU-11 · les gabarits de courriel", () => {
  for (const l of LANGUES) {
    it(`${l} : le texte par langue, les variables en évidence, les versions`, async () => {
      langue.courante = l;
      tour.gabarits.mockResolvedValue(GABARITS);
      const { container } = monter(LesGabaritsDeCourriel);
      const carte = (await screen.findByText("essai.titre")).closest(
        "[data-gabarit]",
      ) as HTMLElement;
      expect(within(carte).getByText(/Bonjour/)).toBeTruthy();
      // Les variables se voient : une pastille par `{variable}`.
      expect(carte.querySelectorAll("[data-variable]").length).toBe(3);
      // Un texte arabe se lit de droite à gauche, un texte latin de gauche à droite, à l'intérieur de la carte.
      expect(container.querySelector('[data-langue="ar"]')?.getAttribute("dir")).toBe("rtl");
      expect(carte.querySelector('[data-langue="fr"]')?.getAttribute("dir")).toBe("ltr");
      sansCleBrute(container);
    });
  }

  it("détecte la langue manquante et les variables qui ne sont pas les mêmes d'une langue à l'autre", async () => {
    tour.gabarits.mockResolvedValue(GABARITS);
    monter(LesGabaritsDeCourriel);
    const titre = (await screen.findByText("essai.titre")).closest("[data-gabarit]") as HTMLElement;
    expect(
      within(titre).getByText(
        dit("tour.gabarits.variablesDifferentes", { variables: "{societe}" }),
      ),
    ).toBeTruthy();
    expect(
      within(titre).getByText(dit("tour.gabarits.langueManquante", { langues: "ar" })),
    ).toBeTruthy();
    expect(
      within(titre).getByText(dit("tour.gabarits.versions", { count: 2, depuis: "01/02/2026" })),
    ).toBeTruthy();
  });

  it("la recherche réduit la liste à la clé demandée", async () => {
    tour.gabarits.mockResolvedValue(GABARITS);
    monter(LesGabaritsDeCourriel);
    await screen.findByText("essai.titre");
    fireEvent.change(screen.getByLabelText(dit("tour.gabarits.chercher")), {
      target: { value: "seul" },
    });
    expect(screen.queryByText("essai.titre")).toBeNull();
    expect(screen.getByText("essai.seul")).toBeTruthy();
  });
});

// ------------------------------------------------------------------------------------------ opérateurs
const OPERATEURS = [
  {
    user_id: "u1",
    email: "operatrice@essai.local",
    nom: "Opératrice d'essai",
    depuis: "2026-11-01T10:00:00.000Z",
    par_email: null,
    note: "recette",
    acces_total: true,
  },
  {
    user_id: "u2",
    email: "second@essai.local",
    nom: null,
    depuis: "2026-11-15T10:00:00.000Z",
    par_email: "operatrice@essai.local",
    note: null,
    acces_total: false,
  },
];

describe("TOU-12 · les opérateurs", () => {
  for (const l of LANGUES) {
    it(`${l} : qui, depuis quand, par qui, avec ou sans accès total ; un seul rôle, dit comme tel`, async () => {
      langue.courante = l;
      tour.operateurs.mockResolvedValue(OPERATEURS);
      const { container } = monter(LesOperateurs);
      expect(await screen.findByText("second@essai.local")).toBeTruthy();
      expect(screen.getByText(dit("tour.operateurs.roleUnique"))).toBeTruthy();
      const premier = container.querySelector('[data-operateur="u1"]')!;
      const second = container.querySelector('[data-operateur="u2"]')!;
      expect(
        within(premier as HTMLElement).getByText(dit("tour.operateurs.accesTotal")),
      ).toBeTruthy();
      expect(
        within(second as HTMLElement).queryByText(dit("tour.operateurs.accesTotal")),
      ).toBeNull();
      expect(premier.textContent).toContain("01/11/2026");
      sansCleBrute(container);
    });
  }
});

// ------------------------------------------------------------------------------------------ catalogue
const CATALOGUE = {
  jour: "2026-12-01",
  total: 3,
  par_confiance: { confirme: 1, a_confirmer: 1, non_trouve: 1 },
  packs: [
    {
      juridiction: "TN",
      version: "2026.1",
      depuis: "2026-01-01",
      jusqu_au: null,
      source: "Source d'essai (TEST FICTIF)",
      devise: "TND",
      ratifie: false,
      ratifie_le: null,
    },
  ],
  lignes: [
    {
      domaine: "tva" as const,
      juridiction: "TN",
      code: "TVA_ESSAI",
      libelle: "Taux d'essai",
      valeur: "12 %",
      source: "Texte d'essai, art. 1",
      autorite: "texte",
      confiance: "confirme" as const,
      depuis: "2026-01-01",
      jusqu_au: null,
      note: null,
      en_vigueur: true,
    },
    {
      domaine: "parametre" as const,
      juridiction: "TN",
      code: "RAS_ESSAI",
      libelle: "Retenue d'essai",
      valeur: "1.5",
      source: "Doctrine d'essai",
      autorite: "doctrine",
      confiance: "a_confirmer" as const,
      depuis: "2026-01-01",
      jusqu_au: null,
      note: "À faire confirmer par l'expert",
      en_vigueur: true,
    },
    {
      domaine: "parametre" as const,
      juridiction: "TN",
      code: "TIMBRE_ESSAI",
      libelle: "Timbre d'essai",
      valeur: "—",
      source: "",
      autorite: "lecture",
      confiance: "non_trouve" as const,
      depuis: "2026-01-01",
      jusqu_au: null,
      note: null,
      en_vigueur: true,
    },
  ],
};

describe("TOU-14 · le catalogue des références", () => {
  for (const l of LANGUES) {
    it(`${l} : valeur, source, date et confiance ; l'incertain dit tel quel ; un pack non ratifié le dit`, async () => {
      langue.courante = l;
      tour.catalogue.mockResolvedValue(CATALOGUE);
      const { container } = monter(LeCatalogueDeReferences);
      const tva = (await screen.findByText("TVA_ESSAI")).closest("[data-reference]") as HTMLElement;
      expect(within(tva).getByText("12 %")).toBeTruthy();
      expect(within(tva).getByText("Texte d'essai, art. 1")).toBeTruthy();
      expect(tva.textContent).toContain("01/01/2026");
      expect(within(tva).getByText(dit("tour.catalogue.confiance.confirme"))).toBeTruthy();
      const ras = screen.getByText("RAS_ESSAI").closest("[data-reference]") as HTMLElement;
      expect(ras.getAttribute("data-confiance")).toBe("a_confirmer");
      expect(within(ras).getByText(dit("tour.catalogue.confiance.a_confirmer"))).toBeTruthy();
      const timbre = screen.getByText("TIMBRE_ESSAI").closest("[data-reference]") as HTMLElement;
      expect(within(timbre).getByText(dit("tour.catalogue.confiance.non_trouve"))).toBeTruthy();
      // Une valeur absente n'est pas inventée : le tiret de la base reste, et la source manquante se dit.
      expect(within(timbre).getByText(dit("tour.catalogue.sansSource"))).toBeTruthy();
      expect(screen.getByText(dit("tour.catalogue.pack.nonRatifie"))).toBeTruthy();
      sansCleBrute(container);
    });
  }

  it("filtre par confiance, recherche par code, et pagine", async () => {
    tour.catalogue.mockResolvedValue({ ...CATALOGUE, total: 250 });
    monter(LeCatalogueDeReferences);
    await screen.findByText("TVA_ESSAI");
    fireEvent.change(screen.getByLabelText(dit("tour.catalogue.confiance")), {
      target: { value: "non_trouve" },
    });
    await waitFor(() =>
      expect(tour.catalogue).toHaveBeenLastCalledWith(
        expect.objectContaining({ confiance: "non_trouve", decalage: 0 }),
      ),
    );
    fireEvent.change(screen.getByLabelText(dit("tour.catalogue.chercher")), {
      target: { value: "RAS" },
    });
    await waitFor(() =>
      expect(tour.catalogue).toHaveBeenLastCalledWith(
        expect.objectContaining({ recherche: "RAS", decalage: 0 }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: dit("tour.catalogue.suivant") }));
    await waitFor(() =>
      expect(tour.catalogue).toHaveBeenLastCalledWith(expect.objectContaining({ decalage: 100 })),
    );
  });

  it("ne propose aucune modification : une référence ne se saisit pas ici", async () => {
    tour.catalogue.mockResolvedValue(CATALOGUE);
    const { container } = monter(LeCatalogueDeReferences);
    await screen.findByText("TVA_ESSAI");
    expect(
      container.querySelectorAll("input:not([type=search]):not([type=text]), textarea").length,
    ).toBe(0);
  });
});

// ------------------------------------------------------------------------------------------ support
const CLIENT = {
  organisation: {
    id: "o1",
    nom: "PME du support",
    kind: "pme",
    matricule: "0000000A/A/M/000",
    juridiction: "TN",
    devise: "TND",
    archivee: false,
  },
  licence: { offre_code: "solo", statut: "active" },
  membres: { dirigeant: 1, comptable: 2 },
  bibliotheque: { documents: 12, transmis_mois: 3, dernier_depot_le: "2026-11-30T09:00:00.000Z" },
};

describe("TOU-13 · le support voit un client sans le devenir", () => {
  for (const l of LANGUES) {
    it(`${l} : on cherche, on dit pourquoi, on voit des nombres — et la consultation est annoncée journalisée`, async () => {
      langue.courante = l;
      tour.chercherOrganisations.mockResolvedValue([
        {
          organisation_id: "o1",
          nom: "PME du support",
          matricule: "0000000A/A/M/000",
          juridiction: "TN",
          devise: "TND",
        },
      ]);
      tour.consulterUnClient.mockResolvedValue(CLIENT);
      const { container } = monter(LeSupport);
      expect(screen.getByText(dit("tour.support.journalise"))).toBeTruthy();
      fireEvent.change(screen.getByLabelText(dit("tour.support.chercher")), {
        target: { value: "support" },
      });
      fireEvent.click(await screen.findByRole("button", { name: /PME du support/ }));
      const consulter = screen.getByRole("button", { name: dit("tour.support.consulter") });
      // Sans motif, rien ne part.
      expect((consulter as HTMLButtonElement).disabled).toBe(true);
      fireEvent.change(screen.getByLabelText(dit("common.motif")), {
        target: { value: "Appel du client" },
      });
      fireEvent.click(consulter);
      await waitFor(() =>
        expect(tour.consulterUnClient).toHaveBeenCalledWith("o1", "Appel du client"),
      );
      const vue = (await screen.findByText(dit("tour.support.lectureSeule"))).closest(
        "[data-support-vue]",
      ) as HTMLElement;
      expect(vue.textContent).toContain("12");
      expect(vue.textContent).toContain("30/11/2026");
      expect(vue.textContent).toContain("solo");
      sansCleBrute(container);
    });
  }

  it("un refus de la base se dit sans le détail du moteur", async () => {
    tour.chercherOrganisations.mockResolvedValue([
      {
        organisation_id: "o1",
        nom: "PME du support",
        matricule: null,
        juridiction: "TN",
        devise: "TND",
      },
    ]);
    tour.consulterUnClient.mockRejectedValue(new ErreurApi("refus.introuvable.organisation", 404));
    monter(LeSupport);
    fireEvent.change(screen.getByLabelText(dit("tour.support.chercher")), {
      target: { value: "pme" },
    });
    fireEvent.click(await screen.findByRole("button", { name: /PME du support/ }));
    fireEvent.change(screen.getByLabelText(dit("common.motif")), { target: { value: "Appel" } });
    fireEvent.click(screen.getByRole("button", { name: dit("tour.support.consulter") }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/refus\.introuvable\.organisation/)).toBeNull();
  });
});

describe("TOU-10 à TOU-14 · la parité fr/en/ar", () => {
  const NOUVELLES =
    /^tour\.(journal|gabarits|operateurs|support|catalogue)\.|^tour\.menu\.(controle|journal|gabarits|operateurs|support|catalogue)$/;
  const cles = Object.keys(MESSAGES.fr).filter((k) => NOUVELLES.test(k));
  const variables = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  it("chaque clé existe dans les trois langues, avec les mêmes variables, et l'arabe ne recopie pas le français", () => {
    expect(cles.length).toBeGreaterThan(50);
    const dict = MESSAGES as unknown as Record<"fr" | "en" | "ar", Record<string, string>>;
    const manques = cles.filter((k) => !dict.en[k]?.trim() || !dict.ar[k]?.trim());
    expect(manques).toEqual([]);
    const variablesDifferentes = cles.filter(
      (k) =>
        JSON.stringify(variables(dict.fr[k]!)) !== JSON.stringify(variables(dict.en[k]!)) ||
        JSON.stringify(variables(dict.fr[k]!)) !== JSON.stringify(variables(dict.ar[k]!)),
    );
    expect(variablesDifferentes).toEqual([]);
    expect(cles.filter((k) => dict.ar[k] === dict.fr[k])).toEqual([]);
  });
});
