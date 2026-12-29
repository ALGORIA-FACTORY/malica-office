// @vitest-environment jsdom
/** « Se déconnecter » se fait sur l'appareil : hors ligne aussi, et sans rester en attente. */
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const deconnexion = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle }) }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ auth: { deconnexion } }),
}));

import { SeDeconnecter } from "@/components/malica/se-deconnecter";
import { ecouterLaDeconnexion } from "@/lib/transport/etat";

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

it("hors ligne, le geste aboutit et l'écran l'apprend", async () => {
  const partie = vi.fn();
  const retirer = ecouterLaDeconnexion(partie);
  onlineManager.setOnline(false);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SeDeconnecter />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button"));
  await waitFor(() => expect(partie).toHaveBeenCalledTimes(1));
  expect(deconnexion).toHaveBeenCalledTimes(1);
  expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(false);
  retirer();
});
