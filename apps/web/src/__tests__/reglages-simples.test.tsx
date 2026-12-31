// @vitest-environment jsdom
/**
 * Les Réglages simples, en boutons (maquette approuvée le 6 décembre 2026).
 *
 * L'accueil ne montre plus ce qui vit ailleurs (alertes, échéances, données,
 * « Un compte, N organisations », le champ de signalement) ; ses tuiles et ses
 * boutons mènent chacun à son écran, et chaque écran a son retour vers les
 * Réglages — l'historique s'il y en a un, les Réglages sinon.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({
  page: undefined as string | undefined,
  peutRevenir: false,
  back: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => (etat.page ? { page: etat.page } : {}),
  }),
  Link: ({
    to,
    search,
    children,
    className,
  }: {
    to: string;
    search?: { page?: string };
    children: ReactNode;
    className?: string;
  }) => (
    <a href={search?.page ? `${to}?page=${search.page}` : to} className={className}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useRouter: () => ({
    history: { canGoBack: () => etat.peutRevenir, back: etat.back },
    navigate: etat.navigate,
  }),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, valeurs?: Record<string, unknown>) =>
      valeurs ? `${cle} ${Object.values(valeurs).join(" ")}` : cle,
    locale: "fr",
    setLocale: vi.fn(),
  }),
  LOCALES: ["fr", "en", "ar"],
  LOCALE_NAMES: { fr: "Français", en: "English", ar: "العربية" },
}));
vi.mock("@/capabilities/coque", () => ({
  COMMERCE: true,
  estNatif: () => false,
  versionClient: () => "web/0.2.136",
  coque: () => ({
    versions: { native: () => Promise.resolve(null) },
    verrou: { disponible: () => Promise.resolve(false) },
  }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "org-1",
    orgName: "Algoria",
    currency: "TND",
    dossiers: [{ id: "org-1", name: "Algoria", role: "dirigeant" }],
    societeAffichee: "org-1",
    archivee: false,
    forfait: {
      ligne: {
        offre: "premium",
        statut: "active",
        titulaire: true,
        prix_mensuel_ht: "59.000",
        lectures_droit: 549,
        lectures_consommees: 0,
        organisations: 2,
      },
      enCours: false,
      illisible: false,
    },
  }),
}));
vi.mock("@/components/malica/apparence", () => ({
  useApparence: () => ({ apparence: "systeme", choisir: vi.fn() }),
}));
vi.mock("@/hooks/use-cote-du-plus", () => ({ useCoteDuPlus: () => ({ cote: "droite" }) }));
vi.mock("@/hooks/use-photos-de-profil", () => ({ usePhotosDeProfil: () => ({}) }));
vi.mock("@/hooks/use-mon-acces", () => ({
  useMonAcces: () => ({ data: { role: "dirigeant" } }),
}));
vi.mock("@/hooks/use-offres", () => ({
  useCatalogueDesOffres: () => ({ data: [] }),
  libelleDOffre: (_c: unknown, code: string) => code,
  offresQuiOuvrent: () => ({}),
}));
vi.mock("@/hooks/use-principal", () => ({
  useEstPrincipal: () => true,
  useMonAnnuel: () => ({ data: null }),
}));
vi.mock("@/components/malica/mon-espace-parti", () => ({ LienMonEspaceParti: () => null }));
vi.mock("@/components/malica/mon-nom", () => ({ MonNom: () => <div data-testid="mon-nom" /> }));
vi.mock("@/components/malica/telephone-de-la-societe", () => ({
  TelephoneDeLaSociete: () => <div data-testid="telephone" />,
}));
vi.mock("@/components/malica/abonnement-pilote", () => ({
  ARegler: () => null,
  AbonnementDeLaComptabilite: () => null,
  ChangerDOffre: () => <div data-testid="offres" />,
  MesFactures: () => <div data-testid="factures" />,
  MesProprietaires: () => null,
  MesRecharges: () => null,
  MesRechargesDeQuestions: () => null,
  PayerALAnnee: () => null,
  Resilier: () => null,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    auth: {
      session: async () => ({ id: "u-1", email: "w@exemple.tn" }),
      deconnexion: async () => undefined,
    },
    identity: { monProfil: async () => ({ prenom: "Wissem", nom: "B", display_name: null }) },
    facturation: {
      fichesDesSocietes: async () => [{ tenantId: "org-1", offre: "premium", cabinet: null }],
      organisationsDesSocietes: async () => [],
      siegesDesSocietes: async () => [],
      prixTtc: async () => null,
      monReport: async () => ({ report: 0 }),
    },
    signalements: { deposer: async () => undefined },
  }),
}));

import { Route } from "../routes/_authenticated/pme.reglages";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;

function monter(page?: string) {
  etat.page = page;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Ecran />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  etat.peutRevenir = false;
  etat.back.mockReset();
  etat.navigate.mockReset();
});
afterEach(cleanup);

const liens = () => screen.getAllByRole("link").map((a) => a.getAttribute("href") ?? "");

describe("l'accueil des Réglages", () => {
  it("ne montre plus les alertes, les échéances, les données ni le champ de signalement", () => {
    monter();
    for (const parti of ["/pme/notifications", "/pme/echeances", "/pme/coffre", "/pme/list"]) {
      expect(liens()).not.toContain(parti);
    }
    expect(screen.queryByText(/pme\.reglages\.compte\.orgs/)).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    // L'accueil n'a pas de retour : il EST la destination du retour.
    expect(screen.queryByRole("button", { name: "pme.regler.retour" })).toBeNull();
  });

  it("mène chaque tuile et chaque bouton à son écran", () => {
    monter();
    expect(liens()).toEqual(
      expect.arrayContaining([
        "/pme/reglages?page=photo",
        "/pme/reglages?page=nom",
        "/confidentialite",
        "/pme/reglages?page=abonnement",
        "/pme/reglages?page=societes",
        "/pme/reglages?page=utilisateurs",
        "/pme/fiche",
        "/pme/bouton-plus",
        "/pme/reglages?page=telephone",
        "/pme/reglages?page=signaler",
      ]),
    );
  });

  it("dessine le bouton d'ajout en miniature à la ligne « Bouton », pas un « + »", () => {
    monter();
    const ligne = screen.getByRole("link", { name: /pme\.boutonPlus\.titre/ });
    expect(ligne.querySelector(".ic-plus")).not.toBeNull();
    expect(within(ligne).getByText("pme.boutonPlus.droite")).toBeTruthy();
  });

  it("garde la langue, l'apparence et la déconnexion", () => {
    monter();
    expect(screen.getByRole("button", { name: "العربية" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "pme.reglages.apparence.ink" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "app.signout" })).toBeTruthy();
  });
});

describe("chaque écran des Réglages", () => {
  for (const page of [
    "abonnement",
    "societes",
    "utilisateurs",
    "factures",
    "photo",
    "nom",
    "telephone",
    "signaler",
  ]) {
    it(`« ${page} » a son retour, qui retombe sur les Réglages sans historique`, () => {
      monter(page);
      fireEvent.click(screen.getByRole("button", { name: "pme.regler.retour" }));
      expect(etat.navigate).toHaveBeenCalledWith({ to: "/pme/reglages", replace: true });
      expect(etat.back).not.toHaveBeenCalled();
    });
  }

  it("suit l'historique quand on vient des Réglages", () => {
    etat.peutRevenir = true;
    monter("photo");
    fireEvent.click(screen.getByRole("button", { name: "pme.regler.retour" }));
    expect(etat.back).toHaveBeenCalled();
    expect(etat.navigate).not.toHaveBeenCalled();
  });

  it("« Signaler » ouvre le champ sur son propre écran", () => {
    monter("signaler");
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.getByRole("button", { name: "pme.reglages.signaler.envoyer" })).toBeTruthy();
  });

  it("l'accueil montre le téléphone de la société, ou qu'il manque", () => {
    monter();
    expect(screen.getByText("pme.reglages.telephone.aConfirmer")).toBeTruthy();
  });

  it("l'abonnement mène à « Mes factures » par une ligne", () => {
    monter("abonnement");
    expect(liens()).toContain("/pme/reglages?page=factures");
    expect(screen.getByTestId("offres")).toBeTruthy();
  });
});
