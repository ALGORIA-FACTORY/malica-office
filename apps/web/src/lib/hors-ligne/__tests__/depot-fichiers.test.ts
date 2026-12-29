// @vitest-environment jsdom
/**
 * La file dans le stockage de l'appareil : une coupure, à n'importe quel moment
 * d'une écriture, ne fait perdre ni une photo ni sa fiche.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const disque = vi.hoisted(() => ({
  fichiers: new Map<string, string>(),
  /** Coupe la prochaine opération qui touche ce nom : une écriture s'arrête au milieu. */
  coupe: null as null | { geste: "ecrire" | "renommer"; nom: string },
}));
vi.mock("@capacitor/filesystem", () => {
  const coupee = (geste: string, chemin: string) =>
    disque.coupe?.geste === geste && chemin.endsWith(disque.coupe.nom);
  return {
    Directory: { Data: "DATA" },
    Encoding: { UTF8: "utf8" },
    Filesystem: {
      mkdir: async () => {},
      readdir: async () => ({
        files: [...disque.fichiers.keys()].map((p) => ({ name: p.split("/").pop()! })),
      }),
      readFile: async ({ path }: { path: string }) => {
        if (!disque.fichiers.has(path)) throw new Error("absent");
        return { data: disque.fichiers.get(path)! };
      },
      writeFile: async ({ path, data }: { path: string; data: string }) => {
        if (coupee("ecrire", path)) {
          disque.fichiers.set(path, data.slice(0, 20));
          throw new Error("coupée");
        }
        disque.fichiers.set(path, data);
      },
      // Au pire, l'appareil retire l'ancien avant de poser le neuf.
      rename: async ({ from, to }: { from: string; to: string }) => {
        const contenu = disque.fichiers.get(from);
        if (contenu === undefined) throw new Error("absent");
        disque.fichiers.delete(to);
        if (coupee("renommer", to)) throw new Error("coupée");
        disque.fichiers.set(to, contenu);
        disque.fichiers.delete(from);
      },
      deleteFile: async ({ path }: { path: string }) => {
        if (!disque.fichiers.delete(path)) throw new Error("absent");
      },
    },
  };
});

import { creerDepotFichiers } from "../depot-fichiers";
import { nouvelElement } from "../file";

const element = nouvelElement(
  {
    cle: "k",
    compteId: "u1",
    tenantId: "t1",
    entityId: null,
    source: "photo",
    vis: "entite",
    contentType: "application/pdf",
    nomFichier: "recu.pdf",
    taille: 3,
  },
  0,
);
const PHOTO = "file-d-attente/k.pdf";
const FICHE = "file-d-attente/k.json";
const suite = { ...element, etat: "enregistree" as const, pieceId: "p1" };

describe("la fiche d'une photo en attente", () => {
  beforeEach(() => {
    disque.coupe = null;
    disque.fichiers.clear();
    disque.fichiers.set(PHOTO, btoa("abc"));
    disque.fichiers.set(FICHE, JSON.stringify(element));
  });

  it("se réécrit à chaque pas, sans rien laisser derrière", async () => {
    await creerDepotFichiers().ecrire(suite);
    expect(await creerDepotFichiers().lister()).toEqual([suite]);
    expect([...disque.fichiers.keys()].sort()).toEqual([FICHE, PHOTO]);
  });

  it("coupée pendant l'écriture : l'ancienne fiche fait foi", async () => {
    disque.coupe = { geste: "ecrire", nom: ".tmp" };
    await expect(creerDepotFichiers().ecrire(suite)).rejects.toThrow();
    disque.coupe = null;
    const relance = creerDepotFichiers();
    expect(await relance.lister()).toEqual([element]);
    expect(await (await relance.octets("k"))!.text()).toBe("abc");
    // Le pas se refait, et la fiche suit.
    await relance.ecrire(suite);
    expect(await relance.lister()).toEqual([suite]);
  });

  it("coupée pendant le remplacement : la fiche neuve se lit quand même", async () => {
    disque.coupe = { geste: "renommer", nom: ".json" };
    await expect(creerDepotFichiers().ecrire(suite)).rejects.toThrow();
    disque.coupe = null;
    expect(disque.fichiers.has(FICHE)).toBe(false);
    const relance = creerDepotFichiers();
    expect(await relance.lister()).toEqual([suite]);
    expect(await (await relance.octets("k"))!.text()).toBe("abc");
    await relance.supprimer("k");
    expect(disque.fichiers.size).toBe(0);
  });

  it.each([
    ["absente", () => disque.fichiers.delete(FICHE)],
    ["illisible", () => disque.fichiers.set(FICHE, '{"cle":"k"')],
  ])("%s : le démarrage n'efface pas la photo", async (_nom, abimer) => {
    abimer();
    expect(await creerDepotFichiers().lister()).toEqual([]);
    expect(disque.fichiers.has(PHOTO)).toBe(true);
  });

  it("un appareil plein : la photo refusée ne prend pas de place, celle qui attend reste", async () => {
    disque.coupe = { geste: "ecrire", nom: ".tmp" };
    const depot = creerDepotFichiers();
    const octets = new Blob(["abc"]);
    await expect(depot.ecrire({ ...element, cle: "neuve" }, octets)).rejects.toThrow();
    await expect(depot.ecrire(element, octets)).rejects.toThrow();
    disque.coupe = null;
    expect(await depot.lister()).toEqual([element]);
    expect(disque.fichiers.has(PHOTO)).toBe(true);
    expect([...disque.fichiers.keys()].some((nom) => nom.endsWith("neuve.pdf"))).toBe(false);
  });

  it("un retrait interrompu ne laisse pas de photo sans fiche", async () => {
    const effaces: string[] = [];
    const retirer = disque.fichiers.delete.bind(disque.fichiers);
    disque.fichiers.delete = (nom) => {
      effaces.push(nom);
      return retirer(nom);
    };
    await creerDepotFichiers().supprimer("k");
    disque.fichiers.delete = retirer;
    expect(effaces.indexOf(PHOTO)).toBeLessThan(effaces.indexOf(FICHE));
  });
});
