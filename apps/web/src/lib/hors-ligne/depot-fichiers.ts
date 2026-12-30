/**
 * La file dans le stockage de l'appareil — la coque.
 *
 * Pourquoi pas IndexedDB ici : la WebView applique la même politique
 * d'éviction « au mieux » que Chrome sous pression de stockage, précisément
 * sur les téléphones visés — 32 Go pleins. Le répertoire de données de
 * l'application, lui, n'est évacué que si l'application est désinstallée.
 *
 * Un élément = deux fichiers, `<cle>.pdf` (les octets) et `<cle>.json` (les
 * métadonnées, la fiche). Le répertoire EST l'index : pas de second lieu de
 * vérité qui pourrait diverger quand Android tue la WebView entre deux
 * écritures. Les octets s'écrivent d'abord, la fiche ensuite.
 *
 * La fiche se réécrit à chaque pas, et une écriture peut être coupée : elle
 * s'écrit donc dans `<cle>.json.tmp`, puis prend la place de l'ancienne. Le
 * greffon d'Android retire l'ancienne avant de renommer : coupé là, il ne reste
 * que le `.tmp`, entier, et c'est lui qu'on lit.
 *
 * La fiche porte aussi ce qui reste à envoyer, en requêtes prêtes : l'appareil
 * les fait partir quand l'application est fermée (`FileDEnvoi.java`). Il ne
 * touche jamais la fiche ; il note où il en est dans `<cle>.avance`, et la fiche
 * le reprend à la lecture. Toute écriture d'ici le rend caduc.
 *
 * Une photo sans fiche lisible n'est jamais effacée d'office : c'est peut-être
 * le seul exemplaire. Un retrait efface donc les octets en premier.
 */
import { enSerie } from "@/lib/en-serie";

import type { DepotDeFile } from "./depot";
import type { Etape } from "./envoi";
import { avancePar, type Avance, type ElementDeFile } from "./file";

const FICHE = ".json";
const FICHE_PROVISOIRE = ".json.tmp";
const AVANCE = ".avance";

/** La fiche sur l'appareil : l'élément, et ce qui reste à envoyer de lui. */
type Fiche = ElementDeFile & { envoi?: Etape[] };

async function greffon() {
  const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
  return { Filesystem, Directory, Encoding };
}

function enBase64(blob: Blob): Promise<string> {
  return new Promise((resoudre, rejeter) => {
    const lecteur = new FileReader();
    lecteur.onload = () => {
      const s = String(lecteur.result);
      resoudre(s.slice(s.indexOf(",") + 1));
    };
    lecteur.onerror = () => rejeter(lecteur.error);
    lecteur.readAsDataURL(blob);
  });
}

function depuisBase64(base64: string, type: string): Blob {
  const binaire = atob(base64);
  const octets = new Uint8Array(binaire.length);
  for (let i = 0; i < binaire.length; i += 1) octets[i] = binaire.charCodeAt(i);
  return new Blob([octets], { type });
}

