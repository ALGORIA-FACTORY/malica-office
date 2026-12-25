/**
 * L'identifiant fiscal d'un client étranger, sur la fiche d'une vente (maquette du 25 décembre
 * 2026, retenue avec une correction : sur une vente sans matricule tunisien du client, la ligne se
 * montre « Pas lu », avec son crayon, sans alerte ni blocage).
 *
 * Le pays vient de la forme de l'identifiant ou de la personne. Une forme reconnue n'est pas un
 * identifiant vérifié : rien ici ne dit « vérifié ». L'identifiant s'écrit toujours de gauche à
 * droite, même en arabe. Ce qui s'enregistre est une précision (R7, « PAYS:IDENTIFIANT ») que la
 * base borne (`app.identifiant_fiscal_etranger_saisi`) : elle refuse un matricule de la juridiction
 * du dossier, et ne bloque jamais sur une forme quand le pays est dit.
 */
import type { IdentifiantEtranger } from "@malica/socle/ports/repositories";
import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useRef, useState } from "react";

import { BoutonDEnregistrement } from "@/components/malica/bouton-d-enregistrement";
import { FeuilleDuBas } from "@/components/malica/feuille-du-bas";
import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n } from "@/i18n";
import { nomDuPays } from "@/lib/nom-du-pays";
import { office } from "@/verticals/malica-office/composition";

/** La borne de la base : la saisie s'y arrête. */
const LONGUEUR_MAX = 40;
/** Le choix « Selon l'identifiant » et « Autre pays » du menu des pays. */
const SELON = "";
const AUTRE = "*";

