/**
 * Les raccourcis clavier de la comptabilité, dans le menu de la personne (prototype « parcours
 * organisé »). La liste ne nomme que les raccourcis que l'application tient vraiment :
 * ⌘ K (la recherche, dans l'en-tête) et J / K (la pièce suivante ou précédente, dans la revue).
 */
import { useState } from "react";

import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";

const RACCOURCIS: ReadonlyArray<{ touches: string; geste: MessageKey }> = [
  { touches: "⌘ K", geste: "cab.raccourcis.recherche" },
  { touches: "J / K", geste: "cab.raccourcis.revue" },
];

export function RaccourcisClavier() {
  const { t } = useI18n();
  const [ouvert, setOuvert] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOuvert(true)}>
        {t("cab.raccourcis.titre")}
      </button>
      {ouvert ? (
        <FenetreDuGeste titre={t("cab.raccourcis.titre")} onFermer={() => setOuvert(false)}>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3 text-[14px]">
            {RACCOURCIS.map((r) => (
              <div key={r.touches} className="contents">
                <dt>
                  <kbd className="num rounded-md border border-border px-2 py-0.5 text-[12px]">
                    {r.touches}
                  </kbd>
                </dt>
                <dd>{t(r.geste)}</dd>
              </div>
            ))}
          </dl>
          <button
            type="button"
            className="cb-bouton mt-5"
            data-plein=""
            onClick={() => setOuvert(false)}
          >
            {t("cab.raccourcis.compris")}
          </button>
        </FenetreDuGeste>
      ) : null}
    </>
  );
}
