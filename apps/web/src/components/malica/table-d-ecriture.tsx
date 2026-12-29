/** Une écriture du registre des immobilisations : compte, libellé, débit et crédit, déjà écrits. */
import { InkCell, InkTable, InkTableRow } from "@/components/malica/office-ui";
import { useI18n } from "@/i18n";

export function TableDEcriture({
  titre,
  lignes,
}: {
  titre: string;
  lignes: ReadonlyArray<{ compte: string; libelle: string; debit: string; credit: string }>;
}) {
  const { t } = useI18n();
  return (
    <InkTable
      caption={titre}
      head={[
        t("cab.immo.ecriture.account"),
        t("cab.immo.ecriture.libelle"),
        t("cab.immo.ecriture.debit"),
        t("cab.immo.ecriture.credit"),
      ]}
      empile
    >
      {lignes.map((l, i) => (
        <InkTableRow key={i}>
          <InkCell numeric>{l.compte}</InkCell>
          <InkCell label={t("cab.immo.ecriture.libelle")}>{l.libelle}</InkCell>
          <InkCell numeric label={t("cab.immo.ecriture.debit")}>
            {l.debit}
          </InkCell>
          <InkCell numeric label={t("cab.immo.ecriture.credit")}>
            {l.credit}
          </InkCell>
        </InkTableRow>
      ))}
    </InkTable>
  );
}
