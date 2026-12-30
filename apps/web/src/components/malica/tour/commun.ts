/**
 * Ce que les sections de la tour partagent : le dessin d'une carte de réglage
 * et la façon de dire un retour de la base.
 *
 * La tour est un poste de travail d'ALGORIA (décidé le 19 octobre 2026). Chaque
 * section relaie une fonction de la base qui REFUSE à qui n'est pas opérateur
 * (R3) : l'écran montre ce que la base rend, transmet le geste, et dit le refus.
 * Seuls les secrets du compte marchand restent sur le serveur : la tour dit
 * s'ils sont posés, jamais ce qu'ils valent.
 */
import { useState } from "react";

import { useI18n } from "@/i18n";
import { texteDeLErreur } from "@/lib/erreur-lisible";
import { saisieDecimale } from "@malica/socle/saisie-decimale";

import { nombreDeDecimales } from "./fiscalite-lisible";

export const OU = "components/malica/tour";
/** Une hauteur de 38 px, y compris dans une colonne : `flex-1` seul y écraserait le champ à sa ligne de texte. */
export const CHAMP =
  "h-[38px] min-w-0 flex-[1_1_38px] border border-border bg-background px-2 text-[13px]";
export const CARTE = "space-y-2 border border-border bg-card p-5";
/**
 * La grille des cartes d'une section. Sa colonne est bornée : sans `minmax(0, 1fr)`, une colonne
 * implicite `auto` prend la largeur du plus large tableau d'une carte, et la page déborde du
 * téléphone (G-04, à gauche en arabe). Le tableau défile alors dans sa carte.
 */
export const GRILLE_DES_CARTES = "grid grid-cols-[minmax(0,1fr)] gap-6";
export const TITRE = "text-[15px] font-semibold";
export const TEXTE = "text-[13px] leading-[1.5] text-muted-foreground";
export const SECONDAIRE =
  "h-[34px] doigt:min-h-9 border border-border px-3 text-[12.5px] font-medium disabled:opacity-40";
export const ALERTE = "text-[12.5px] text-signal-warn";
export const BOUTON =
  "h-[38px] bg-foreground px-4 text-[13px] font-medium text-background disabled:opacity-40";

/** Un refus de la base, à l'écran : l'encre d'erreur de la charte (Vermilion, jeton `etat-stop`). */
const TEXTE_EN_ERREUR = "text-[13px] leading-[1.5] text-etat-stop";

/**
 * Le retour d'un geste : la phrase de la base, ou son refus dit dans la langue. `enErreur` dit lequel,
 * pour que le refus ne s'affiche pas comme un succès (retest G-03, 3 décembre 2026) : `classe` et
 * `role` sont ceux du paragraphe qui le montre.
 */
export function useRetour() {
  const { t } = useI18n();
  const [etat, setEtat] = useState<{ texte: string; erreur: boolean } | null>(null);
  const setRetour = (texte: string | null) =>
    setEtat(texte === null ? null : { texte, erreur: false });
  const echec = (e: unknown) =>
    setEtat({ texte: texteDeLErreur(e, OU, t("common.error")), erreur: true });
  const enErreur = etat?.erreur ?? false;
  return {
    retour: etat?.texte ?? null,
    setRetour,
    echec,
    enErreur,
    classe: enErreur ? TEXTE_EN_ERREUR : TEXTE,
    role: enErreur ? ("alert" as const) : ("status" as const),
  };
}

/**
 * Une date de la base (AAAA-MM-JJ) ou un instant, écrits JJ/MM/AAAA [HH:MM] avec des chiffres latins, quelle que
 * soit la langue : le formateur arabe y glisse des marques de sens (U+200F) qui retournent la date dans une
 * cellule lue de gauche à droite (relevé au contrôle visuel du 1er décembre 2026).
 */
export function dateLisible(iso: string, avecHeure = false): string {
  if (iso.length === 10) return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
  const f = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
  return (avecHeure ? f : f.slice(0, 10)).replace(",", "");
}

/**
 * Un montant tapé dans la tour (« 1 500,5 »), au point de la base : la règle de saisie du Socle, bornée aux
 * décimales que la porte admet. `null` s'il ne se lit pas : le geste reste fermé, rien n'est deviné.
 */
export function montantTape(texte: string, decimales: number): string | null {
  const lu = saisieDecimale(texte);
  return lu !== null && nombreDeDecimales(lu) <= decimales ? lu : null;
}

/** Un fragment de gauche à droite dans une phrase écrite de droite à gauche : une date, un montant, un taux. */
export const ltr = (s: string) => `⁦${s}⁩`;
