// @vitest-environment jsdom
/**
 * Tour › À traiter (lot S1, R8) : la liste dit tout ce qui attend une personne, la cause nommée, le
 * geste que la base offre ; un geste exige un motif, part nominativement vers la porte, et la liste se
 * relit. Données d'essai manifestement fictives.
 */
import type { LigneATraiter } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));

const LIGNES: LigneATraiter[] = [
  {
    famille: "paiement_a_regulariser",
    objet_id: "p-1",
    societe: "s-1",
    montant: "119.000",
    devise: "TND",
    depuis: "2026-11-20T10:00:00Z",
    cle_du_refus: "refus.regularisation.cause_inconnue",
    porte: "plateforme.paiement_reprendre",
  },
  {
    famille: "passage_en_erreur",
    objet_id: "l-1",
    societe: "s-2",
    montant: null,
    devise: null,
    depuis: "2026-11-21T10:00:00Z",
    cle_du_refus: "refus.facturation.destinataire_sans_nom",
    porte: "plateforme.facturation_rejouer",
  },
  {
    famille: "solde_crediteur",
    objet_id: "l-2",
    societe: "s-3",
    montant: "10.000",
    devise: "TND",
    depuis: null,
    cle_du_refus: null,
    porte: null,
  },
];

const tour = {
  aTraiter: vi.fn(async () => LIGNES),
  aTraiterResume: vi.fn(async () => ({ n: 3, plus_ancien: null, par_famille: {} })),
  paiementReprendre: vi.fn(async () => ({})),
  facturationRejouer: vi.fn(async () => ({})),
  demandeReglerHorsLigne: vi.fn(async () => ({})),
  demandeProlonger: vi.fn(async () => ({})),
  virementConstater: vi.fn(async () => ({})),
  licenceRattacher: vi.fn(async () => ({})),
  licenceDesignerTitulaire: vi.fn(async () => ({})),
  echeanceDemander: vi.fn(async () => ({})),
  echeancePasserEnPertes: vi.fn(async () => ({})),
  reglerFacturationAuto: vi.fn(async () => ({})),
  facturationRattraper: vi.fn(async () => ({})),
  courrielTransmettre: vi.fn(async () => ({})),
  reglerTransactionnel: vi.fn(async () => ({})),
  notificationInconnueClasser: vi.fn(async () => ({})),
};
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { LesChosesATraiter } from "../a-traiter";

function monter() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <LesChosesATraiter />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("la tour liste ce qui attend une personne", () => {
  it("une ligne par objet, sa famille, sa cause nommée ; sans porte, elle le dit au lieu de se taire", async () => {
    monter();
    await screen.findByText("tour.atraiter.famille.paiement_a_regulariser");
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText(/refus\.facturation\.destinataire_sans_nom/)).toBeTruthy();
    expect(screen.getByText("tour.atraiter.sans_porte")).toBeTruthy();
  });

  it("un geste exige un motif, part vers sa porte avec lui, et la liste se relit", async () => {
    monter();
    await screen.findByText("tour.atraiter.famille.paiement_a_regulariser");
    fireEvent.click(screen.getByRole("button", { name: "tour.atraiter.geste.reprendre" }));
    const valider = screen.getByRole("button", {
      name: "tour.atraiter.valider",
    }) as HTMLButtonElement;
    expect(valider.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("common.motif"), {
      target: { value: "Série rétablie" },
    });
    expect(valider.disabled).toBe(false);
    fireEvent.click(valider);
    await waitFor(() =>
      expect(tour.paiementReprendre).toHaveBeenCalledWith("p-1", "Série rétablie"),
    );
    await waitFor(() => expect(tour.aTraiter.mock.calls.length).toBeGreaterThan(1));
  });

  it("une licence en erreur se rejoue sur le périmètre PME, une comptabilité sur le sien", async () => {
    monter();
    await screen.findByText("tour.atraiter.famille.passage_en_erreur");
    fireEvent.click(screen.getByRole("button", { name: "tour.atraiter.geste.rejouer" }));
    fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: "Nom rétabli" } });
    fireEvent.click(screen.getByRole("button", { name: "tour.atraiter.valider" }));
    await waitFor(() =>
      expect(tour.facturationRejouer).toHaveBeenCalledWith("pme", "l-1", "Nom rétabli"),
    );
  });
});

