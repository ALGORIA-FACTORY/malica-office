/**
 * Pourquoi un geste se fait : le motif du référentiel, et la note quand il la demande. La même saisie
 * pour ignorer ou délettrer une ligne du relevé, et pour délettrer un compte de tiers.
 */
import type { RejetMotif } from "@malica/socle/ports/repositories";

import { useI18n } from "@/i18n";
import { demandeUneNote, motifComplet, type MotifChoisi } from "@/lib/motif-choisi";

export function ChoixDuMotif({
  motifs,
  choix,
  noteRequise,
  onChoix,
}: {
  motifs: readonly RejetMotif[];
  choix: MotifChoisi;
  /** Le bouton reste inactif sans note : ce qui le dit. */
  noteRequise: string;
  onChoix: (choix: MotifChoisi) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <label className="cb-champ-bloc">
        {t("cab.banque.motif")}
        <select
          value={choix.motifId}
          onChange={(ev) => onChoix({ ...choix, motifId: ev.target.value })}
        >
          <option value="">—</option>
          {motifs.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      {demandeUneNote(motifs, choix) ? (
        <label className="cb-champ-bloc">
          {t("cab.banque.note")}
          <input
            aria-required="true"
            aria-describedby="note-requise"
            value={choix.note}
            onChange={(ev) => onChoix({ ...choix, note: ev.target.value })}
          />
        </label>
      ) : null}
      {choix.motifId !== "" && !motifComplet(motifs, choix) ? (
        <p id="note-requise" className="cb-fen-note">
          {noteRequise}
        </p>
      ) : null}
    </>
  );
}
