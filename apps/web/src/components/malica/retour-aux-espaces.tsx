/**
 * « Vos espaces » — le retour vers l'écran des trois cartes (`/office`), dans la barre du
 * haut de TOUT l'espace société (6 décembre 2026). Sans lui, un compte qui a une société et
 * une comptabilité ne revenait à l'écran commun qu'en se déconnectant.
 *
 * Il ne paraît qu'à qui a une société ET une comptabilité, ou la tour : la même lecture que
 * l'écran des espaces (`useMesEspaces`). Avec un seul espace, rien — l'écran des espaces le
 * renverrait aussitôt ici. Jamais dans la coque, qui n'a qu'un espace.
 *
 * Il rouvre la porte que « Changer d'espace » fermait le 19 octobre (`entete-pme.tsx`), mais
 * seulement pour ceux qui ont un autre espace où aller.
 */
import { Link } from "@tanstack/react-router";

import { CIBLE_COQUE } from "@/capabilities/coque";
import { useMesEspaces } from "@/hooks/use-mes-espaces";
import { useI18n } from "@/i18n";

export function RetourAuxEspaces() {
  const { t } = useI18n();
  const { plusieurs } = useMesEspaces();
  if (CIBLE_COQUE || !plusieurs) return null;
  return (
    <Link to="/office" className="espaces" aria-label={t("espaces.vos")} data-retour-espaces>
      {/* Quatre tuiles : les espaces. Une icône sans sens de lecture, qui ne se retourne pas. */}
      <svg viewBox="0 0 24 24" className="g" aria-hidden>
        <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
        <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
        <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
        <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
      </svg>
      <span className="lb" aria-hidden>
        {t("espaces.vos")}
      </span>
    </Link>
  );
}
