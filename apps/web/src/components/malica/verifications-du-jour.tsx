/**
 * Les vérifications de matricules du jour, sous le champ qui les compte : l'examen refusé (la limite
 * est atteinte), ou ce qu'il en reste quand il en reste peu. Rien sinon.
 */
import type { useMatriculeExamine } from "@/hooks/use-matricule-examine";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";

export function VerificationsDuJour({
  refus,
  restantes,
  ou,
}: Pick<ReturnType<typeof useMatriculeExamine>, "refus" | "restantes"> & {
  /** L'endroit, tel que le journal des pannes le nomme. */
  ou: string;
}) {
  const { t } = useI18n();
  if (refus)
    return (
      <p role="alert" className="text-[12px] text-signal-stop sm:col-span-2">
        {texteDeLErreur(refus, ou, t("common.error"))}
      </p>
    );
  if (restantes === null) return null;
  return (
    <p role="status" className="text-[12px] text-muted-foreground sm:col-span-2">
      {t("cab.cli.import.restantes", { count: restantes })}
    </p>
  );
}
