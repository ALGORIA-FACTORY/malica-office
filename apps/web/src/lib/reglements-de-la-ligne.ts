/**
 * Les règlements qu'une ligne du relevé inscrit, une fois les retenues à la source qualifiées.
 *
 * Une facture dont on retient une part ne reçoit que son net : la ligne se répartit donc sur ce que
 * chaque facture reçoit vraiment. Le calcul est celui du Socle ; le serveur le refait.
 */
import type { ReglementAInscrire } from "@malica/socle/ports/repositories";
import type { ReglementPropose } from "@/components/malica/retenue-du-reglement";
import { D, toFixedStr } from "@malica/socle/domain/decimal";
import {
  cleDeLaFacture,
  repartirSurFactures,
  type FactureOuverte,
  type PartDeLaLigne,
} from "@malica/socle/engines/banque/reglement-de-ligne";
import {
  completerLaQualification,
  netVerse,
  reconnaitreLaRetenueImprimee,
  RetenueNonQualifiee,
  type QualificationDeRetenue,
} from "@malica/socle/use-cases/retenue-au-reglement";

import type { useI18n } from "@/i18n";
import { dateEnChiffres } from "@/lib/lisible";

/** Ce que la comptabilité a dit d'une facture : sa retenue, et le net que le tiers reçoit. */
export interface FactureQualifiee {
  qualification: QualificationDeRetenue;
  /** `null` : rien n'est retenu, la facture reçoit la part que la ligne lui donne. */
  net: string | null;
}

export function qualifierLaFacture(
  r: ReglementPropose,
  qualification: QualificationDeRetenue,
  decimales: number,
): FactureQualifiee {
  if (qualification.codes.length === 0 || r.ttc === null) return { qualification, net: null };
  const { tauxDisponibles: taux, tauxDeTva } = r;
  try {
    const complete = completerLaQualification(qualification, { taux, tauxDeTva, decimales });
    return {
      qualification,
      net: netVerse({ ttc: r.ttc, seuil: null, taux, decimales }, complete),
    };
  } catch (e) {
    // Une saisie que le Socle refuse : l'aperçu du serveur en dira la raison.
    if (e instanceof RetenueNonQualifiee) return { qualification, net: null };
    throw e;
  }
}

/** La ligne répartie sur ses factures : chacune son net, et la retenue qui l'explique. */
export function repartirAvecRetenues(
  montant: string,
  factures: readonly FactureOuverte[],
  qualifiees: ReadonlyMap<string, FactureQualifiee>,
  decimales: number,
): { reglements: ReglementAInscrire[]; reste: string } | null {
  const parts = repartirSurFactures(montant, versees(factures, qualifiees), decimales);
  return (
    parts && { reste: parts.reste, reglements: avecQualification(parts.reglements, qualifiees) }
  );
}

/**
 * Ce que chaque facture demande, quand la ligne ne les couvre pas encore : la comptabilité y
 * qualifie la retenue qui explique l'écart. Pour l'aperçu seul, jamais pour inscrire.
 */
export function reglementsAQualifier(
  factures: readonly FactureOuverte[],
  qualifiees: ReadonlyMap<string, FactureQualifiee>,
): ReglementAInscrire[] {
  return avecQualification(
    versees(factures, qualifiees).map(({ pieceId, paiementId, reste }) => ({
      pieceId,
      paiementId,
      montant: reste,
    })),
    qualifiees,
  );
}

/** Un règlement déclaré a son montant : c'est lui, et non le net, que la ligne éteint. */
const versees = (
  factures: readonly FactureOuverte[],
  qualifiees: ReadonlyMap<string, FactureQualifiee>,
) =>
  factures.map((f) => ({
    ...f,
    reste: (!f.paiementId && qualifiees.get(cleDeLaFacture(f))?.net) || f.reste,
  }));

/** Sans retenue, la part réglée est l'argent passé. */
const avecQualification = (
  parts: readonly PartDeLaLigne[],
  qualifiees: ReadonlyMap<string, FactureQualifiee>,
): ReglementAInscrire[] =>
  parts.map((r) => {
    const q = qualifiees.get(cleDeLaFacture(r))?.qualification;
    return q
      ? { ...r, qualification: q.codes.length > 0 ? q : { ...q, baseReglee: r.montant } }
      : r;
  });

/**
 * La retenue qui explique ce qui manque à la ligne pour solder la facture : un seul taux du
 * référentiel tombe juste, ou aucun n'est proposé. La comptabilité la qualifie, jamais l'écran.
 */
export function retenueDeLaLigne(
  r: ReglementPropose,
  brut: string,
  decimales: number,
): { code: string; assiette: string; montant: string } | null {
  const manque = D(brut).minus(r.paye);
  if (manque.lte(0)) return null;
  const montant = toFixedStr(manque, decimales);
  const reconnue = reconnaitreLaRetenueImprimee(
    { retenue: montant, ttc: brut, tva: null, decimales },
    r.tauxDisponibles,
  );
  return reconnue && { ...reconnue, montant };
}

/** Une facture, comme on la nomme : son numéro et son tiers, sinon sa date. */
export const nomDeLaFacture = (f: FactureOuverte, locale: string): string =>
  [f.reference, f.tiers].filter(Boolean).join(" · ") || dateEnChiffres(f.date, locale);

/** Ce que la ligne fait d'elle : régler une facture, ou rembourser un avoir. */
export const ceQueLaLigneRegle = (
  f: FactureOuverte,
  locale: string,
  t: ReturnType<typeof useI18n>["t"],
): string =>
  f.avoir
    ? t("cab.banque.reglement.rembourse", { avoir: nomDeLaFacture(f, locale) })
    : t("cab.banque.reglement.propose", { facture: nomDeLaFacture(f, locale) });
