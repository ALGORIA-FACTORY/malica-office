/**
 * Le nom d'un paiement en ligne, tel que l'écran le dit.
 *
 * La base nomme un paiement de facture par le NUMÉRO de la facture
 * (`public.paiement_facture_preparer`) : un numéro ne se traduit pas, la
 * phrase qui l'entoure si. Les autres paiements gardent le libellé que la
 * base leur donne.
 */
import type { MessageKey } from "@/i18n";
import type { EtatDeFacture, PaiementEnLigne } from "@malica/socle/ports/repositories";

export function libelleDuPaiement(
  p: Pick<PaiementEnLigne, "objet" | "libelle">,
  t: (k: MessageKey, v?: Record<string, string | number>) => string,
): string {
  return p.objet === "facture"
    ? t("pme.reglages.paiement.facture", { numero: p.libelle })
    : p.libelle;
}

/** L'état d'une facture (`facturation.encours_v`), dit dans la langue de la personne. */
export const ETAT_DE_FACTURE: Record<EtatDeFacture, MessageKey> = {
  a_echoir: "pme.reglages.factures.etat.a_echoir",
  en_retard: "pme.reglages.factures.etat.en_retard",
  partielle: "cab.abo.fac.statut.partielle",
  payee: "cab.abo.fac.statut.payee",
  annulee: "cab.abo.fac.statut.annulee",
  irrecouvrable: "cab.abo.fac.statut.irrecouvrable",
};

/** Un paiement encore à régler par la société : ni payé, ni remplacé, ni payé par une comptabilité. */
export function paiementOuvert(p: Pick<PaiementEnLigne, "etat" | "payeur_tenant_id">): boolean {
  return p.etat !== "paye" && p.etat !== "remplace" && !p.payeur_tenant_id;
}

/**
 * La demande d'abonnement (essai converti, montée, année) encore à régler, la plus récente, ou
 * `null`. Le bouton du bandeau d'essai l'ouvre au lieu d'en créer une autre qui la remplacerait
 * (re-test B-18 du 4 décembre 2026).
 */
export function demandeEnCours<
  P extends Pick<PaiementEnLigne, "objet" | "etat" | "payeur_tenant_id" | "cree_le">,
>(paiements: readonly P[]): P | null {
  return (
    paiements
      .filter((p) => p.objet === "montee_demandee" && paiementOuvert(p))
      .sort((a, b) => (a.cree_le < b.cree_le ? 1 : -1))[0] ?? null
  );
}
