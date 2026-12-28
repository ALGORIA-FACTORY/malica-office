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
 * Une photo sans fiche lisible n'est jamais effacée d'office : c'est peut-être
 * le seul exemplaire. Un retrait efface donc les octets en premier.
 */
import { enSerie } from "@/lib/en-serie";

import type { DepotDeFile } from "./depot";
import type { ElementDeFile } from "./file";

const DOSSIER = "file-d-attente";
const FICHE = ".json";
const FICHE_PROVISOIRE = ".json.tmp";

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

export function creerDepotFichiers(): DepotDeFile {
  let pret: Promise<void> | null = null;
  // Deux écritures de la même fiche partageraient le même fichier provisoire.
  const aLEcriture = enSerie();

  async function preparer(): Promise<void> {
    if (!pret) {
      pret = (async () => {
        const { Filesystem, Directory } = await greffon();
        await Filesystem.mkdir({ path: DOSSIER, directory: Directory.Data, recursive: true }).catch(
          () => undefined,
        );
      })();
    }
    return pret;
  }

  async function lireMeta(nom: string): Promise<ElementDeFile | null> {
    const { Filesystem, Directory, Encoding } = await greffon();
    try {
      const { data } = await Filesystem.readFile({
        path: `${DOSSIER}/${nom}`,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      return JSON.parse(String(data)) as ElementDeFile;
    } catch {
      return null;
    }
  }

  /** La fiche, ou la provisoire ; puis la fiche encore, si elle vient d'être remplacée. */
  async function lireFiche(cle: string): Promise<ElementDeFile | null> {
    return (
      (await lireMeta(cle + FICHE)) ??
      (await lireMeta(cle + FICHE_PROVISOIRE)) ??
      (await lireMeta(cle + FICHE))
    );
  }

  async function effacer(nom: string): Promise<void> {
    const { Filesystem, Directory } = await greffon();
    await Filesystem.deleteFile({
      path: `${DOSSIER}/${nom}`,
      directory: Directory.Data,
    }).catch(() => undefined);
  }

  async function ecrireLaFiche(element: ElementDeFile): Promise<void> {
    const { Filesystem, Directory, Encoding } = await greffon();
    const provisoire = `${DOSSIER}/${element.cle}${FICHE_PROVISOIRE}`;
    await Filesystem.writeFile({
      path: provisoire,
      directory: Directory.Data,
      data: JSON.stringify(element),
      encoding: Encoding.UTF8,
    });
    await Filesystem.rename({
      from: provisoire,
      to: `${DOSSIER}/${element.cle}${FICHE}`,
      directory: Directory.Data,
    });
  }

  return {
    async lister() {
      await preparer();
      const { Filesystem, Directory } = await greffon();
      const { files } = await Filesystem.readdir({ path: DOSSIER, directory: Directory.Data });
      const cles = new Set(
        files.flatMap(({ name }) => {
          const extension = [FICHE, FICHE_PROVISOIRE].find((x) => name.endsWith(x));
          return extension ? [name.slice(0, -extension.length)] : [];
        }),
      );
      const metas = await Promise.all([...cles].map(lireFiche));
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
            path: `${DOSSIER}/${nom}`,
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
          path: `${DOSSIER}/${cle}.pdf`,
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
        for (const extension of [".pdf", FICHE_PROVISOIRE, FICHE]) await effacer(cle + extension);
      }),

    async tailleTotale() {
      const elements = await this.lister();
      return elements.reduce((n, e) => n + e.taille, 0);
    },
  };
}
