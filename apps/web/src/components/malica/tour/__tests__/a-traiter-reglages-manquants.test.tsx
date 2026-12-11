// @vitest-environment jsdom
/**
 * Tour › À traiter : une base neuve (production, remise à zéro du pilote le 11 décembre 2026) dit ce que
 * la tour doit encore régler avant qu'une société puisse payer. Chaque ligne mène à sa section ; aucune
 * porte n'est inventée ici (20261231667300).
 */
import type { LigneATraiter } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
    ...rest
  }: {
    children: React.ReactNode;
    params: { section: string };
    [k: string]: unknown;
  }) => (
    <a href={`/tour/${params.section}`} {...rest}>
      {children}
    </a>
  ),
}));

const manque = (famille: string): LigneATraiter => ({
  famille,
  objet_id: "org-plateforme",
  societe: null,
  montant: null,
  devise: null,
  depuis: null,
  cle_du_refus: null,
  porte: null,
});

const tour = {
  aTraiter: vi.fn(async () => [
    manque("reglage_manquant_emetteur"),
    manque("reglage_manquant_banque"),
    manque("reglage_manquant_paiement"),
    manque("reglage_manquant_facturation_pme"),
  ]),
  aTraiterResume: vi.fn(async () => ({ n: 4, plus_ancien: null, par_famille: {} })),
};
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { LesChosesATraiter } from "../a-traiter";

afterEach(cleanup);

describe("une base neuve dit ses réglages manquants", () => {
  it("chaque manque est nommé et mène à la section qui le règle", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LesChosesATraiter />
      </QueryClientProvider>,
    );
    await screen.findByText("tour.atraiter.famille.reglage_manquant_emetteur");
    const liens = screen.getAllByRole("link", { name: "tour.atraiter.regler_dans_la_section" });
    expect(liens.map((a) => a.getAttribute("href"))).toEqual([
      "/tour/emetteur",
      "/tour/factures",
      "/tour/paiement",
      "/tour/facturation",
    ]);
    expect(screen.queryByText("tour.atraiter.sans_porte")).toBeNull();
  });
});
