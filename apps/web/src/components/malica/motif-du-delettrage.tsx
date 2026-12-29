/**
 * Pourquoi on délettre : le motif du référentiel, et la note quand il la demande. La même saisie
 * pour une ligne du relevé et pour un compte de tiers.
 */
import type { RejetMotif } from "@malica/socle/ports/repositories";

import { useI18n } from "@/i18n";
import { noteDuDelettrageManquante, type DelettrageSaisi } from "@/lib/motif-du-delettrage";

export function MotifDuDelettrage({
  motifs,
  saisi,
  onChange,
}: {
  motifs: readonly RejetMotif[];
  saisi: DelettrageSaisi;
  onChange: (saisi: DelettrageSaisi) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <label className="cb-champ-bloc">
        {t("cab.banque.motif")}
        <select
          value={saisi.motifId}
          onChange={(ev) => onChange({ ...saisi, motifId: ev.target.value })}
        >
          <option value="">—</option>
          {motifs.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      {motifs.find((m) => m.id === saisi.motifId)?.requiresNote ? (
        <label className="cb-champ-bloc">
          {t("cab.banque.note")}
          <input
            aria-required="true"
            aria-describedby="note-requise"
            value={saisi.note}
            onChange={(ev) => onChange({ ...saisi, note: ev.target.value })}
          />
        </label>
      ) : null}
      {/* Le bouton reste inactif sans note : on dit pourquoi. */}
      {noteDuDelettrageManquante(motifs, saisi) ? (
        <p id="note-requise" className="cb-fen-note">
          {t("cab.banque.note.requise")}
        </p>
      ) : null}
    </>
  );
}
