// @vitest-environment jsdom
/**
 * Tour › À traiter, familles du lot S1b : chaque état nommé a sa ligne, sa cause et sa porte ; un état
 * dont la porte est ailleurs le dit. Données d'essai manifestement fictives.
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

const ligne = (famille: string, porte: string | null, cle: string): LigneATraiter => ({
  famille,
  objet_id: `o-${famille}`,
  societe: "s-1",
  montant: null,
  devise: null,
  depuis: "2026-11-25T10:00:00Z",
  cle_du_refus: cle,
  porte,
});

const LIGNES: LigneATraiter[] = [
  ligne(
    "notification_sans_destinataire",
    "plateforme.blocage_clore",
    "refus.notification.sans_destinataire",
  ),
  ligne("courriel_en_echec", "plateforme.notification_reposter", "refus.courriel.remise_en_echec"),
  ligne("courriel_bloque", "plateforme.relance_reprendre", "refus.relances.plafond_atteint"),
  ligne("descente_refusee", "plateforme.descente_reprogrammer", "refus.offre.descente_interdite"),
  ligne("echeance_sans_fuseau", "public.cabinet_fuseau_definir", "refus.fuseau.dossier_non_defini"),
  ligne("notification_paiement_rejetee", null, "refus.paiement.notifications_rejetees"),
  ligne("recharge_automatique_inoperante", null, "refus.recharge.automatique_sans_debit"),
];

const tour = {
  aTraiter: vi.fn(async () => LIGNES),
  aTraiterResume: vi.fn(async () => ({ n: LIGNES.length, plus_ancien: null, par_famille: {} })),
  blocageClore: vi.fn(async () => ({})),
  notificationReposter: vi.fn(async () => ({})),
  relanceReprendre: vi.fn(async () => ({})),
  descenteReprogrammer: vi.fn(async () => ({})),
  descenteClore: vi.fn(async () => ({})),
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

const ligneDe = (famille: string) =>
  document.querySelector(`[data-a-traiter-ligne="${famille}"]`) as HTMLElement;

async function agir(famille: string, geste: string, motif = "Décision signée") {
  const l = ligneDe(famille);
  fireEvent.click(
    Array.from(l.querySelectorAll("button")).find(
      (b) => b.textContent === `tour.atraiter.geste.${geste}`,
    )!,
  );
  fireEvent.change(l.querySelector("input")!, { target: { value: motif } });
  fireEvent.click(
    Array.from(l.querySelectorAll("button")).find(
      (b) => b.textContent === "tour.atraiter.valider",
    )!,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("la tour liste les états nommés de S1b", () => {
  it("chaque famille a sa ligne et sa cause en clé de message", async () => {
    monter();
    await screen.findByText("tour.atraiter.famille.notification_sans_destinataire");
    for (const l of LIGNES) {
      expect(ligneDe(l.famille), l.famille).toBeTruthy();
      expect(ligneDe(l.famille).textContent).toContain(l.cle_du_refus!);
    }
  });

  it("un état dont la porte est ailleurs le dit, sans geste faux", async () => {
    monter();
    await screen.findByText("tour.atraiter.famille.echeance_sans_fuseau");
    for (const f of [
      "echeance_sans_fuseau",
      "notification_paiement_rejetee",
      "recharge_automatique_inoperante",
    ]) {
      expect(ligneDe(f).textContent).toContain("tour.atraiter.porte_ailleurs");
      expect(ligneDe(f).querySelectorAll("button")).toHaveLength(0);
    }
  });

  it("les portes de la tour partent nominativement avec leur motif", async () => {
    monter();
    await screen.findByText("tour.atraiter.famille.notification_sans_destinataire");
    await agir("notification_sans_destinataire", "clore");
    await waitFor(() =>
      expect(tour.blocageClore).toHaveBeenCalledWith(
        "notification_sans_destinataire",
        "o-notification_sans_destinataire",
        "Décision signée",
      ),
    );
    await agir("courriel_en_echec", "reposter");
    await waitFor(() =>
      expect(tour.notificationReposter).toHaveBeenCalledWith(
        "o-courriel_en_echec",
        "Décision signée",
      ),
    );
    await agir("courriel_bloque", "reprendre_relance");
    await waitFor(() =>
      expect(tour.relanceReprendre).toHaveBeenCalledWith("o-courriel_bloque", "Décision signée"),
    );
    await agir("descente_refusee", "reprogrammer");
    await waitFor(() =>
      expect(tour.descenteReprogrammer).toHaveBeenCalledWith(
        "o-descente_refusee",
        "Décision signée",
      ),
    );
  });

  it("une descente refusée se clôt aussi, par une décision signée", async () => {
    monter();
    await screen.findByText("tour.atraiter.famille.descente_refusee");
    await agir("descente_refusee", "clore_descente");
    await waitFor(() =>
      expect(tour.descenteClore).toHaveBeenCalledWith("o-descente_refusee", "Décision signée"),
    );
  });
});
