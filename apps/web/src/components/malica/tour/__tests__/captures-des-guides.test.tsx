// @vitest-environment jsdom
/**
 * Tour › « Captures des guides » : une ligne par étape du pas-à-pas, dite absente tant que sa
 * capture n'est pas déposée ; déposer un fichier l'envoie pour cette étape, sous son nom.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const capture = vi.hoisted(() => ({
  lire: vi.fn(async () => null as Blob | null),
  deposer: vi.fn(async () => "a".repeat(64)),
}));
vi.mock("@/lib/capture-du-guide", () => ({
  lireUneCapture: capture.lire,
  deposerUneCapture: capture.deposer,
}));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle }) }));

import { ETAPES_EN_IMAGES } from "@/lib/etapes-du-guide";

import { LesCapturesDesGuides } from "../captures-des-guides";

afterEach(cleanup);

describe("les captures des guides", () => {
  it("liste chaque étape, absente, et dépose un fichier sous le nom de l'étape", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LesCapturesDesGuides />
      </QueryClientProvider>,
    );
    const etapes = ETAPES_EN_IMAGES["odoo"]!;
    // Chaque étape se dit absente une fois SA capture lue, pas avant.
    await waitFor(() =>
      expect(screen.getAllByText("tour.guides.absente")).toHaveLength(etapes.length),
    );
    const champ = document.querySelectorAll<HTMLInputElement>('input[type="file"]')[0]!;
    const fichier = new File(["x"], "capture.png", { type: "image/png" });
    fireEvent.change(champ, { target: { files: [fichier] } });
    await waitFor(() =>
      expect(capture.deposer).toHaveBeenCalledWith("odoo", etapes[0]!.image, fichier),
    );
    expect(await screen.findByText("tour.guides.deposee")).toBeTruthy();
  });
});
