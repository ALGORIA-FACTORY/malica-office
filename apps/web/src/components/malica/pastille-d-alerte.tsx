/**
 * L'alerte de lecture d'une pièce, dite par un mot dans la file du cabinet (CAB-42, 1er
 * décembre 2026) : un total absent, un total en écart, un avoir lu comme un achat. Sans elle, le
 * comptable recevait la pièce comme les autres et ne le découvrait qu'en l'ouvrant. Le mot est
 * toujours écrit : l'alerte ne se dit jamais par la seule couleur.
 */
import type { AlerteDeLecture } from "@malica/socle/alerte-de-lecture";
import type { EtatDeLaRevue } from "@malica/socle/etat-de-la-revue";

import { useI18n } from "@/i18n";
import { CLE_DE_LA_PASTILLE } from "@/lib/garde-de-verification";

export function PastilleDAlerte({ alerte }: { alerte: AlerteDeLecture }) {
  const { t } = useI18n();
  return (
    <span
      className="mt-0.5 ms-1 inline-block bg-signal-warn px-1.5 py-px text-[10px] font-semibold uppercase tracking-[0.08em] text-background"
      data-alerte={alerte.code}
    >
      {t(CLE_DE_LA_PASTILLE[alerte.code])}
    </span>
  );
}

/**
 * Où en est la revue d'une pièce de chemise (24 décembre 2026) : un relevé prouvé se disait « Non
 * lue », jugé comme une facture. « Rapprochement en cours » attend la banque, pas une lecture.
 */
export function PastilleDeRevue({ etat }: { etat: EtatDeLaRevue }) {
  const { t } = useI18n();
  return (
    <span
      className="cb-etiq"
      data-ton={etat === "rapprochement_en_cours" ? "az" : "am"}
      data-revue={etat}
    >
      {t(`cab.revue.etat.${etat}`)}
    </span>
  );
}
