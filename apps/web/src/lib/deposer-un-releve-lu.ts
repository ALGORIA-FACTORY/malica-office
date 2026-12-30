/**
 * Déposer les lignes d'un relevé lu au compte bancaire choisi, ou à celui qu'on ouvre d'abord. Un
 * seul geste pour la revue d'une pièce et pour « Importer un relevé » : le serveur rejuge le relevé.
 */
import { office } from "@/verticals/malica-office/composition";

/** Un compte déjà ouvert, ou le compte à ouvrir. */
export type CompteDuDepot =
  { compteId: string } | { label: string; iban: string | null; devise: string; code: string };

export async function deposerUnReleveLu(
  tenantId: string,
  pieceId: string,
  vers: CompteDuDepot,
): Promise<{ added: number; skipped: number }> {
  const compteId =
    "compteId" in vers
      ? vers.compteId
      : await office().banque.createAccount({
          tenantId,
          entityId: null,
          label: vers.label,
          iban: vers.iban,
          devise: vers.devise,
          accountCode: vers.code,
        });
  return office().banque.importerLeReleveLu({ tenantId, pieceId, compteId });
}
