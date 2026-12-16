/**
 * « Excel » : le détail de la facture, article par article, dans un classeur .xlsx (16 décembre
 * 2026). Les montants y sont des nombres, pas du texte : le comptable les additionne et les
 * filtre dans son tableur. Ce que la lecture n'a pas trouvé reste une cellule vide.
 */
import { useMutation } from "@tanstack/react-query";
import { FileSpreadsheet } from "lucide-react";

import { useI18n } from "@/i18n";
import { classeurXlsx, nombreDuMontant, type Ligne } from "@/lib/classeur-xlsx";
import { texteDeLErreur } from "@/lib/erreur-lisible";

const OU = "components/malica/detail-en-excel";

export interface ArticleLu {
  designation: string;
  quantity: string | null;
  unit_price_ht: string | null;
  unit_price_ttc: string | null;
  total_ht: string | null;
}

export function DetailEnExcel({
  articles,
  nom,
  entete,
}: {
  articles: readonly ArticleLu[];
  /** Le nom du fichier, sans extension. */
  nom: string;
  /** Ce qui situe la pièce, en tête de la feuille : un libellé et sa valeur. */
  entete: ReadonlyArray<readonly [string, string]>;
}) {
  const { t } = useI18n();
  const exporter = useMutation({
    mutationFn: async () => {
      // Un seul montant non lu, et le total n'est pas dit : une somme partielle passerait pour celui
      // de la facture. Somme en millièmes, pour ne pas laisser d'erreur d'arrondi binaire.
      const montants = articles.map((a) => nombreDuMontant(a.total_ht));
      const total = montants.every((m) => m !== null)
        ? montants.reduce((n, m) => n + Math.round(m * 1000), 0) / 1000
        : t("cab.review.excel.incomplet");
      const lignes: Ligne[] = [
        ...entete.map(([libelle, valeur]) => ({ cellules: [libelle, valeur], gras: false })),
        { cellules: [] },
        {
          gras: true,
          cellules: [
            t("pme.extract.designation"),
            t("pme.extract.qty"),
            t("pme.extract.pu_ht"),
            t("pme.extract.pu_ttc"),
            t("pme.extract.base"),
          ],
        },
        ...articles.map((a) => ({
          cellules: [
            a.designation,
            nombreDuMontant(a.quantity),
            nombreDuMontant(a.unit_price_ht),
            nombreDuMontant(a.unit_price_ttc),
            nombreDuMontant(a.total_ht),
          ],
        })),
        { gras: true, cellules: [t("cab.review.excel.total"), null, null, null, total] },
      ];
      const classeur = await classeurXlsx(t("pme.extract.articles"), lignes, [44, 10, 14, 14, 16]);
      const { enregistrerUnFichier } = await import("@/capabilities/enregistrer-un-fichier");
      return (await enregistrerUnFichier(classeur, `${nom}.xlsx`)).chemin;
    },
  });
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="cb-puce"
        disabled={exporter.isPending || articles.length === 0}
        onClick={() => exporter.mutate()}
      >
        <FileSpreadsheet className="h-4 w-4" aria-hidden />
        {exporter.isPending ? t("common.loading") : t("cab.review.excel")}
      </button>
      {exporter.isSuccess ? (
        <span role="status" className="text-[12.5px] text-signal-ok">
          {exporter.data ?? t("cab.biblio.saved")}
        </span>
      ) : null}
      {exporter.error ? (
        <span role="alert" className="text-[12.5px] text-signal-stop">
          {texteDeLErreur(exporter.error, OU, t("cab.review.excel.erreur"))}
        </span>
      ) : null}
    </span>
  );
}
