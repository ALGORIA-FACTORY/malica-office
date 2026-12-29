/**
 * Les factures qu'une ligne du relevé règle, à cocher (maquette « Rapprochement bancaire »,
 * 28 décembre 2026) : une, plusieurs, ou une partie de la dernière. Rien de coché : la ligne
 * s'inscrit au compte de sa famille, sans facture.
 */
import type { ReglementAInscrire } from "@malica/socle/ports/repositories";
import {
  cleDeLaFacture,
  type FactureOuverte,
} from "@malica/socle/engines/banque/reglement-de-ligne";
import { useState, type ReactNode } from "react";

import { ReglementsDeLaLigne } from "@/components/malica/reglements-de-la-ligne";
import { useI18n } from "@/i18n";
import { dateEnChiffres, montant } from "@/lib/lisible";
import { nomDeLaFacture } from "@/lib/reglements-de-la-ligne";

export function FacturesACocher({
  factures,
  ligne,
  operation,
  decimales,
  corrige,
  enCours,
  onValider,
  autreGeste,
  sansFacture,
}: {
  factures: readonly FactureOuverte[];
  ligne: { id: string; montant: string };
  operation: string | null;
  decimales: number;
  corrige: boolean;
  enCours: boolean;
  onValider: (reglements: ReglementAInscrire[]) => void;
  autreGeste: ReactNode;
  /** L'écriture de la ligne quand aucune facture n'est cochée. */
  sansFacture: ReactNode;
}) {
  const { t, locale } = useI18n();
  const [cochees, setCochees] = useState<readonly string[]>([]);
  // Dans l'ordre où elles sont cochées : la dernière reçoit ce qui reste de la ligne.
  const choisies = cochees.flatMap((c) => factures.find((f) => cleDeLaFacture(f) === c) ?? []);
  return (
    <>
      <fieldset className="cb-fam-factures">
        <legend className="cb-fen-rubrique">{t("cab.banque.factures")}</legend>
        <div>
          {factures.map((f) => {
            const cle = cleDeLaFacture(f);
            return (
              <label key={cle}>
                <input
                  type="checkbox"
                  checked={cochees.includes(cle)}
                  onChange={(e) =>
                    setCochees((c) => (e.target.checked ? [...c, cle] : c.filter((x) => x !== cle)))
                  }
                />
                <span>
                  <strong>
                    <bdi>{nomDeLaFacture(f, locale)}</bdi>
                  </strong>
                  <small className="num">
                    {dateEnChiffres(f.date, locale)}
                    {f.avoir ? ` · ${t("cab.banque.factures.avoir")}` : ""}
                    {f.paiementId ? ` · ${t("cab.banque.factures.declare")}` : ""}
                  </small>
                </span>
                <span className="num">{montant(f.reste, locale)}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      {choisies.length === 0 ? (
        sansFacture
      ) : (
        <ReglementsDeLaLigne
          ligne={ligne}
          factures={choisies}
          operation={operation}
          decimales={decimales}
          corrige={corrige}
          enCours={enCours}
          autreGeste={autreGeste}
          onValider={onValider}
        />
      )}
    </>
  );
}
