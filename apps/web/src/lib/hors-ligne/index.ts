/**
 * La file hors ligne de l'application — une seule, montée au premier appel.
 *
 * C'est ici que la file rencontre les ports : les deux pas de la capture, la
 * lecture demandée à Malica. Et c'est ici que le dépôt est choisi — IndexedDB
 * dans un navigateur, la mémoire là où il n'y en a pas. Le stockage de
 * l'appareil pour la coque, que rien n'évacue.
 */
import { noterUnePieceArrivee } from "@/capabilities/avis-du-magasin";
import { estNatif } from "@/capabilities/coque";
import { programmerLEnvoi, seulSurLaFile } from "@/capabilities/envoi-application-fermee";
import { effacerUnDepotAvorte } from "@/hooks/use-gestes-du-circuit";
import { signaleur } from "@/lib/parcours";
import { files } from "@/capabilities/files";
import { retenirLaTrace } from "@/lib/parcours/traces";
import { compteConnu } from "@/verticals/malica-office/adapters/http/auth";
import { office } from "@/verticals/malica-office/composition";

import { depotMemoire } from "./depot";
import { creerDepotFichiers } from "./depot-fichiers";
import { creerDepotIdb } from "./depot-idb";
import { pieceDeLElement, requetesRestantes } from "./envoi";
import { creerPhotosEnAttente, verrousDeLaPage, type PhotosEnAttente } from "./photos-en-attente";
import { creerVidage, suiviDuPas, type Vidage } from "./vidage";

let instance: Vidage | null = null;

export function vidage(): Vidage {
  if (!instance) {
    instance = creerVidage({
      depot: estNatif()
        ? creerDepotFichiers({
            dossier: "file-d-attente",
            requetesRestantes,
            surRangement: programmerLEnvoi,
          })
        : typeof indexedDB === "undefined"
          ? depotMemoire()
          : creerDepotIdb("malica-file"),
      ports: {
        enregistrer: (e) =>
          office().capture.enregistrer(pieceDeLElement(e), suiviDuPas(e, "enregistrer")),
        deposerOctets: (pieceId, octets, contentType, suivi) =>
          office().capture.deposerOctets(pieceId, octets, contentType, suivi),
        // Le numéro du travail durable n'est pas repris ici : la file hors
        // ligne lance et s'en va, et c'est l'écran qui suit la lecture.
        demanderLaLecture: async (pieceId, suivi) => {
          await office().malica.demanderLaLecture(pieceId, suivi);
        },
        effacerLaPieceVide: effacerUnDepotAvorte,
      },
      seul: seulSurLaFile,
      compte: compteConnu,
      enLigne: () => (typeof navigator === "undefined" ? true : navigator.onLine),
      parcours: {
        signaler: (etape) => signaleur().signaler(etape),
        retenir: retenirLaTrace,
      },
      // Un moment réussi : la fiche d'avis de Google Play peut venir (`avis-du-magasin.ts`).
      surPieceArrivee: noterUnePieceArrivee,
    });
  }
  return instance;
}

let attente: PhotosEnAttente | null = null;

/** Les photos prises dont la question attend sa réponse : gardées à part, jamais envoyées. */
export function photosEnAttente(): PhotosEnAttente {
  attente ??= creerPhotosEnAttente({
    depot: estNatif()
      ? creerDepotFichiers({
          dossier: "photos-en-attente",
          requetesRestantes: () => [],
          surRangement: () => undefined,
        })
      : typeof indexedDB === "undefined"
        ? depotMemoire()
        : creerDepotIdb("malica-photos-en-attente"),
    nouvelleCle: files.newIdempotencyKey,
    compte: compteConnu,
    dansLaFile: async () => (await vidage().elements()).map((e) => e.cle),
    surPanne: (erreur) => globalThis.reportError(erreur),
    ...verrousDeLaPage("malica-photo-en-attente"),
  });
  return attente;
}
