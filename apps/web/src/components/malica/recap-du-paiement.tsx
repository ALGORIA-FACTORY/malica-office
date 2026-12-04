/**
 * Le récapitulatif d'un paiement en ligne : HT, TVA, droit de timbre, puis le total (PAY-28).
 *
 * Les quatre montants sont ceux que la base a figés à la préparation du paiement
 * (`facturation.paiements_en_ligne_v`) : la page ne calcule rien, et la somme affichée tombe juste
 * puisque le total est HT + TVA + timbre. Au téléphone comme sur ordinateur : le client voit ce
 * qu'il paie avant de payer (recette B-12 du 3 décembre 2026).
 */
import { useI18n } from "@/i18n";
import { montant, montantEtDevise } from "@/lib/lisible";

export interface PartsDuPaiement {
  montant_ht: string;
  montant_tva: string;
  timbre: string;
  montant_ttc: string;
  devise: string;
}

export function RecapDuPaiement({ paiement }: { paiement: PartsDuPaiement }) {
  const { t, locale } = useI18n();
  return (
    <dl className="recap">
      <div>
        <dt>{t("pme.payer.recap.ht")}</dt>
        <dd>{montant(paiement.montant_ht, locale)}</dd>
      </div>
      <div>
        <dt>{t("pme.payer.recap.tva")}</dt>
        <dd>{montant(paiement.montant_tva, locale)}</dd>
      </div>
      <div>
        <dt>{t("pme.payer.recap.timbre")}</dt>
        <dd>{montant(paiement.timbre, locale)}</dd>
      </div>
      <div className="tot">
        <dt>{t("pme.payer.recap.ttc")}</dt>
        <dd>{montantEtDevise(montant(paiement.montant_ttc, locale), paiement.devise)}</dd>
      </div>
    </dl>
  );
}
