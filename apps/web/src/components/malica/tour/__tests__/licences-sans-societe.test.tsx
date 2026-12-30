// @vitest-environment jsdom
/**
 * Tour › Licences et À traiter (6 décembre 2026) : chaque licence est listée, celle sans société et
 * celle aux sociétés toutes archivées marquées ; ses demandes impayées se voient et se retirent ; un
 * geste dit son effet en une ligne, puis se confirme avec un motif. Données d'essai manifestement fictives.
 */
import type { LicenceVueDeLaTour, LigneATraiter } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));

const SANS_SOCIETE: LicenceVueDeLaTour = {
  licence_id: "l-orpheline",
  titulaire: "u-1",
  titulaire_nom: "Titulaire Fictif",
  titulaire_email: "titulaire@essai.local",
  offre_code: "solo",
  statut: "active",
  motif_suspension: null,
  nee_le: "2026-11-27T09:00:00Z",
  etat_societes: "sans_societe",
  societes: [],
  demandes: [
    {
      demande_id: "d-1",
      paiement_id: "p-1",
      montant_ttc: "59.500",
      devise: "TND",
      du: "2026-11-27",
      au: "2026-12-26",
      cree_le: "2026-12-04T09:03:42Z",
      etat: "a_payer",
    },
  ],
  lectures_droit: null,
  lectures_consommees: null,
  sieges_occupes: null,
  recharges_disponibles: null,
  essai_fin: null,
};

const ARCHIVEES: LicenceVueDeLaTour = {
  ...SANS_SOCIETE,
  licence_id: "l-archivee",
  statut: "suspendue",
  motif_suspension: "sans_societe_vivante",
  etat_societes: "toutes_archivees",
  societes: [
    { id: "s-arch", nom: "Société Archivée Fictive", archivee_le: "2026-12-01T10:00:00Z" },
  ],
  demandes: [],
};

const SERVIE: LicenceVueDeLaTour = {
  ...SANS_SOCIETE,
  licence_id: "l-servie",
  etat_societes: "servie",
  societes: [{ id: "s-1", nom: "Société Active Fictive", archivee_le: null }],
  demandes: [],
  lectures_droit: 100,
  lectures_consommees: 3,
  sieges_occupes: 0,
  recharges_disponibles: 0,
  essai_fin: "2026-12-31",
};

const LIGNES: LigneATraiter[] = [
  {
    famille: "licence_sans_societe",
    objet_id: "l-orpheline",
    societe: null,
    montant: "59.500",
    devise: "TND",
    depuis: "2026-12-04T09:03:42Z",
    cle_du_refus: "refus.facturation.licence_sans_societe",
    porte: "plateforme.licence_rattacher",
  },
  {
    famille: "demande_sans_societe",
    objet_id: "d-1",
    societe: null,
    montant: "59.500",
    devise: "TND",
    depuis: "2026-12-04T09:03:42Z",
    cle_du_refus: "refus.facturation.licence_sans_societe",
    porte: "plateforme.demande_retirer",
  },
  {
    famille: "licence_toutes_archivees",
    objet_id: "l-archivee",
    societe: "s-arch",
    montant: null,
    devise: null,
    depuis: "2026-11-27T09:00:00Z",
    cle_du_refus: "refus.facturation.licence_toutes_archivees",
    porte: "plateforme.licence_resilier",
  },
];

const tour = {
  licences: vi.fn(async () => [SANS_SOCIETE, ARCHIVEES, SERVIE]),
  aTraiter: vi.fn(async () => LIGNES),
  aTraiterResume: vi.fn(async () => ({ n: 3, plus_ancien: null, par_famille: {} })),
  demandeRetirer: vi.fn(async () => ({ change: true })),
  licenceResilier: vi.fn(async () => ({ change: true })),
  suspendre: vi.fn(async () => ({})),
  reprendre: vi.fn(async () => ({})),
  licenceRattacher: vi.fn(async () => ({})),
  archiverOrganisation: vi.fn(async () => ({})),
  reactiverOrganisation: vi.fn(async () => ({})),
  essaiProlonger: vi.fn(async () => ({})),
};
/* Le nom de l'offre vient du catalogue (`ref.offres.libelle`), jamais de son code. */
const facturation = {
  catalogueDesOffres: vi.fn(async () => [{ code: "solo", libelle: "Offre Solo Fictive" }]),
};
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ tour, facturation }),
}));

