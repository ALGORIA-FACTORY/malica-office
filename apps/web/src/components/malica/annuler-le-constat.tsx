/**
 * Annuler un constat du registre des immobilisations : les écritures qui vont le contre-passer, à
 * relire, et le motif, qui reste au registre. Le bouton ne s'ouvre qu'une fois les écritures lues.
 */
import type { Ecriture } from "@malica/socle/ports/repositories";
import { useState } from "react";

import { FenetreDuGeste } from "@/components/malica/fenetre-du-geste";
import { TableDEcriture } from "@/components/malica/table-d-ecriture";
import { ActionButton } from "@/components/malica/office-ui";
import { useI18n } from "@/i18n";
import { montant } from "@/lib/lisible";

export function AnnulerLeConstat({
  constat,
  bien,
  ecritures,
  enCours,
  refus,
  onConfirmer,
  onFermer,
}: {
  constat: string;
  bien: string;
  /** Les écritures du constat ; absentes tant qu'elles ne sont pas lues. */
  ecritures: readonly Ecriture[] | undefined;
  enCours: boolean;
  refus: string | null;
  onConfirmer: (motif: string) => void;
  onFermer: () => void;
}) {
  const { t, locale } = useI18n();
  const [motif, setMotif] = useState("");
  return (
    <FenetreDuGeste
      titre={t("cab.immo.annuler")}
      sousTitre={`${bien} · ${constat}`}
      lede={t("cab.immo.annuler.lede")}
      large
      refus={refus}
      onFermer={onFermer}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirmer(motif.trim());
        }}
      >
        {(ecritures ?? []).map((e) => (
          <section key={e.id} className="space-y-2">
            <h3 className="text-[13px] font-semibold">{e.libelle}</h3>
            <TableDEcriture
              titre={e.libelle}
              // Contre-passer : ce qui était au débit passe au crédit.
              lignes={e.lines.map((l) => ({
                compte: l.accountCode,
                libelle: l.libelle,
                debit: montant(l.credit, locale),
                credit: montant(l.debit, locale),
              }))}
            />
          </section>
        ))}
        <label className="block space-y-1">
          <span className="block text-[10px] uppercase tracking-wide text-muted-foreground">
            {t("cab.immo.annuler.motif")}
          </span>
          <input
            className="w-full border border-border bg-background px-2 py-1 text-[13px] outline-none"
            value={motif}
            required
            onChange={(e) => setMotif(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <ActionButton
            type="submit"
            variant="ink"
            disabled={!ecritures || enCours || motif.trim() === ""}
          >
            {t("cab.immo.annuler.confirmer")}
          </ActionButton>
          <ActionButton onClick={onFermer}>{t("common.fermer")}</ActionButton>
        </div>
      </form>
    </FenetreDuGeste>
  );
}
