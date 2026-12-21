/**
 * Le téléphone manque à une société inscrite avant qu'il soit exigé (21 décembre 2026) : un
 * bandeau en tête des écrans de la société le demande à son dirigeant, et mène à l'écran qui
 * l'enregistre. Il part de lui-même une fois le numéro écrit en base.
 */
import { Link } from "@tanstack/react-router";

import { useI18n } from "@/i18n";

export function BandeauTelephoneManquant() {
  const { t } = useI18n();
  return (
    <div
      role="status"
      data-telephone-manquant
      className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 border border-signal-warn bg-card px-4 py-3 text-start text-[13px] leading-[1.5] text-foreground"
    >
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t("pme.telephone.manquant.titre")}</p>
        <p className="mt-1 text-text-2">{t("pme.telephone.manquant.texte")}</p>
      </div>
      <Link
        to="/pme/reglages"
        search={{ page: "telephone" }}
        className="border border-foreground bg-foreground px-3 py-1.5 text-[12px] font-semibold text-background"
      >
        {t("pme.telephone.manquant.action")}
      </Link>
    </div>
  );
}
