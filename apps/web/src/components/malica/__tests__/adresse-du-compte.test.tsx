// @vitest-environment jsdom
/**
 * L'adresse du compte, là où elle se dit : le geste demandé avant d'écrire à quelqu'un, le bandeau
 * de l'accueil, la correction. L'écran dit ce que le serveur répond, et n'en déduit rien.
 */
import { MESSAGES } from "@malica/socle/messages";
import { EchecAuth, type EtatDeLAdresse } from "@malica/socle/ports/auth";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  adresse: vi.fn(),
  renvoyerConfirmation: vi.fn(),
  changerDAdresse: vi.fn(),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, string>) => (v ? `${cle} ${Object.values(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ auth }) }));
vi.mock("@/components/malica/cadre-arrivee", () => ({
  CadreArrivee: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/components/malica/se-deconnecter", () => ({ SeDeconnecter: () => null }));

import { AdresseAProuver, BandeauDeLAdresse } from "../adresse-du-compte";
import { useAdresseDuCompte } from "@/hooks/use-adresse-du-compte";

const EN_ATTENTE: EtatDeLAdresse = {
  confirmee: false,
  adresse: "samia@essai.test",
  rendue: null,
  attendue: true,
  bandeau: false,
  mot_de_passe: true,
};
const PROUVEE: EtatDeLAdresse = { ...EN_ATTENTE, confirmee: true, attendue: false };

/** Un écran d'invitation : le geste, et le bouton qu'il retient. */
function Inviter() {
  const etat = useAdresseDuCompte({ attendre: true }).data;
  return (
    <>
      <AdresseAProuver etat={etat} />
      <button disabled={etat?.attendue}>inviter</button>
    </>
  );
}

function monter(ecran: React.ReactNode, etat: EtatDeLAdresse) {
  auth.adresse.mockResolvedValue(etat);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{ecran}</QueryClientProvider>);
}
const bouton = (nom: string) => screen.getByRole("button", { name: nom }) as HTMLButtonElement;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("un geste avant d'écrire à quelqu'un", () => {
  it("le bouton attend, puis s'ouvre tout seul dès que l'e-mail est touché ailleurs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    monter(<Inviter />, EN_ATTENTE);
    expect(await screen.findByText("adresse.geste.titre")).toBeTruthy();
    expect(screen.getByText("samia@essai.test").getAttribute("dir")).toBe("ltr");
    expect(bouton("inviter").disabled).toBe(true);
    auth.adresse.mockResolvedValue(PROUVEE);
    await vi.advanceTimersByTimeAsync(5_100);
    await waitFor(() => expect(bouton("inviter").disabled).toBe(false));
    expect(screen.queryByText("adresse.geste.titre")).toBeNull();
  });

  it("une adresse prouvée, ou un serveur qui n'attend rien, ne montre rien", async () => {
    monter(<Inviter />, { ...EN_ATTENTE, attendue: false });
    await waitFor(() => expect(auth.adresse).toHaveBeenCalled());
    expect(screen.queryByText("adresse.geste.titre")).toBeNull();
    expect(bouton("inviter").disabled).toBe(false);
  });

  it("un renvoi dit ce qui s'est réellement passé", async () => {
    monter(<Inviter />, EN_ATTENTE);
    auth.renvoyerConfirmation.mockResolvedValueOnce(false);
    fireEvent.click(await screen.findByText("adresse.renvoyer"));
    expect((await screen.findByRole("alert")).textContent).toContain("adresse.nonEnvoye");
    expect(screen.queryByText("adresse.renvoye")).toBeNull();
    auth.renvoyerConfirmation.mockResolvedValueOnce(true);
    fireEvent.click(screen.getByText("adresse.renvoyer"));
    expect(await screen.findByText("adresse.renvoye")).toBeTruthy();
  });
});

describe("la correction de l'adresse", () => {
  it("demande le mot de passe du compte, et l'écran suit la nouvelle adresse", async () => {
    monter(<Inviter />, EN_ATTENTE);
    fireEvent.click(await screen.findByText("adresse.modifier"));
    fireEvent.change(screen.getByLabelText("auth.email"), {
      target: { value: "neuve@essai.test" },
    });
    fireEvent.change(screen.getByLabelText("adresse.changer.motDePasse"), {
      target: { value: "secret" },
    });
    auth.changerDAdresse.mockResolvedValue({ ...EN_ATTENTE, adresse: "neuve@essai.test" });
    fireEvent.click(bouton("arrivee.continuer"));
    expect(await screen.findByText("neuve@essai.test")).toBeTruthy();
    expect(auth.changerDAdresse).toHaveBeenCalledWith("neuve@essai.test", "secret");
    expect(screen.queryByText("adresse.changer.titre")).toBeNull();
  });

  it("un compte ouvert par Google n'a pas de mot de passe à donner", async () => {
    monter(<Inviter />, { ...EN_ATTENTE, mot_de_passe: false });
    fireEvent.click(await screen.findByText("adresse.modifier"));
    expect(screen.queryByLabelText("adresse.changer.motDePasse")).toBeNull();
  });

  it("un refus se dit, et l'écran reste", async () => {
    monter(<Inviter />, EN_ATTENTE);
    fireEvent.click(await screen.findByText("adresse.modifier"));
    fireEvent.change(screen.getByLabelText("adresse.changer.motDePasse"), {
      target: { value: "faux" },
    });
    auth.changerDAdresse.mockRejectedValue(new EchecAuth("mot_de_passe", "refus"));
    fireEvent.click(bouton("arrivee.continuer"));
    expect((await screen.findByRole("alert")).textContent).toBe("refus.adresse.mot_de_passe");
    expect(screen.getByText("adresse.changer.titre")).toBeTruthy();
  });
});

describe("le bandeau de l'accueil", () => {
  it("se tait tant que les e-mails de rappel font leur travail", async () => {
    monter(<BandeauDeLAdresse />, EN_ATTENTE);
    await waitFor(() => expect(auth.adresse).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("paraît une fois les rappels finis, avec de quoi renvoyer et corriger", async () => {
    monter(<BandeauDeLAdresse />, { ...EN_ATTENTE, bandeau: true });
    expect((await screen.findByRole("status")).textContent).toContain("samia@essai.test");
    expect(bouton("adresse.renvoyer")).toBeTruthy();
    expect(bouton("adresse.modifier")).toBeTruthy();
  });

  it("dit qu'une autre personne a prouvé l'adresse, et demande la vraie", async () => {
    monter(<BandeauDeLAdresse />, { ...EN_ATTENTE, adresse: null, rendue: "autre@essai.test" });
    expect((await screen.findByRole("status")).textContent).toContain("autre@essai.test");
    expect(bouton("adresse.indiquer")).toBeTruthy();
    expect(screen.queryByText("adresse.renvoyer")).toBeNull();
  });

  it("aucune langue n'affirme qu'un e-mail vient de partir", () => {
    const AFFIRME = /vient de partir|has just been sent|أُرسل للتو/u;
    for (const [langue, dico] of Object.entries(MESSAGES))
      expect((dico as Record<string, string>)["adresse.bandeau"], langue).not.toMatch(AFFIRME);
  });
});
