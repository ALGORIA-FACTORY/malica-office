/**
 * La grille d'une écriture, à la main du comptable : compte, libellé, débit, crédit et la croix,
 * chaque champ modifiable sur place, le total et ce qui manque dessous. La même sur l'écriture
 * d'une pièce et sur celle d'une ligne du relevé.
 *
 * Rien ne se décide ici : l'écran qui l'emploie donne ses lignes, ses totaux et ce qui manque.
 */
import type { LigneSaisie } from "@malica/socle/ecriture-saisie";
import type { CompteDuPlan, MotifDeTvaNonDeductible } from "@malica/socle/ports/repositories";
import { saisieDecimale } from "@malica/socle/saisie-decimale";
import { Plus, X } from "lucide-react";
import { useRef, useState, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";

import { ListeDesComptes, SaisieDeCompte } from "@/components/malica/saisie-compte";
import { useI18n } from "@/i18n";
import { montant, placeDansLaSaisie } from "@/lib/lisible";
import { resteDansLeChamp } from "@/lib/utils";

/** Une seule liste du plan pour l'écran. */
const LISTE_DES_COMPTES = "plan-de-l-ecriture";

export interface LigneDeGrille extends LigneSaisie {
  /** Posée par l'écran (la banque) : elle se lit, elle ne se change ni ne se retire. */
  lectureSeule?: boolean;
}

export function GrilleDEcriture({
  lignes,
  plan,
  onChange,
  onRetirer,
  codesDeTaxe,
  motifsDeTva = [],
  sousLaLigne,
  compteAChoisir = false,
  totalDebit,
  totalCredit,
  etat,
  grille,
}: {
  lignes: readonly LigneDeGrille[];
  plan: readonly CompteDuPlan[];
  onChange: (i: number, change: Partial<LigneSaisie>) => void;
  onRetirer: (i: number) => void;
  /** Les codes de taxe offerts à cette ligne ; `null` : elle n'en demande pas. */
  codesDeTaxe: (
    i: number,
  ) => ReadonlyArray<{ code: string; label: string; motifRequis?: boolean }> | null;
  /** Pourquoi une TVA ne se déduit pas : demandé sous le code de taxe qui l'exige. */
  motifsDeTva?: readonly MotifDeTvaNonDeductible[];
  /** Ce que l'écran dit sous une ligne (sa valeur dans la devise de la pièce). */
  sousLaLigne?: (i: number) => ReactNode;
  /** Un compte vide est attendu (la nature de l'achat n'est pas connue) : son champ se voit. */
  compteAChoisir?: boolean;
  /** Vide quand un montant ne se lit pas. */
  totalDebit: string;
  totalCredit: string;
  etat: { id?: string; ton: "ok" | "am" | "ko" | "nu"; texte: string };
  grille?: Ref<HTMLDivElement>;
}) {
  const { t, locale } = useI18n();
  /*
   * Un nom par champ ET par ligne : « Débit » dix fois ne dit pas lequel (lecteur d'écran,
   * staging du 30 octobre 2026).
   */
  const nom = (champ: string, i: number) => t("cab.ecriture.ligne.champ", { champ, n: i + 1 });
  const compte = t("pme.journal.account");
  return (
    <>
      <ListeDesComptes id={LISTE_DES_COMPTES} plan={plan} />
      {/* Sur un téléphone, la grille passe en carte par ligne. */}
      <div ref={grille} className="cb-ecr-grille">
        <div aria-hidden className="cb-ecr-ligne cb-ecr-entetes">
          <span>{compte}</span>
          <span>{t("cab.ecriture.ligne.libelle")}</span>
          <span className="text-end">{t("pme.journal.debit")}</span>
          <span className="text-end">{t("pme.journal.credit")}</span>
          <span />
        </div>
        <ul>
          {lignes.map((l, i) => {
            const codes = codesDeTaxe(i);
            const motive = codes?.some((c) => c.code === l.tax_code && c.motifRequis) ?? false;
            const aide = motive ? motifsDeTva.find((m) => m.code === l.motif_tva)?.aide : null;
            return (
              <li
                key={i}
                className="cb-ecr-ligne"
                data-manque={compteAChoisir && !l.account_code.trim() ? "" : undefined}
              >
                <SaisieDeCompte
                  valeur={l.account_code}
                  onChange={(code) => onChange(i, { account_code: code })}
                  plan={plan}
                  label={nom(compte, i)}
                  inconnuLabel={t("cab.ecriture.compte.inconnu")}
                  listeId={LISTE_DES_COMPTES}
                  collectifLabel={t("plan.collectif.court")}
                  fermeLabel={t("plan.ferme")}
                  originesLabels={{
                    officiel: t("plan.origin.officiel"),
                    extension: t("plan.origin.extension"),
                    cabinet: t("plan.origin.cabinet"),
                  }}
                  readOnly={l.lectureSeule}
                  /* Le nom du champ dans un champ vide : au téléphone, les entêtes ne se voient pas. */
                  placeholder={compte}
                />
                <input
                  type="text"
                  aria-label={nom(t("cab.ecriture.ligne.libelle"), i)}
                  value={l.libelle}
                  readOnly={l.lectureSeule}
                  placeholder={l.lectureSeule ? undefined : t("cab.ecriture.ligne.libelle")}
                  onChange={(e) => onChange(i, { libelle: e.target.value })}
                />
                {(["debit", "credit"] as const).map((cote) => {
                  const champ = t(cote === "debit" ? "pme.journal.debit" : "pme.journal.credit");
                  return (
                    <MontantSaisi
                      key={cote}
                      label={nom(champ, i)}
                      valeur={l[cote]}
                      readOnly={l.lectureSeule}
                      placeholder={l.lectureSeule ? undefined : champ}
                      onChange={(v) => onChange(i, { [cote]: v })}
                    />
                  );
                })}
                {l.lectureSeule ? (
                  <span />
                ) : (
                  <button
                    type="button"
                    onClick={() => onRetirer(i)}
                    aria-label={nom(t("cab.ecriture.ligne.retirer"), i)}
                    className="cb-ecr-retirer"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                )}
                {codes ? (
                  <label className="cb-ecr-taxe">
                    <span>{t("cab.ecriture.ligne.taxe")}</span>
                    <select
                      aria-label={nom(t("cab.ecriture.ligne.taxe"), i)}
                      value={l.tax_code ?? ""}
                      onChange={(e) =>
                        onChange(i, {
                          tax_code: e.target.value || null,
                          // Un motif vaut pour son code : un autre code le redemande.
                          ...(l.motif_tva ? { motif_tva: null } : {}),
                        })
                      }
                    >
                      <option value="">—</option>
                      {codes.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {motive ? (
                  <label className="cb-ecr-taxe">
                    <span>{t("cab.ecriture.ligne.motif_tva")}</span>
                    <select
                      aria-label={nom(t("cab.ecriture.ligne.motif_tva"), i)}
                      value={l.motif_tva ?? ""}
                      onChange={(e) => onChange(i, { motif_tva: e.target.value || null })}
                    >
                      <option value="">—</option>
                      {motifsDeTva.map((m) => (
                        <option key={m.code} value={m.code}>
                          {m.libelle}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {aide ? <p className="cb-ecr-taxe">{aide}</p> : null}
                {sousLaLigne?.(i)}
              </li>
            );
          })}
        </ul>
        <div className="cb-ecr-ligne cb-ecr-total">
          <span>{t("cab.ecriture.total")}</span>
          <span>
            <span id={etat.id} className="cb-etiq" data-ton={etat.ton} aria-live="polite">
              {etat.texte}
            </span>
          </span>
          <span className="num text-end">
            <span className="sr-only">{t("pme.journal.debit")} </span>
            {totalDebit ? montant(totalDebit, locale) : "—"}
          </span>
          <span className="num text-end">
            <span className="sr-only">{t("pme.journal.credit")} </span>
            {totalCredit ? montant(totalCredit, locale) : "—"}
          </span>
          <span />
        </div>
      </div>
    </>
  );
}

/** « + Débit » et « + Crédit » : une ligne de plus, du côté choisi. */
export function AjouterUneLigne({ onAjouter }: { onAjouter: (cote: "debit" | "credit") => void }) {
  const { t } = useI18n();
  return (["debit", "credit"] as const).map((cote) => (
    <button
      key={cote}
      type="button"
      onClick={() => onAjouter(cote)}
      className="cb-etiq"
      data-ton="ok"
    >
      <Plus className="h-3.5 w-3.5" aria-hidden />
      {t(cote === "debit" ? "pme.journal.debit" : "pme.journal.credit")}
    </button>
  ));
}

/**
 * Un montant de la saisie : lu en chiffres du pays hors du champ (« 1 018,655 »), saisi tel quel
 * dedans. Un zéro ne s'affiche pas : la colonne vide dit le côté, comme la maquette.
 *
 * Le navigateur perd la sélection quand le texte change : elle se repose donc sur le texte saisi.
 * Au clavier elle est faite à l'entrée ; à la souris et au doigt, seulement au clic. Le texte
 * attend ce moment, ou le premier geste qui écrirait (une touche, le menu « Coller »).
 *
 * Il se pose pendant l'entrée même (`flushSync`) : une dictée ou une extension prend le champ et
 * le sélectionne d'un trait. Chrome annonce alors l'entrée avant la sélection : sans pointeur ni
 * rien de sélectionné, le montant entier est pris, comme avec la touche Tab.
 */
function MontantSaisi({
  valeur,
  onChange,
  label,
  readOnly,
  placeholder,
}: {
  valeur: string;
  onChange: (v: string) => void;
  label: string;
  readOnly?: boolean | undefined;
  placeholder?: string | undefined;
}) {
  const { locale } = useI18n();
  const champ = useRef<HTMLInputElement>(null);
  const auPointeur = useRef(false);
  const [dedans, setDedans] = useState(false);
  const lu = saisieDecimale(valeur);
  const affiche = lu === null ? valeur : Number(lu) === 0 ? "" : montant(lu, locale);
  const entrer = () => {
    const c = champ.current;
    if (!c || dedans || readOnly) return;
    const place = (p: number | null) => placeDansLaSaisie(affiche, valeur, p ?? 0, locale);
    const debut = place(c.selectionStart);
    const fin = place(c.selectionEnd);
    flushSync(() => setDedans(true));
    if (affiche === valeur) return;
    const rienDePlace = !auPointeur.current && fin === 0;
    c.setSelectionRange(debut, rienDePlace ? valeur.length : fin);
  };
  return (
    <input
      ref={champ}
      type="text"
      inputMode="decimal"
      dir="ltr"
      aria-label={label}
      readOnly={readOnly}
      placeholder={placeholder}
      value={dedans ? valeur : affiche}
      onPointerDown={() => {
        auPointeur.current = true;
      }}
      onFocus={() => {
        if (!auPointeur.current) entrer();
      }}
      onClick={entrer}
      onKeyDown={entrer}
      onContextMenu={entrer}
      onBlur={(e) => {
        if (resteDansLeChamp(e)) return;
        auPointeur.current = false;
        setDedans(false);
      }}
      onChange={(e) => onChange(e.target.value)}
      className="num text-end"
    />
  );
}
