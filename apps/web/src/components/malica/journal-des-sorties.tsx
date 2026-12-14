/**
 * Le journal des sorties d'un dossier — sous la bibliothèque du client (maquette validée du
 * 13 décembre 2026).
 *
 * Chaque impression et chaque téléchargement de l'équipe comptable y prend un numéro
 * (« S-0042 ») : la nature, le nombre de pièces (et de duplicatas), qui, quand. Une copie
 * imprimée porte ce numéro sur son tampon ; une archive téléchargée garde ses originaux
 * intacts et ne laisse que sa ligne ici.
 */
import { useQuery } from "@tanstack/react-query";

import { EmptyState, SectionTitle } from "@/components/malica/office-ui";
import { CLE_DES_SORTIES } from "@/hooks/use-impression";
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { jourOuInstant } from "@/lib/lisible";
import { office } from "@/verticals/malica-office/composition";

const OU = "components/malica/journal-des-sorties";
const INSTANT: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
};

export function JournalDesSorties({
  cabinetId,
  clientId,
}: {
  cabinetId: string;
  clientId: string;
}) {
  const { t, locale } = useI18n();
  const sorties = useQuery({
    queryKey: [CLE_DES_SORTIES, cabinetId, clientId],
    queryFn: () => office().supervision.sorties(cabinetId, clientId),
  });
  return (
    <section className="mt-8 space-y-3">
      <SectionTitle aide={t("cab.biblio.sortie.lede")}>
        {t("cab.biblio.sortie.journal")}
      </SectionTitle>
      {sorties.isPending ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : sorties.isError ? (
        <p role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(sorties.error, OU, t("common.error"))}
        </p>
      ) : sorties.data.length === 0 ? (
        <EmptyState>{t("cab.biblio.sortie.vide")}</EmptyState>
      ) : (
        <ul className="divide-y divide-border border border-border bg-card">
          {sorties.data.map((s) => (
            <li
              key={s.id}
              className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-0.5 px-3 py-2 sm:grid-cols-[auto_1fr_auto]"
            >
              <span className="num text-[12.5px] font-semibold">{s.reference}</span>
              <span className="min-w-0 text-[12.5px]">
                {t(
                  s.nature === "impression"
                    ? "cab.biblio.sortie.impression"
                    : "cab.biblio.sortie.telechargement",
                )}
                {" · "}
                {t("cab.biblio.sortie.pieces", { count: s.pieces })}
                {s.duplicatas > 0 ? (
                  <span className="text-signal-stop">
                    {" · "}
                    {t("cab.biblio.sortie.duplicatas", { count: s.duplicatas })}
                  </span>
                ) : null}
              </span>
              <span className="col-span-2 text-[11px] text-muted-foreground sm:col-span-1 sm:text-end">
                {[s.parNom, jourOuInstant(s.le, locale, INSTANT)].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
