/**
 * L'écriture qu'un geste va comptabiliser, à relire avant qu'elle ne parte : une écriture
 * comptabilisée ne se modifie plus. Le bouton ne s'ouvre qu'une fois les comptes lus.
 */
import type { MessageKey } from "@malica/socle/messages";
import type { ComptesDuBien } from "@malica/socle/ports/repositories";
import type { LigneAConfirmer } from "@malica/socle/engines/immo/ecritures";
import { useEffect, useRef } from "react";

import { TableDEcriture } from "@/components/malica/table-d-ecriture";
import { ActionButton } from "@/components/malica/office-ui";
import { useI18n } from "@/i18n";
import { montant } from "@/lib/lisible";

const LIBELLES = {
  immo: "cab.immo.vb",
  amort: "cab.immo.ligne.amort",
  dotation: "cab.immo.dotation",
  deprec: "cab.immo.ligne.deprec",
  deprecDotation: "cab.immo.ligne.perte",
  deprecReprise: "cab.immo.ligne.reprise",
  charge: "cab.immo.cession.vnc",
  produit: "cab.immo.cession.prix",
  debiteur: "cab.immo.ligne.acheteur",
  tva: "cab.immo.cession.tva",
} as const satisfies Record<keyof ComptesDuBien, MessageKey>;

export function ConfirmerLEcriture({
  titre,
  lignes,
  comptes,
  enCours,
  onConfirmer,
  onAnnuler,
}: {
  titre: string;
  lignes: readonly LigneAConfirmer[];
  comptes: ComptesDuBien | null | undefined;
  enCours: boolean;
  onConfirmer: () => void;
  onAnnuler: () => void;
}) {
  const { t, locale } = useI18n();
  const bloc = useRef<HTMLElement | null>(null);
  useEffect(() => {
    bloc.current?.focus();
  }, []);
  return (
    <section
      ref={bloc}
      tabIndex={-1}
      aria-label={titre}
      className="space-y-3 border border-foreground p-4 outline-none"
    >
      <h3 className="text-[13px] font-semibold">{titre}</h3>
      <p className="text-[12px] text-muted-foreground">{t("cab.immo.confirmer.lede")}</p>
      <TableDEcriture
        titre={titre}
        lignes={lignes.map((l) => ({
          compte: comptes?.[l.compte] ?? "—",
          libelle: t(LIBELLES[l.compte]),
          debit: l.sens === "debit" ? montant(l.montant, locale) : "—",
          credit: l.sens === "credit" ? montant(l.montant, locale) : "—",
        }))}
      />
      <div className="flex flex-wrap gap-2">
        <ActionButton variant="ink" disabled={!comptes || enCours} onClick={onConfirmer}>
          {t("cab.immo.confirmer")}
        </ActionButton>
        <ActionButton onClick={onAnnuler}>{t("cab.immo.cancel")}</ActionButton>
      </div>
    </section>
  );
}
