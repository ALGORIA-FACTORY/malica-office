// @vitest-environment jsdom
/**
 * Les deux liens de l'e-mail : « Ouvrir Malica » prouve l'adresse de la personne CONNECTÉE à ce
 * compte et l'emmène dans son espace ; « Ce n'est pas moi » arrête les rappels, sur un geste.
 */
import { EchecAuth } from "@malica/socle/ports/auth";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  session: vi.fn(),
  confirmerAdresse: vi.fn(),
  renvoyerConfirmation: vi.fn(),
  arreterLesRappels: vi.fn(),
  deconnexion: vi.fn(async () => undefined),
}));
const naviguer = vi.hoisted(() => vi.fn(async () => undefined));
const recherche = vi.hoisted(() => ({ valeur: {} as { arret?: 1 } }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ auth }) }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ ...options, useSearch: () => recherche.valeur }),
  useNavigate: () => naviguer,
  useLocation: () => "",
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));
vi.mock("@/components/malica/cadre-connexion", () => ({
  CadreConnexion: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

import { Route } from "@/routes/confirmer-adresse";

function ouvrir(secret = "secret-du-lien") {
  window.history.replaceState(null, "", `/confirmer-adresse${secret ? `#${secret}` : ""}`);
  const Page = (Route as unknown as { component: React.ComponentType }).component;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Page />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  auth.session.mockResolvedValue({ id: "u", email: "a@essai.test" });
  auth.confirmerAdresse.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  recherche.valeur = {};
  sessionStorage.clear();
});

describe("« Ouvrir Malica »", () => {
  it("connecté : l'adresse est prouvée sans un geste, et l'espace s'ouvre", async () => {
    ouvrir();
    await waitFor(() => expect(naviguer).toHaveBeenCalledWith({ to: "/office", replace: true }));
    expect(auth.confirmerAdresse).toHaveBeenCalledWith("secret-du-lien");
    expect(window.location.hash).toBe("");
    expect(sessionStorage).toHaveLength(0);
  });

  it("sans session, rien n'est prouvé ; le secret attend la connexion", async () => {
    auth.session.mockResolvedValue(null);
    ouvrir();
    expect(await screen.findByText("adresse.page.connexion")).toBeTruthy();
    expect(auth.confirmerAdresse).not.toHaveBeenCalled();
    cleanup();
    auth.session.mockResolvedValue({ id: "u", email: "a@essai.test" });
    ouvrir("");
    await waitFor(() => expect(auth.confirmerAdresse).toHaveBeenCalledWith("secret-du-lien"));
  });

  it("le lien d'un autre compte propose d'en changer, et ne prouve rien ici", async () => {
    auth.confirmerAdresse.mockRejectedValue(new EchecAuth("autre_compte", "autre"));
    ouvrir();
    fireEvent.click(await screen.findByText("adresse.page.changerDeCompte"));
    await waitFor(() =>
      expect(naviguer).toHaveBeenCalledWith({
        to: "/auth",
        search: { suite: "/confirmer-adresse" },
      }),
    );
    expect(auth.deconnexion).toHaveBeenCalled();
  });

  it("un lien périmé le dit, et en renvoie un", async () => {
    auth.confirmerAdresse.mockRejectedValue(new EchecAuth("lien_expire", "expiré"));
    auth.renvoyerConfirmation.mockResolvedValue(true);
    ouvrir();
    expect((await screen.findByRole("alert")).textContent).toBe("adresse.page.expiree");
    fireEvent.click(screen.getByText("adresse.renvoyer"));
    expect((await screen.findByRole("status")).textContent).toBe("adresse.renvoye");
  });
});

describe("« Ce n'est pas moi »", () => {
  it("n'arrête rien à l'ouverture (le robot d'une messagerie), seulement au geste, sans session", async () => {
    recherche.valeur = { arret: 1 };
    auth.arreterLesRappels.mockResolvedValue(undefined);
    ouvrir();
    const geste = await screen.findByRole("button", { name: "adresse.arret.bouton" });
    expect(auth.arreterLesRappels).not.toHaveBeenCalled();
    fireEvent.click(geste);
    expect(await screen.findByText("adresse.arret.fait")).toBeTruthy();
    expect(auth.arreterLesRappels).toHaveBeenCalledWith("secret-du-lien");
    expect(auth.confirmerAdresse).not.toHaveBeenCalled();
  });
});
