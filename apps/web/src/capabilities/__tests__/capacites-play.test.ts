/**
 * Les capacités Google Play de l'application Android (21 décembre 2026) : la
 * demande d'avis, le verrou et l'attestation. Les règles sont pures ; le pont
 * est éprouvé avec les greffons remplacés par leur forme.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  apresUnePieceArrivee,
  faudraitIlDemanderUnAvis,
  JOURS_ENTRE_DEUX_DEMANDES,
  PIECES_AVANT_LA_PREMIERE_DEMANDE,
} from "../avis-du-magasin";
import { faudraitIlAttester } from "../attestation-play";
import { ABSENCE_AVANT_LE_VERROU_MS, faudraitIlVerrouiller } from "../verrou-de-l-app";

const JOUR = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2027, 0, 10);

const greffons = vi.hoisted(() => ({
  avis: 0,
  integrite: [] as unknown[],
  jeton: "jeton-play" as string | Error,
  biometrie: { isAvailable: true },
  verifier: null as Error | null,
  langue: { lu: "ar" as string | undefined, pose: [] as unknown[] },
}));

vi.mock("@capawesome/capacitor-app-review", () => ({
  AppReview: {
    requestReview: vi.fn(async () => {
      greffons.avis += 1;
    }),
  },
}));
vi.mock("@capacitor-community/play-integrity", () => ({
  PlayIntegrity: {
    requestIntegrityToken: vi.fn(async (o: unknown) => {
      greffons.integrite.push(o);
      if (greffons.jeton instanceof Error) throw greffons.jeton;
      return { token: greffons.jeton };
    }),
  },
}));
vi.mock("@capgo/capacitor-native-biometric", () => ({
  NativeBiometric: {
    isAvailable: vi.fn(async () => greffons.biometrie),
    verifyIdentity: vi.fn(async () => {
      if (greffons.verifier) throw greffons.verifier;
    }),
  },
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isPluginAvailable: () => true },
  registerPlugin: () => ({
    lire: async () => ({ langue: greffons.langue.lu }),
    poser: async (o: unknown) => {
      greffons.langue.pose.push(o);
    },
  }),
}));

const global = globalThis as { Capacitor?: unknown };

async function pontNatif() {
  vi.resetModules();
  global.Capacitor = { isNativePlatform: () => true, getPlatform: () => "android" };
  return (await import("../coque")).coque();
}

afterEach(() => {
  delete global.Capacitor;
  greffons.integrite = [];
  greffons.jeton = "jeton-play";
  greffons.verifier = null;
  greffons.biometrie = { isAvailable: true };
  greffons.langue.pose = [];
});

describe("la demande d'avis", () => {
  it("attend cinq pièces et trois jours", () => {
    let etat = { pieces: 0, premiereLe: null as number | null, demandeLe: null as number | null };
    for (let i = 1; i < PIECES_AVANT_LA_PREMIERE_DEMANDE; i += 1) {
      const r = apresUnePieceArrivee(etat, T0);
      expect(r.demander).toBe(false);
      etat = r.etat;
    }
    // Cinquième pièce, le même jour : pas encore.
    const meme = apresUnePieceArrivee(etat, T0);
    expect(meme.demander).toBe(false);
    // Trois jours plus tard : oui, et la demande est datée.
    const plusTard = apresUnePieceArrivee(meme.etat, T0 + 3 * JOUR);
    expect(plusTard.demander).toBe(true);
    expect(plusTard.etat.demandeLe).toBe(T0 + 3 * JOUR);
  });

  it("ne redemande pas avant cent vingt jours", () => {
    const etat = { pieces: 40, premiereLe: T0, demandeLe: T0 + 3 * JOUR };
    expect(faudraitIlDemanderUnAvis(etat, T0 + 60 * JOUR)).toBe(false);
    expect(faudraitIlDemanderUnAvis(etat, T0 + (3 + JOURS_ENTRE_DEUX_DEMANDES) * JOUR)).toBe(true);
  });

  it("passe par la fiche de Google Play dans la coque", async () => {
    const avant = greffons.avis;
    await (await pontNatif()).avis.demander();
    expect(greffons.avis).toBe(avant + 1);
  });
});

describe("le verrou", () => {
  it("ne redemande qu'après deux minutes d'absence, et seulement s'il est actif", () => {
    expect(faudraitIlVerrouiller(true, T0, T0 + ABSENCE_AVANT_LE_VERROU_MS - 1)).toBe(false);
    expect(faudraitIlVerrouiller(true, T0, T0 + ABSENCE_AVANT_LE_VERROU_MS)).toBe(true);
    expect(faudraitIlVerrouiller(false, T0, T0 + 10 * ABSENCE_AVANT_LE_VERROU_MS)).toBe(false);
    expect(faudraitIlVerrouiller(true, null, T0)).toBe(false);
  });

  it("dit si l'appareil sait reconnaître son propriétaire", async () => {
    const pont = await pontNatif();
    expect(await pont.verrou.disponible()).toBe(true);
    greffons.biometrie = { isAvailable: false };
    expect(await pont.verrou.disponible()).toBe(false);
  });

  it("rend faux quand la personne renonce, sans lever d'erreur", async () => {
    const pont = await pontNatif();
    const textes = { titre: "t", detail: "d", annuler: "a" };
    expect(await pont.verrou.verifier(textes)).toBe(true);
    greffons.verifier = new Error("annulé");
    expect(await pont.verrou.verifier(textes)).toBe(false);
  });

  it("protège l'écran par le greffon de l'application", async () => {
    const pont = await pontNatif();
    await pont.verrou.proteger(true);
    expect(greffons.langue.pose).toEqual([{ protege: true }]);
  });

  it("n'existe pas dans le navigateur, et n'y bloque rien", async () => {
    vi.resetModules();
    const pont = (await import("../coque")).coque();
    expect(await pont.verrou.disponible()).toBe(false);
    expect(await pont.verrou.verifier({ titre: "", detail: "", annuler: "" })).toBe(true);
  });
});

describe("l'attestation Play", () => {
  it("une fois par jour au plus", () => {
    expect(faudraitIlAttester(null, T0)).toBe(true);
    expect(faudraitIlAttester(T0, T0 + JOUR - 1)).toBe(false);
    expect(faudraitIlAttester(T0, T0 + JOUR)).toBe(true);
  });

  it("passe le défi du serveur et le numéro du projet à Play", async () => {
    const pont = await pontNatif();
    expect(await pont.integrite.jeton("defi-du-serveur", 123456789012)).toBe("jeton-play");
    expect(greffons.integrite).toEqual([
      { nonce: "defi-du-serveur", googleCloudProjectNumber: 123456789012 },
    ]);
  });

  it("rend null sans services Google", async () => {
    greffons.jeton = new Error("Play absent");
    expect(await (await pontNatif()).integrite.jeton("d", 1)).toBeNull();
  });
});

describe("la langue de l'application", () => {
  it("lit et pose la langue choisie dans Android", async () => {
    const pont = await pontNatif();
    expect(await pont.langue.lire()).toBe("ar");
    await pont.langue.poser("en");
    expect(greffons.langue.pose).toEqual([{ langue: "en" }]);
  });

  it("dans le navigateur, la langue reste celle de la page", async () => {
    vi.resetModules();
    expect(await (await import("../coque")).coque().langue.lire()).toBeNull();
  });
});
