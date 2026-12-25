/**
 * La feuille du crayon d'une pièce TYPÉE : corriger un champ de l'en-tête d'un relevé, ou une de
 * ses lignes (24 décembre 2026, maquette validée par le dirigeant).
 *
 * Elle montre ce que Malica a lu, puis la saisie. Une ligne se corrige d'un coup : son libellé, sa
 * date, son montant et son sens (débit ou crédit), qui partent ensemble, l'autre côté vidé. Ne rien
 * changer et enregistrer, c'est « C'est juste ». La feuille ne calcule rien : le relevé corrigé se
 * rejuge par le moteur du Socle, et l'écran redit ensuite s'il ferme.
 *
 * Pas de verdict de facture ici (`FeuilleDeCorrection` dit « la facture tombe juste ») : une
 * pièce typée a sa propre fermeture, montrée sur l'écran de sa famille.
 */
import { useRef, useState } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { FeuilleDuBas } from "@/components/malica/feuille-du-bas";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";
import { phraseDuRefus } from "@/lib/refus-de-saisie";
import { saisieDecimale } from "@malica/socle/saisie-decimale";

/** Une case de la feuille : un champ de la grille, ce qui en a été lu, et où la saisie s'ouvre. */
export interface CaseACorriger {
  /** La clé que `onEnregistrer` rend (le code du champ, ou « montant » pour une ligne). */
  readonly cle: string;
  readonly libelle: string;
  readonly genre: "montant" | "date" | "texte";
  /** Ce que Malica a lu, tel qu'on l'affiche ; `null` : rien. */
  readonly lu: string | null;
  /** La valeur où la saisie s'ouvre (la valeur retenue, sous la forme de la porte). */
  readonly initiale: string;
}

export type SensDeLaLigne = "debit" | "credit";

const JOUR_ISO = /^\d{4}-\d{2}-\d{2}$/u;

