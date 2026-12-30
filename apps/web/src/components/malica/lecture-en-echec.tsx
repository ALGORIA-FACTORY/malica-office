/**
 * Une lecture a échoué : la raison, et « Réessayer », à la place de ce qui n'a pas pu se lire.
 *
 * Un écran qui tait l'échec laisse croire qu'il n'y a rien. Ce bloc reçoit les lectures dont dépend
 * l'endroit où il est posé ; il ne montre rien tant qu'aucune n'a échoué, et ne relance que celles
 * qui ont échoué.
 *
 * Sous `RassemblerLesEchecs`, une page qui lit beaucoup de choses ne montre qu'UN bloc : chaque
 * partie y dépose les siennes, et « Réessayer » les relance toutes.
 */
import { createContext, useCallback, useContext, useEffect, useId, useState } from "react";
import type { ReactNode } from "react";

import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";

/** Ce que rend `useQuery`, réduit à ce que ce bloc en lit. */
export interface LectureSuivie {
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly error: unknown;
  readonly refetch: () => unknown;
}

type Deposer = (partie: string, echouees: readonly LectureSuivie[]) => void;
const Rassemblement = createContext<Deposer | null>(null);

const lesMemes = (a: readonly LectureSuivie[], b: readonly LectureSuivie[]) =>
  a.length === b.length &&
  a.every(
    (l, i) =>
      l.error === b[i]!.error && l.isFetching === b[i]!.isFetching && l.refetch === b[i]!.refetch,
  );

/** Un seul bloc, posé ici, pour toutes les lectures en échec de `children`. */
export function RassemblerLesEchecs({
  ou,
  surface,
  children,
}: {
  ou: string;
  surface: "comptabilite" | "societe";
  children: ReactNode;
}) {
  const [parties, setParties] = useState<Readonly<Record<string, readonly LectureSuivie[]>>>({});
  const deposer = useCallback<Deposer>((partie, echouees) => {
    setParties((avant) =>
      lesMemes(avant[partie] ?? [], echouees) ? avant : { ...avant, [partie]: echouees },
    );
  }, []);
  // Deux parties lisent parfois la même chose : la même erreur, une seule relance.
  const lectures = Object.values(parties)
    .flat()
    .filter((l, i, toutes) => toutes.findIndex((autre) => autre.error === l.error) === i);
  return (
    <>
      <LectureEnEchec lectures={lectures} ou={ou} surface={surface} />
      <Rassemblement.Provider value={deposer}>{children}</Rassemblement.Provider>
    </>
  );
}

export function LectureEnEchec({
  lectures,
  ou,
  surface = "comptabilite",
  surPlace = false,
}: {
  lectures: readonly LectureSuivie[];
  /** L'endroit, tel que le journal des pannes le nomme. */
  ou: string;
  /** L'habillage de l'espace où le bloc se pose. */
  surface?: "comptabilite" | "societe";
  /** L'échec d'un geste en cours (un devis demandé) : il se dit là où on l'a fait. */
  surPlace?: boolean;
}) {
  const { t } = useI18n();
  const echouees = lectures.filter((lecture) => lecture.isError);
  const rassemblement = useContext(Rassemblement);
  const deposer = surPlace ? null : rassemblement;
  const partie = useId();
  useEffect(() => deposer?.(partie, echouees));
  useEffect(() => () => deposer?.(partie, []), [deposer, partie]);
  const panne = echouees[0];
  if (!panne || deposer) return null;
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
