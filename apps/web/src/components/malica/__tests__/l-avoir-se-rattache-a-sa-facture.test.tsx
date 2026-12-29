// @vitest-environment jsdom
/**
 * Un avoir sans facture d'origine se rattache, dans la devise du dossier ou dans une autre ; la
 * liste dit la devise de chaque facture, et une lecture en échec se dit au lieu d'un menu vide.
 */
import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ facturesARattacher: vi.fn(), rattacherLaFacture: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ office: api }) }));

import { AvoirARattacher } from "@/components/malica/avoir-a-rattacher";
import { I18nProvider } from "@/i18n";

const SANS_FACTURE = { facture: null, origine: null, lie: false, manque: "introuvable" };
/** Ce que le serveur rend d'un avoir sans facture : rien à inscrire, et la raison. */
const refusee = (raisonCode: string) =>
  ({
    ok: false,
    verdict: "à comptabiliser avec réserve",
    verdictCode: "reserve",
    raison: "Aucune écriture ne se propose.",
    raisonCode,
    avoir: SANS_FACTURE,
  }) as unknown as PropositionDePiece;

const EN_EUROS = {
  id: "f-eur",
  numero: "EU-1",
  date: "2026-11-20",
  emetteur: "Fournisseur",
  ttc: "1190.00",
  devise: "EUR",
};
const EN_DINARS = { ...EN_EUROS, id: "f-tnd", numero: "DT-1", ttc: "1190.000", devise: "TND" };

const montrer = (proposition: PropositionDePiece) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <AvoirARattacher pieceId="avoir" proposition={proposition} onRattachee={vi.fn()} />
      </I18nProvider>
    </QueryClientProvider>,
  );

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("l'avoir se rattache à sa facture", () => {
  for (const [cas, raisonCode] of [
    ["en dinars", "facture_d_origine"],
    ["en euros", "devise"],
  ] as const) {
    it(`un avoir ${cas} sans facture d'origine : le choix se montre et s'enregistre`, async () => {
      api.facturesARattacher.mockResolvedValue([EN_EUROS]);
      api.rattacherLaFacture.mockResolvedValue({});
      montrer(refusee(raisonCode));
      expect(screen.queryByRole("combobox", { name: "Choisir la facture" })).not.toBeNull();
      await screen.findByRole("option", { name: /EU-1/ });
      fireEvent.change(screen.getByRole("combobox"), { target: { value: "f-eur" } });
      fireEvent.click(screen.getByRole("button", { name: "Rattacher" }));
      await waitFor(() => expect(api.rattacherLaFacture).toHaveBeenCalledWith("avoir", "f-eur"));
    });
  }

  it("deux factures du même montant se distinguent par leur devise", async () => {
    api.facturesARattacher.mockResolvedValue([EN_EUROS, EN_DINARS]);
    montrer(refusee("facture_d_origine"));
    expect((await screen.findByRole("option", { name: /EU-1/ })).textContent).toMatch(/EUR|€/);
    expect(screen.getByRole("option", { name: /DT-1/ }).textContent).toMatch(/TND|DT(?!-)/);
  });

  it("la liste qui ne se charge pas le dit, et se redemande", async () => {
    api.facturesARattacher.mockRejectedValueOnce(new Error("panne"));
    api.facturesARattacher.mockResolvedValue([EN_EUROS]);
    montrer(refusee("facture_d_origine"));
    await waitFor(() => expect(api.facturesARattacher).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("option", { name: /EU-1/ })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