export function FeuilleDeLaLecture({
  titre,
  cases,
  sens = null,
  motsDuSens = null,
  devise,
  decimales,
  enCours,
  faitLe,
  erreur,
  onEnregistrer,
  onFermer,
  onTermine,
}: {
  titre: string;
  cases: readonly CaseACorriger[];
  /** Le sens d'une ligne (débit ou crédit) : la feuille propose de le changer ; absent sinon. */
  sens?: { readonly lu: SensDeLaLigne | null } | null;
  /** Les mots du sens quand ce n'est pas celui d'une ligne (un solde créditeur ou débiteur). */
  motsDuSens?: Readonly<Record<"titre" | SensDeLaLigne, string>> | null;
  devise: string;
  decimales: number;
  enCours: boolean;
  /** L'instant de l'écriture réussie, 0 sinon : la coche du bouton. */
  faitLe: number;
  erreur: string | null;
  /** Les valeurs sous la forme de la porte (montant décimal, date ISO), nulles quand vidées. */
  onEnregistrer: (
    valeurs: Readonly<Record<string, string | null>>,
    sens: SensDeLaLigne | null,
  ) => void;
  onFermer: () => void;
  onTermine: () => void;
}) {
  const { t } = useI18n();
  const mots = motsDuSens ?? {
    titre: t("pme.crayon.sens"),
    debit: t("pme.crayon.sens.debit"),
    credit: t("pme.crayon.sens.credit"),
  };
  const feuille = useRef<HTMLDivElement | null>(null);
  useSuperposition(true, onFermer, feuille);
  const [saisies, setSaisies] = useState<Record<string, string>>(() =>
    Object.fromEntries(cases.map((c) => [c.cle, c.initiale])),
  );
  const [sensChoisi, setSensChoisi] = useState<SensDeLaLigne | null>(sens?.lu ?? null);

  const canonique = (c: CaseACorriger): string | null => {
    const v = (saisies[c.cle] ?? "").trim();
    if (v === "") return null;
    if (c.genre === "montant") return saisieDecimale(v);
    if (c.genre === "date") return JOUR_ISO.test(v) ? v : null;
    return v.replace(/\s+/gu, " ");
  };
  const refus = cases
    .filter((c) => c.genre === "montant" && (saisies[c.cle] ?? "").trim() !== "")
    .map((c) => phraseDuRefus(saisies[c.cle]!, decimales))
    .find((r) => r !== null);
  const inchange =
    cases.every((c) => (saisies[c.cle] ?? "") === c.initiale) && sensChoisi === (sens?.lu ?? null);
  const peutEnregistrer = !enCours && refus === undefined && (sens === null || sensChoisi !== null);

  return (
    <FeuilleDuBas
      titre={titre}
      onFermer={onFermer}
      feuilleRef={feuille}
      disposition="flex flex-col gap-3.5 overflow-y-auto"
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!peutEnregistrer) return;
          onEnregistrer(Object.fromEntries(cases.map((c) => [c.cle, canonique(c)])), sensChoisi);
        }}
      >
        {cases.map((c, i) => (
          <div key={c.cle} className="grid gap-1.5">
            <label htmlFor={`case-${c.cle}`} className="text-[12px] font-semibold text-text-2">
              {c.genre === "montant" ? `${c.libelle} (${devise})` : c.libelle}
            </label>
            <input
              id={`case-${c.cle}`}
              type={c.genre === "date" ? "date" : "text"}
              inputMode={c.genre === "montant" ? "decimal" : "text"}
              dir={c.genre === "texte" ? "auto" : "ltr"}
              autoComplete="off"
              spellCheck={false}
              maxLength={c.genre === "texte" ? 500 : undefined}
              autoFocus={i === 0}
              value={saisies[c.cle] ?? ""}
              disabled={enCours}
              onChange={(e) => setSaisies((s) => ({ ...s, [c.cle]: e.target.value }))}
              className={`min-h-[48px] rounded-xl border border-border bg-background px-3 text-[17px] font-semibold text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-foreground ${c.genre === "texte" ? "" : "num"}`}
            />
            <p className="num text-[12.5px] text-text-2">
              {c.lu !== null ? t("pme.crayon.lu", { valeur: c.lu }) : t("pme.crayon.luRien")}
            </p>
          </div>
        ))}
        {sens ? (
          <div role="radiogroup" aria-label={mots.titre} className="grid gap-1.5">
            <p className="text-[12px] font-semibold text-text-2">{mots.titre}</p>
            <div className="grid grid-cols-2 gap-2">
              {(["debit", "credit"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={sensChoisi === s}
                  disabled={enCours}
                  onClick={() => setSensChoisi(s)}
                  className={`min-h-[48px] rounded-xl border px-3 text-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-foreground ${
                    sensChoisi === s ? "border-2 border-foreground font-semibold" : "border-border"
                  }`}
                >
                  {mots[s]}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {refus ? (
          <p
            role="alert"
            className="border-s-4 border-signal-stop ps-2 text-[12.5px] leading-[1.45]"
          >
            {t(refus, { max: decimales })}
          </p>
        ) : null}
        {erreur ? (
          <p
            role="alert"
            className="border-s-4 border-signal-stop ps-2 text-[12.5px] leading-[1.45]"
          >
            {erreur}
          </p>
        ) : null}
        <BoutonDEnregistrement
          libelle={inchange ? t("pme.crayon.cestJuste") : t("pme.crayon.enregistrer")}
          libelleEnCours={t("pme.enregistrement.enCours")}
          fait={t("pme.crayon.lecture.faite")}
          enCours={enCours}
          faitLe={faitLe}
          incomplet={!peutEnregistrer && faitLe === 0}
          classe="min-h-[48px] w-full rounded-full bg-foreground px-4 text-[14.5px] font-semibold text-background disabled:opacity-40"
          auRepos={onTermine}
        />
        <button
          type="button"
          onClick={onFermer}
          disabled={enCours}
          className="min-h-[44px] text-[13.5px] font-semibold"
        >
          {t("common.cancel")}
        </button>
      </form>
    </FeuilleDuBas>
  );
}
