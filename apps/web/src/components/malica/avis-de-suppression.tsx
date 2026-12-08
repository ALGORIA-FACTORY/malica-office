/**
 * « Pièce supprimée » — la ligne d'état de la bibliothèque après un effacement (8 décembre 2026).
 *
 * Verte (le geste a abouti), annoncée aux lecteurs d'écran, et elle s'efface seule. Pas
 * d'« Annuler » : la suppression est définitive, la confirmation l'a dit avant.
 */
import { useEffect, useState } from "react";

import { useI18n } from "@/i18n";
import { avisEnAttente, oublierLAvis } from "@/lib/avis-de-suppression";
import { dateEnChiffres } from "@/lib/lisible";

/** Le temps de la lire, puis elle part. */
const DUREE_MS = 6000;

export function AvisDeSuppression() {
  const { t, locale } = useI18n();
  const [avis, setAvis] = useState(avisEnAttente);
  useEffect(() => {
    if (!avis) return;
    oublierLAvis(avis.id);
    const minuterie = window.setTimeout(() => setAvis(null), DUREE_MS);
    return () => window.clearTimeout(minuterie);
  }, [avis]);
  const detail = avis
    ? [avis.nom, avis.date ? dateEnChiffres(avis.date, locale) : null].filter(Boolean).join(" · ")
    : "";
  return (
    <p className="avis-supprimee" role="status" aria-live="polite">
      {avis ? (
        <>
          <span aria-hidden className="ic">
            ✓
          </span>
          <b>{t("pme.supprimee.titre")}</b>
          {detail ? <span className="dt"> · {detail}</span> : null}
        </>
      ) : null}
    </p>
  );
}
