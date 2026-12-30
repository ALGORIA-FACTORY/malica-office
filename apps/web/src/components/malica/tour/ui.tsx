/**
 * Les pièces de dessin de l'espace commun de la tour (2 novembre 2026).
 *
 * Edition One, étendu : encre, papier et gris pour l'essentiel ; filets plutôt
 * que boîtes ; coins nets ; Inter pour le texte, IBM Plex Mono tabulaire pour
 * les chiffres. La couleur ne sert qu'à dire un ÉTAT, par les quatre couleurs
 * fonctionnelles de la marque (jetons `--etat-*`, contraste AA dans les deux
 * thèmes). Aucune de ces pièces ne décide : elles montrent ce que la base rend.
 */
import { Search, X } from "lucide-react";
import { useRef, type ReactNode } from "react";

import { useSuperposition } from "@/hooks/use-superposition";
import { useI18n, type MessageKey } from "@/i18n";
import type { EtatDuClient } from "@/lib/clients-de-la-tour";
import { quantite } from "@/lib/lisible";
import { cn } from "@/lib/utils";

import "@/styles-tour.css";

/** Le focus du clavier, visible partout dans la tour. */
export const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground";

/**
 * Les pastilles d'état : l'encre de la fonction sur sa teinte à 8 %, posée sur la carte. Le fond est opaque :
 * en transparence, il suivait la ligne survolée et le texte passait sous 7:1.
 */
export const PASTILLE = {
  ok: "text-etat-ok bg-[color-mix(in_srgb,var(--etat-ok)_8%,var(--card))]",
  warn: "text-etat-warn bg-[color-mix(in_srgb,var(--etat-warn)_8%,var(--card))]",
  stop: "text-etat-stop bg-[color-mix(in_srgb,var(--etat-stop)_8%,var(--card))]",
  info: "text-etat-info bg-[color-mix(in_srgb,var(--etat-info)_8%,var(--card))]",
} as const;

const TONS: Record<EtatDuClient, { cle: MessageKey; ton: string }> = {
  paye: { cle: "tour.etat.paye", ton: PASTILLE.ok },
  a_echoir: { cle: "tour.etat.a_echoir", ton: PASTILLE.warn },
  partiel: { cle: "tour.etat.partiel", ton: PASTILLE.warn },
  impaye: { cle: "tour.etat.impaye", ton: PASTILLE.stop },
  irrecouvrable: { cle: "tour.etat.irrecouvrable", ton: PASTILLE.stop },
  offert: { cle: "tour.etat.offert", ton: PASTILLE.info },
  suspendu: { cle: "tour.etat.suspendu", ton: "bg-foreground text-background" },
  sans_facture: { cle: "tour.etat.sans_facture", ton: "text-muted-foreground bg-muted" },
  sans_licence: { cle: "tour.etat.sans_licence", ton: "text-muted-foreground bg-muted" },
};

/** L'état d'un client, en une pastille : un mot court, sa couleur de fonction. */
export function PastilleDEtat({ etat }: { etat: EtatDuClient }) {
  const { t } = useI18n();
  const { cle, ton } = TONS[etat];
  return (
    <span
      data-etat={etat}
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-[11.5px] font-medium",
        ton,
      )}
    >
      <span aria-hidden className="h-1.5 w-1.5 bg-current" />
      {t(cle)}
    </span>
  );
}

/** Un chiffre de tête : son libellé court, sa valeur en mono, et un filtre s'il en ouvre un. */
export interface Chiffre {
  cle: string;
  libelle: string;
  valeur: string;
  /** Le chiffre dit un état à surveiller : sa valeur prend la couleur de l'état. */
  ton?: "stop" | "warn" | undefined;
  actif?: boolean | undefined;
  onClick?: (() => void) | undefined;
}

/** Quelques chiffres avant la liste : le résumé d'abord, le détail ensuite. */
export function BandeauDeChiffres({ chiffres }: { chiffres: Chiffre[] }) {
  // Un chiffre qui se touche est un bouton : la bande n'est plus une liste de définitions, qui
  // n'en admet pas.
  const seTouche = chiffres.some((c) => c.onClick);
  const Bande = seTouche ? "div" : "dl";
  const Libelle = seTouche ? "span" : "dt";
  const Valeur = seTouche ? "span" : "dd";
  return (
    <Bande className="grid grid-cols-2 border-y border-border sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
      {chiffres.map((c) => {
        const contenu = (
          <>
            <Libelle className="block text-[11.5px] text-muted-foreground">{c.libelle}</Libelle>
            <Valeur
              className={cn(
                "num mt-1 block text-[21px] font-medium leading-none tracking-[-0.02em] sm:text-[26px]",
                c.ton === "stop" && c.valeur !== "0" && "text-etat-stop",
                c.ton === "warn" && c.valeur !== "0" && "text-etat-warn",
              )}
            >
              {c.valeur}
            </Valeur>
          </>
        );
        const cadre =
          "min-h-[76px] border-border px-4 py-3.5 text-start [&:not(:last-child)]:border-e max-sm:[&:nth-child(2n)]:border-e-0 max-sm:[&:nth-child(n+3)]:border-t";
        return c.onClick ? (
          <button
            key={c.cle}
            type="button"
            data-chiffre={c.cle}
            aria-pressed={c.actif ?? false}
            onClick={c.onClick}
            className={cn(cadre, FOCUS, "hover:bg-accent", c.actif && "bg-accent")}
          >
            {contenu}
          </button>
        ) : (
          <div key={c.cle} data-chiffre={c.cle} className={cadre}>
            {contenu}
          </div>
        );
      })}
    </Bande>
  );
}