/**
 * Les portes du lot S1a : chaque famille offre ses gestes d'après la porte que la base nomme, les champs
 * que la porte prend, un motif obligatoire, et part vers la bonne méthode du dépôt avec ses arguments.
 */
const ligne = (
  famille: string,
  objet_id: string,
  porte: string,
  extra: Partial<LigneATraiter> = {},
) =>
  ({
    famille,
    objet_id,
    societe: null,
    montant: null,
    devise: null,
    depuis: "2026-10-01T00:00:00Z",
    cle_du_refus: null,
    porte,
    ...extra,
  }) satisfies LigneATraiter;

async function ouvrir(lignes: LigneATraiter[], geste: string) {
  tour.aTraiter.mockImplementation(async () => lignes);
  monter();
  await screen.findByRole("button", { name: `tour.atraiter.geste.${geste}` });
  fireEvent.click(screen.getByRole("button", { name: `tour.atraiter.geste.${geste}` }));
}

const motifEt = (valider = true) => {
  fireEvent.change(screen.getByLabelText("common.motif"), {
    target: { value: "Motif de la tour" },
  });
  if (valider) fireEvent.click(screen.getByRole("button", { name: "tour.atraiter.valider" }));
};

const champ = (cle: string) => screen.getByLabelText(new RegExp(`^tour\\.atraiter\\.${cle}`));