export function creerDepotFichiers(options: {
  /** Le répertoire de ce rangement. L'envoi application fermée ne regarde que celui de la file. */
  dossier: string;
  /** Ce qui reste à envoyer d'un élément. */
  requetesRestantes: (e: ElementDeFile) => Etape[];
  /** Un élément vient d'être rangé avec un reste à envoyer. */
  surRangement: () => void;
}): DepotDeFile {
  const { dossier } = options;
  let pret: Promise<void> | null = null;
  // Deux écritures de la même fiche partageraient le même fichier provisoire.
  const aLEcriture = enSerie();
  /** Les éléments dont l'appareil a noté l'avance : la plupart n'en ont jamais. */
  const avances = new Set<string>();

  async function preparer(): Promise<void> {
    if (!pret) {
      pret = (async () => {
        const { Filesystem, Directory } = await greffon();
        await Filesystem.mkdir({ path: dossier, directory: Directory.Data, recursive: true }).catch(
          () => undefined,
        );
      })();
    }
    return pret;
  }

  async function lireJson<T>(nom: string): Promise<T | null> {
    const { Filesystem, Directory, Encoding } = await greffon();
    try {
      const { data } = await Filesystem.readFile({
        path: `${dossier}/${nom}`,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      return JSON.parse(String(data)) as T;
    } catch {
      return null;
    }
  }

  /** La fiche, ou la provisoire ; puis la fiche encore, si elle vient d'être remplacée. */
  async function lireFiche(cle: string, avancee = true): Promise<ElementDeFile | null> {
    const fiche =
      (await lireJson<Fiche>(cle + FICHE)) ??
      (await lireJson<Fiche>(cle + FICHE_PROVISOIRE)) ??
      (await lireJson<Fiche>(cle + FICHE));
    if (!fiche) return null;
    const { envoi: _envoi, ...element } = fiche;
    return avancee ? avancePar(element, await lireJson<Avance>(cle + AVANCE)) : element;
  }

  async function effacer(nom: string): Promise<void> {
    const { Filesystem, Directory } = await greffon();
    await Filesystem.deleteFile({
      path: `${dossier}/${nom}`,
      directory: Directory.Data,
    }).catch(() => undefined);
  }

  async function ecrireLaFiche(element: ElementDeFile): Promise<void> {
    const { Filesystem, Directory, Encoding } = await greffon();
    const envoi = options.requetesRestantes(element);
    const provisoire = `${dossier}/${element.cle}${FICHE_PROVISOIRE}`;
    await Filesystem.writeFile({
      path: provisoire,
      directory: Directory.Data,
      data: JSON.stringify({ ...element, envoi } satisfies Fiche),
      encoding: Encoding.UTF8,
    });
    await Filesystem.rename({
      from: provisoire,
      to: `${dossier}/${element.cle}${FICHE}`,
      directory: Directory.Data,
    });
    if (avances.delete(element.cle)) await effacer(element.cle + AVANCE);
    if (envoi.length > 0) options.surRangement();
  }

  return {
    async lister() {
      await preparer();
      const { Filesystem, Directory } = await greffon();
      const { files } = await Filesystem.readdir({ path: dossier, directory: Directory.Data });
      const cles = new Set(
        files.flatMap(({ name }) => {
          const extension = [FICHE, FICHE_PROVISOIRE].find((x) => name.endsWith(x));
          return extension ? [name.slice(0, -extension.length)] : [];
        }),
      );
      avances.clear();
      for (const { name } of files) {
        if (name.endsWith(AVANCE)) avances.add(name.slice(0, -AVANCE.length));
      }
      const metas = await Promise.all([...cles].map((cle) => lireFiche(cle, avances.has(cle))));
      return metas.filter((m): m is ElementDeFile => m !== null);
    },

    ecrire: (element, octets) =>
      aLEcriture(async () => {
        await preparer();
        if (!octets) return ecrireLaFiche(element);
        const { Filesystem, Directory } = await greffon();
        const nom = `${element.cle}.pdf`;
        const neuf = !(await lireFiche(element.cle));
        try {
          await Filesystem.writeFile({
            path: `${dossier}/${nom}`,
            directory: Directory.Data,
            data: await enBase64(octets),
          });
          await ecrireLaFiche(element);
        } catch (erreur) {
          // L'appelant sait que rien n'est rangé : ne pas garder une moitié.
          if (neuf) {
            await effacer(nom);
            await effacer(element.cle + FICHE_PROVISOIRE);
          }
          throw erreur;
        }
      }),

    async octets(cle) {
      await preparer();
      const { Filesystem, Directory } = await greffon();
      const meta = await lireFiche(cle);
      if (!meta) return null;
      try {
        const { data } = await Filesystem.readFile({
          path: `${dossier}/${cle}.pdf`,
          directory: Directory.Data,
        });
        return typeof data === "string" ? depuisBase64(data, meta.contentType) : data;
      } catch {
        return null;
      }
    },

    supprimer: (cle) =>
      aLEcriture(async () => {
        await preparer();
        for (const extension of [".pdf", FICHE_PROVISOIRE, FICHE, AVANCE])
          await effacer(cle + extension);
      }),

    async tailleTotale() {
      const elements = await this.lister();
      return elements.reduce((n, e) => n + e.taille, 0);
    },
  };
}
