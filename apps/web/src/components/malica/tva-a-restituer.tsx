/**
 * La TVA retenue en trop que l'avoir rend à demander en restitution : son montant, et jusqu'à quand.
 *
 * Le jour du dépôt vient de la déclaration, le délai du référentiel. Sans jour inscrit, l'écran le
 * dit et ne calcule aucune limite. Rien ne se compense ici.
 */
import type { TvaARestituer } from "@malica/socle/ports/repositories";

import { useI18n } from "@/i18n";
import { dateEnChiffres, montant } from "@/lib/lisible";

export function TvaARestituer({ restitution }: { restitution: readonly TvaARestituer[] }) {
  const { t, locale } = useI18n();
  return restitution.map((r, i) => (
    <div key={i} role="status" className="space-y-1 border border-border bg-card px-3.5 py-2.5">
      <p className="text-[13.5px] font-semibold">
        {t("cab.avoir.restitution.montant", {
          date: dateEnChiffres(r.payeLe, locale),
          montant: montant(r.montant, locale),
          devise: r.devise,
        })}
      </p>
      <p className="text-[12.5px]">
        {r.deposeeLe && r.limite
          ? t("cab.avoir.restitution.limite", {
              date: dateEnChiffres(r.deposeeLe, locale),
              limite: dateEnChiffres(r.limite, locale),
            })
          : r.annees !== null
            ? t("cab.avoir.restitution.versement", { count: r.annees })
            : null}
      </p>
      {Number(r.aRetirer) > 0 ? (
        <p className="text-[12.5px]">
          {t("cab.avoir.restitution.deductible", {
            montant: montant(r.aRetirer, locale),
            devise: r.devise,
          })}
        </p>
      ) : null}
    </div>
  ));
}
