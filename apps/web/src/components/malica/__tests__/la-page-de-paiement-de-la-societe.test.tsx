// @vitest-environment jsdom
/**
 * Payer — la page de la société (maquette D, 6 décembre 2026) : Malica encourage, un seul
 * bouton. Tant que les conditions de vente ne sont pas cochées, Malica reste immobile et rien ne
 * se paie ; cochées, son portrait et le bouton mènent au paiement, avec le premier moyen que la
 * base dit actif et accepté. Au retour du prestataire, la page dit en grand « Paiement réussi »
 * (D3) ou « Paiement refusé » (D4).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    setLocale: () => undefined,
  }),
  LOCALES: ["fr", "en", "ar"],
  LOCALE_NAMES: { fr: "Français", en: "English", ar: "العربية" },
}));

const nav = vi.hoisted(() => ({ aller: vi.fn(), paiementId: "p-1" }));
vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({ useParams: () => ({ paiementId: nav.paiementId }) }),
  useNavigate: () => nav.aller,
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/hooks/use-revenir", () => ({ useRevenir: () => vi.fn() }));
vi.mock("@/hooks/use-mon-cabinet", () => ({ useMonCabinet: () => ({ data: null }) }));
vi.mock("@/hooks/use-invitation-de-ma-comptabilite", () => ({
  useInvitationDeMaComptabilite: () => ({ data: null }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({ tenantId: "org-1", currency: "TND" }),
}));

const api = vi.hoisted(() => ({
  payer: vi.fn(async (..._a: unknown[]) => ({
    paiement: { etat: "lien_cree" },
    ouvert: true,
    lien: null,
  })),
  verifier: vi.fn(async (..._a: unknown[]) => ({
    etat: "paye",
    objet: "montee_demandee",
    impute: true,
  })),
  essai: null as null | { etat: string },
  /** L'adresse du compte, comme le serveur la dit. */
  adresse: {
    confirmee: true,
    adresse: "samia@essai.test",
    rendue: null,
    attendue: false,
    bandeau: false,
    mot_de_passe: true,
  },
  /** Le prestataire en service ; `null` : le paiement en ligne est fermé. */
  prestataire: { code: "flouci", libelle: "Flouci", logo: null } as null | {
    code: string;
    libelle: string;
    logo: string | null;
  },
  /** Où virer, tel que la base le rend ; jamais une vraie coordonnée. */
  virement: null as null | Record<string, string | null>,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    auth: { adresse: async () => api.adresse },
    facturation: {
      mesPaiements: async () => [
        {
          // La demande d'hier, que celle du jour (`p-1`) a remplacée.
          paiement_id: "p-0",
          objet: "montee_demandee",
          libelle: "Solo · 1 mois",
          montant_ht: "18.000",
          montant_tva: "3.420",
          timbre: "1.000",
          montant_ttc: "22.420",
          devise: "TND",
          etat: "remplace",
          prestataire: null,
          reference: null,
          lien: null,
          impute: false,
          cree_le: "2026-12-05",
          payeur_tenant_id: null,
          par_virement: false,
        },
        {
          paiement_id: "p-1",
          objet: "montee_demandee",
          libelle: "Solo · 1 mois",
          montant_ht: "19.000",
          montant_tva: "3.610",
          timbre: "1.000",
          montant_ttc: "23.610",
          devise: "TND",
          etat: "a_payer",
          prestataire: null,
          reference: null,
          lien: null,
          impute: false,
          cree_le: "2026-12-06",
          payeur_tenant_id: null,
          par_virement: false,
        },
        {
          // Un règlement (décision du 6 décembre 2026) : deux opérations, un timbre.
          paiement_id: "r-1",
          objet: "reglement",
          libelle: "Solo · 1 mois ; Recharge 50 lectures",
          montant_ht: "29.000",
          montant_tva: "5.510",
          timbre: "1.000",
          montant_ttc: "35.510",
          devise: "TND",
          etat: "a_payer",
          prestataire: null,
          reference: null,
          lien: null,
          impute: false,
          cree_le: "2026-12-06",
          payeur_tenant_id: null,
          par_virement: false,
          detail: {
            nature: "reglement",
            membres: [
              {
                paiement_id: "p-1",
                objet: "montee_demandee",
                libelle: "Solo · 1 mois",
                montant_ht: "19.000",
                detail: null,
              },
              {
                paiement_id: "p-2",
                objet: "recharge",
                libelle: "Recharge 50 lectures",
                montant_ht: "10.000",
                detail: null,
              },
            ],
          },
        },
      ],
      moyensDePaiementEnLigne: async () => ({
        prestataire: api.prestataire,
        virement: api.virement,
        moyens: [
          {
            code: "laposte",
            libelle: "La Poste",
            logo: "/l.svg",
            rang: 0,
            actif: false,
            accepte: true,
          },
          { code: "visa", libelle: "Visa", logo: "/v.svg", rang: 1, actif: true, accepte: true },
          {
            code: "flouci",
            libelle: "Flouci",
            logo: "/f.svg",
            rang: 2,
            actif: true,
            accepte: true,
          },
        ],
        cgv: { id: "cgv-1", version: "2026-12-01", url: "https://exemple.tn/cgv" },
      }),
      payeurDuPaiement: async () => ({
        tenant_id: "org-1",
        nom: "Atelier Ben Ali SARL",
        matricule: "1234567A/M/000",
        adresse: "1 rue de l'Essai\n1000 Tunis",
        juridiction: "TN",
        complet: true,
      }),
      payerEnLigne: api.payer,
      // La base dit quel paiement montrer : la demande d'hier est remplacée par celle du jour.
      paiementAJour: async (id: string) => ({ paiement_id: id === "p-0" ? "p-1" : id }),
      verifierPaiement: api.verifier,
      monEssai: async () => api.essai,
      monEcheance: async () => ({
        etat: "ferme",
        due_depuis: "2026-11-20",
        dernier_jour: "2026-12-04",
        jours_restants: 0,
        paiement_id: "p-1",
        montant_ttc: "23.610",
        credit_deduit: "0.000",
        devise: "TND",
        titulaire: true,
        premiere: false,
      }),
    },
  }),
}));

