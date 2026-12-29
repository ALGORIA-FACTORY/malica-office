/**
 * Une lecture a échoué : la raison, et « Réessayer », à la place de ce qui n'a pas pu se lire.
 *
 * Un écran qui tait l'échec laisse croire qu'il n'y a rien. Ce bloc reçoit les lectures dont dépend
 * l'endroit où il est posé ; il ne montre rien tant qu'aucune n'a échoué, et ne relance que celles
 * qui ont échoué.
 */
import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";

/** Ce que rend `useQuery`, réduit à ce que ce bloc en lit. */
export interface LectureSuivie {
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly error: unknown;
  readonly refetch: () => unknown;
}

export function LectureEnEchec({
  lectures,
  ou,
  surface = "comptabilite",
}: {
  lectures: readonly LectureSuivie[];
  /** L'endroit, tel que le journal des pannes le nomme. */
  ou: string;
  /** L'habillage de l'espace où le bloc se pose. */
  surface?: "comptabilite" | "societe";
}) {
  const { t } = useI18n();
  const echouees = lectures.filter((lecture) => lecture.isError);
  const panne = echouees[0];
  if (!panne) return null;
  const societe = surface === "societe";
  return (
    <div role="alert" className={societe ? "card lecture-en-echec" : "cb-lecture-en-echec"}>
      <p className={societe ? undefined : "cb-note"} data-ton={societe ? undefined : "ko"}>
        {panne.isError ? texteDeLErreur(panne.error, ou, t("common.error")) : null}
      </p>
      <button
        type="button"
        className={societe ? "btn btn-sec" : "cb-geste"}
        disabled={echouees.some((lecture) => lecture.isFetching)}
        onClick={() => {
          for (const lecture of echouees) void lecture.refetch();
        }}
      >
        {t("common.reessayer")}
      </button>
    </div>
  );
}
