// @vitest-environment jsdom
/**
 * Le verrou choisi dans les Réglages protège l'écran tout de suite, sans
 * attendre la prochaine ouverture. Seule la coque est remplacée.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const pont = vi.hoisted(() => ({ reconnu: true, gestes: [] as string[] }));
vi.mock("@/capabilities/coque", () => ({
  estNatif: () => true,
  coque: () => ({
    verrou: {
      disponible: async () => true,
      verifier: async () => {
        pont.gestes.push("vérifier");
        return pont.reconnu;
      },
      proteger: async (protege: boolean) => {
        pont.gestes.push(protege ? "protéger" : "découvrir");
      },
    },
  }),
}));

import { useReglageDuVerrou } from "../verrou-de-l-app";

const TEXTES = { titre: "", detail: "", annuler: "" };

async function ouvrirLeReglage() {
  const { result } = renderHook(() => useReglageDuVerrou());
  await act(async () => undefined);
  return {
    result,
    choisir: (voulu: boolean) => act(async () => result.current.choisir(voulu, TEXTES)),
  };
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  pont.reconnu = true;
  pont.gestes = [];
});

describe("le réglage du verrou", () => {
  it("activé, protège l'écran aussitôt la personne reconnue", async () => {
    const { result, choisir } = await ouvrirLeReglage();
    await choisir(true);
    expect(pont.gestes).toEqual(["vérifier", "protéger"]);
    expect(result.current.actif).toBe(true);
  });

  it("éteint, rend les captures aussitôt", async () => {
    window.localStorage.setItem("malica.verrou", "oui");
    const { result, choisir } = await ouvrirLeReglage();
    await choisir(false);
    expect(pont.gestes).toEqual(["découvrir"]);
    expect(result.current.actif).toBe(false);
  });

  it("refusé à la vérification, ne change rien", async () => {
    pont.reconnu = false;
    const { result, choisir } = await ouvrirLeReglage();
    await choisir(true);
    expect(pont.gestes).toEqual(["vérifier"]);
    expect(result.current.actif).toBe(false);
  });
});
