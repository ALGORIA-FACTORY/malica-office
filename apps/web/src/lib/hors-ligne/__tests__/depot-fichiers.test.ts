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

const rangements = vi.fn();
const RESTE = [{ etat: "deposee" as const, octets: true as const }];
const creerDepot = () =>
  creerDepotFichiers({
    dossier: "file-d-attente",
    requetesRestantes: () => RESTE,
    surRangement: rangements,
  });

describe("la fiche d'une photo en attente", () => {
  beforeEach(() => {
    disque.coupe = null;
    disque.fichiers.clear();
    disque.fichiers.set(PHOTO, btoa("abc"));
    disque.fichiers.set(FICHE, JSON.stringify(element));
  });

  it("se réécrit à chaque pas, sans rien laisser derrière", async () => {
    await creerDepot().ecrire(suite);
    expect(await creerDepot().lister()).toEqual([suite]);
    expect([...disque.fichiers.keys()].sort()).toEqual([FICHE, PHOTO]);
  });

  it("coupée pendant l'écriture : l'ancienne fiche fait foi", async () => {
    disque.coupe = { geste: "ecrire", nom: ".tmp" };
    await expect(creerDepot().ecrire(suite)).rejects.toThrow();
    disque.coupe = null;
    const relance = creerDepot();
    expect(await relance.lister()).toEqual([element]);
    expect(await (await relance.octets("k"))!.text()).toBe("abc");
    // Le pas se refait, et la fiche suit.
    await relance.ecrire(suite);
    expect(await relance.lister()).toEqual([suite]);
  });

  it("coupée pendant le remplacement : la fiche neuve se lit quand même", async () => {
    disque.coupe = { geste: "renommer", nom: ".json" };
    await expect(creerDepot().ecrire(suite)).rejects.toThrow();
    disque.coupe = null;
    expect(disque.fichiers.has(FICHE)).toBe(false);
    const relance = creerDepot();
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
    expect(await creerDepot().lister()).toEqual([]);
    expect(disque.fichiers.has(PHOTO)).toBe(true);
  });

  it("un appareil plein : la photo refusée ne prend pas de place, celle qui attend reste", async () => {
    disque.coupe = { geste: "ecrire", nom: ".tmp" };
    const depot = creerDepot();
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
    await creerDepot().supprimer("k");
    disque.fichiers.delete = retirer;
    expect(effaces.indexOf(PHOTO)).toBeLessThan(effaces.indexOf(FICHE));
  });

  it("porte ce qui reste à envoyer, pour l'appareil ; l'élément lu ne le montre pas", async () => {
    rangements.mockClear();
    await creerDepot().ecrire(suite);
    expect(JSON.parse(disque.fichiers.get(FICHE)!).envoi).toEqual(RESTE);
    expect(await creerDepot().lister()).toEqual([suite]);
    expect(rangements).toHaveBeenCalledOnce();
  });

  it("reprend où l'appareil en est, l'application fermée ; un nouveau pas le rend caduc", async () => {
    const AVANCE = "file-d-attente/k.avance";
    disque.fichiers.set(AVANCE, JSON.stringify({ etat: "deposee", pieceId: "p1" }));
    const depot = creerDepot();
    const [lu] = await depot.lister();
    expect(lu).toMatchObject({ etat: "deposee", pieceId: "p1", octetsDeposes: true });
    await depot.ecrire(lu!);
    expect(disque.fichiers.has(AVANCE)).toBe(false);
    expect(await depot.lister()).toEqual([lu]);
    disque.fichiers.set(AVANCE, JSON.stringify({ etat: "enregistree", pieceId: "p1" }));
    expect((await depot.lister())[0]!.etat).toBe("deposee");
    await depot.supprimer("k");
    expect(disque.fichiers.size).toBe(0);
  });
});
