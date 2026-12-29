/**
 * La facture qui en remplace une autre, lue avant d'être émise.
 *
 * L'abonnement continue sur une facture corrigée : l'identité vient du dossier du client, l'offre, les
 * places et les sociétés se corrigent ici, et le montant s'ensuit. La base chiffre et refuse ; l'écran
 * montre ce qui changerait et ce que le client aurait encore à régler.
 */
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { montant, montantEtDevise } from "@/lib/lisible";
import type { IdentiteFacturee, RemplacementLu } from "@malica/socle/ports/repositories";

import { ALERTE, CHAMP, OU, TEXTE } from "./commun";
import type { SaisieDeCorrection } from "./remplacement";

const identite = (i: IdentiteFacturee) =>
  [i.nom, i.matricule, i.adresse, i.a_l_attention].filter(Boolean).join(" · ");

export function LaFactureCorrigee({
  saisie,
  onSaisie,
  lu,
}: {
  saisie: SaisieDeCorrection;
  onSaisie: (s: SaisieDeCorrection) => void;
  lu: {
    actuelle: RemplacementLu | undefined;
    neuve: RemplacementLu | undefined;
    erreur: Error | null;
  };
}) {
  const { t, locale } = useI18n();
  const { actuelle, neuve, erreur } = lu;
  const somme = (v: string) => montantEtDevise(montant(v, locale), neuve!.devise);
  return (
    <>
      {actuelle ? (
        <>
          <label className={TEXTE}>
            {t("tour.col.offre")}
            <select
              value={saisie.offre || actuelle.offre}
              onChange={(ev) => onSaisie({ ...saisie, offre: ev.target.value })}
              className={`${CHAMP} mt-1 w-full`}
            >
              {actuelle.offres.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.libelle}
                </option>
              ))}
            </select>
          </label>
          {(["places", "societes"] as const).map((champ) => (
            <label key={champ} className={TEXTE}>
              {t(`tour.factures.avoir.${champ}`)}
              <input
                value={saisie[champ]}
                inputMode="numeric"
                dir="ltr"
                placeholder={String(actuelle[champ])}
                onChange={(ev) =>
                  onSaisie({ ...saisie, [champ]: ev.target.value.replace(/\D/g, "").slice(0, 4) })
                }
                className={`${CHAMP} mt-1 w-full`}
              />
            </label>
          ))}
          <p className={TEXTE}>{t("tour.factures.avoir.dossier")}</p>
        </>
      ) : null}
      {erreur ? (
        <p className={ALERTE} role="alert">
          {texteDeLErreur(erreur, OU, t("common.error"))}
        </p>
      ) : neuve ? (
        <div className="flex flex-col gap-1" aria-live="polite">
          <p className={TEXTE}>
            {t("tour.factures.avoir.avant", { identite: identite(neuve.avant) })}
          </p>
          <p className={TEXTE}>
            {t("tour.factures.avoir.apres", { identite: identite(neuve.apres) })}
          </p>
          {neuve.change ? (
            <>
              <p className={TEXTE}>
                {t("tour.factures.avoir.corrige", { montant: somme(neuve.montant_ttc) })}
              </p>
              {Number(neuve.reste) > 0 ? (
                <p className={TEXTE}>
                  {t("tour.factures.avoir.corrige.reste", { montant: somme(neuve.reste) })}
                </p>
              ) : Number(neuve.credit) > 0 ? (
                <p className={TEXTE}>
                  {t("tour.factures.avoir.corrige.credit", { montant: somme(neuve.credit) })}
                </p>
              ) : null}
            </>
          ) : (
            <p className={ALERTE}>{t("refus.remplacement.rien_a_corriger")}</p>
          )}
        </div>
      ) : null}
    </>
  );
}