import { LesChosesATraiter } from "../a-traiter";
import { LesLicences } from "../licences";

function monter(e: ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{e}</QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("la carte des licences ne tait aucune licence", () => {
  it("la licence sans société et celle aux sociétés archivées sont marquées, avec titulaire et demande", async () => {
    const { container } = monter(<LesLicences />);
    await waitFor(() => expect(container.querySelectorAll("[data-licence]")).toHaveLength(3));
    const orpheline = container.querySelector<HTMLElement>('[data-licence="l-orpheline"]')!;
    expect(within(orpheline).getByText("tour.licences.sans_societe")).toBeTruthy();
    // Aucune société : la ligne le dit en toutes lettres (branche « licence sans société vivante »).
    expect(within(orpheline).getByText("tour.licences.aucune_societe")).toBeTruthy();
    expect(orpheline.textContent).toContain("Titulaire Fictif");
    expect(orpheline.textContent).toContain("titulaire@essai.local");
    expect(orpheline.querySelector('[data-demande="d-1"]')?.textContent).toContain("59,500");
    const archivee = container.querySelector<HTMLElement>('[data-licence="l-archivee"]')!;
    expect(within(archivee).getByText("tour.licences.toutes_archivees")).toBeTruthy();
    // Suspendue d'elle-même, sa dernière société archivée : le motif se lit.
    expect(within(archivee).getByText("tour.licences.motif.sans_societe_vivante")).toBeTruthy();
    const servie = container.querySelector<HTMLElement>('[data-licence="l-servie"]')!;
    expect(servie.querySelector("[data-drapeau]")).toBeNull();
    // Une licence servie ne se résilie pas depuis la tour : le bouton n'est pas offert.
    expect(within(servie).queryByText("tour.atraiter.geste.resilier")).toBeNull();
  });

  it("nomme l'offre par son libellé du catalogue, pas par son code", async () => {
    const { container } = monter(<LesLicences />);
    const orpheline = () => container.querySelector<HTMLElement>('[data-licence="l-orpheline"]');
    await waitFor(() => expect(orpheline()?.textContent).toContain("Offre Solo Fictive"));
    expect(orpheline()!.textContent).not.toContain('"offre":"solo"');
  });

  it("retirer une demande : l'effet se dit d'abord, la confirmation exige un motif", async () => {
    const { container } = monter(<LesLicences />);
    await waitFor(() => expect(container.querySelector('[data-demande="d-1"]')).toBeTruthy());
    const demande = container.querySelector<HTMLElement>('[data-demande="d-1"]')!;
    fireEvent.click(within(demande).getByText("tour.atraiter.geste.retirer_demande"));
    expect(within(demande).getByText("tour.atraiter.effet.retirer_demande")).toBeTruthy();
    const confirmer = within(demande).getByText("tour.licences.confirmer") as HTMLButtonElement;
    expect(confirmer.disabled).toBe(true);
    fireEvent.change(within(demande).getByLabelText("common.motif"), {
      target: { value: "Licence sans société" },
    });
    fireEvent.click(confirmer);
    await waitFor(() =>
      expect(tour.demandeRetirer).toHaveBeenCalledWith("d-1", "Licence sans société"),
    );
  });

  it("archiver la dernière société active dit que la licence passera à traiter", async () => {
    const { container } = monter(<LesLicences />);
    await waitFor(() => expect(container.querySelector('[data-societe="s-1"]')).toBeTruthy());
    const societe = container.querySelector<HTMLElement>('[data-societe="s-1"]')!;
    fireEvent.click(within(societe).getByText("tour.licences.geste.archiver"));
    expect(within(societe).getByText("tour.licences.effet.archiver_derniere")).toBeTruthy();
  });
});

describe("à traiter nomme la licence sans société servie et sa demande", () => {
  it("chaque ligne porte ses gestes : retirer, suspendre, résilier, réactiver", async () => {
    const { container } = monter(<LesChosesATraiter />);
    await waitFor(() =>
      expect(container.querySelectorAll("[data-a-traiter-ligne]")).toHaveLength(3),
    );
    const ligne = (famille: string) =>
      container.querySelector<HTMLElement>(`[data-a-traiter-ligne="${famille}"]`)!;
    expect(
      within(ligne("licence_sans_societe")).getByText("tour.atraiter.geste.rattacher"),
    ).toBeTruthy();
    expect(
      within(ligne("licence_sans_societe")).getByText("tour.atraiter.geste.resilier"),
    ).toBeTruthy();
    expect(
      within(ligne("licence_toutes_archivees")).getByText("tour.atraiter.geste.reactiver_societe"),
    ).toBeTruthy();

    const demande = ligne("demande_sans_societe");
    fireEvent.click(within(demande).getByText("tour.atraiter.geste.retirer_demande"));
    expect(within(demande).getByText("tour.atraiter.effet.retirer_demande")).toBeTruthy();
    fireEvent.change(within(demande).getByLabelText("common.motif"), { target: { value: "m" } });
    fireEvent.click(within(demande).getByText("tour.atraiter.valider"));
    await waitFor(() => expect(tour.demandeRetirer).toHaveBeenCalledWith("d-1", "m"));

    const archivee = ligne("licence_toutes_archivees");
    fireEvent.click(within(archivee).getByText("tour.atraiter.geste.reactiver_societe"));
    fireEvent.change(within(archivee).getByLabelText("common.motif"), { target: { value: "m" } });
    fireEvent.click(within(archivee).getByText("tour.atraiter.valider"));
    await waitFor(() => expect(tour.reactiverOrganisation).toHaveBeenCalledWith("s-arch", "m"));

    const orpheline = ligne("licence_sans_societe");
    fireEvent.click(within(orpheline).getByText("tour.atraiter.geste.resilier"));
    expect(within(orpheline).getByText("tour.atraiter.effet.resilier")).toBeTruthy();
    fireEvent.change(within(orpheline).getByLabelText("common.motif"), { target: { value: "m" } });
    fireEvent.click(within(orpheline).getByText("tour.atraiter.valider"));
    await waitFor(() => expect(tour.licenceResilier).toHaveBeenCalledWith("l-orpheline", "m"));
  });

  it("l'essai ouvert d'une seule licence se prolonge jusqu'au jour choisi, motivé", async () => {
    const { container } = monter(<LesLicences />);
    await waitFor(() => expect(container.querySelectorAll("[data-licence]")).toHaveLength(3));
    expect(container.querySelector('[data-licence="l-orpheline"]')?.textContent).not.toContain(
      "tour.licences.geste.prolonger_essai",
    );
    const servie = container.querySelector<HTMLElement>('[data-licence="l-servie"]')!;
    expect(servie.querySelector("[data-essai-fin]")?.textContent).toContain("31/12/2026");
    // Aucune direction imposée autour de la date : en arabe, elle en mélangeait les chiffres.
    expect(servie.querySelector("[data-essai-fin]")?.textContent).not.toMatch(/[\u2066-\u2069]/);
    fireEvent.click(within(servie).getByText("tour.licences.geste.prolonger_essai"));
    const confirmer = within(servie).getByText("tour.licences.confirmer") as HTMLButtonElement;
    expect(confirmer.disabled).toBe(true);
    fireEvent.change(servie.querySelector('input[type="date"]')!, {
      target: { value: "2027-01-20" },
    });
    fireEvent.change(within(servie).getByLabelText("common.motif"), {
      target: { value: "Compte de démonstration du magasin" },
    });
    fireEvent.click(confirmer);
    await waitFor(() =>
      expect(tour.essaiProlonger).toHaveBeenCalledWith(
        "l-servie",
        "2027-01-20",
        "Compte de démonstration du magasin",
      ),
    );
  });
});
