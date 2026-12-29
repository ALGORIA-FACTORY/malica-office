// @vitest-environment jsdom
/**
 * L'inscription, à l'écran : on entre aussitôt. Une adresse qui a déjà un accès le dit, avec les deux
 * portes qui l'ouvrent ; un accès neuf va à la bienvenue, un accès retrouvé à son espace.
 */
import { EchecAuth } from "@malica/socle/ports/auth";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  session: vi.fn(async () => null),
  inscription: vi.fn(),
  connexion: vi.fn(),
  motDePasseOublie: vi.fn(async () => undefined),
  reprendre: vi.fn(),
}));
const google = vi.hoisted(() => ({ onReprise: null as null | ((r: object) => void) }));
const naviguer = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ auth }) }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  createFileRoute: () => (options: object) => ({
    ...options,
    useSearch: () => ({ mode: "signup" }),
  }),
  useNavigate: () => naviguer,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));
vi.mock("@/components/malica/cadre-arrivee", () => ({
  CadreArrivee: ({ children, retour }: { children: React.ReactNode; retour?: () => void }) => (
    <main>
      {retour ? <button onClick={retour}>retour</button> : null}
      {children}
    </main>
  ),
  PortraitDeMalica: () => null,
}));
vi.mock("@/components/malica/continuer-avec-google", () => ({
  ContinuerAvecGoogle: ({ onReprise }: { onReprise: (r: object) => void }) => {
    google.onReprise = onReprise;
    return null;
  },
}));

import { Route } from "@/routes/auth";

const ADRESSE = "personne@essai.test";
const MOT_DE_PASSE = "MotDePasseTresLong2026!";
const COMPTE = { id: "u", email: ADRESSE };

function ouvrir() {
  const Page = (Route as unknown as { component: React.ComponentType }).component;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
}
function inscrire() {
  ouvrir();
  fireEvent.change(screen.getByLabelText("auth.email"), { target: { value: ADRESSE } });
  fireEvent.change(screen.getByLabelText("auth.password"), { target: { value: MOT_DE_PASSE } });
  fireEvent.click(screen.getByText("auth.submit.signup"));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("l'inscription entre aussitôt", () => {
  it("un accès neuf va à la bienvenue, sans attendre un e-mail", async () => {
    auth.inscription.mockResolvedValue({ compte: COMPTE, nouveau: true });
    inscrire();
    await waitFor(() =>
      expect(naviguer).toHaveBeenCalledWith({ to: "/onboarding", search: {}, replace: true }),
    );
    expect(auth.inscription).toHaveBeenCalledWith(ADRESSE, MOT_DE_PASSE, undefined, "fr");
    expect(auth.connexion).not.toHaveBeenCalled();
  });

  it("un accès retrouvé (même adresse, même mot de passe) va à son espace", async () => {
    auth.inscription.mockResolvedValue({ compte: COMPTE, nouveau: false });
    inscrire();
    await waitFor(() => expect(naviguer).toHaveBeenCalledWith({ to: "/office", replace: true }));
  });
});

describe("l'adresse a déjà un accès", () => {
  const dejaPrise = async () => {
    auth.inscription.mockRejectedValue(new EchecAuth("adresse_prise", "adresse déjà prise"));
    inscrire();
    await screen.findByText("acces.deja.titre");
    expect(screen.getByText(ADRESSE)).toBeTruthy();
    expect(naviguer).not.toHaveBeenCalled();
  };

  it("« Se connecter » garde l'adresse, jamais le mot de passe essayé", async () => {
    await dejaPrise();
    fireEvent.click(screen.getByText("arrivee.connexion.entrer"));
    expect((screen.getByLabelText("auth.email") as HTMLInputElement).value).toBe(ADRESSE);
    expect((screen.getByLabelText("auth.password") as HTMLInputElement).value).toBe("");
  });

  it("« Nouveau mot de passe » envoie la demande d'un seul geste", async () => {
    await dejaPrise();
    fireEvent.click(screen.getByText("auth.reset.title"));
    expect((await screen.findByRole("status")).textContent).toBe("auth.forgot.sent");
    expect(auth.motDePasseOublie).toHaveBeenCalledWith(ADRESSE);
  });

  it("la flèche ramène à la saisie, intacte", async () => {
    await dejaPrise();
    fireEvent.click(screen.getByText("retour"));
    expect((screen.getByLabelText("auth.email") as HTMLInputElement).value).toBe(ADRESSE);
  });
});

describe("Google prouve une adresse qu'un compte en attente tenait", () => {
  const choisir = async () => {
    ouvrir();
    await waitFor(() => expect(google.onReprise).not.toBeNull());
    google.onReprise!({ jeton: "r", adresse: ADRESSE, google: true });
    await screen.findByText("adresse.reprise.titre");
  };

  it("« commencer le mien » ouvre un espace neuf, d'un geste", async () => {
    auth.reprendre.mockResolvedValue({ compte: COMPTE, nouveau: true });
    await choisir();
    fireEvent.click(screen.getByText("adresse.reprise.neuf"));
    await waitFor(() =>
      expect(naviguer).toHaveBeenCalledWith({ to: "/onboarding", search: {}, replace: true }),
    );
    expect(auth.reprendre).toHaveBeenCalledWith("r", "neuf", { langue: "fr" });
  });

  it("« C'est le mien » demande le mot de passe de cet espace, et dit quand il est faux", async () => {
    const saisie = "faux";
    auth.reprendre.mockRejectedValueOnce(new EchecAuth("identifiants", "refus"));
    await choisir();
    fireEvent.click(screen.getByText("adresse.reprise.mien"));
    expect(auth.reprendre).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("auth.password"), { target: { value: saisie } });
    fireEvent.click(screen.getByText("arrivee.connexion.entrer"));
    expect((await screen.findByRole("alert")).textContent).toBe("auth.error.invalidCredentials");
    expect(auth.reprendre).toHaveBeenCalledWith("r", "mien", { motDePasse: saisie, langue: "fr" });
    expect(naviguer).not.toHaveBeenCalled();
  });

  it("un choix qui a trop attendu rend l'écran d'accès", async () => {
    auth.reprendre.mockRejectedValue(new EchecAuth("lien_expire", "expiré"));
    await choisir();
    fireEvent.click(screen.getByText("adresse.reprise.neuf"));
    expect(await screen.findByLabelText("auth.email")).toBeTruthy();
  });
});
