// @vitest-environment jsdom
/**
 * « Vos factures » rangées (le CEO, 6 décembre 2026) : par année avec son total TTC, puis par
 * mois ; des pilules qui comptent et filtrent ; chaque carte nomme l'offre, dit son état par la
 * pastille de l'existant, porte « Lecture » (ou « Envoyée ») puis « PDF », et « Payer » tant
 * qu'il reste dû.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FactureDuTitulaire } from "@malica/socle/ports/repositories";

const api = vi.hoisted(() => ({ factures: [] as unknown[] }));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => children,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({ tenantId: "org", forfait: { ligne: { offre: "solo", titulaire: true } } }),
}));
vi.mock("@/hooks/use-offres", () => ({
  useCatalogueDesOffres: () => ({ data: [{ code: "solo", libelle: "Solo" }] }),
  libelleDOffre: (c: { code: string; libelle: string }[] | undefined, code: string) =>
    c?.find((o) => o.code === code)?.libelle ?? code,
  offreQuiPermetDeRecharger: () => undefined,
}));
vi.mock("@/hooks/use-decimales", () => ({ usePrix: () => (v: unknown) => String(v ?? "") }));
vi.mock("@/hooks/use-telecharger-la-facture", () => ({
  useTelechargerLaFacture: () => ({
    telecharger: { isPending: false, mutate: vi.fn() },
    erreur: null,
  }),
}));
// La carte elle-même est jugée ailleurs (`une-facture-de-malica-part-a-la-lecture`).
vi.mock("@/components/malica/facture-vers-la-lecture", () => ({
  ApercuDeFacture: () => <span data-apercu />,
  EnvoyerALaLecture: ({ facture }: { facture: FactureDuTitulaire }) => (
    <button type="button">{facture.piece_id ? "envoyee" : "lecture"}</button>
  ),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    facturation: {
      mesFactures: async () => api.factures,
      monSolde: async () => null,
      payerFacture: vi.fn(),
    },
  }),
}));

import { MesFactures } from "../abonnement-pilote";

function facture(id: string, periode: string, champs: Partial<FactureDuTitulaire> = {}) {
  return {
    facture_id: id,
    numero: `MO-${id}`,
    periode,
    emise_le: periode,
    echeance_le: periode,
    montant_ttc: "71.210",
    reste_du: "0",
    devise: "TND",
    etat: "payee",
    societe_id: "org",
    cle_de_lecture: `cle-${id}`,
    piece_id: null,
    offre_code: "solo",
    objet: null,
    avoir_de: null,
    origine_numero: null,
    origine_le: null,
    motif: null,
    avoirs: [],
    ...champs,
  } satisfies FactureDuTitulaire;
}

async function monter(factures: FactureDuTitulaire[]) {
  api.factures = factures;
  const vue = render(
    <QueryClientProvider client={new QueryClient()}>
      <MesFactures />
    </QueryClientProvider>,
  );
  await screen.findByText("MO-1");
  return vue.container;
}

afterEach(cleanup);

describe("Vos factures, rangées", () => {
  const LOT = [
    facture("1", "2026-11-01"),
    facture("2", "2026-12-01", { etat: "a_echoir", reste_du: "71.210", piece_id: "p-2" }),
    facture("3", "2025-12-01", { montant_ttc: "10.000" }),
  ];

  it("par année (avec son total TTC) puis par mois, la plus récente devant", async () => {
    const c = await monter(LOT);
    const annees = [...c.querySelectorAll("[data-annee]")].map((x) => x.getAttribute("data-annee"));
    expect(annees).toEqual(["2026", "2025"]);
    const mois = [...c.querySelectorAll("[data-annee='2026'] [data-mois]")].map((x) =>
      x.getAttribute("data-mois"),
    );
    expect(mois).toEqual(["2026-12", "2026-11"]);
    const titre = c.querySelector("[data-annee='2026'] h3")!.textContent!;
    expect(titre).toContain("pme.reglages.factures.annee.total");
    expect(titre).toContain("142");
  });

  it("chaque carte : l'offre, la pastille de l'existant, le numéro, Payer si dû, Lecture puis PDF", async () => {
    const c = await monter(LOT);
    const due = c.querySelector("[data-facture='2']") as HTMLElement;
    expect(within(due).getByText("Solo")).toBeTruthy();
    expect(due.querySelector(".pastille")!.getAttribute("data-ton")).toBe("alerte");
    expect(within(due).getByText("pme.reglages.factures.etat.a_echoir")).toBeTruthy();
    const gestes = [...due.querySelectorAll(".acts button")].map((b) => b.textContent);
    expect(gestes).toEqual(["pme.reglages.paiement.payer", "envoyee", "pme.reglages.factures.pdf"]);
    const payee = c.querySelector("[data-facture='1']") as HTMLElement;
    expect(payee.querySelector(".pastille")!.getAttribute("data-ton")).toBe("succes");
    expect([...payee.querySelectorAll(".acts button")].map((b) => b.textContent)).toEqual([
      "lecture",
      "pme.reglages.factures.pdf",
    ]);
  });

  it("un avoir a sa carte : son montant négatif, la facture qu'il corrige et son motif", async () => {
    const c = await monter([
      facture("1", "2026-11-01", { avoirs: ["AV-7"] }),
      facture("7", "2026-11-01", {
        numero: "AV-7",
        montant_ttc: "-5.950",
        etat: null,
        avoir_de: "1",
        origine_numero: "MO-1",
        origine_le: "2026-11-01",
        motif: "Remise accordée",
      }),
    ]);
    const avoir = c.querySelector("[data-facture='7']") as HTMLElement;
    expect(within(avoir).getByText("pme.reglages.factures.etat.avoir")).toBeTruthy();
    expect(avoir.querySelector(".mt")!.textContent).toMatch(/[-−]5/);
    const corrige = avoir.querySelector("[data-corrige]")!.textContent!;
    expect(corrige).toContain("MO-1");
    expect(corrige).toContain("Remise accordée");
    expect(within(avoir).queryByText("pme.reglages.paiement.payer")).toBeNull();
    expect(c.querySelector("[data-facture='1'] [data-corrigee-par]")!.textContent).toContain(
      "AV-7",
    );
    expect(c.querySelector("[data-annee='2026'] h3")!.textContent).toContain("65");
  });

  it("les pilules comptent et filtrent ; une pilule de lecture se défait d'un second toucher", async () => {
    const c = await monter(LOT);
    const puce = (cle: string) => screen.getByText(cle).closest("button")!;
    expect(puce("pme.reglages.factures.filtre.toutes").textContent).toContain("3");
    expect(puce("pme.reglages.factures.filtre.aPayer").textContent).toContain("1");
    expect(puce("pme.reglages.factures.filtre.payees").textContent).toContain("2");
    expect(puce("pme.reglages.factures.filtre.nonLues").textContent).toContain("2");
    expect(puce("pme.reglages.factures.filtre.envoyees").textContent).toContain("1");

    fireEvent.click(puce("pme.reglages.factures.filtre.aPayer"));
    expect(puce("pme.reglages.factures.filtre.aPayer").getAttribute("aria-pressed")).toBe("true");
    expect(
      [...c.querySelectorAll("[data-facture]")].map((x) => x.getAttribute("data-facture")),
    ).toEqual(["2"]);

    fireEvent.click(puce("pme.reglages.factures.filtre.toutes"));
    fireEvent.click(puce("pme.reglages.factures.filtre.nonLues"));
    expect(c.querySelectorAll("[data-facture]").length).toBe(2);
    fireEvent.click(puce("pme.reglages.factures.filtre.nonLues"));
    expect(c.querySelectorAll("[data-facture]").length).toBe(3);

    fireEvent.click(puce("pme.reglages.factures.filtre.aPayer"));
    fireEvent.click(puce("pme.reglages.factures.filtre.nonLues"));
    expect(screen.getByText("pme.reglages.factures.filtre.aucune")).toBeTruthy();
  });
});
