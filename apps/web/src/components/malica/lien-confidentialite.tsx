/**
 * « Mes données et confidentialité » : le chemin du compte vers la notice (recette famille
 * F, F-10). Aucun écran ne menait à `/confidentialite`, qui dit comment demander la
 * suppression de ses données personnelles ou la fermeture de son compte. Le geste de
 * suppression lui-même reste une décision (délais, conservation légale : corrections F) :
 * ce lien ne promet rien de plus que la notice.
 */
import { Link } from "@tanstack/react-router";

import { useI18n } from "@/i18n";

export function LienConfidentialite({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <Link to="/confidentialite" className={className} data-lien-confidentialite>
      {t("compte.confidentialite")}
    </Link>
  );
}
