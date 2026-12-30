/** La coque garde le secret de l'appareil par compte ; un stockage qui se dérobe n'empêche pas d'entrer. */
import { describe, expect, it } from "vitest";

import { appareilsConnus, appareilsSur } from "../appareils-connus";
import type { Rangement } from "../jetons";

function rangement(): Rangement & { garde: Map<string, string> } {
  const garde = new Map<string, string>();
  return {
    garde,
    lire: async (cle) => garde.get(cle) ?? null,
    ecrire: async (cle, valeur) => void garde.set(cle, valeur),
    effacer: async (cle) => void garde.delete(cle),
  };
}

describe("les appareils connus de la coque", () => {
  it("un secret par compte, quelle que soit la casse de l'adresse", async () => {
    const a = appareilsSur(rangement());
    expect(await a.lire("a@essai.test")).toBeNull();
    await a.retenir("A@essai.test ", "secret-a");
    await a.retenir("b@essai.test", "secret-b");
    await a.retenir("a@essai.test", "secret-a2");
    expect(await a.lire("a@essai.test")).toBe("secret-a2");
    expect(await a.lire("b@essai.test")).toBe("secret-b");
  });

  it("un stockage illisible ou plein n'arrête rien", async () => {
    const r = rangement();
    r.garde.set("malica.appareils-connus", "pas du JSON");
    expect(await appareilsSur(r).lire("a@essai.test")).toBeNull();
    const plein: Rangement = {
      ...rangement(),
      ecrire: async () => {
        throw new Error("plein");
      },
    };
    await expect(appareilsSur(plein).retenir("a@essai.test", "s")).resolves.toBeUndefined();
  });

  it("dans un navigateur, rien n'est rangé : le cookie suffit", () => {
    expect(appareilsConnus()).toBeNull();
  });
});
