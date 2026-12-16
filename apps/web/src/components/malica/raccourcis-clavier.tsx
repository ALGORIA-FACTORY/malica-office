/**
 * Les raccourcis clavier de la comptabilité, dans le menu de la personne (prototype « parcours
 * organisé ») : ⌘ K (la recherche), J / K (la revue), Entrée, C et E (`raccourcis-du-cabinet`).
 */
import { useState } from "react";

import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { useI18n } from "@/i18n";
import type { MessageKey } from "@/i18n";

/** `touches` est le dessin de la touche ; `nomDeLaTouche`, quand elle a un nom à traduire. */
const RACCOURCIS: ReadonlyArray<{
  touches: string;
  nomDeLaTouche?: MessageKey;
  geste: MessageKey;
}> = [
  { touches: "⌘ K", geste: "cab.raccourcis.recherche" },
  { touches: "J / K", geste: "cab.raccourcis.revue" },
  { touches: "Enter", nomDeLaTouche: "cab.raccourcis.entree", geste: "cab.ecriture.valider" },
  { touches: "C", geste: "cab.ecriture.complement" },
  { touches: "E", geste: "cab.depot.titre.libre" },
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
                    {r.nomDeLaTouche ? t(r.nomDeLaTouche) : r.touches}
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
