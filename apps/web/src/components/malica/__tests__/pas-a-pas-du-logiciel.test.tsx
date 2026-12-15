// @vitest-environment jsdom
/**
 * Le guide d'un logiciel, étape par étape (maquette du 14 décembre 2026) : la carte ouvre son
 * étape, la capture montre ses zones entourées, Suivant avance jusqu'à « J'ai mes 2 fichiers ».
 * Une capture absente du serveur laisse l'étape en texte.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lireUneCapture = vi.hoisted(() => vi.fn());
vi.mock("@/lib/capture-du-guide", () => ({ lireUneCapture }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));

import { ETAPES_EN_IMAGES } from "@/lib/etapes-du-guide";

import { PasAPasDuLogiciel } from "../pas-a-pas-du-logiciel";

const etapes = ETAPES_EN_IMAGES["odoo"]!;
const onFermer = vi.fn();

function monter(depart: number) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PasAPasDuLogiciel
        logiciel="odoo"
        nom="Odoo"
        etapes={etapes}
        depart={depart}
        onFermer={onFermer}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  lireUneCapture.mockReset();
  onFermer.mockReset();
  URL.createObjectURL = vi.fn(() => "blob:capture");
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);

describe("le guide étape par étape", () => {
  it("ouvre l'étape demandée, sa capture et ses zones entourées", async () => {
    lireUneCapture.mockResolvedValue(new Blob(["x"], { type: "image/jpeg" }));
    monter(3);
    expect(screen.getByText("4 / 6")).toBeTruthy();
    const image = await screen.findByRole("img");
    expect(image.getAttribute("src")).toBe("blob:capture");
    expect(lireUneCapture).toHaveBeenCalledWith("odoo", "etape-4.jpg");
    expect(document.querySelectorAll(".cb-pas-zone")).toHaveLength(etapes[3]!.zones.length);
    expect(screen.getByText("cab.logiciel.guide.odoo.pas.4")).toBeTruthy();
  });

  it("avance, recule, et se ferme sur « J'ai mes 2 fichiers »", async () => {
    lireUneCapture.mockResolvedValue(null);
    monter(0);
    expect(screen.queryByRole("button", { name: "cab.logiciel.guide.pas.precedent" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "cab.logiciel.guide.pas.suivant" }));
    expect(screen.getByText("2 / 6")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "cab.logiciel.guide.pas.precedent" }));
    expect(screen.getByText("1 / 6")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: 'cab.logiciel.guide.pas.aller {"n":6}' }));
    fireEvent.click(screen.getByRole("button", { name: "cab.logiciel.guide.pas.fini" }));
    expect(onFermer).toHaveBeenCalledTimes(1);
  });

  it("une capture absente du serveur laisse l'étape en texte", async () => {
    lireUneCapture.mockResolvedValue(null);
    monter(0);
    expect(await screen.findByText("cab.logiciel.guide.odoo.sous.1")).toBeTruthy();
    await vi.waitFor(() => expect(document.querySelector(".cb-pas-capture")).toBeNull());
    expect(lireUneCapture).toHaveBeenCalledWith("odoo", "etape-1.jpg");
    expect(screen.queryByRole("img")).toBeNull();
  });
});
