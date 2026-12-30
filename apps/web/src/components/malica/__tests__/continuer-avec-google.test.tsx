// @vitest-environment jsdom
/**
 * « Continuer avec Google » (5 décembre 2026) : le bouton paraît seulement quand le serveur
 * ouvre la connexion par Google ; le jeton que Google remet part à l'API, et la session ouverte
 * mène où mène une connexion. Dans l'application installée (21 décembre 2026), la même pilule
 * ouvre le sélecteur de comptes d'Android, et seulement si la coque a le greffon.
 */
import { AdresseAReprendre, EchecAuth } from "@malica/socle/ports/auth";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));

const monde = vi.hoisted(() => ({
  natif: false,
  google: "487-essai.apps.googleusercontent.com" as string | null,
  connexionGoogle: vi.fn(),
  selecteur: true,
  jeton: vi.fn(),
}));
vi.mock("@/capabilities/coque", () => ({
  estNatif: () => monde.natif,
  coque: () => ({
    identite: { google: { disponible: async () => monde.selecteur, jeton: monde.jeton } },
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    auth: {
      fournisseurs: async () => ({ google: monde.google }),
      connexionGoogle: monde.connexionGoogle,
    },
  }),
}));

import { ContinuerAvecGoogle } from "../continuer-avec-google";

/** Google Identity Services, tel que le script le pose sur la fenêtre. */
function poserGoogle() {
  const gis = {
    initialize: vi.fn(),
    renderButton: vi.fn((cadre: HTMLElement, _options: Record<string, unknown>) => {
      cadre.append(Object.assign(document.createElement("button"), { textContent: "Google" }));
    }),
  };
  (globalThis as { google?: unknown }).google = { accounts: { id: gis } };
  return gis;
}

afterEach(() => {
  cleanup();
  delete (globalThis as { google?: unknown }).google;
  monde.natif = false;
  monde.google = "487-essai.apps.googleusercontent.com";
  monde.connexionGoogle.mockReset();
  monde.selecteur = true;
  monde.jeton.mockReset();
});

const portes = { onReprise: vi.fn(), onDejaInscrit: vi.fn() };

