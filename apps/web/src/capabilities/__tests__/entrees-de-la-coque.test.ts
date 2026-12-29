/**
 * Ce qui entre par la coque Android hors de ses écrans : un partage reçu
 * d'une autre application, un raccourci de l'icône, une version native plus
 * récente sur Google Play. Les greffons sont remplacés par leur forme : ce
 * qui est éprouvé ici, c'est ce que la page en fait.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PartageRecu } from "../coque";
import type { LienRecu } from "../liens-de-l-app";

const partage = vi.hoisted(() => ({ auditeur: null as null | ((e: unknown) => void) }));
const raccourcis = vi.hoisted(() => ({
  auditeur: null as null | ((e: { shortcutId: string }) => void),
  poses: [] as unknown[],
}));
const magasin = vi.hoisted(() => ({
  info: null as unknown,
  etat: null as null | ((e: { installStatus: number }) => void),
  demarre: 0,
  termine: 0,
  pause: null as null | (() => void),
}));

vi.mock("@capgo/capacitor-share-target", () => ({
  CapacitorShareTarget: {
    addListener: vi.fn(async (_n: string, f: (e: unknown) => void) => {
      partage.auditeur = f;
      return { remove: vi.fn(async () => undefined) };
    }),
  },
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { convertFileSrc: (u: string) => `https://localhost/_capacitor_file_${u}` },
}));
vi.mock("@capawesome/capacitor-app-shortcuts", () => ({
  AppShortcuts: {
    addListener: vi.fn(async (_n: string, f: (e: { shortcutId: string }) => void) => {
      raccourcis.auditeur = f;
      return { remove: vi.fn(async () => undefined) };
    }),
    set: vi.fn(async (o: { shortcuts: unknown[] }) => {
      raccourcis.poses = o.shortcuts;
    }),
  },
}));
vi.mock("@capawesome/capacitor-app-update", () => ({
  AppUpdateAvailability: { UPDATE_AVAILABLE: 2 },
  FlexibleUpdateInstallStatus: { DOWNLOADED: 11 },
  AppUpdate: {
    getAppUpdateInfo: vi.fn(async () => {
      if (magasin.info instanceof Error) throw magasin.info;
      return magasin.info;
    }),
    addListener: vi.fn(async (_n: string, f: (e: { installStatus: number }) => void) => {
      magasin.etat = f;
      return { remove: vi.fn(async () => undefined) };
    }),
    startFlexibleUpdate: vi.fn(async () => {
      magasin.demarre += 1;
      return { code: 0 };
    }),
    completeFlexibleUpdate: vi.fn(async () => {
      magasin.termine += 1;
    }),
  },
}));
const liens = vi.hoisted(() => ({
  lancement: undefined as undefined | { url: string },
  auditeur: null as null | ((e: { url: string }) => void),
}));
vi.mock("@capacitor/app", () => ({
  App: {
    getLaunchUrl: vi.fn(async () => liens.lancement),
    addListener: vi.fn(async (nom: string, f: (e: { url: string }) => void) => {
      if (nom === "appUrlOpen") liens.auditeur = f;
      else magasin.pause = f as () => void;
      return { remove: vi.fn(async () => undefined) };
    }),
  },
}));

let memoire: Record<string, string> = {};
const global = globalThis as { Capacitor?: unknown; fetch: typeof fetch };
const attendre = () => new Promise((r) => setTimeout(r, 0));

async function pontNatif() {
  vi.resetModules();
  global.Capacitor = { isNativePlatform: () => true, getPlatform: () => "android" };
  return (await import("../coque")).coque();
}

describe("les entrées de la coque Android", () => {
  const fetchDOrigine = global.fetch;
  beforeEach(() => {
    partage.auditeur = null;
    raccourcis.auditeur = null;
    raccourcis.poses = [];
    Object.assign(magasin, { info: null, etat: null, demarre: 0, termine: 0, pause: null });
    liens.lancement = undefined;
    liens.auditeur = null;
    memoire = {};
    vi.stubGlobal("sessionStorage", {
      getItem: (cle: string) => memoire[cle] ?? null,
      setItem: (cle: string, valeur: string) => void (memoire[cle] = valeur),
    });
  });
  afterEach(() => {
    delete global.Capacitor;
    vi.unstubAllGlobals();
    global.fetch = fetchDOrigine;
  });

  it("un partage devient des fichiers nommés et typés ; un fichier illisible se compte sans emporter les autres", async () => {
    global.fetch = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("perdu")
        ? new Response(null, { status: 404 })
        : new Response(new Blob(["%PDF-"]), { status: 200 }),
    ) as typeof fetch;
    const pont = await pontNatif();
    const recus: PartageRecu[] = [];
    pont.entrees.surPartage((f) => recus.push(f));
    await attendre();
    partage.auditeur?.({
      title: "",
      texts: [],
      files: [
        {
          uri: "/cache/shared_files/facture.pdf",
          name: "facture.pdf",
          mimeType: "application/pdf",
        },
        { uri: "/cache/shared_files/perdu.jpg", name: "perdu.jpg", mimeType: "image/jpeg" },
      ],
    });
    await attendre();
    await attendre();
    expect(recus).toHaveLength(1);
    expect(recus[0]!.fichiers.map((f) => [f.name, f.type])).toEqual([
      ["facture.pdf", "application/pdf"],
    ]);
    expect(recus[0]!.illisibles).toBe(1);

    // Seul et illisible : le partage arrive quand même, pour être dit.
    partage.auditeur?.({
      title: "",
      texts: [],
      files: [{ uri: "/cache/shared_files/perdu.jpg", name: "perdu.jpg", mimeType: "image/jpeg" }],
    });
    await attendre();
    await attendre();
    expect(recus[1]).toEqual({ fichiers: [], illisibles: 1 });
  });

  it("un partage sans fichier (du texte seul) ne dérange personne", async () => {
    const pont = await pontNatif();
    const rappel = vi.fn();
    pont.entrees.surPartage(rappel);
    await attendre();
    partage.auditeur?.({ title: "", texts: ["bonjour"], files: [] });
    await attendre();
    expect(rappel).not.toHaveBeenCalled();
  });

  it("seuls les raccourcis connus passent, et ils se posent dans la langue de l'écran", async () => {
    const pont = await pontNatif();
    const rappel = vi.fn();
    pont.entrees.surRaccourci(rappel);
    await attendre();
    raccourcis.auditeur?.({ shortcutId: "pdf" });
    raccourcis.auditeur?.({ shortcutId: "inconnu" });
    expect(rappel.mock.calls).toEqual([["pdf"]]);

    await pont.entrees.poserLesRaccourcis({
      photo: { titre: "صوّر", detail: "صوّر وثيقة" },
      pdf: { titre: "أضف PDF", detail: "أضف فاتورة بصيغة PDF" },
    });
    expect(raccourcis.poses).toEqual([
      { id: "photo", title: "صوّر", description: "صوّر وثيقة", androidIcon: "ic_raccourci_photo" },
      {
        id: "pdf",
        title: "أضف PDF",
        description: "أضف فاتورة بصيغة PDF",
        androidIcon: "ic_raccourci_pdf",
      },
    ]);
  });

  it("une version du magasin se télécharge sans rien installer en cours de session", async () => {
    magasin.info = { updateAvailability: 2, flexibleUpdateAllowed: true, installStatus: 2 };
    const pont = await pontNatif();
    await pont.misesAJour.proposerLaVersionDuMagasin();
    expect(magasin.demarre).toBe(1);
    // Le scanner et le sélecteur de PDF mettent l'app en pause : une pause n'installe rien.
    expect(magasin.pause).toBeNull();
    expect(magasin.termine).toBe(0);
  });

  it("téléchargée lors d'une session précédente, elle s'installe au démarrage", async () => {
    magasin.info = { updateAvailability: 3, flexibleUpdateAllowed: true, installStatus: 11 };
    const pont = await pontNatif();
    await pont.misesAJour.proposerLaVersionDuMagasin();
    expect(magasin.termine).toBe(1);
    expect(magasin.demarre).toBe(0);
  });

  it("sans services Google ni version nouvelle, rien ne se passe", async () => {
    magasin.info = new Error("Play Store absent");
    const pont = await pontNatif();
    await expect(pont.misesAJour.proposerLaVersionDuMagasin()).resolves.toBeUndefined();
    magasin.info = { updateAvailability: 1, flexibleUpdateAllowed: true };
    await pont.misesAJour.proposerLaVersionDuMagasin();
    expect(magasin.demarre).toBe(0);
  });
  it("un lien d'app ouvre l'écran qu'il désigne, celui du lancement compris", async () => {
    vi.stubEnv("VITE_API_URL", "https://pilote.example.test");
    liens.lancement = { url: "https://pilote.example.test/invitation?jeton=abc" };
    const pont = await pontNatif();
    const recus: LienRecu[] = [];
    pont.entrees.surLien((r) => recus.push(r));
    await attendre();
    await attendre();
    liens.auditeur?.({ url: "https://pilote.example.test/pme/charges#haut" });
    liens.auditeur?.({ url: "https://pilote.example.test/pme/payer/p-1" });
    expect(recus).toEqual([
      { genre: "ecran", chemin: "/invitation?jeton=abc" },
      { genre: "ecran", chemin: "/pme/charges#haut" },
      { genre: "web" },
    ]);
    vi.unstubAllEnvs();
  });

  it("le lien qui a lancé l'app n'est pas relu quand la page se recharge", async () => {
    vi.stubEnv("VITE_API_URL", "https://pilote.example.test");
    liens.lancement = { url: "https://pilote.example.test/pme" };
    const recus: LienRecu[] = [];
    // Deux chargements de la page dans la même ouverture : Android rend le même lien.
    for (let i = 0; i < 2; i++) {
      (await pontNatif()).entrees.surLien((r) => recus.push(r));
      await attendre();
      await attendre();
    }
    expect(recus).toEqual([{ genre: "ecran", chemin: "/pme" }]);
    // Il ne reste sur l'appareil qu'une marque : le lien peut porter un secret.
    expect(JSON.stringify(Object.values(memoire))).not.toContain("pilote.example.test");
    vi.unstubAllEnvs();
  });

  it("un lien d'une autre origine, ou hors des écrans de l'app, est ignoré", async () => {
    vi.stubEnv("VITE_API_URL", "https://pilote.example.test");
    const pont = await pontNatif();
    const rappel = vi.fn();
    pont.entrees.surLien(rappel);
    await attendre();
    await attendre();
    liens.auditeur?.({ url: "https://ailleurs.example.test/pme" });
    liens.auditeur?.({ url: "https://pilote.example.test/auth/google" });
    liens.auditeur?.({ url: "https://pilote.example.test/pmeX" });
    expect(rappel).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
