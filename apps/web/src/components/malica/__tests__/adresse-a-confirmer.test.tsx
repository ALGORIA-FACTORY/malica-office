// @vitest-environment jsdom
/**
 * ONB-19 : le bandeau « adresse à confirmer » ne dit jamais « un lien vient de
 * partir » (rien n'est parti si le courrier n'est pas configuré ou échoue), et
 * le renvoi dit ce qui s'est réellement passé.
 */
import { MESSAGES } from "@malica/socle/messages";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ adresseConfirmee: vi.fn(), renvoyerConfirmation: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ auth }) }));

import { AdresseAConfirmer } from "../AdresseAConfirmer";

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AdresseAConfirmer />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  auth.adresseConfirmee.mockResolvedValue(false);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AdresseAConfirmer", () => {
  it("le texte du bandeau n'affirme dans aucune langue qu'un lien vient de partir", () => {
    const AFFIRME = /vient de partir|has just been sent|أُرسل للتو/u;
    for (const [langue, dico] of Object.entries(MESSAGES)) {
      expect(
        (dico as Record<string, string>)["adresse.texte"],
        `adresse.texte (${langue})`,
      ).not.toMatch(AFFIRME);
    }
  });

  it("un renvoi réellement parti le dit", async () => {
    auth.renvoyerConfirmation.mockResolvedValue(true);
    monter();
    fireEvent.click(await screen.findByText("adresse.renvoyer"));
    await waitFor(() => expect(screen.getByText("adresse.renvoye")).toBeTruthy());
    expect(screen.queryByText("adresse.nonEnvoye")).toBeNull();
  });

  it("un renvoi qui n'est pas parti ne dit pas « lien renvoyé »", async () => {
    auth.renvoyerConfirmation.mockResolvedValue(false);
    monter();
    fireEvent.click(await screen.findByText("adresse.renvoyer"));
    await waitFor(() => expect(screen.getByText("adresse.nonEnvoye")).toBeTruthy());
    expect(screen.queryByText("adresse.renvoye")).toBeNull();
  });

  it("chaque langue a la clé adresse.nonEnvoye", () => {
    for (const [langue, dico] of Object.entries(MESSAGES)) {
      expect((dico as Record<string, string>)["adresse.nonEnvoye"], langue).toBeTruthy();
    }
  });
});