/** La recherche d'une longue liste : collée en haut, avec ses filtres à côté. */
export function BarreCollante({
  recherche,
  setRecherche,
  libelle,
  children,
}: {
  recherche: string;
  setRecherche: (v: string) => void;
  libelle: string;
  children?: ReactNode;
}) {
  return (
    <div className="sticky top-12 z-20 -mx-4 flex flex-wrap items-center gap-2 border-b border-border bg-background/95 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-9 lg:px-9">
      <label
        className={cn(
          "flex h-11 min-w-0 flex-1 basis-56 items-center gap-2 border border-border bg-card px-3 text-muted-foreground focus-within:border-foreground",
        )}
      >
        <Search size={15} aria-hidden className="shrink-0" />
        <input
          type="search"
          value={recherche}
          onChange={(e) => setRecherche(e.target.value)}
          placeholder={libelle}
          aria-label={libelle}
          className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
        />
      </label>
      {children}
    </div>
  );
}

/** Une puce de filtre : 44 px de haut, son compte en mono. */
export function PuceDeFiltre({
  libelle,
  compte,
  actif,
  onClick,
}: {
  libelle: string;
  compte?: number;
  actif: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={actif}
      onClick={onClick}
      className={cn(
        "inline-flex h-11 items-center gap-2 border px-3 text-[12.5px]",
        FOCUS,
        actif
          ? "border-foreground bg-foreground text-background"
          : "border-border bg-card hover:bg-accent",
      )}
    >
      {libelle}
      {compte !== undefined ? <span className="num text-[11px] opacity-70">{compte}</span> : null}
    </button>
  );
}