/** La ligne du panneau Détail : le pays, l'identifiant (ou « Pas lu »), et son crayon. */
export function LigneDeLIdentifiantEtranger({
  identifiant,
  onSource,
  onCorriger,
}: {
  identifiant: IdentifiantEtranger | null;
  /** Mène à la zone lue sur la pièce, quand il y en a une. */
  onSource?: (() => void) | undefined;
  /** Le crayon ; absent quand la pièce ne se précise plus. */
  onCorriger?: (() => void) | undefined;
}) {
  const { t } = useI18n();
  const valeur = identifiant ? (
    <span dir="ltr" className="num inline-flex items-baseline gap-2 text-[13.5px]">
      {identifiant.pays ? (
        <span className="rounded-md border border-border px-1.5 text-[11px] text-text-2">
          {identifiant.pays}
        </span>
      ) : null}
      {identifiant.valeur}
    </span>
  ) : (
    <span className="text-[13.5px] text-text-2">{t("pme.extract.identifiantEtranger.pasLu")}</span>
  );
  return (
    <div className="border-b border-border py-1">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] text-text-2">{t("pme.extract.identifiantEtranger")}</span>
        <span className="flex items-center gap-1">
          {onSource && identifiant && !identifiant.dit ? (
            <button
              type="button"
              onClick={onSource}
              className="min-h-[44px] underline-offset-2 hover:underline"
            >
              {valeur}
            </button>
          ) : (
            valeur
          )}
          {onCorriger ? (
            <button
              type="button"
              onClick={onCorriger}
              aria-label={t("pme.extract.identifiantEtranger.corriger")}
              className="flex h-11 w-11 items-center justify-center rounded-full text-text-2 hover:bg-muted"
            >
              <Pencil className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </span>
      </div>
      {identifiant?.dit ? (
        <p className="pb-1 text-end text-[11.5px] text-text-2">
          {t("pme.extract.identifiantEtranger.saisi")}
        </p>
      ) : null}
    </div>
  );
}

/** La feuille du crayon : le pays (ou « selon l'identifiant »), et l'identifiant tel qu'imprimé. */
export function FeuilleDeLIdentifiantEtranger({
  actuel,
  juridictionDuDossier,
  enCours,
  faitLe,
  erreur,
  onEnregistrer,
  onFermer,
  onTermine,
}: {
  actuel: IdentifiantEtranger | null;
  /** Le pays du dossier : son identifiant n'est pas étranger, le menu ne le propose pas. */
  juridictionDuDossier: string | null;
  enCours: boolean;
  faitLe: number;
  erreur: string | null;
  /** La précision, « PAYS:IDENTIFIANT » ou l'identifiant seul (le pays selon sa forme). */
  onEnregistrer: (valeur: string) => void;
  onFermer: () => void;
  onTermine: () => void;
}) {
  const { t, locale } = useI18n();
  const feuille = useRef<HTMLDivElement | null>(null);
  useSuperposition(true, onFermer, feuille);
  const pays = useQuery({
    queryKey: ["pays-des-identifiants-fiscaux"],
    queryFn: () => office().referential.paysDesIdentifiantsFiscaux(),
    staleTime: Infinity,
  });
  const proposes = (pays.data ?? [])
    .filter((p) => p.pays !== juridictionDuDossier)
    .map((p) => ({ ...p, nom: nomDuPays(p.pays, locale) }))
    .sort((a, b) => a.nom.localeCompare(b.nom, locale));
  const connu = actuel?.pays ?? null;
  const [choix, setChoix] = useState<string>(() =>
    actuel?.dit && connu ? (proposes.some((p) => p.pays === connu) ? connu : AUTRE) : SELON,
  );
  const [code, setCode] = useState(actuel?.dit && connu ? connu : "");
  const [valeur, setValeur] = useState(actuel?.valeur ?? "");
  const ident = valeur.replace(/\s+/g, " ").trim();
  const codePays = choix === AUTRE ? code.trim().toUpperCase() : choix;
  const codeValide = choix !== AUTRE || /^[A-Z]{2}$/u.test(codePays);
  const saisie = codePays ? `${codePays}:${ident}` : ident;
  const fait = faitLe > 0;
  return (
    <FeuilleDuBas
      titre={t("pme.identifiantEtranger.titre")}
      onFermer={onFermer}
      feuilleRef={feuille}
      disposition="flex flex-col gap-3.5 overflow-y-auto"
    >
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (ident && codeValide && !fait) onEnregistrer(saisie);
        }}
      >
        <label
          htmlFor="identifiant-etranger-pays"
          className="text-[12px] font-semibold text-text-2"
        >
          {t("pme.identifiantEtranger.pays")}
        </label>
        <select
          id="identifiant-etranger-pays"
          value={choix}
          disabled={enCours || fait}
          onChange={(e) => setChoix(e.target.value)}
          className="min-h-[48px] rounded-xl border border-border bg-background px-3 text-[16px]"
        >
          <option value={SELON}>{t("pme.identifiantEtranger.selon")}</option>
          {proposes.map((p) => (
            <option key={p.pays} value={p.pays}>
              {p.nom}
            </option>
          ))}
          <option value={AUTRE}>{t("pme.identifiantEtranger.autre")}</option>
        </select>
        {choix === AUTRE ? (
          <>
            <label
              htmlFor="identifiant-etranger-code"
              className="text-[12px] font-semibold text-text-2"
            >
              {t("pme.identifiantEtranger.code")}
            </label>
            <input
              id="identifiant-etranger-code"
              dir="ltr"
              maxLength={2}
              autoCapitalize="characters"
              spellCheck={false}
              value={code}
              disabled={enCours || fait}
              onChange={(e) => setCode(e.target.value)}
              className="num min-h-[48px] w-24 rounded-xl border border-border bg-background px-3 text-[17px] uppercase"
            />
          </>
        ) : null}
        <label htmlFor="identifiant-etranger" className="text-[12px] font-semibold text-text-2">
          {t("pme.identifiantEtranger.valeur")}
        </label>
        <input
          id="identifiant-etranger"
          type="text"
          dir="ltr"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          maxLength={LONGUEUR_MAX}
          value={valeur}
          disabled={enCours || fait}
          autoFocus
          onChange={(e) => setValeur(e.target.value)}
          className="num min-h-[48px] rounded-xl border border-border bg-background px-3 text-[17px] font-semibold text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-foreground"
        />
        <p className="rounded-xl bg-muted px-3 py-2.5 text-[12.5px] leading-[1.5] text-text-2">
          {t("pme.identifiantEtranger.note")}
        </p>
        {erreur ? (
          <p
            role="alert"
            className="border-s-4 border-signal-stop ps-2 text-[12.5px] leading-[1.45]"
          >
            {erreur}
          </p>
        ) : null}
        <BoutonDEnregistrement
          libelle={t("pme.crayon.enregistrer")}
          libelleEnCours={t("pme.enregistrement.enCours")}
          fait={t("pme.retour.identifiantEtranger")}
          enCours={enCours}
          faitLe={faitLe}
          inchange={false}
          incomplet={!fait && (!ident || !codeValide)}
          classe="min-h-[48px] w-full rounded-full bg-foreground px-4 text-[14.5px] font-semibold text-background disabled:opacity-40"
          auRepos={onTermine}
        />
        {fait ? null : (
          <button
            type="button"
            onClick={onFermer}
            disabled={enCours}
            className="min-h-[44px] text-[13.5px] font-semibold"
          >
            {t("common.cancel")}
          </button>
        )}
      </form>
    </FeuilleDuBas>
  );
}
