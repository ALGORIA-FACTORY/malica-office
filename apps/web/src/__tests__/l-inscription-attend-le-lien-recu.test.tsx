// @vitest-environment jsdom
/**
 * L'inscription, à l'écran : quand un courriel dit la suite, l'écran le dit, garde la saisie, et entre
 * une fois le lien suivi. La réponse est la même pour une adresse qui avait déjà un accès.
 */
import { MESSAGES } from "@malica/socle/messages";
import { EchecAuth } from "@malica/socle/ports/auth";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  session: vi.fn(async () => null),
  inscription: vi.fn(),
  connexion: vi.fn(),
  fournisseurs: vi.fn(async () => ({ google: null })),
}));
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
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/components/malica/cadre-arrivee", () => ({
  CadreArrivee: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/components/malica/continuer-avec-google", () => ({ ContinuerAvecGoogle: () => null }));

import { Route } from "@/routes/auth";

const ADRESSE = "personne@essai.test";
const MOT_DE_PASSE = "MotDePasseTresLong2026!";

function inscrire() {
  const Page = (Route as unknown as { component: React.ComponentType }).component;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText("auth.email"), { target: { value: ADRESSE } });
  fireEvent.change(screen.getByLabelText("auth.password"), { target: { value: MOT_DE_PASSE } });
  fireEvent.click(screen.getByText("auth.submit.signup"));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("l'inscription attend le lien reçu", () => {
  it("dit où regarder, puis entre une fois le lien suivi", async () => {
    auth.inscription.mockResolvedValue(null);
    auth.connexion.mockRejectedValueOnce(new EchecAuth("identifiants", "identifiants invalides"));
    auth.connexion.mockResolvedValueOnce({ id: "u", email: ADRESSE });
    inscrire();
    expect((await screen.findByRole("status")).textContent).toContain(ADRESSE);
    expect(naviguer).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("auth.signup.continuer"));
    expect((await screen.findByRole("alert")).textContent).toBe("auth.signup.pasEncore");

    fireEvent.click(await screen.findByText("auth.signup.continuer"));
    await waitFor(() =>
      expect(naviguer).toHaveBeenCalledWith(
        expect.objectContaining({ to: "/onboarding", search: { accueil: "email" } }),
      ),
    );
    expect(auth.connexion).toHaveBeenCalledWith(ADRESSE, MOT_DE_PASSE);
    expect(auth.inscription).toHaveBeenCalledTimes(1);
  });

  it("sans courrier sur le serveur, l'accès s'ouvre aussitôt", async () => {
    auth.inscription.mockResolvedValue({ id: "u", email: ADRESSE });
    inscrire();
    await waitFor(() => expect(naviguer).toHaveBeenCalledTimes(1));
    expect(auth.connexion).not.toHaveBeenCalled();
  });

  it("le message nomme l'adresse, dans les trois langues", () => {
    for (const langue of ["fr", "en", "ar"] as const)
      expect(MESSAGES[langue]["auth.signup.courrier"]).toContain("{adresse}");
  });
});
