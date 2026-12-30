/**
 * Ranger un papier pris sur l'appareil — un seul chemin pour la capture et la carte fiscale.
 *
 * Le papier part par la FILE, comme toute pièce : hors ligne, il attend dans l'appareil et
 * part au retour du réseau. Son dossier dans la bibliothèque n'est pas décidé ici : il vient
 * du type déclaré, par le référentiel (`ref.document_types.dossier`), et la base refuse un
 * type qu'elle ne connaît pas (`refus.referentiel.type_de_document`).
 *
 * La visibilité est celle que l'appelant a tirée de `visibiliteALaCapture` (ou de la pièce
 * remplacée) : rien ne part au cabinet avant que la personne l'ait décidé, et la file ne
 * demande pas la lecture d'un papier `personnel`.
 */
import { files, type PickedFile } from "@/capabilities/files";
import { vidage } from "@/lib/hors-ligne";
import type { Visibility } from "@malica/socle/ports/repositories";

/** Le type de la carte d'identification fiscale, rangée dès qu'elle a servi à remplir une fiche. */
export const TYPE_DE_LA_CARTE = "carte_identification_fiscale";

/** La clé de l'élément dans la file : `vidage().attendre(cle)` suit son arrivée. */
export function deposerUnPapier(
  pris: PickedFile,
  p: {
    tenantId: string;
    entityId: string | null;
    vis: Visibility;
    documentKind: string | null;
    /** Le côté déclaré avec un type rangé des deux côtés (un avoir, un bon). */
    coteDeclare?: "facture_achat" | "facture_vente" | null;
    /** La pièce que ce papier remplace (« Reprendre la photo »). */
    remplace?: string | null;
  },
): Promise<string> {
  return vidage().deposer(
    {
      cle: pris.cle ?? files.newIdempotencyKey(),
      tenantId: p.tenantId,
      entityId: p.entityId,
      source: pris.source,
      vis: p.vis,
      contentType: pris.blob.type || "application/pdf",
      documentKind: p.documentKind,
      coteDeclare: p.coteDeclare ?? null,
      remplace: p.remplace ?? null,
      nomFichier: pris.name,
    },
    pris.blob,
  );
}
