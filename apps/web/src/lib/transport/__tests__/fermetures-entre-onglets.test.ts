// @vitest-environment jsdom
/** Le cookie est commun aux onglets : fermeture et connexion se passent un verrou du navigateur. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { creerFermetures } from "../fermetures";
import { coffreMemoire } from "../jetons";

function fermetures(natif: boolean, fetchFactice: typeof fetch) {
  return creerFermetures({
    base: "https://api.test",
    natif,
    coffre: coffreMemoire(null),
    fetch: fetchFactice,
    versionClient: "web/0.1.0",
  });
}

describe("les fermetures, d'un onglet à l'autre", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("dans un navigateur, la fermeture et la connexion attendent le même verrou", async () => {
    const tenus: string[] = [];
    let tenu = false;
    const request = vi.fn(async (nom: string, geste: () => Promise<unknown>) => {
      expect(tenu).toBe(false);
      tenu = true;
      tenus.push(nom);
      try {
        return await geste();
      } finally {
        tenu = false;
      }
    });
    vi.stubGlobal("navigator", { ...navigator, locks: { request } });
    const f = fermetures(false, (async () => new Response("{}", { status: 200 })) as typeof fetch);
    await f.ajouter([]);
    await Promise.all([
      f.reprendre(),
      f.pendantUneConnexion(async () => new Response("{}", { status: 200 })),
    ]);
    expect(tenus).toHaveLength(2);
    expect(new Set(tenus).size).toBe(1);
    expect(await f.enAttente()).toBe(false);
  });

  it("sans verrou du navigateur, ou dans la coque, l'onglet suffit", async () => {
    vi.stubGlobal("navigator", { ...navigator, locks: undefined });
    const f = fermetures(false, (async () => new Response("{}", { status: 200 })) as typeof fetch);
    await f.ajouter([]);
    await f.reprendre();
    expect(await f.enAttente()).toBe(false);
  });
});
