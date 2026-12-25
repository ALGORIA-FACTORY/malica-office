/** Les lignes d'une écriture, comme la revue d'une pièce les montre : compte, débit, crédit. */
import type { CompteDuPlan } from "@malica/socle/ports/repositories";

import { useI18n, type Locale, type MessageKey } from "@/i18n";
import { montant } from "@/lib/lisible";

/** Le libellé que le plan donne à ce compte — officiel, extension, ou du cabinet. */
function libelleDuCompte(plan: readonly CompteDuPlan[], code: string): string | null {
  const propre = code.trim();
  if (!propre) return null;
  const comptes = plan.filter((c) => c.code === propre);
  return comptes.find((c) => c.origine === "cabinet")?.libelle ?? comptes[0]?.libelle ?? null;
}

/** Les lignes d'une écriture de règlement, ou de sa contre-passation. */
export function LignesDEcriture({
  lignes,
  plan,
  locale,
}: {
  lignes: ReadonlyArray<{
    compte: string;
    libelle: string;
    debit: string;
    credit: string;
    sens: MessageKey | null;
  }>;
  plan: readonly CompteDuPlan[];
  locale: Locale;
}) {
  const { t } = useI18n();
  return (
    <table className="cb-rv-table">
      <thead>
        <tr>
          <th scope="col">{t("pme.journal.account")}</th>
          <th scope="col">{t("pme.journal.debit")}</th>
          <th scope="col">{t("pme.journal.credit")}</th>
        </tr>
      </thead>
      <tbody>
        {lignes.map((l, i) => (
          <tr key={i}>
            <td>
              <LigneDuCompte
                code={l.compte}
                intitule={libelleDuCompte(plan, l.compte)}
                libelle={l.libelle}
              />
              {l.sens ? <span className="cb-ecr-sens-note block">{t(l.sens)}</span> : null}
            </td>
            {[l.debit, l.credit].map((m, k) => (
              <td key={k} className="num" dir="ltr">
                {Number(m) > 0 ? montant(m, locale) : ""}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * L'intitulé du compte ET le libellé de la ligne.
 *
 * L'un dit OÙ va le montant (« 4011 Fournisseurs »), l'autre POURQUOI
 * (« Retenue 1,5 % / tiers ») : remplacer le second par le premier perdait
 * ce qui distingue deux lignes sur le même compte. Le libellé n'est répété
 * que s'il apporte autre chose que l'intitulé.
 */
function LigneDuCompte({
  code,
  intitule,
  libelle,
}: {
  code: string;
  intitule: string | null;
  libelle: string;
}) {
  const { t } = useI18n();
  const propre = libelle.trim();
  return (
    <span className="min-w-0">
      <span className="num">{code}</span>{" "}
      <span className="text-muted-foreground">{intitule ?? t("cab.biblio.accountUnknown")}</span>
      {propre && propre !== intitule ? (
        <span className="block text-[11.5px] text-text-2">{propre}</span>
      ) : null}
    </span>
  );
}