describe("les portes du lot S1a, de la ligne à la méthode du dépôt", () => {
  afterEach(() => {
    tour.aTraiter.mockImplementation(async () => LIGNES);
  });

  it("une montée qui attend son virement : règlement reçu hors ligne, sans délai à prolonger", async () => {
    const l = [ligne("montee_a_regler", "m-1", "plateforme.demande_regler_hors_ligne")];
    await ouvrir(l, "regler_hors_ligne");
    expect(screen.getByText("tour.atraiter.famille.montee_a_regler")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "tour.atraiter.geste.prolonger" })).toBeNull();
    fireEvent.change(champ("montant"), { target: { value: "59.000" } });
    fireEvent.change(champ("date"), { target: { value: "2026-12-10" } });
    fireEvent.change(champ("reference"), { target: { value: "VIR-M" } });
    motifEt();
    await waitFor(() =>
      expect(tour.demandeReglerHorsLigne).toHaveBeenCalledWith(
        "m-1",
        "59.000",
        "2026-12-10",
        "VIR-M",
        "Motif de la tour",
      ),
    );
  });

  it("un dossier fermé : règlement reçu hors ligne (montant, date, référence) ou délai prolongé", async () => {
    const l = [ligne("dossier_ferme_impaye", "d-1", "plateforme.demande_regler_hors_ligne")];
    await ouvrir(l, "regler_hors_ligne");
    const valider = screen.getByRole("button", {
      name: "tour.atraiter.valider",
    }) as HTMLButtonElement;
    fireEvent.change(champ("montant"), { target: { value: "119.000" } });
    fireEvent.change(champ("date"), { target: { value: "2026-11-30" } });
    fireEvent.change(champ("reference"), { target: { value: "VIR-1" } });
    expect(valider.disabled).toBe(true);
    motifEt();
    await waitFor(() =>
      expect(tour.demandeReglerHorsLigne).toHaveBeenCalledWith(
        "d-1",
        "119.000",
        "2026-11-30",
        "VIR-1",
        "Motif de la tour",
      ),
    );
    cleanup();
    await ouvrir(l, "prolonger");
    fireEvent.change(champ("jusqu_au"), { target: { value: "2026-12-15" } });
    motifEt();
    await waitFor(() =>
      expect(tour.demandeProlonger).toHaveBeenCalledWith("d-1", "2026-12-15", "Motif de la tour"),
    );
  });

  it("un relevé : le virement reçu se constate, quel qu'en soit le montant", async () => {
    await ouvrir(
      [ligne("releve_partiel", "r-1", "plateforme.virement_constater")],
      "constater_virement",
    );
    fireEvent.change(champ("montant"), { target: { value: "50.000" } });
    fireEvent.change(champ("date"), { target: { value: "2026-11-29" } });
    fireEvent.change(champ("reference"), { target: { value: "VIR-2" } });
    motifEt();
    await waitFor(() =>
      expect(tour.virementConstater).toHaveBeenCalledWith(
        "r-1",
        "50.000",
        "2026-11-29",
        "VIR-2",
        "Motif de la tour",
      ),
    );
  });

  it("une licence sans société se rattache, sans titulaire nommable se donne à un autre", async () => {
    await ouvrir(
      [ligne("licence_sans_societe", "l-1", "plateforme.licence_rattacher")],
      "rattacher",
    );
    fireEvent.change(champ("societe"), { target: { value: "s-9" } });
    motifEt();
    await waitFor(() =>
      expect(tour.licenceRattacher).toHaveBeenCalledWith("l-1", "s-9", "Motif de la tour"),
    );
    cleanup();
    await ouvrir(
      [ligne("licence_sans_titulaire", "l-2", "plateforme.licence_designer_titulaire")],
      "designer_titulaire",
    );
    fireEvent.change(champ("titulaire"), { target: { value: "u-3" } });
    motifEt();
    await waitFor(() =>
      expect(tour.licenceDesignerTitulaire).toHaveBeenCalledWith("l-2", "u-3", "Motif de la tour"),
    );
  });

  it("une échéance hors fenêtre se demande ou se passe en pertes, pour le jour que la base date", async () => {
    const l = [
      ligne("echeance_hors_fenetre", "c-1", "plateforme.echeance_demander", {
        depuis: "2026-10-01T00:00:00Z",
      }),
    ];
    await ouvrir(l, "echeance_demander");
    motifEt();
    await waitFor(() =>
      expect(tour.echeanceDemander).toHaveBeenCalledWith("c-1", "2026-10-01", "Motif de la tour"),
    );
    cleanup();
    await ouvrir(l, "echeance_en_pertes");
    motifEt();
    await waitFor(() =>
      expect(tour.echeancePasserEnPertes).toHaveBeenCalledWith(
        "c-1",
        "2026-10-01",
        "Motif de la tour",
      ),
    );
  });

  it("un périmètre coupé se rouvre (mois de rattrapage) ou se rattrape, sur son périmètre", async () => {
    await ouvrir(
      [ligne("perimetre_coupe_cabinets", "g-1", "plateforme.facturation_auto_regler")],
      "rouvrir",
    );
    fireEvent.change(champ("rattrapage"), { target: { value: "2" } });
    motifEt();
    await waitFor(() =>
      expect(tour.reglerFacturationAuto).toHaveBeenCalledWith(
        "cabinets",
        true,
        2,
        "Motif de la tour",
      ),
    );
    cleanup();
    await ouvrir(
      [ligne("perimetre_coupe_pme", "g-2", "plateforme.facturation_auto_regler")],
      "rattraper",
    );
    motifEt();
    await waitFor(() =>
      expect(tour.facturationRattraper).toHaveBeenCalledWith("pme", "Motif de la tour"),
    );
  });

  it("un courriel de facture arrêté s'envoie une fois, ou la décision du CEO se pose", async () => {
    const l = [
      ligne("courriel_transactionnel_abandonne", "e-1", "plateforme.courriel_transmettre"),
    ];
    await ouvrir(l, "courriel_transmettre");
    motifEt();
    await waitFor(() =>
      expect(tour.courrielTransmettre).toHaveBeenCalledWith("e-1", "Motif de la tour"),
    );
    cleanup();
    await ouvrir(l, "passer_outre");
    motifEt();
    await waitFor(() =>
      expect(tour.reglerTransactionnel).toHaveBeenCalledWith("e-1", true, "Motif de la tour"),
    );
  });

  it("une notification de paiement inconnue se clôt : argent constaté, ou rien de débité", async () => {
    const l = [ligne("notification_inconnue", "n-1", "plateforme.notification_inconnue_classer")];
    await ouvrir(l, "notification_sans_argent");
    motifEt();
    await waitFor(() =>
      expect(tour.notificationInconnueClasser).toHaveBeenCalledWith(
        "n-1",
        "sans_argent",
        "Motif de la tour",
      ),
    );
  });

  it("cibles tactiles de 44 px : chaque geste, chaque champ et la validation", async () => {
    await ouvrir(
      [ligne("dossier_ferme_impaye", "d-1", "plateforme.demande_regler_hors_ligne")],
      "regler_hors_ligne",
    );
    const cibles = [
      ...screen.getAllByRole("button"),
      champ("montant"),
      champ("date"),
      screen.getByLabelText("common.motif"),
    ];
    for (const c of cibles) expect(c.className).toContain("min-h-11");
    // Les champs de saisie technique se lisent de gauche à droite, même dans une page en arabe.
    expect(champ("montant").getAttribute("dir")).toBe("ltr");
  });
});
