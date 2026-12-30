/**
 * Les photos dont la question attend sa réponse : gardées dès la prise, redemandées après une
 * fermeture, jamais montrées à un autre compte ni posées deux fois, jamais deux pièces.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PickedFile } from "@/capabilities/files";

import { depotMemoire, type DepotDeFile } from "../depot";
import { creerPhotosEnAttente, verrousDeLaPage } from "../photos-en-attente";

const photo = (name: string, plus: Partial<PickedFile> = {}): PickedFile => ({
  blob: new Blob([name], { type: "application/pdf" }),
  name,
  source: "photo",
  ...plus,
});

let appareil: DepotDeFile;
let compte: string | null;
let file: string[];
let n: number;
const surPanne = vi.fn();

/** Une ouverture de l'application : la mémoire est neuve, l'appareil garde ce qu'il a. */
const ouverture = (plus: Partial<Parameters<typeof creerPhotosEnAttente>[0]> = {}) =>
  creerPhotosEnAttente({
    depot: appareil,
    nouvelleCle: () => `cle-${(n += 1)}`,
    compte: () => compte,
    dansLaFile: async () => file,
    surPanne,
    tenir: async () => true,
    relacher: () => undefined,
    maintenant: () => 1_000,
    ...plus,
  });

/** Garder un lot, puis laisser l'appareil finir d'écrire. */
const gardees = async (lot: PickedFile[], page = ouverture()) => {
  const photos = page.garder(lot);
  await page.reprendre();
  return photos;
};

beforeEach(() => {
  appareil = depotMemoire();
  compte = "amel";
  file = [];
  n = 0;
  surPanne.mockClear();
});

describe("les photos en attente de réponse", () => {
  it("se retrouvent à l'ouverture suivante, dans l'ordre, avec ce qu'on savait d'elles", async () => {
    const lot = await gardees([
      photo("a.pdf", { defauts: ["blurry"] }),
      photo("b.pdf", { source: "pdf" }),
    ]);
    const reprises = await ouverture().reprendre();
    expect(reprises.map(({ blob: _, ...p }) => p)).toEqual([
      { name: "a.pdf", source: "photo", defauts: ["blurry"], cle: lot[0]!.cle },
      { name: "b.pdf", source: "pdf", cle: lot[1]!.cle },
    ]);
    expect(await reprises[0]!.blob.text()).toBe("a.pdf");
  });

  it("répondues, elles ne se redemandent pas ; le rangement échoué, si", async () => {
    const page = ouverture();
    const lot = page.garder([photo("a.pdf")]);
    page.repondre(lot);
    expect(await page.reprendre()).toEqual([]);
    page.redemander(lot);
    expect(await page.reprendre()).toHaveLength(1);
  });

  it("rangées dans la file, elles quittent l'appareil", async () => {
    const page = ouverture();
    const [a] = page.garder([photo("a.pdf"), photo("b.pdf")]);
    await page.lacher(a!);
    expect((await ouverture().reprendre()).map((p) => p.name)).toEqual(["b.pdf"]);
  });

  it("coupée entre le rangement et le retrait, la photo n'est pas redemandée", async () => {
    const [a] = await gardees([photo("a.pdf")]);
    file = [a!.cle];
    expect(await ouverture().reprendre()).toEqual([]);
    expect(await appareil.lister()).toEqual([]);
  });

  it("ne se montrent qu'au compte qui les a prises", async () => {
    await gardees([photo("a.pdf")]);
    compte = "sami";
    expect(await ouverture().reprendre()).toEqual([]);
    compte = "amel";
    expect(await ouverture().reprendre()).toHaveLength(1);
  });

  it("un appareil plein se signale, et le lot continue", async () => {
    const plein = { ...depotMemoire(), ecrire: () => Promise.reject(new Error("plein")) };
    const page = ouverture({ depot: plein });
    expect(page.garder([photo("a.pdf")])).toHaveLength(1);
    await page.reprendre();
    expect(surPanne).toHaveBeenCalledOnce();
  });
});

describe("deux onglets", () => {
  it("la question ne se pose que dans le premier, jusqu'à ce qu'il se ferme", async () => {
    const pris = new Set<string>();
    vi.stubGlobal("navigator", {
      locks: {
        request: async (nom: string, _: unknown, geste: (v: unknown) => unknown) => {
          if (pris.has(nom)) return geste(null);
          pris.add(nom);
          await geste({ name: nom });
          pris.delete(nom);
          return undefined;
        },
      },
    });
    try {
      const premier = ouverture(verrousDeLaPage("essai"));
      const [a] = premier.garder([photo("a.pdf")]);
      expect(await premier.reprendre()).toHaveLength(1);
      expect(await ouverture(verrousDeLaPage("essai")).reprendre()).toEqual([]);
      // Fermé, le navigateur rend ses verrous.
      pris.clear();
      expect((await ouverture(verrousDeLaPage("essai")).reprendre())[0]?.cle).toBe(a!.cle);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
