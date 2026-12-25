// @vitest-environment jsdom
/**
 * La devise de la pièce à la revue (maquette approuvée le 25 décembre 2026) : lue, elle se corrige
 * d'un geste ; absente ou double, elle se confirme, et aucune n'est choisie d'avance.
 */
import type { DeviseDeLaProposition, PropositionDePiece } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ regler: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ office: { reglerUnDouteDeLecture: api.regler } }),
}));

import { deviseAConfirmer } from "@/lib/devise-de-la-piece";

import { DeviseDeLaPiece } from "../devise-de-la-piece";

const CHOIX = ["TND", "EUR", "USD", "XOF"];
const avec = (devise: Partial<DeviseDeLaProposition>, reste: object = {}) =>
  ({
    ok: false,
    raison: "",
    devise: { code: null, origine: null, dossier: "TND", imprimees: [], choix: CHOIX, ...devise },
    ...reste,
  }) as PropositionDePiece;

const relire = vi.fn().mockResolvedValue(undefined);
const montrer = (proposition: PropositionDePiece) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DeviseDeLaPiece pieceId="p1" proposition={proposition} occupe={false} onChoisie={relire} />
    </QueryClientProvider>,
  );
const boutons = () => screen.getAllByRole("button").map((b) => b.textContent);

beforeEach(() => {
  api.regler.mockReset().mockResolvedValue({});
  relire.mockClear();
});
afterEach(cleanup);

describe("la devise de la pièce", () => {
  it("lue : la rangée la montre, et une autre se choisit d'un geste", async () => {
    montrer(avec({ code: "TND", origine: "lue" }));
    expect(boutons()).toEqual(CHOIX);
    expect(screen.getByRole("button", { name: "TND" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("cab.devise.origine.lue")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "TND" }));
    expect(api.regler).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "EUR" }));
    await waitFor(() => expect(relire).toHaveBeenCalled());
    expect(api.regler).toHaveBeenCalledWith("p1", "currency", "EUR");
  });

  it("dite : par vous, ou par la personne qui l'a dite", () => {
    const dite = { code: "EUR", origine: "dite" } as const;
    montrer(avec(dite));
    expect(screen.getByText("cab.devise.origine.dite")).toBeTruthy();
    cleanup();
    const champ = { champ: "currency", par: "Amel", parVous: false, confirme: false };
    montrer(avec(dite, { champsCorriges: [champ] }));
    expect(screen.getByText('cab.devise.origine.ditePar {"par":"Amel"}')).toBeTruthy();
  });

  it("aucune devise : toutes s'offrent, aucune n'est choisie, celle du dossier se nomme", async () => {
    const p = avec({});
    expect(deviseAConfirmer(p)).toBe(true);
    montrer(p);
    expect(screen.getByText("cab.devise.aucune")).toBeTruthy();
    expect(boutons()).toHaveLength(4);
    expect(document.querySelector("[aria-pressed]")).toBeNull();
    const duDossier = screen.getByRole("button", { name: /cab\.devise\.duDossier/ });
    expect(duDossier.textContent).toContain("TND");
    fireEvent.click(duDossier);
    await waitFor(() => expect(api.regler).toHaveBeenCalledWith("p1", "currency", "TND"));
  });

  it("deux devises : seulement celles-là, avec le total imprimé, puis toutes à la demande", () => {
    montrer(
      avec({
        imprimees: [
          { code: "EUR", total: null },
          { code: "TND", total: "4 046,000 TND" },
        ],
      }),
    );
    expect(screen.getByText("cab.devise.deux")).toBeTruthy();
    expect(boutons()).toHaveLength(3);
    expect(screen.getByText("4 046,000 TND")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "cab.devise.autre" }));
    expect(boutons()).toHaveLength(4);
  });

  it("un refus se lit sous la carte", async () => {
    api.regler.mockRejectedValue(new Error("refus.precision.engagee"));
    montrer(avec({}));
    fireEvent.click(screen.getAllByRole("button")[0]!);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(relire).not.toHaveBeenCalled();
  });

  it("un jugement qui ne la dit pas : rien ne s'affiche", () => {
    const { container } = montrer({ ok: false, raison: "" });
    expect(container.childElementCount).toBe(0);
    expect(deviseAConfirmer(undefined)).toBe(false);
  });
});