import { fr } from "@malica/socle/messages-fr";
import { en } from "@malica/socle/messages-en";
import { ar } from "@malica/socle/messages-ar";

import { PayerAuPrixDuJour } from "../payer-au-prix-du-jour";

const BANQUE_D_ESSAI = {
  titulaire: "TITULAIRE D'ESSAI",
  banque: "BANQUE D'ESSAI",
  agence: "AGENCE D'ESSAI",
  rib: "00 000 0000000000000 00",
  iban: "XX00 0000 0000 0000 0000 0000",
  bic: "ESSAIXXX",
  devise: null,
};

function rendre() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PayerAuPrixDuJour />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  api.essai = null;
  api.adresse = { ...api.adresse, confirmee: true, attendue: false };
  api.prestataire = { code: "flouci", libelle: "Flouci", logo: null };
  api.virement = null;
  nav.paiementId = "p-1";
  window.history.replaceState(null, "", "/pme/payer/p-1");
  window.sessionStorage.clear();
});

const bouton = () => screen.getByRole("button", { name: /^arrivee\.payer\.bouton/ });

describe("la page de paiement de la société (maquette D)", () => {
  it("avant la case : Malica immobile, le bouton gris, rien ne se paie", async () => {
    const { container } = rendre();
    await screen.findByText("arrivee.payer.slogan1");
    expect(container.querySelector("[data-repos]")).toBeTruthy();
    expect(container.querySelector("a.arv-malica-portrait")).toBeNull();
    expect((bouton() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(bouton());
    expect(api.payer).not.toHaveBeenCalled();
  });

  it("la case cochée : Malica sourit, son portrait et le bouton mènent au paiement", async () => {
    const { container } = rendre();
    await screen.findByText("arrivee.payer.slogan1");
    fireEvent.click(screen.getByRole("checkbox"));
    const portrait = container.querySelector("a.arv-malica-portrait") as HTMLAnchorElement;
    expect(portrait).toBeTruthy();
    expect(container.querySelector("[data-repos]")).toBeNull();
    fireEvent.click(portrait);
    // Le premier moyen actif et accepté, dans l'ordre de la base ; la version des CGV part avec.
    await waitFor(() => expect(api.payer).toHaveBeenCalledWith("p-1", "visa", "cgv-1"));
  });

  it("un règlement : ses opérations listées, un total, un bouton qui paie le règlement", async () => {
    nav.paiementId = "r-1";
    window.history.replaceState(null, "", "/pme/payer/r-1");
    const { container } = rendre();
    await screen.findByText("arrivee.payer.slogan1");
    const lignes = container.querySelectorAll("[data-membres] li");
    expect(lignes).toHaveLength(2);
    expect(lignes[0]!.textContent).toContain("Solo · 1 mois");
    expect(lignes[1]!.textContent).toContain("Recharge 50 lectures");
    expect(screen.getAllByRole("button", { name: /^arrivee\.payer\.bouton/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(bouton());
    await waitFor(() => expect(api.payer).toHaveBeenCalledWith("r-1", "visa", "cgv-1"));
  });

  it("le lien d'une demande remplacée mène à ce qui reste dû, jamais à « rien à régler »", async () => {
    nav.paiementId = "p-0";
    window.history.replaceState(null, "", "/pme/payer/p-0");
    const { container } = rendre();
    await waitFor(() => expect(container.querySelector("[aria-busy]")).toBeNull());
    // La page montre la demande en cours et son montant, ou elle y conduit d'elle-même.
    await waitFor(() => {
      expect(screen.queryByText("pme.payer.rienARegler")).toBeNull();
      const conduit = nav.aller.mock.calls.some(([vers]) => JSON.stringify(vers).includes("p-1"));
      expect(conduit || container.textContent!.includes("23,610")).toBe(true);
    });
  });

  it("« Facturé à » montre ce que la facture imprimera : nom, matricule, adresse du siège", async () => {
    const { container } = rendre();
    await screen.findByText("arrivee.payer.slogan1");
    const payeur = container.querySelector("[data-payeur]")!;
    expect(payeur.textContent).toContain("Atelier Ben Ali SARL");
    expect(payeur.querySelector("[data-adresse]")?.textContent).toBe(
      "1 rue de l'Essai\n1000 Tunis",
    );
  });

  it("une adresse encore à confirmer se dit et se corrige ici, sans jamais bloquer le paiement", async () => {
    const { container } = rendre();
    await screen.findByText("arrivee.payer.slogan1");
    expect(container.querySelector("[data-facture-envoyee-a]")).toBeNull();
    cleanup();
    api.adresse = { ...api.adresse, confirmee: false, attendue: true };
    rendre();
    expect(await screen.findByText("samia@essai.test")).toBeTruthy();
    expect(screen.getByRole("button", { name: "adresse.modifier" })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(bouton());
    await waitFor(() => expect(api.payer).toHaveBeenCalledTimes(1));
  });

  it("un seul bouton, et la ligne des moyens que le prestataire propose", async () => {
    rendre();
    await screen.findByText("arrivee.payer.slogan1");
    expect(screen.queryByRole("button", { name: /Visa|Flouci/ })).toBeNull();
    expect(screen.getByText(/arrivee\.payer\.moyens/).textContent).toContain("Visa");
    expect(screen.getByText(/arrivee\.payer\.moyens/).textContent).not.toContain("La Poste");
  });

  it("revenu payé : « Paiement réussi », puis l'abonnement (hors arrivée)", async () => {
    window.history.replaceState(null, "", "/pme/payer/p-1?paiement=p-1");
    rendre();
    expect(await screen.findByText("arrivee.paye.titre")).toBeTruthy();
    expect(api.verifier).toHaveBeenCalledWith("p-1");
    fireEvent.click(screen.getByRole("button", { name: "arrivee.continuer" }));
    expect(nav.aller).toHaveBeenCalledWith({ to: "/pme/reglages", search: { page: "abonnement" } });
  });

  it("revenu payé pendant l'arrivée : « Continuer » mène à la comptabilité", async () => {
    window.sessionStorage.setItem("malica.arrivee-en-cours", "1");
    window.history.replaceState(null, "", "/pme/payer/p-1?paiement=p-1");
    rendre();
    fireEvent.click(await screen.findByRole("button", { name: "arrivee.continuer" }));
    expect(nav.aller).toHaveBeenCalledWith({ to: "/pme/suite", search: { etape: "comptabilite" } });
  });

  it("revenu refusé : « Paiement refusé », réessayer, ou continuer avec l'essai gratuit", async () => {
    api.verifier.mockResolvedValueOnce({ etat: "refuse", objet: "montee_demandee", impute: false });
    api.essai = { etat: "en_cours" };
    window.history.replaceState(null, "", "/pme/payer/p-1?paiement=p-1");
    rendre();
    expect(await screen.findByText("arrivee.refuse.titre")).toBeTruthy();
    expect(screen.getByText("arrivee.refuse.sous")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "arrivee.refuse.essai" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "arrivee.refuse.reessayer" }));
    expect(nav.aller).toHaveBeenCalledWith(
      expect.objectContaining({ to: "/pme/payer/$paiementId", search: {}, replace: true }),
    );
    expect(await screen.findByText("arrivee.payer.slogan1")).toBeTruthy();
  });

  it("revenu, mais la vérification échoue : la page le dit, au lieu de se montrer comme avant", async () => {
    api.verifier.mockRejectedValueOnce(new Error("refus.paiement.prestataire_indisponible"));
    window.history.replaceState(null, "", "/pme/payer/p-1?paiement=p-1");
    const { container } = rendre();
    await screen.findByText("arrivee.payer.slogan1");
    await waitFor(() => expect(api.verifier).toHaveBeenCalledWith("p-1"));
    const annonces = () =>
      [...container.querySelectorAll("[role=alert], [role=status], [aria-live]")]
        .map((e) => e.textContent?.trim())
        .filter(Boolean);
    await waitFor(() => expect(annonces()).not.toEqual([]));
    // La page redemande l'état du paiement, avant de proposer de payer.
    const redemander = screen.getByRole("button", { name: "pme.payer.verifierANouveau" });
    expect(
      redemander.compareDocumentPosition(bouton()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(redemander);
    expect(await screen.findByText("arrivee.paye.titre")).toBeTruthy();
    expect(api.verifier).toHaveBeenCalledTimes(2);
  });

  it("paiement fermé : la carte arrive bientôt ; ni banque ni bouton, la case des CGV reste", async () => {
    api.prestataire = null;
    // Même si la base a des coordonnées : une société ne paie jamais par virement (11 décembre 2026).
    api.virement = BANQUE_D_ESSAI;
    const { container } = rendre();
    expect(await screen.findByText("pme.payer.carteBientot")).toBeTruthy();
    expect(container.querySelector("[data-virement]")).toBeNull();
    expect(screen.queryByText("paiement.virement.absent")).toBeNull();
    expect(container.textContent).not.toContain(BANQUE_D_ESSAI.rib);
    expect(container.querySelector("#payer")).toBeNull();
    expect(container.querySelector("[data-cgv] input[type=checkbox]")).not.toBeNull();
  });

  it("paiement ouvert : le bouton de paiement, sans message de fermeture ni virement", async () => {
    api.virement = BANQUE_D_ESSAI;
    const { container } = rendre();
    await screen.findByText("arrivee.payer.slogan1");
    expect(screen.queryByText("pme.payer.carteBientot")).toBeNull();
    expect(container.querySelector("[data-virement]")).toBeNull();
    expect(container.querySelector("#payer")).not.toBeNull();
  });

  it("le message de fermeture ne dit plus l'offre active ni une facture du mois, en aucune langue", () => {
    expect(fr["pme.reglages.paiement.ferme"]).not.toMatch(/active|facture du mois/i);
    expect(en["pme.reglages.paiement.ferme"]).not.toMatch(/active|month's invoice/i);
    expect(ar["pme.reglages.paiement.ferme"]).not.toMatch(/مفعّلة|فاتورة الشهر/);
  });
});
