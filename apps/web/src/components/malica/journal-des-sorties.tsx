/**
 * Le journal des sorties d'un dossier — à droite d'un mois de la bibliothèque (maquette validée
 * du 13 décembre 2026).
 *
 * Chaque impression et chaque téléchargement de l'équipe comptable y prend un numéro
 * (« S-0042 ») : la nature, le nombre de pièces (et de duplicatas), qui, quand. Une copie
 * imprimée porte ce numéro sur son tampon ; une archive téléchargée garde ses originaux
 * intacts et ne laisse que sa ligne ici.
 */
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";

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

/** Les sorties d'un dossier, du plus récent : lues une fois pour le compte et le journal. */
export function useSorties(cabinetId: string, clientId: string) {
  return useQuery({
    queryKey: [CLE_DES_SORTIES, cabinetId, clientId],
    queryFn: () => office().supervision.sorties(cabinetId, clientId),
  });
}

export function JournalDesSorties({
  cabinetId,
  clientId,
  onFermer,
}: {
  cabinetId: string;
  clientId: string;
  onFermer: () => void;
}) {
  const { t, locale } = useI18n();
  const sorties = useSorties(cabinetId, clientId);
  return (
    <aside className="cb-journal" aria-label={t("cab.biblio.sortie.journal")}>
      <div className="cb-journal-tete">
        <h4 title={t("cab.biblio.sortie.lede")}>{t("cab.biblio.sortie.journal")}</h4>
        <button
          type="button"
          className="cb-panneau-rond"
          data-fond
          onClick={onFermer}
          aria-label={t("cab.biblio.fermer")}
        >
          <X aria-hidden />
        </button>
      </div>
      {sorties.isPending ? (
        <p className="cb-journal-note">{t("common.loading")}</p>
      ) : sorties.isError ? (
        <p role="alert" className="cb-journal-note">
          {texteDeLErreur(sorties.error, OU, t("common.error"))}
        </p>
      ) : sorties.data.length === 0 ? (
        <p className="cb-journal-note">{t("cab.biblio.sortie.vide")}</p>
      ) : (
        <ul>
          {sorties.data.map((s) => (
            <li key={s.id}>
              <span className="cb-journal-ligne">
                <b className="num">{s.reference}</b>
                <span
                  className="cb-etiq"
                  data-ton={
                    s.nature === "impression" ? (s.duplicatas > 0 ? "ko" : "az") : undefined
                  }
                >
                  {t(
                    s.nature === "impression"
                      ? "cab.biblio.sortie.impression"
                      : "cab.biblio.sortie.telechargement",
                  )}
                </span>
              </span>
              <span>
                {t("cab.biblio.sortie.pieces", { count: s.pieces })}
                {s.duplicatas > 0
                  ? ` · ${t("cab.biblio.sortie.duplicatas", { count: s.duplicatas })}`
                  : null}
              </span>
              <span className="num cb-journal-qui">
                {[s.parNom, jourOuInstant(s.le, locale, INSTANT)].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
