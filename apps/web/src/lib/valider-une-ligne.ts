/**
 * Valider la réponse de Malica à une ligne du relevé, d'un geste (maquette « Rapprochement
 * bancaire », 28 décembre 2026) : l'écriture déjà au journal se lettre, la facture se règle,
 * l'écriture proposée s'inscrit et se lettre. Le serveur refait chaque contrôle.
 */
import { lignesDeDepart } from "@malica/socle/engines/banque/ecriture-de-ligne";

import type { LigneARapprocher } from "@/lib/releve-a-rapprocher";
import { office } from "@/verticals/malica-office/composition";

export async function validerLaReponse(
  { ligne, reponse, ecriture }: LigneARapprocher,
  packVersionId: string | null,
): Promise<void> {
  const banque = office().banque;
  if (reponse?.type === "livre") {
    const { paire } = reponse;
    // Le bouton est inactif sans pack ; ceci ne sert qu'à ne jamais lettrer sans version.
    if (!packVersionId) throw new Error("pack.missing");
    await banque.lettrer({
      ligneId: ligne.id,
      ecritureId: paire.book_id,
      score: paire.score,
      ecartMontant: paire.ecart_montant,
      ecartJours: paire.ecart_jours,
      referenceExacte: paire.reference_exacte,
      packVersionId,
    });
  } else if (reponse?.type === "facture") {
    await banque.reglerLesFactures({
      ligneId: ligne.id,
      operation: ecriture?.operation ?? null,
      corrige: false,
      reglements: reponse.reglements,
    });
  } else if (reponse?.ecriture.nature) {
    await banque.inscrireLaLigne({
      ligneId: ligne.id,
      nature: reponse.ecriture.nature.code,
      operation: reponse.ecriture.operation,
      lignes: lignesDeDepart(reponse.ecriture.nature),
      retenir: false,
    });
  }
}

/** Les lignes du relevé qu'une réponse règle : la sienne, et celle de sa TVA. */
export const lignesReglees = ({ ligne, reponse }: LigneARapprocher): string[] => [
  ligne.id,
  ...(reponse?.type === "ecriture" && reponse.ecriture.mariee
    ? [reponse.ecriture.mariee.ligneId]
    : []),
];