/** Des lignes grises le temps que la base réponde : la forme de la liste, sans faux chiffre. */
export function Squelette({ lignes = 6 }: { lignes?: number }) {
  const { t } = useI18n();
  return (
    <div role="status" aria-label={t("common.loading")} className="divide-y divide-border">
      {Array.from({ length: lignes }, (_, i) => (
        <div key={i} className="flex items-center gap-4 py-4">
          <span className="h-3.5 w-1/3 animate-pulse bg-muted motion-reduce:animate-none" />
          <span className="h-3.5 w-1/5 animate-pulse bg-muted motion-reduce:animate-none" />
          <span className="ms-auto h-5 w-16 animate-pulse bg-muted motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  );
}

/** Une liste vide dit ce qui y apparaîtra, et comment. */
export function Vide({ titre, texte }: { titre: string; texte: string }) {
  return (
    <div data-vide className="border border-dashed border-border px-6 py-12 text-center">
      <p className="text-[14px] font-medium">{titre}</p>
      <p className="mx-auto mt-1.5 max-w-[46ch] text-[12.5px] leading-[1.55] text-muted-foreground">
        {texte}
      </p>
    </div>
  );
}

/** Un état dit d'un carré de couleur et d'un mot : la couleur ne porte jamais seule le sens. */
export function Marque({
  ton,
  children,
}: {
  ton: "ok" | "warn" | "stop" | "info" | "neutre";
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[12.5px] font-medium",
        ton === "neutre" ? "text-muted-foreground" : TON_DE_MARQUE[ton],
      )}
    >
      <span aria-hidden className="h-2 w-2 shrink-0 bg-current" />
      {children}
    </span>
  );
}

const TON_DE_MARQUE = {
  ok: "text-etat-ok",
  warn: "text-etat-warn",
  stop: "text-etat-stop",
  info: "text-etat-info",
} as const;

/** Un tableau de la tour : il défile dans sa carte, jamais la page. `fin` aligne une colonne de nombres ;
 *  `large` ne se montre pas au téléphone : la ligne dit alors sa valeur ailleurs. */
export function Tableau({
  legende,
  colonnes,
  children,
}: {
  legende: string;
  colonnes: ReadonlyArray<{ libelle: string; fin?: boolean; large?: boolean }>;
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto" tabIndex={0}>
      <table className="w-full text-start text-[12.5px] [&_td]:border-t [&_td]:border-border [&_td]:py-2.5 [&_td]:pe-4 [&_td]:align-top">
        <caption className="sr-only">{legende}</caption>
        <thead className="text-muted-foreground">
          <tr>
            {colonnes.map((c) => (
              <th
                key={c.libelle}
                scope="col"
                className={cn(
                  "py-2 pe-4 font-medium",
                  c.fin ? "text-end" : "text-start",
                  c.large && "hidden sm:table-cell",
                )}
              >
                {c.libelle}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** L'en-tête d'un écran de la tour : un surtitre, un titre, et au plus une action. */
export function EnTeteDeLaTour({
  surtitre,
  titre,
  action,
}: {
  surtitre?: ReactNode;
  titre: ReactNode;
  action?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {surtitre ? <p className="text-[12px] text-muted-foreground">{surtitre}</p> : null}
        <h1 className="mt-1 text-[26px] font-semibold leading-tight tracking-[-0.025em] sm:text-[30px]">
          {titre}
        </h1>
      </div>
      {action}
    </header>
  );
}

/** Lectures consommées sur le droit du mois : le compte, et une barre fine. */
export function Consommation({ lues, droit }: { lues: number | null; droit: number | null }) {
  const { locale } = useI18n();
  if (lues === null || droit === null) return <span className="num text-muted-foreground">—</span>;
  const n = { format: (v: number) => quantite(String(v), locale) };
  const part = droit > 0 ? Math.min(1, lues / droit) : 0;
  return (
    <span className="inline-flex min-w-[7rem] flex-col gap-1">
      <span className="num text-[12.5px]">
        {n.format(lues)}
        <span className="text-muted-foreground"> / {n.format(droit)}</span>
      </span>
      <span aria-hidden className="h-[3px] w-full bg-muted">
        <span
          className={cn("block h-full", part >= 1 ? "bg-etat-warn" : "bg-foreground")}
          style={{ width: `${part * 100}%` }}
        />
      </span>
    </span>
  );
}

/** Un champ de saisie d'un panneau de la tour. */
export const CHAMP_DU_PANNEAU =
  "h-11 w-full border border-border bg-card px-3 text-[13px] outline-none focus:border-foreground";

/** Le panneau latéral de la tour : plein écran au téléphone, 440 px au bord sinon. */
export function PanneauLateral({
  titre,
  sousTitre,
  fermer,
  children,
}: {
  titre: string;
  sousTitre: ReactNode;
  fermer: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const panneau = useRef<HTMLElement | null>(null);
  useSuperposition(true, fermer, panneau);
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={fermer}
        className="hidden flex-1 bg-voile sm:block"
      />
      <aside
        ref={panneau}
        role="dialog"
        aria-modal="true"
        aria-labelledby="panneau-titre"
        className="flex h-full w-full flex-col overflow-y-auto border-s border-border bg-background sm:w-[440px]"
      >
        <header className="sticky top-0 z-10 flex items-start gap-3 border-b border-border bg-background px-5 py-3">
          <div className="min-w-0 flex-1 pt-1.5">
            <h2
              id="panneau-titre"
              className="truncate text-[16px] font-semibold tracking-[-0.01em]"
            >
              {titre}
            </h2>
            {sousTitre ? (
              <p className="num truncate text-[11.5px] text-muted-foreground">
                <bdi>{sousTitre}</bdi>
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={fermer}
            aria-label={t("tour.fermer")}
            className={cn("-me-2 flex h-11 w-11 shrink-0 items-center justify-center", FOCUS)}
          >
            <X size={18} aria-hidden />
          </button>
        </header>
        <div className="space-y-6 px-5 py-5">{children}</div>
      </aside>
    </div>
  );
}

/** Les gestes d'un panneau : un seul choisi à la fois. */
export function ChoixDuGeste<G extends string>({
  libelle,
  gestes,
  choisi,
  choisir,
}: {
  libelle: string;
  gestes: ReadonlyArray<{ cle: G; libelle: string }>;
  choisi: G | null;
  choisir: (g: G) => void;
}) {
  return (
    <div role="radiogroup" aria-label={libelle} className="flex flex-wrap gap-2">
      {gestes.map((g) => (
        <button
          key={g.cle}
          type="button"
          role="radio"
          aria-checked={choisi === g.cle}
          onClick={() => choisir(g.cle)}
          className={cn(
            "h-11 border px-3 text-[12.5px]",
            FOCUS,
            choisi === g.cle
              ? "border-foreground bg-foreground text-background"
              : "border-border bg-card hover:bg-accent",
          )}
        >
          {g.libelle}
        </button>
      ))}
    </div>
  );
}

/** Le motif d'un geste de la tour : jamais facultatif. */
export function MotifDuGeste({
  motif,
  setMotif,
}: {
  motif: string;
  setMotif: (v: string) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="block text-[11.5px] text-muted-foreground">
      {t("common.motif")}
      <textarea
        value={motif}
        onChange={(e) => setMotif(e.target.value)}
        rows={2}
        required
        className="mt-1 w-full border border-border bg-card px-3 py-2 text-[13px] text-foreground outline-none focus:border-foreground"
      />
    </label>
  );
}
