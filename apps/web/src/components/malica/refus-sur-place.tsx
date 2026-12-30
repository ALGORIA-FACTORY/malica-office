/** Le refus d'un geste, dit et annoncé dans sa confirmation, là où la personne vient d'appuyer. */
export function RefusSurPlace({ refus }: { refus: string | null }) {
  return refus ? (
    <p role="alert" className="text-[13.5px] leading-[1.45] text-signal-stop">
      {refus}
    </p>
  ) : null;
}
