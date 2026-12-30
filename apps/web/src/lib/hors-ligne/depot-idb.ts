/**
 * La file dans IndexedDB — le navigateur, et l'aperçu dans Chrome.
 *
 * Un magasin, une clé, une valeur qui porte les métadonnées et les octets. Le
 * stockage persistant est demandé une fois : sans lui, le navigateur peut
 * évacuer la base sous pression — ce qui reste acceptable ici, parce que la
 * coque, elle, range ses fichiers dans le stockage de l'appareil, que rien
 * n'évacue.
 */
import { openDB, type DBSchema, type IDBPDatabase } from "idb";

import type { DepotDeFile } from "./depot";
import type { ElementDeFile } from "./file";

interface SchemaDeFile extends DBSchema {
  elements: {
    key: string;
    value: ValeurRangee;
  };
}

/** Le contenu d'un fichier et son type, là où le navigateur refuse de ranger un `Blob`. */
interface ContenuBrut {
  contenu: ArrayBuffer;
  type: string;
}

interface ValeurRangee {
  meta: ElementDeFile;
  octets: Blob | ContenuBrut | null;
}

const enBlob = (octets: Blob | ContenuBrut | null | undefined): Blob | null =>
  octets && "contenu" in octets
    ? new Blob([octets.contenu], { type: octets.type })
    : (octets ?? null);

/** `nom` : la base du navigateur, une par rangement (la file, les photos en attente de réponse). */
export function creerDepotIdb(nom: string): DepotDeFile {
  let base: Promise<IDBPDatabase<SchemaDeFile>> | null = null;

  function ouvrir(): Promise<IDBPDatabase<SchemaDeFile>> {
    if (!base) {
      base = openDB<SchemaDeFile>(nom, 1, {
        upgrade(db) {
          db.createObjectStore("elements", { keyPath: "meta.cle" });
        },
      });
      // Demandé une fois, jamais attendu : un refus ne change rien à ce qu'on fait.
      void navigator.storage?.persist?.().catch(() => undefined);
    }
    return base;
  }

  async function ranger(element: ElementDeFile, octets?: Blob | ContenuBrut): Promise<void> {
    const db = await ouvrir();
    const tx = db.transaction("elements", "readwrite");
    // Les deux promesses se lisent ensemble : un refus de `put` annule aussi la transaction.
    await Promise.all([
      tx.store
        .get(element.cle)
        .then((existant) =>
          tx.store.put({ meta: element, octets: octets ?? existant?.octets ?? null }),
        ),
      tx.done,
    ]);
  }

  return {
    async lister() {
      const db = await ouvrir();
      return (await db.getAll("elements")).map((v) => v.meta);
    },
    async ecrire(element, octets) {
      try {
        await ranger(element, octets);
      } catch (refus) {
        /*
         * Safari, en navigation privée, ne range aucun `Blob` : le dépôt d'un
         * PDF échouait avant même l'envoi. Le contenu brut, lui, se range. Le
         * `Blob` reste le premier choix : `lister` le relit sans charger les
         * fichiers en mémoire.
         */
        if (!octets) throw refus;
        await ranger(element, { contenu: await octets.arrayBuffer(), type: octets.type });
      }
    },
    async octets(cle) {
      const db = await ouvrir();
      return enBlob((await db.get("elements", cle))?.octets);
    },
    async supprimer(cle) {
      const db = await ouvrir();
      await db.delete("elements", cle);
    },
    async tailleTotale() {
      const db = await ouvrir();
      let total = 0;
      for (const v of await db.getAll("elements")) total += v.meta.taille;
      return total;
    },
  };
}
