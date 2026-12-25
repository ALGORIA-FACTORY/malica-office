/**
 * Un relevé, en quelques lignes, dans l'aperçu de sa chemise (maquette « Revue par chemise »,
 * approuvée le 24 décembre 2026) : son compte, ses opérations, ses soldes, et où en est son
 * rapprochement. L'aperçu ne montrait que l'image, comme pour une facture.
 */
import type { ReleveDUnePiece } from "@malica/socle/ports/repositories";
import type { VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";
import { useQuery } from "@tanstack/react-query";

import { useI18n } from "@/i18n";
import { montantAVerifier, rendreLaValeur, type MiseEnForme } from "@/lib/ecran-de-la-famille";
import { dateEnChiffres } from "@/lib/lisible";
import { estUnReleve, valeurDuRole } from "@/lib/revue-par-chemise";
import { office } from "@/verticals/malica-office/composition";

/** Le relevé que la pièce porte ; `null` : ce n'en est pas un, ou rien n'est encore lu. */
export function useReleveDeLaPiece(
  tenantId: string,
  pieceId: string,
): { vue: VueDeLaLecture; releve: ReleveDUnePiece } | null {
  const { locale } = useI18n();
  const vue = useQuery({
    queryKey: ["vue-de-la-lecture", pieceId, locale, "revue"],
    queryFn: () => office().capture.vueDeLaLecture(pieceId, locale, { revue: true }),
  });
  const releve = useQuery({
    queryKey: ["releve-lu", pieceId],
    queryFn: () => office().banque.releveLu(tenantId, pieceId),
    enabled: Boolean(vue.data && estUnReleve(vue.data)),
  });
  return vue.data && releve.data ? { vue: vue.data, releve: releve.data } : null;
}

export function ResumeDuReleve({
  vue,
  releve,
  devise,
}: {
  vue: VueDeLaLecture;
  releve: ReleveDUnePiece;
  devise: string;
}) {
  const { t, locale } = useI18n();
  const mise: MiseEnForme = {
    t,
    locale,
    devise,
    jour: (iso) => (iso ? dateEnChiffres(iso, locale) : null),
  };
  const dire = (role: string) => {
    const x = valeurDuRole(vue, role);
    if (!x || x.valeur === null) return null;
    return montantAVerifier(x) ? t("pme.champ.aVerifier") : rendreLaValeur(x, mise);
  };
  const { importees } = releve;
  const lignes: ReadonlyArray<readonly [string, string | null]> = [
    [t("pme.vue.role.compte"), dire("compte")],
    [t("cab.revue.operations"), String(vue.rangees.length)],
    [t("pme.vue.role.solde_initial"), dire("solde_initial")],
    [t("pme.vue.role.solde_final"), dire("solde_final")],
    [
      t("cab.revue.rappro"),
      importees.length > 0
        ? t("cab.revue.apercu.rapproche", {
            n: importees.filter((l) => l.status === "rapprochee").length,
            total: importees.length,
          })
        : t("cab.revue.apercu.aFaire"),
    ],
  ];
  return (
    <dl className="cb-rv-champs">
      {lignes.map(([nom, valeur]) => (
        <div key={nom} className="cb-rv-champ" data-manque={valeur === null ? "" : undefined}>
          <dt>{nom}</dt>
          <dd className="num" dir="auto">
            {valeur ?? t("pme.capture.lu.nonLu")}
          </dd>
        </div>
      ))}
    </dl>
  );
}
