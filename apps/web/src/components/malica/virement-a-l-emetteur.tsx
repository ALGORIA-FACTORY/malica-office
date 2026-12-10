/**
 * Où virer : les coordonnées bancaires de l'émetteur, telles que la base les rend
 * (`plateforme.banque_en_vigueur`, réglées à la tour). Rien n'est écrit dans le code : sans
 * coordonnées réglées, la page le dit, et n'en invente aucune (MAL-20, 10 décembre 2026).
 *
 * Deux tailles, une source : `resume` tient sur une ligne (le relevé du cabinet), la forme
 * pleine nomme chaque coordonnée (la page de paiement, tant que le paiement en ligne est fermé).
 */
import { useI18n, type MessageKey } from "@/i18n";
import { isoleEnLtr, montant, montantEtDevise } from "@/lib/lisible";
import type { CoordonneesDeVirement } from "@malica/socle/ports/repositories";

/** Les coordonnées montées, dans l'ordre d'un ordre de virement. */
const CHAMPS: ReadonlyArray<[keyof CoordonneesDeVirement, MessageKey]> = [
  ["titulaire", "paiement.virement.titulaire"],
  ["banque", "paiement.virement.banque"],
  ["agence", "paiement.virement.agence"],
  ["rib", "paiement.virement.rib"],
  ["iban", "paiement.virement.iban"],
  ["bic", "paiement.virement.bic"],
];

/** Les identifiants bancaires se lisent de gauche à droite, même en arabe. */
const EN_LTR = new Set<keyof CoordonneesDeVirement>(["rib", "iban", "bic"]);

export function VirementALEmetteur({
  banque,
  aRegler,
  devise,
  resume = false,
  className,
}: {
  banque: CoordonneesDeVirement | null;
  aRegler: string;
  devise: string;
  resume?: boolean;
  className?: string;
}) {
  const { t, locale } = useI18n();
  const compte = banque?.rib ?? banque?.iban ?? null;
  if (!banque || !compte) {
    return resume ? null : <p className={className}>{t("paiement.virement.absent")}</p>;
  }
  const phrase = t("paiement.virement.montant", {
    montant: isoleEnLtr(montantEtDevise(montant(aRegler, locale), devise)),
  });

  if (resume) {
    return (
      <p className={className} data-virement>
        {phrase}{" "}
        <span className="num" dir="ltr">
          {compte}
        </span>
        {banque.titulaire ? ` · ${banque.titulaire}` : ""}
        {banque.banque ? ` · ${banque.banque}` : ""}
      </p>
    );
  }

  return (
    <section className={className} data-virement>
      <p>{phrase}</p>
      <dl>
        {CHAMPS.filter(([champ]) => banque[champ]).map(([champ, cle]) => (
          <div key={champ}>
            <dt>{t(cle)}</dt>
            <dd
              className={EN_LTR.has(champ) ? "num" : undefined}
              dir={EN_LTR.has(champ) ? "ltr" : undefined}
            >
              {banque[champ]}
            </dd>
          </div>
        ))}
      </dl>
      <p>{t("paiement.virement.effet")}</p>
    </section>
  );
}
