/**
 * Le cadrage d'une photo — la cascade des détecteurs, qui n'invente jamais un cadre.
 *
 * Le cadrage essaie ses détecteurs l'un après l'autre (algorithme, version maison) et
 * s'arrête au premier qui trouve. Ces tests garantissent qu'un détecteur en panne ou muet ne
 * bloque pas les suivants, que, faute de résultat, on le dit au lieu de fabriquer un cadre, et
 * qu'aucun détecteur n'est cherché chez un tiers.
 */
import { describe, expect, it, vi } from "vitest";

import { cadrer, cadrerAvec, type Detecteur } from "../cadrage";
import type { Point } from "../scanner";

const COINS: Point[] = [
  { x: 10, y: 10 },
  { x: 90, y: 10 },
  { x: 90, y: 90 },
  { x: 10, y: 90 },
];

const IMAGE = { data: new Uint8ClampedArray(4), width: 1, height: 1 } as ImageData;

function detecteur(
  nom: Detecteur["nom"],
  resultat: Point[] | null | "panne",
  appels: string[] = [],
): Detecteur {
  return {
    nom,
    async trouver() {
      appels.push(nom);
      if (resultat === "panne") throw new Error("indisponible");
      return resultat;
    },
  };
}

describe("cadrage — un détecteur muet ne bloque pas la photo", () => {
  // Recette du 14 novembre 2026, point 4 : l'import d'une image restait sur « Je prépare
  // votre pièce… ». Un détecteur se charge au premier usage ; un chargement
  // qui n'aboutit ni n'échoue ne rendait jamais la main.
  it("un détecteur qui ne répond jamais passe la main dans le délai", async () => {
    const appels: string[] = [];
    const muet: Detecteur = {
      nom: "algorithme",
      trouver() {
        appels.push("algorithme");
        return new Promise(() => {});
      },
    };
    const r = await cadrerAvec(IMAGE, [muet, detecteur("maison", COINS, appels)], { delaiMs: 20 });
    expect(r.origine).toBe("maison");
    expect(appels).toEqual(["algorithme", "maison"]);
  });
});

describe("cadrage — la cascade des détecteurs", () => {
  it("s'arrête au premier qui trouve", async () => {
    const appels: string[] = [];
    const r = await cadrerAvec(IMAGE, [
      detecteur("algorithme", COINS, appels),
      detecteur("maison", COINS, appels),
    ]);
    expect(r.origine).toBe("algorithme");
    // Le second n'a pas été dérangé.
    expect(appels).toEqual(["algorithme"]);
  });

  it("passe au suivant quand le premier ne trouve rien", async () => {
    const appels: string[] = [];
    const r = await cadrerAvec(IMAGE, [
      detecteur("algorithme", null, appels),
      detecteur("maison", COINS, appels),
    ]);
    expect(r.origine).toBe("maison");
    expect(appels).toEqual(["algorithme", "maison"]);
  });

  it("un détecteur en panne ne fait pas échouer la cascade", async () => {
    const appels: string[] = [];
    const r = await cadrerAvec(IMAGE, [
      detecteur("algorithme", "panne", appels),
      detecteur("maison", COINS, appels),
    ]);
    expect(r.origine).toBe("maison");
    expect(r.coins).toEqual(COINS);
    expect(appels).toEqual(["algorithme", "maison"]);
  });

  it("quand aucun ne trouve, elle le dit — elle n'invente pas un cadre", async () => {
    const r = await cadrerAvec(IMAGE, [detecteur("algorithme", null), detecteur("maison", null)]);
    expect(r).toEqual({ coins: null, origine: "aucune" });
  });

  it("sans aucun détecteur, elle ne rend rien plutôt que de se plaindre", async () => {
    const r = await cadrerAvec(IMAGE, []);
    expect(r.coins).toBeNull();
  });
});

/*
 * Jusqu'au 25 décembre 2026, la cascade demandait d'abord à scanic son détecteur « ml » : scanic
 * le télécharge, lui et son moteur d'exécution, depuis un CDN tiers.
 */
describe("cadrage — aucun détecteur n'est cherché chez un tiers", () => {
  it("scanic n'est appelé que pour son algorithme embarqué", async () => {
    const demandes: unknown[] = [];
    vi.doMock("scanic", () => ({
      scanDocument: async (_: ImageData, options: { detector?: string }) => {
        demandes.push(options.detector);
        return { success: false, corners: null };
      },
    }));
    await cadrer({ data: new Uint8ClampedArray(64 * 64 * 4), width: 64, height: 64 } as ImageData);
    expect(demandes).toEqual(["classical"]);
    vi.doUnmock("scanic");
  });
});
