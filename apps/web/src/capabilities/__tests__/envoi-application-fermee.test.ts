/**
 * La page et l'appareil se passent la main : un verrou pris au premier geste,
 * rendu au dernier, même quand un geste échoue. Sans le greffon, rien ne change.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const pont = vi.hoisted(() => ({ present: true, appels: [] as string[] }));
vi.mock("../coque", () => ({ estNatif: () => true, versionClient: () => "coque-android/1.0.0" }));
vi.mock("@/lib/transport/base", () => ({ baseApi: () => "https://api.test" }));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isPluginAvailable: () => pont.present },
  registerPlugin: () => ({
    prendre: async ({ verrou }: { verrou: string }) => void pont.appels.push(`prendre:${verrou}`),
    rendre: async ({ verrou }: { verrou: string }) => void pont.appels.push(`rendre:${verrou}`),
    programmer: async (o: object) => void pont.appels.push(JSON.stringify(o)),
  }),
}));

const charger = () => import("../envoi-application-fermee");

describe("l'envoi application fermée", () => {
  beforeEach(() => {
    vi.resetModules();
    pont.present = true;
    pont.appels.length = 0;
  });

  it("des gestes qui se recouvrent partagent le verrou", async () => {
    const { seulSurLaFile } = await charger();
    await Promise.all([seulSurLaFile(async () => 1), seulSurLaFile(async () => 2)]);
    expect(pont.appels).toEqual(["prendre:file", "rendre:file"]);
  });

  it("un geste qui échoue rend le verrou", async () => {
    const { seulSurLaSession } = await charger();
    await expect(
      seulSurLaSession(async () => {
        throw new Error("panne");
      }),
    ).rejects.toThrow("panne");
    expect(pont.appels).toEqual(["prendre:session", "rendre:session"]);
  });

  it("dit à l'appareil où et sous quelle version envoyer", async () => {
    const { programmerLEnvoi, envoieApplicationFermee } = await charger();
    programmerLEnvoi();
    expect(await envoieApplicationFermee()).toBe(true);
    await vi.waitFor(() => expect(pont.appels).toHaveLength(1));
    expect(JSON.parse(pont.appels[0]!)).toEqual({
      base: "https://api.test",
      client: "coque-android/1.0.0",
    });
  });

  it("une application plus ancienne, sans le greffon : la page travaille comme avant", async () => {
    pont.present = false;
    const { seulSurLaFile, envoieApplicationFermee, programmerLEnvoi } = await charger();
    programmerLEnvoi();
    expect(await seulSurLaFile(async () => "fait")).toBe("fait");
    expect(await envoieApplicationFermee()).toBe(false);
    expect(pont.appels).toEqual([]);
  });
});
