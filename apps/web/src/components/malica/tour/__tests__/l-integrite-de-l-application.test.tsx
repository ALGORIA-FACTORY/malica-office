// @vitest-environment jsdom
/**
 * Tour › Intégrité de l'application (29 décembre 2026) : l'écran dit chaque champ du verdict dans la
 * langue, et ses trois autres états — en lecture, vide, en échec — ne se confondent pas.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ar } from "@malica/socle/messages-ar";
import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";
import type { IntegriteDeLaTour } from "@malica/socle/ports/repositories";

const integrite = vi.hoisted(() => vi.fn<() => Promise<unknown>>());

vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ tour: { integrite } }),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    locale: "fr",
    t: (cle: keyof typeof fr, p?: Record<string, string | number>) =>
      Object.entries(p ?? {}).reduce<string>(
        (s, [k, v]) => s.replace(`{${k}}`, String(v)),
        fr[cle] ?? cle,
      ),
  }),
}));

import { LIntegriteDeLApplication } from "../integrite-de-l-application";

const VUE: IntegriteDeLaTour = {
  jours: 90,
  compte: { ok: 12, refus: 1, erreur: 2 },
  derniers: [
    {
      id: 3,
      le: "2026-12-28T10:00:00Z",
      issue: "refus",
      societe: "Société d'essai",
      version: "0.2.175",
      detail: {
        concorde: false,
        motif: "perime",
        appareil: "certifie",
        application: "play_recognized",
        licence: "licensed",
        activite: "level_2",
        android: 35,
        play_protect: "possible_risk",
        risque_d_acces: "known_installed,unknown_capturing",
      },
    },
    {
      id: 2,
      le: "2026-12-27T10:00:00Z",
      issue: "ok",
      societe: null,
      version: null,
      detail: { concorde: true, motif: "ok", appareil: "fort", play_protect: "mot_nouveau" },
    },
    {
      id: 1,
      le: "2026-12-26T10:00:00Z",
      issue: "erreur",
      societe: null,
      version: null,
      detail: { erreur: "jeton Play illisible (403)" },
    },
  ],
};

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LIntegriteDeLApplication />
    </QueryClientProvider>,
  ).container;
}

afterEach(() => {
  cleanup();
  integrite.mockReset();
});

describe("Tour › Intégrité de l'application", () => {
  it("dit chaque champ du verdict, le compte par issue et la durée couverte", async () => {
    integrite.mockResolvedValue(VUE);
    const page = monter();
    expect(await screen.findByText(/en jours : 90/)).toBeTruthy();
    expect(page.querySelector('[data-chiffre="ok"] dd')?.textContent).toBe("12");
    expect(page.querySelector('[data-chiffre="refus"] dd')?.textContent).toBe("1");
    expect(page.querySelector('[data-chiffre="erreur"] dd')?.textContent).toBe("2");
    const refus = within(page.querySelector<HTMLElement>('[data-verdict="refus"]')!);
    for (const texte of [
      "Non conforme",
      "Société d'essai",
      "jeton périmé",
      "appareil certifié",
      "reconnue par Google Play",
      "installée depuis Google Play",
      "moyenne",
      "35",
      "application à risque possible",
      "application connue installée · autre application qui peut capturer l'écran",
    ]) {
      expect(refus.getByText(texte), texte).toBeTruthy();
    }
  });

  it("un contrôle conforme ne dit pas de motif, un champ absent n'est pas inventé, un mot nouveau se lit", async () => {
    integrite.mockResolvedValue(VUE);
    const page = monter();
    await screen.findByText(/en jours : 90/);
    const ok = page.querySelector<HTMLElement>('[data-verdict="ok"]')!;
    expect(ok.textContent).toContain("hors dossier");
    expect(ok.textContent).toContain("mot_nouveau");
    expect(ok.textContent).not.toContain("Motif");
    expect(ok.textContent).not.toContain("Activité récente");
    expect(page.querySelector('[data-verdict="erreur"]')?.textContent).toContain(
      "jeton Play illisible (403)",
    );
  });

  it("en lecture, il le dit", () => {
    integrite.mockReturnValue(new Promise(() => undefined));
    monter();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByText("Aucun contrôle reçu")).toBeNull();
  });

  it("sans contrôle, il dit ce qui apparaîtra", async () => {
    integrite.mockResolvedValue({
      jours: 90,
      compte: { ok: 0, refus: 0, erreur: 0 },
      derniers: [],
    });
    monter();
    expect(await screen.findByText("Aucun contrôle reçu")).toBeTruthy();
  });

  it("en échec, il le dit, et ne prétend pas qu'il n'y a rien", async () => {
    integrite.mockRejectedValue(new Error("refus.reserve.plateforme"));
    monter();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("Aucun contrôle reçu")).toBeNull();
  });

  it("chaque mot est dit en trois langues", () => {
    const cles = Object.keys(fr).filter((k) => k.startsWith("tour.integrite"));
    expect(cles.length).toBeGreaterThan(40);
    for (const cle of cles as Array<keyof typeof fr>) {
      expect(en[cle], cle).toBeTruthy();
      expect(ar[cle], cle).toBeTruthy();
    }
  });
});
