/**
 * Les photos dont la question n'a pas encore sa réponse.
 *
 * « Pour quelle société ? » et la question du type se posent AVANT de ranger quoi que ce soit : la
 * file d'envoi a besoin des deux réponses. Entre la prise et la réponse, les photos n'étaient qu'en
 * mémoire : l'application fermée là, par la personne ou par le téléphone qui manque de place, les
 * perdait. Elles sont donc gardées sur l'appareil dès la prise, et la question se repose au retour.
 *
 * Ce n'est PAS la file : rien ici ne part, ni maintenant ni application fermée. C'est le même
 * rangement (`DepotDeFile`), à un autre endroit que l'envoi ne regarde pas.
 *
 * Chaque photo reçoit ici la clé qu'elle gardera dans la file : tuée entre le rangement et le retrait
 * d'ici, l'application la retrouve des deux côtés, et n'en fait jamais deux pièces.
 */
import type { PickedFile } from "@/capabilities/files";
import { enSerie } from "@/lib/en-serie";

import type { DepotDeFile } from "./depot";
import { estAuCompte, nouvelElement } from "./file";

/** Une photo gardée : sa clé est déjà celle de sa future pièce. */
export type PhotoGardee = PickedFile & { cle: string };

export interface PhotosEnAttente {
  /** Garder un lot dès la prise. La question n'attend pas l'écriture. */
  garder(lot: readonly PickedFile[]): PhotoGardee[];
  /** La réponse est donnée : ces photos ne se redemandent plus. */
  repondre(lot: readonly PickedFile[]): void;
  /** Le rangement a échoué : ce qui n'est pas dans la file se redemandera. */
  redemander(lot: readonly PickedFile[]): void;
  /** La file a la photo : elle n'est plus à garder ici. */
  lacher(photo: PickedFile): Promise<void>;
  /** Les photos restées sans réponse, dans l'ordre de la prise. */
  reprendre(): Promise<PhotoGardee[]>;
}

export function creerPhotosEnAttente(deps: {
  depot: DepotDeFile;
  nouvelleCle: () => string;
  /** Le compte ouvert : un appareil partagé ne montre à personne les photos d'un autre. */
  compte: () => string | null;
  /** Les clés que la file tient déjà. */
  dansLaFile: () => Promise<readonly string[]>;
  /** L'appareil refuse d'écrire : la photo reste en mémoire, la question suit son cours. */
  surPanne: (erreur: unknown) => void;
  /** Cette page a-t-elle la photo pour elle ? Faux : un autre onglet pose déjà sa question. */
  tenir: (cle: string) => Promise<boolean>;
  relacher: (cle: string) => void;
  maintenant?: () => number;
}): PhotosEnAttente {
  const maintenant = deps.maintenant ?? (() => Date.now());
  const aSonTour = enSerie();
  const repondues = new Set<string>();
  const cles = (lot: readonly PickedFile[]) => lot.flatMap((p) => (p.cle ? [p.cle] : []));

  const retirer = async (cle: string) => {
    await deps.depot.supprimer(cle);
    deps.relacher(cle);
  };

  return {
    garder(lot) {
      const compteId = deps.compte();
      const prises = lot.map((p, i) => ({
        photo: { ...p, cle: deps.nouvelleCle() },
        // Un lot garde son ordre : ses photos naissent toutes au même instant.
        a: maintenant() + i,
      }));
      for (const { photo, a } of prises) {
        const element = {
          ...nouvelElement(
            {
              cle: photo.cle,
              compteId,
              // La société est justement ce qui reste à dire.
              tenantId: "",
              entityId: null,
              source: photo.source,
              vis: "personnel",
              contentType: photo.blob.type || "application/pdf",
              nomFichier: photo.name,
              taille: photo.blob.size,
            },
            a,
          ),
          ...(photo.defauts ? { defauts: photo.defauts } : {}),
        };
        void aSonTour(async () => {
          await deps.tenir(photo.cle);
          await deps.depot.ecrire(element, photo.blob);
        }).catch(deps.surPanne);
      }
      return prises.map((p) => p.photo);
    },

    repondre(lot) {
      for (const cle of cles(lot)) repondues.add(cle);
    },

    redemander(lot) {
      for (const cle of cles(lot)) repondues.delete(cle);
    },

    lacher: (photo) =>
      aSonTour(async () => {
        if (photo.cle) await retirer(photo.cle);
      }).catch(deps.surPanne),

    reprendre: () =>
      aSonTour(async () => {
        const gardees = (await deps.depot.lister())
          .filter((e) => estAuCompte(e, deps.compte()) && !repondues.has(e.cle))
          .sort((a, b) => a.creeLe.localeCompare(b.creeLe));
        if (gardees.length === 0) return [];
        const rangees = new Set(await deps.dansLaFile());
        const reprises: PhotoGardee[] = [];
        for (const e of gardees) {
          if (!(await deps.tenir(e.cle))) continue;
          if (rangees.has(e.cle)) {
            await retirer(e.cle);
            continue;
          }
          const blob = await deps.depot.octets(e.cle);
          if (!blob) continue;
          reprises.push({
            blob,
            name: e.nomFichier,
            source: e.source,
            cle: e.cle,
            ...(e.defauts ? { defauts: e.defauts } : {}),
          });
        }
        return reprises;
      }),
  };
}

/**
 * Un verrou du navigateur par photo, tenu tant que la page vit : deux onglets ne posent pas la même
 * question, et la page fermée rend la photo d'elle-même. Sans cette fonction du navigateur, la page
 * se croit seule.
 */
export function verrousDeLaPage(prefixe: string) {
  const tenus = new Map<string, () => void>();
  return {
    tenir(cle: string): Promise<boolean> {
      if (tenus.has(cle)) return Promise.resolve(true);
      const verrous = typeof navigator === "undefined" ? undefined : navigator.locks;
      if (!verrous) return Promise.resolve(true);
      return new Promise((dire, rejeter) => {
        verrous
          .request(`${prefixe}:${cle}`, { ifAvailable: true }, (verrou) => {
            if (!verrou) {
              dire(false);
              return undefined;
            }
            return new Promise<void>((rendre) => {
              tenus.set(cle, rendre);
              dire(true);
            });
          })
          .catch(rejeter);
      });
    },
    relacher(cle: string): void {
      tenus.get(cle)?.();
      tenus.delete(cle);
    },
  };
}
