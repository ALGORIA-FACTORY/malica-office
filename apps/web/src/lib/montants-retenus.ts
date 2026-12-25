/**
 * Les montants que le moteur retient après une correction, prêts pour la feuille du crayon.
 * Aucun calcul : le jugement les rend, l'écran les libelle et les met en forme.
 */
import type { MessageKey } from "@malica/socle/messages";
import type { JugementDUneCorrection } from "@malica/socle/ports/repositories";

export function montantsRetenus(
  j: JugementDUneCorrection | null,
  corrige: string | null,
  dire: {
    t: (cle: MessageKey) => string;
    lisible: (valeur: string | null | undefined) => string | null;
    libelleDuDroit: (rang: number) => string | null | undefined;
  },
): Array<{ libelle: string; valeur: string; corrige: boolean }> {
  if (!j?.montants) return [];
  const { t, lisible } = dire;
  return [
    {
      champ: "totals.base_ht",
      libelle: t("pme.extract.base"),
      valeur: lisible(j.montants.baseHt),
    },
    { champ: "totals.vat", libelle: t("pme.extract.vat"), valeur: lisible(j.montants.tva) },
    ...j.montants.droits.map((v, i) => ({
      champ: `other_charges[${i}].amount`,
      libelle: dire.libelleDuDroit(i) ?? t("pme.extract.droitInconnu"),
      valeur: lisible(v),
    })),
    { champ: "totals.ttc", libelle: t("pme.verifie.total"), valeur: lisible(j.montants.ttc) },
  ].flatMap((m) =>
    m.valeur === null
      ? []
      : [{ libelle: m.libelle, valeur: m.valeur, corrige: m.champ === corrige }],
  );
}
