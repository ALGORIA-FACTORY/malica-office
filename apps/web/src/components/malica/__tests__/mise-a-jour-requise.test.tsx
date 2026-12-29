// @vitest-environment jsdom
/**
 * « Mettre à jour » met à jour : la version en vol si elle suffit, la fiche du
 * magasin sinon, un rechargement hors de l'application. Jamais un bouton mort.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const greffons = vi.hoisted(() => ({
  derniere: null as unknown,
  telecharger: vi.fn(),
  poser: vi.fn(),
  magasin: vi.fn(),
}));
vi.mock("@capgo/capacitor-updater", () => ({
  CapacitorUpdater: {
    getLatest: async () => {
      if (greffons.derniere instanceof Error) throw greffons.derniere;
      return greffons.derniere;
    },
    download: greffons.telecharger,
    set: greffons.poser,
  },
}));
vi.mock("@capawesome/capacitor-app-update", () => ({
  AppUpdate: { openAppStore: greffons.magasin },
}));
vi.mock("@capacitor/app", () => ({
  App: { getInfo: async () => ({ id: "com.exemple.appareil", version: "1.0.0", build: "9" }) },
}));

const recharger = vi.fn();
const fenetre = globalThis as { Capacitor?: unknown };

async function monter(natif: boolean) {
  vi.resetModules();
  if (natif) fenetre.Capacitor = { isNativePlatform: () => true, getPlatform: () => "android" };
  else delete fenetre.Capacitor;
  const { signalerMiseAJourRequise } = await import("@/lib/transport/etat");
  const { GardeDeVersion } = await import("../mise-a-jour-requise");
  signalerMiseAJourRequise("0.3.0");
  render(<GardeDeVersion>page</GardeDeVersion>);
}
const bouton = () => screen.getByRole("button") as HTMLButtonElement;
const toucher = () => act(async () => void fireEvent.click(bouton()));

beforeEach(() => {
  vi.resetAllMocks();
  greffons.derniere = { version: "0.3.1", url: "https://ota.example.test/b.zip" };
  greffons.telecharger.mockResolvedValue({ id: "b-1" });
  greffons.poser.mockResolvedValue(undefined);
  greffons.magasin.mockResolvedValue(undefined);
  vi.stubGlobal("location", { ...window.location, reload: recharger });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete fenetre.Capacitor;
});

describe("« Mettre à jour »", () => {
  it("dans un navigateur, recharge la page", async () => {
    await monter(false);
    await toucher();
    expect(recharger).toHaveBeenCalledTimes(1);
    expect(greffons.magasin).not.toHaveBeenCalled();
  });

  it("prend la mise à jour en vol quand elle atteint la version demandée", async () => {
    greffons.derniere = {
      version: "0.3.0",
      url: "https://ota.example.test/b.zip",
      sessionKey: "iv:cle",
      checksum: "somme",
    };
    await monter(true);
    await toucher();
    // La clé de session et la somme suivent : sans elles, un envoi signé serait refusé.
    expect(greffons.telecharger).toHaveBeenCalledWith(
      expect.objectContaining({ version: "0.3.0", sessionKey: "iv:cle", checksum: "somme" }),
    );
    expect(greffons.poser).toHaveBeenCalledWith({ id: "b-1" });
    expect(greffons.magasin).not.toHaveBeenCalled();
  });

  it.each([
    ["trop ancienne", { version: "0.2.9", url: "https://ota.example.test/b.zip" }],
    ["absente", { version: "", message: "No new version available" }],
    ["injoignable", new Error("hors ligne")],
  ])("mise à jour en vol %s : ouvre la fiche du magasin de cette application", async (_, d) => {
    greffons.derniere = d;
    await monter(true);
    await toucher();
    expect(greffons.telecharger).not.toHaveBeenCalled();
    expect(greffons.magasin).toHaveBeenCalledWith({ androidPackageName: "com.exemple.appareil" });
  });

  it("un téléchargement refusé mène au magasin", async () => {
    greffons.telecharger.mockRejectedValue(new Error("somme fausse"));
    await monter(true);
    await toucher();
    expect(greffons.poser).not.toHaveBeenCalled();
    expect(greffons.magasin).toHaveBeenCalledTimes(1);
  });

  it("dit qu'il télécharge, et un second toucher ouvre le magasin sans attendre", async () => {
    greffons.telecharger.mockReturnValue(new Promise(() => undefined));
    await monter(true);
    await toucher();
    expect(bouton().disabled).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("Téléchargement");
    await toucher();
    expect(greffons.magasin).toHaveBeenCalledTimes(1);
    expect(greffons.telecharger).toHaveBeenCalledTimes(1);
  });

  it("sans magasin sur l'appareil, recharge la page", async () => {
    greffons.derniere = new Error("hors ligne");
    greffons.magasin.mockRejectedValue(new Error("aucune application"));
    await monter(true);
    await toucher();
    expect(recharger).toHaveBeenCalledTimes(1);
  });
});
