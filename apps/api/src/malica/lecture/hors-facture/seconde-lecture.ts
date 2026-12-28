/**
 * La seconde lecture d'une pièce hors facture : quand la demander, quand la garder.
 *
 * Le dirigeant, 27 décembre 2026 : « je veux que google participe en tout et allumé en cas d'échec
 * de mon OCR ». Une facture se rattrape sur sa preuve ; une carte fiscale, un procès-verbal, une
 * quittance n'en ont souvent aucune. L'échec se lit donc sur la grille de la pièce : un champ
 * qu'elle attend manque, ou ne se tient pas.
 *
 * Une seconde lecture ne reprend rien de sûr : tout ce que la première tenait doit se retrouver.
 * Ce qu'elle seule a lu, sans preuve, s'inscrit SIGNALÉ : une personne le regarde. Pur : ni base,
 * ni réseau, aucun code de champ (R3, R4).
 */
import { comparable } from "@malica/socle/mot-comparable";

import type { PieceTypee } from "./lecture-typee.ts";

/** Une pièce lue sous la grille de son type, et les champs que cette grille attend. */
export interface LectureTypee {
  readonly grille: string;
  readonly piece: PieceTypee;
  readonly attendus: readonly string[];
  /** Les champs de texte libre : un mot mal lu les change sans les contredire (`memeTexte`). */
  readonly textes: ReadonlySet<string>;
}

type Champ = PieceTypee["champs"][string];

const sur = (c: Champ | undefined): c is Champ => c !== undefined && c.statut !== "signale";

const surs = (l: LectureTypee): number =>
  l.attendus.filter((code) => sur(l.piece.champs[code])).length;

const RANG_DU_RELEVE = { absent: 0, signale: 1, prouve: 2 } as const;
const rangDuReleve = (l: LectureTypee): number =>
  RANG_DU_RELEVE[l.piece.releve?.statut ?? "absent"];

/**
 * Deux lectures d'un même texte imprimé : les mêmes mots, sans leurs accents, à une minorité près.
 * Un autre nom, une autre adresse sont une contradiction. Ce qui diffère reste SIGNALÉ
 * (`affirmesParLaSecondeSeule`).
 */
function memeTexte(a: string, b: string): boolean {
  const mots = (t: string): string[] => comparable(t).match(/[\p{L}\p{N}]+/gu) ?? [];
  const [lus, relus] = [mots(a), mots(b)];
  if (lus.join("") === relus.join("")) return true;
  const communs = lus.filter((m) => relus.includes(m)).length;
  return communs * 2 > Math.max(lus.length, relus.length);
}

/** La lecture a-t-elle échoué à lire ce que sa grille attend ? */
export function lectureTypeeEchouee(l: LectureTypee, estUnReleve: boolean): boolean {
  if (estUnReleve) return l.piece.releve?.statut !== "prouve";
  return surs(l) < l.attendus.length;
}

/**
 * La seconde lecture remplace-t-elle la première ? Même grille, rien de sûr perdu ni changé, pas
 * une rangée de moins, et du mieux : un relevé qui se ferme mieux, sinon un champ attendu de plus.
 * `null` : la première n'avait reconnu aucun type ; toute lecture d'un champ attendu vaut mieux.
 */
export function secondeTypeeRetenue(
  avant: LectureTypee | null,
  apres: LectureTypee,
  estUnReleve: boolean,
): boolean {
  if (avant === null) return surs(apres) > 0;
  if (avant.grille !== apres.grille) return false;
  if (apres.piece.rangees.length < avant.piece.rangees.length) return false;
  const rienDePerdu = Object.entries(avant.piece.champs).every(([code, c]) => {
    if (!sur(c)) return true;
    const d = apres.piece.champs[code];
    if (c.statut === "prouve" && d?.statut !== "prouve") return false;
    if (!sur(d)) return false;
    return (
      d.valeur === c.valeur ||
      (avant.textes.has(code) && c.statut !== "prouve" && memeTexte(c.valeur, d.valeur))
    );
  });
  if (!rienDePerdu) return false;
  return estUnReleve ? rangDuReleve(apres) > rangDuReleve(avant) : surs(apres) > surs(avant);
}

/** Les champs que la seconde lecture affirme sans preuve, et que la première ne confirme pas. */
export function affirmesParLaSecondeSeule(
  avant: LectureTypee | null,
  apres: LectureTypee,
): ReadonlySet<string> {
  return new Set(
    Object.entries(apres.piece.champs)
      .filter(([code, c]) => {
        const a = avant?.piece.champs[code];
        return sur(c) && c.statut !== "prouve" && !(sur(a) && a.valeur === c.valeur);
      })
      .map(([code]) => code),
  );
}

const separe = (c: string): boolean => !/[\p{L}\p{N}]/u.test(c);
const lettres = (t: string): string[] => [...t.normalize("NFC")].filter((c) => !separe(c));

/**
 * Un nom lu sur une ligne de points (« ALPHA.B.ETA ») ou coupé, et celui de la fiche du dossier : si
 * les LETTRES sont les mêmes, dans le même ordre, c'est le même nom. Les lettres rendues sont celles
 * de la pièce ; seuls les séparateurs (points, espaces) viennent de la fiche. `null` : un autre nom,
 * que rien ne corrige.
 */
export function nomSelonLaFiche(lu: string, fiche: string): string | null {
  const lues = lettres(lu);
  const connues = lettres(fiche);
  if (lues.length === 0 || lues.length !== connues.length) return null;
  if (!lues.every((c, i) => comparable(c) === comparable(connues[i]!))) return null;
  let i = 0;
  return [...fiche.normalize("NFC")].map((c) => (separe(c) ? c : lues[i++])).join("");
}
