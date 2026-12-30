/**
 * La langue du courriel d'une invitation, choisie à l'envoi : bilingue
 * (français puis arabe) par défaut, ou anglais. Un renvoi ne la redemande pas :
 * la base reprend celle qui est enregistrée.
 *
 * Un seul champ pour tous les écrans qui invitent ; chacun lui donne ses classes.
 */
import type { LangueDInvitation } from "@malica/socle/ports/repositories";

import { useI18n } from "@/i18n";

const LANGUES: readonly LangueDInvitation[] = ["fr_ar", "en"];
/** Ce que l'écran propose d'abord : qui invite ne sait pas toujours quelle langue l'autre lit. */
export const LANGUE_PROPOSEE: LangueDInvitation = "fr_ar";

export function LangueDeLInvitation({
  langue,
  onChange,
  classes = {},
}: {
  langue: LangueDInvitation;
  onChange: (langue: LangueDInvitation) => void;
  classes?: { champ?: string; titre?: string; liste?: string };
}) {
  const { t } = useI18n();
  return (
    <label className={classes.champ}>
      <span className={classes.titre}>{t("invitation.langue")}</span>
      <select
        value={langue}
        onChange={(e) => onChange(e.target.value as LangueDInvitation)}
        className={classes.liste}
      >
        {LANGUES.map((l) => (
          <option key={l} value={l}>
            {t(`invitation.langue.${l}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
