/**
 * Le motif d'une demande du client, lu par le cabinet (recette v29, LEC-15).
 *
 * Le cabinet conserve ce qu'il reçoit : demander la suppression d'une pièce
 * l'engage à répondre, et il répond en connaissant la raison. Le motif est le
 * texte du client : rendu comme texte (jamais comme balisage) et lu dans son
 * propre sens (`dir="auto"`), qu'il soit écrit en français ou en arabe. Rien
 * quand il n'y en a pas — un rappel n'en exige aucun.
 */
import { useI18n } from "@/i18n";

export function MotifDeLaDemande({
  motif,
  className,
}: {
  motif: string | null | undefined;
  className?: string;
}) {
  const { t } = useI18n();
  if (!motif) return null;
  return (
    <p className={className ?? "mt-2 text-[13px]"}>
      <span className="text-muted-foreground">{t("cab.demande.motifDuClient")}</span>{" "}
      <span dir="auto" className="[overflow-wrap:anywhere]">
        {motif}
      </span>
    </p>
  );
}
