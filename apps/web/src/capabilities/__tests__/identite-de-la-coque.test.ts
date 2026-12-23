/**
 * « Continuer avec Google » dans la coque Android (21 décembre 2026) : le sélecteur de comptes
 * rend un jeton d'identité émis pour notre client web, sans autorisation sur les API de Google ;
 * le sélecteur refermé n'est pas une erreur ; une coque sans le greffon le dit. Le greffon est
 * remplacé par sa forme : ce qui est éprouvé ici, c'est ce que la page lui demande.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const greffon = vi.hoisted(() => ({
  present: true,
  initialise: [] as unknown[],
  demandes: [] as unknown[],
  reponse: null as unknown,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isPluginAvailable: (nom: string) => nom === "SocialLogin" && greffon.present },
}));
vi.mock("@capgo/capacitor-social-login", () => ({
  SocialLogin: {
    initialize: vi.fn(async (o: unknown) => {
      greffon.initialise.push(o);
    }),
    login: vi.fn(async (o: unknown) => {
      greffon.demandes.push(o);
      if (greffon.reponse instanceof Error) throw greffon.reponse;
      return greffon.reponse;
    }),
  },
}));

const global = globalThis as { Capacitor?: unknown };

async function pontNatif() {
  vi.resetModules();
  global.Capacitor = { isNativePlatform: () => true, getPlatform: () => "android" };
  return (await import("../coque")).coque();
}

afterEach(() => {
  delete global.Capacitor;
  Object.assign(greffon, { present: true, initialise: [], demandes: [], reponse: null });
});

describe("l'identité Google de la coque Android", () => {
  it("le jeton du compte choisi est émis pour notre client web, sans autorisation d'API", async () => {
    greffon.reponse = {
      provider: "google",
      result: {
        responseType: "online",
        idToken: "jeton-d-android",
        accessToken: null,
        profile: {},
      },
    };
    const pont = await pontNatif();
    expect(await pont.identite.google.disponible()).toBe(true);
    expect(await pont.identite.google.jeton("487-web.apps.googleusercontent.com")).toBe(
      "jeton-d-android",
    );
    expect(greffon.initialise[0]).toEqual({
      google: {
        webClientId: "487-web.apps.googleusercontent.com",
        mode: "online",
        skipAuthOnlyAuthorizationAfterSignIn: true,
      },
    });
    expect(greffon.demandes[0]).toEqual({ provider: "google", options: { style: "bottom" } });
  });

  it("ne passe aucune liste de portées : le greffon la refuse sur une activité ordinaire", async () => {
    greffon.reponse = { provider: "google", result: { responseType: "online", idToken: "j" } };
    const pont = await pontNatif();
    await pont.identite.google.jeton("487-web");
    expect(greffon.demandes[0]).not.toHaveProperty("options.scopes");
  });

  it("le sélecteur refermé rend null ; toute autre panne remonte", async () => {
    const pont = await pontNatif();
    greffon.reponse = Object.assign(new Error("Google Sign-In cancelled by user"), {
      code: "USER_CANCELLED",
    });
    expect(await pont.identite.google.jeton("487-web")).toBeNull();
    greffon.reponse = new Error("No credentials available");
    await expect(pont.identite.google.jeton("487-web")).rejects.toThrow("No credentials");
  });

  it("une coque sans le greffon le dit, pour que le bouton ne paraisse pas", async () => {
    greffon.present = false;
    const pont = await pontNatif();
    expect(await pont.identite.google.disponible()).toBe(false);
  });

  it("dans un navigateur, la coque n'offre pas de sélecteur : le site a le bouton de Google", async () => {
    vi.resetModules();
    const pont = (await import("../coque")).coque();
    expect(await pont.identite.google.disponible()).toBe(false);
  });
});
