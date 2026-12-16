/**
 * L'archive d'un client et sa ligne au journal des sorties : le même chemin pour « Télécharger le
 * dossier » d'un client et pour « Tout exporter » de la bibliothèque. Les originaux y restent
 * intacts (leur empreinte scellée à la réception les prouve) ; pas d'archive remise sans sa ligne
 * au journal.
 */
import { transport } from "@/lib/transport";
import { office } from "@/verticals/malica-office/composition";

export async function archiverUnClient(
  cabinetId: string,
  clientId: string,
  pieces: string[],
  progression: (n: number, total: number) => void,
  signal: AbortSignal,
): Promise<{ archive: Blob; reference: string }> {
  const dossier = await office().supervision.documentsLies(cabinetId, clientId, pieces);
  signal.throwIfAborted();
  progression(0, dossier.documents.length);
  const { construireArchiveComptable } = await import("@/lib/archive-comptable");
  const archive = await construireArchiveComptable(
    dossier,
    (id, s) => transport().appeler(`/pieces/${id}/contenu`, { signal: s }),
    progression,
    signal,
  );
  signal.throwIfAborted();
  const { reference } = await office().supervision.inscrireTelechargement(
    cabinetId,
    dossier.documents.map((d) => d.id),
    archive.size,
  );
  return { archive, reference };
}

/** Un nom de fichier sûr, tiré du nom d'un client. */
export function nomDArchive(nom: string, repli: string): string {
  return nom.replace(/[^\p{L}\p{N}_-]/gu, "-").slice(0, 80) || repli;
}