describe("Continuer avec Google", () => {
  it("le serveur l'ouvre : le bouton de Google paraît, pour notre client, dans la langue de l'écran", async () => {
    const gis = poserGoogle();
    const { container } = render(
      <ContinuerAvecGoogle inscription={false} onConnecte={vi.fn()} {...portes} />,
    );
    await waitFor(() => expect(gis.renderButton).toHaveBeenCalled());
    expect(gis.initialize.mock.calls[0]![0]).toMatchObject({
      client_id: "487-essai.apps.googleusercontent.com",
      ux_mode: "popup",
      context: "signin",
    });
    expect(gis.renderButton.mock.calls[0]![1]).toMatchObject({
      text: "continue_with",
      locale: "fr",
    });
    expect(container.querySelector("[data-connexion-google]")).toBeTruthy();
    expect(screen.getByText("auth.ou")).toBeTruthy();
  });

  it("à la création d'un accès, Google le sait, et le bouton dit toujours « Continuer avec Google »", async () => {
    const gis = poserGoogle();
    render(<ContinuerAvecGoogle inscription onConnecte={vi.fn()} {...portes} />);
    await waitFor(() => expect(gis.renderButton).toHaveBeenCalled());
    expect(gis.initialize.mock.calls[0]![0]).toMatchObject({ context: "signup" });
    expect(gis.renderButton.mock.calls[0]![1]).toMatchObject({
      text: "continue_with",
      shape: "pill",
    });
  });

  it("le jeton de Google part à l'API ; la session ouverte mène plus loin", async () => {
    const gis = poserGoogle();
    const onConnecte = vi.fn();
    monde.connexionGoogle.mockResolvedValue({
      compte: { id: "u1", email: "s@x.tn" },
      nouveau: true,
    });
    render(<ContinuerAvecGoogle inscription={false} onConnecte={onConnecte} {...portes} />);
    await waitFor(() => expect(gis.initialize).toHaveBeenCalled());
    const { callback } = gis.initialize.mock.calls[0]![0] as {
      callback: (r: { credential?: string }) => void;
    };
    callback({ credential: "jeton-de-google" });
    await waitFor(() => expect(onConnecte).toHaveBeenCalledWith(true));
    expect(monde.connexionGoogle).toHaveBeenCalledWith("jeton-de-google", "fr");
  });

  it("un jeton refusé se dit, sans quitter l'écran", async () => {
    const gis = poserGoogle();
    const onConnecte = vi.fn();
    monde.connexionGoogle.mockRejectedValue(new Error("refus"));
    render(<ContinuerAvecGoogle inscription={false} onConnecte={onConnecte} {...portes} />);
    await waitFor(() => expect(gis.initialize).toHaveBeenCalled());
    const { callback } = gis.initialize.mock.calls[0]![0] as {
      callback: (r: { credential?: string }) => void;
    };
    callback({ credential: "jeton-faux" });
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(onConnecte).not.toHaveBeenCalled();
  });

  it("une adresse tenue par un compte en attente, ou déjà prise, mène chacune à son écran", async () => {
    const gis = poserGoogle();
    const onReprise = vi.fn();
    const onDejaInscrit = vi.fn();
    const onConnecte = vi.fn();
    render(<ContinuerAvecGoogle inscription {...{ onConnecte, onReprise, onDejaInscrit }} />);
    await waitFor(() => expect(gis.initialize).toHaveBeenCalled());
    const { callback } = gis.initialize.mock.calls[0]![0] as {
      callback: (r: { credential?: string }) => void;
    };
    const reprise = { jeton: "r", adresse: "s@x.tn", google: true };
    monde.connexionGoogle.mockRejectedValueOnce(new AdresseAReprendre(reprise));
    callback({ credential: "j" });
    await waitFor(() => expect(onReprise).toHaveBeenCalledWith(reprise));
    monde.connexionGoogle.mockRejectedValueOnce(
      new EchecAuth("adresse_prise", "adresse déjà prise", null, "s@x.tn"),
    );
    callback({ credential: "j" });
    await waitFor(() => expect(onDejaInscrit).toHaveBeenCalledWith("s@x.tn"));
    expect(onConnecte).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sans identifiant de client sur le serveur, rien ne paraît", async () => {
    monde.google = null;
    const gis = poserGoogle();
    const { container } = render(
      <ContinuerAvecGoogle inscription={false} onConnecte={vi.fn()} {...portes} />,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(container.innerHTML).toBe("");
    expect(gis.renderButton).not.toHaveBeenCalled();
  });

  it("dans l'application installée, la pilule ouvre le sélecteur d'Android pour notre client web", async () => {
    monde.natif = true;
    const gis = poserGoogle();
    const onConnecte = vi.fn();
    monde.jeton.mockResolvedValue("jeton-d-android");
    monde.connexionGoogle.mockResolvedValue({
      compte: { id: "u1", email: "s@x.tn" },
      nouveau: false,
    });
    render(<ContinuerAvecGoogle inscription={false} onConnecte={onConnecte} {...portes} />);
    const bouton = await screen.findByRole("button", { name: /arrivee\.google/ });
    fireEvent.click(bouton);
    await waitFor(() => expect(onConnecte).toHaveBeenCalledWith(false));
    expect(monde.jeton).toHaveBeenCalledWith("487-essai.apps.googleusercontent.com");
    expect(monde.connexionGoogle).toHaveBeenCalledWith("jeton-d-android", "fr");
    // Le script de Google n'est jamais chargé dans la coque : il y serait refusé.
    expect(gis.initialize).not.toHaveBeenCalled();
  });

  it("le sélecteur refermé ne dit rien et ne connecte personne", async () => {
    monde.natif = true;
    const onConnecte = vi.fn();
    monde.jeton.mockResolvedValue(null);
    render(<ContinuerAvecGoogle inscription={false} onConnecte={onConnecte} {...portes} />);
    fireEvent.click(await screen.findByRole("button", { name: /arrivee\.google/ }));
    await waitFor(() => expect(monde.jeton).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(monde.connexionGoogle).not.toHaveBeenCalled();
    expect(onConnecte).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("un échec du sélecteur se dit, sans quitter l'écran", async () => {
    monde.natif = true;
    monde.jeton.mockRejectedValue(new Error("aucun compte"));
    render(<ContinuerAvecGoogle inscription={false} onConnecte={vi.fn()} {...portes} />);
    fireEvent.click(await screen.findByRole("button", { name: /arrivee\.google/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  });

  it("une coque trop ancienne pour avoir le greffon ne montre pas le bouton", async () => {
    monde.natif = true;
    monde.selecteur = false;
    const { container } = render(
      <ContinuerAvecGoogle inscription={false} onConnecte={vi.fn()} {...portes} />,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(container.innerHTML).toBe("");
  });
});
