/**
 * Le bandeau d'une société archivée — en tête de chaque écran de la société, tant qu'elle
 * l'est (recette famille F, F-02).
 *
 * Archivée par la Tour, la société disparaissait de l'espace de son dirigeant, qui se voyait
 * proposer d'en créer une autre. Elle reste désormais à ses membres, en lecture seule : ce
 * bandeau dit depuis quand, ce qui reste permis (lire, imprimer) et qui la
 * réactive. La base refuse toute écriture (`refus.societe.archivee`) ; le bandeau prévient,
 * il ne protège pas.
 */
import { useI18n } from "@/i18n";
import { dateEnLettres } from "@/lib/lisible";

export function BandeauSocieteArchivee({ archiveeLe }: { archiveeLe: string | null }) {
  const { t, locale } = useI18n();
  if (!archiveeLe) return null;
  return (
    <div
      role="status"
      data-societe-archivee
      className="mb-4 border border-marigold bg-card px-4 py-3 text-start text-[13px] leading-[1.5] text-foreground"
    >
      <p className="font-medium">
        {t("pme.archivee.titre", { date: dateEnLettres(archiveeLe, locale) })}
      </p>
      <p className="mt-1 text-text-2">{t("pme.archivee.texte")}</p>
    </div>
  );
}
