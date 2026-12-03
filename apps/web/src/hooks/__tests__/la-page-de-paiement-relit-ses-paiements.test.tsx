// @vitest-environment jsdom
/**
 * La page de paiement relit ce qui est à régler en arrivant (recette B-01 du
 * 3 décembre 2026) : « Passer à l'abonnement » crée un paiement neuf, et la
 * liste gardée en cache depuis la page Abonnement ne le contient pas encore.
 * La page ne dit jamais « rien à régler » sur la foi d'une liste périmée.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ mesPaiements: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    facturation: {
      mesPaiements: api.mesPaiements,
      moyensDePaiementEnLigne: async () => ({ prestataire: "simulateur", moyens: [], cgv: null }),
      payeurDuPaiement: async () => null,
    },
  }),
}));

import { useChoixDuMoyen } from "../use-paiement-en-ligne";

const NEUF = {
  paiement_id: "p-neuf",
  objet: "montee",
  libelle: "Abonnement Basic",
  montant_ht: "9.000",
  montant_tva: "1.710",
  montant_ttc: "11.710",
  devise: "TND",
  cree_le: "2026-12-03T19:20:00Z",
  etat: "a_payer",
  prestataire: null,
  reference: null,
  lien: null,
  impute: false,
  payeur_tenant_id: null,
};

function Page() {
  const { attente, paiement } = useChoixDuMoyen("p-neuf", "pme.payer");
  if (attente) return <p>chargement</p>;
  return <p>{paiement ? `à régler ${paiement.paiement_id}` : "rien à régler"}</p>;
}

afterEach(cleanup);

describe("la page de paiement", () => {
  it("relit la liste en arrivant, même fraîche, et n'affiche pas « rien à régler » entre-temps", async () => {
    // Le réglage de l'application : trente secondes de fraîcheur (`router.tsx`).
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    // La page Abonnement vient de lire la liste, sans le paiement que le bouton va créer.
    client.setQueryData(["mes-paiements"], []);
    api.mesPaiements.mockResolvedValue([NEUF]);
    render(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>,
    );
    expect(screen.queryByText("rien à régler")).toBeNull();
    expect(await screen.findByText("à régler p-neuf")).toBeTruthy();
  });
});
