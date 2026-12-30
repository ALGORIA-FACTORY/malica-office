/**
 * L'archive d'un client et sa ligne au journal des sorties : le même chemin pour « Télécharger le
 * dossier » d'un client et pour « Tout exporter » de la bibliothèque.
 *
 * Depuis le 16 décembre 2026, l'archive s'ouvre sur ses copies tamponnées : un seul PDF, chaque
 * page portant le cachet rouge EXPORTÉE, le numéro de la sortie, et le cachet de validation de
 * l'écriture. Le serveur les compose et inscrit la sortie (`POST /impressions`, nature
 * « telechargement »). Les originaux restent intacts à côté (leur empreinte scellée à la
 * réception les prouve). Une archive trop volumineuse pour être tamponnée part sans copies, et
 * s'inscrit quand même : pas d'archive remise sans sa ligne au journal.
 *
 * Chaque appel va au rythme du serveur : une limite atteinte ralentit l'archive, elle ne la perd pas.
 */
import { auRythmeDuServeur } from "@/lib/au-rythme-du-serveur";
import { transport } from "@/lib/transport";
import { ErreurApi } from "@/lib/transport/erreurs";
import { office } from "@/verticals/malica-office/composition";

/** Les copies tamponnées et le numéro de leur sortie ; `null` : trop volumineuses pour l'être. */
async function copiesTamponnees(
  cabinetId: string,
  pieces: string[],
  langue: string,
  signal: AbortSignal,
): Promise<{ pdf: Blob; reference: string } | null> {
  const reponse = await auRythmeDuServeur(
    () =>
      transport().appeler("/impressions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pieces,
          cabinetId,
          portee: "selection",
          langue,
          confirme: true,
          nature: "telechargement",
        }),
        signal,
      }),
    signal,
  );
  if (!reponse.ok) {
    const corps = (await reponse.json().catch(() => null)) as { erreur?: string } | null;
    throw new ErreurApi(corps?.erreur ?? `/impressions : ${reponse.status}`, reponse.status);
  }
  const reference = reponse.headers.get("x-malica-sortie");
  if (!(reponse.headers.get("content-type") ?? "").includes("application/pdf") || !reference)
    return null;
  return { pdf: await reponse.blob(), reference };
}

export async function archiverUnClient(
  cabinetId: string,
  clientId: string,
  pieces: string[],
  langue: string,
  progression: (n: number, total: number) => void,
  signal: AbortSignal,
): Promise<{ archive: Blob; reference: string }> {
  const dossier = await auRythmeDuServeur(
    () => office().supervision.documentsLies(cabinetId, clientId, pieces),
    signal,
  );
  signal.throwIfAborted();
  progression(0, dossier.documents.length);
  // Toutes les pièces de l'archive, documents liés compris, ont leur copie tamponnée.
  const ids = dossier.documents.map((d) => d.id);
  const copies = await copiesTamponnees(cabinetId, ids, langue, signal);
  signal.throwIfAborted();
  const { construireArchiveComptable } = await import("@/lib/archive-comptable");
  const archive = await construireArchiveComptable(
    dossier,
    (id, s) =>
      auRythmeDuServeur(() => transport().appeler(`/pieces/${id}/contenu`, { signal: s }), s),
    progression,
    signal,
    copies ? { nom: `Copies-${copies.reference}.pdf`, pdf: copies.pdf } : undefined,
  );
  signal.throwIfAborted();
  if (copies) return { archive, reference: copies.reference };
  const { reference } = await auRythmeDuServeur(
    () => office().supervision.inscrireTelechargement(cabinetId, ids, archive.size),
    signal,
  );
  return { archive, reference };
}

/** Un nom de fichier sûr, tiré du nom d'un client. */
export function nomDArchive(nom: string, repli: string): string {
  return nom.replace(/[^\p{L}\p{N}_-]/gu, "-").slice(0, 80) || repli;
}
