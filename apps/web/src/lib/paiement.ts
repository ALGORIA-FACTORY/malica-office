/**
 * Le nom d'un paiement en ligne, tel que l'écran le dit.
 *
 * La base nomme un paiement de facture par le NUMÉRO de la facture
 * (`public.paiement_facture_preparer`) : un numéro ne se traduit pas, la
 * phrase qui l'entoure si. Les autres paiements portent un libellé composé en
 * français, celui de la future ligne de facture : l'écran ne le recopie pas, il
 * dit les faits que la base rend à côté (`detail` : la nature, l'offre, la
 * période, les lectures) dans la langue de la personne (recette H-02). Sans
 * faits, le libellé de la base reste.
 */
import type { MessageKey } from "@/i18n";
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import type { EtatDeFacture, PaiementEnLigne } from "@malica/socle/ports/repositories";

import { dateEnChiffres } from "./lisible";

export function libelleDuPaiement(
  p: Pick<PaiementEnLigne, "objet" | "libelle" | "detail">,
  t: (k: MessageKey, v?: Record<string, string | number>) => string,
  locale: string,
): string {
  if (p.objet === "facture") return t("pme.reglages.paiement.facture", { numero: p.libelle });
  const d = p.detail;
  if (!d) return p.libelle;
  const jour = (iso: string) => dateEnChiffres(iso, locale);
  switch (d.nature) {
    case "abonnement":
      return t("pme.paiement.detail.abonnement", {
        offre: d.offre,
        du: jour(d.du),
        au: jour(d.au),
      });
    case "annuel":
      return d.mois_offerts
        ? t("pme.paiement.detail.annuelOffert", {
            offre: d.offre,
            du: jour(d.du),
            au: jour(d.au),
            count: d.mois_offerts,
          })
        : t("pme.paiement.detail.annuel", { offre: d.offre, du: jour(d.du), au: jour(d.au) });
    case "recharge":
      if (d.unite === "questions")
        return t("pme.paiement.detail.questions", { count: d.lectures, le: jour(d.le) });
      return t(
        d.automatique ? "pme.paiement.detail.rechargeAuto" : "pme.paiement.detail.recharge",
        { count: d.lectures, le: jour(d.le) },
      );
    case "releve":
      return t("pme.paiement.detail.releve", {
        mois: new Intl.DateTimeFormat(langueDesNombres(locale), {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${d.periode.slice(0, 10)}T00:00:00Z`)),
      });
    case "reglement":
      return t("pme.paiement.detail.reglement", { count: d.membres.length });
  }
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
function paiementOuvert(p: Pick<PaiementEnLigne, "etat" | "payeur_tenant_id">): boolean {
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

/**
 * Le relevé qu'une comptabilité doit encore, le plus ancien d'abord, quand le paiement de son lien n'est
 * plus à régler (réglé par virement, déjà payé). Le même payeur seulement ; `null` : rien n'est dû.
 */
export function releveARegler<
  P extends Pick<
    PaiementEnLigne,
    "paiement_id" | "objet" | "etat" | "payeur_tenant_id" | "cree_le"
  >,
>(paiements: readonly P[], paiementId: string): P | null {
  const payeur = paiements.find((p) => p.paiement_id === paiementId)?.payeur_tenant_id;
  if (!payeur) return null;
  return (
    paiements
      .filter(
        (p) =>
          p.objet === "releve" &&
          p.payeur_tenant_id === payeur &&
          p.paiement_id !== paiementId &&
          p.etat !== "paye" &&
          p.etat !== "remplace",
      )
      .sort((a, b) => (a.cree_le < b.cree_le ? -1 : 1))[0] ?? null
  );
}
