/**
 * L'exercice et le mois — des dates, sans horloge ni fuseau.
 */

/** Le dernier jour d'un mois « YYYY-MM ». */
export function finDuMois(periode: string): string {
  const [a, m] = periode.split("-").map(Number);
  const dernier = new Date(Date.UTC(a!, m!, 0)).getUTCDate();
  return `${periode}-${String(dernier).padStart(2, "0")}`;
}

/**
 * Le jour où s'arrête un cumul du mois « YYYY-MM », lu le jour `jour` : la
 * fin du mois quand le mois est passé, le jour même quand il est en cours.
 *
 * Relevé sur staging le 5 novembre 2026 : le PV et la synthèse d'un dossier
 * titraient « cumul au 30 novembre 2026 » le 5 novembre — une date qui n'est
 * pas encore arrivée, dans un document remis au client. Et les écritures
 * datées après le jour entraient dans le cumul.
 */
export function arreteDuCumul(periode: string, jour: string): string {
  const fin = finDuMois(periode);
  return jour >= `${periode}-01` && jour < fin ? jour : fin;
}

/**
 * Le premier jour de l'exercice qui contient `periode`, d'après la clôture
 * de la fiche fiscale (« MM-DD » ou « YYYY-MM-DD »). Sans clôture, l'année
 * civile : le 1er janvier de l'année de la période.
 *
 * L'exercice commence le lendemain de la clôture. Si ce lendemain, dans
 * l'année de la période, tombe APRÈS la période, l'exercice a commencé
 * l'année précédente.
 */
export function debutDExercice(cloture: string | null, periode: string): string {
  const annee = Number(periode.slice(0, 4));
  const md = cloture ? /(\d{2})-(\d{2})$/.exec(cloture) : null;
  if (!md) return `${annee}-01-01`;
  const lendemain = new Date(Date.UTC(annee, Number(md[1]) - 1, Number(md[2]) + 1));
  const debutCetteAnnee = lendemain.toISOString().slice(0, 10);
  if (debutCetteAnnee > `${periode}-01`) lendemain.setUTCFullYear(lendemain.getUTCFullYear() - 1);
  return lendemain.toISOString().slice(0, 10);
}

/** La clôture de l'exercice N, pour une clôture « MM-JJ » : au plus le dernier jour du mois. */
export function clotureDeLExercice(cloture: string, exercice: number): string {
  const mois = `${exercice}-${cloture.slice(0, 2)}`;
  const [jour, fin] = [`${mois}-${cloture.slice(3)}`, finDuMois(mois)];
  return jour < fin ? jour : fin;
}

/** L'exercice d'une date : celui qui se clôt cette année-là, ou la suivante. */
export function exerciceDeLaDate(cloture: string, date: string): number {
  const annee = Number(date.slice(0, 4));
  return date > clotureDeLExercice(cloture, annee) ? annee + 1 : annee;
}

/** « 2026 » dans une année civile, « 2025/26 » pour un exercice à cheval sur deux années. */
export const nomDeLExercice = (exercice: { debut: string; cloture: string }): string => {
  const [debut, fin] = [exercice.debut.slice(0, 4), exercice.cloture.slice(0, 4)];
  return debut === fin ? fin : `${debut}/${fin.slice(-2)}`;
};

/** Le lendemain d'une date. */
export function lendemain(date: string): string {
  const [a, m, j] = date.split("-").map(Number);
  return new Date(Date.UTC(a!, m! - 1, j! + 1)).toISOString().slice(0, 10);
}

/** L'exercice N d'un dossier, dont la clôture n'a pas changé. */
export const exerciceDuDossier = (cloture: string, exercice: number) => ({
  debut: lendemain(clotureDeLExercice(cloture, exercice - 1)),
  cloture: clotureDeLExercice(cloture, exercice),
});

/**
 * Un exercice vu par un bien : ses dates, et ses mois `[de, a[`, comptés depuis l'an zéro.
 *
 * Quand la clôture tombe en cours de mois, les mois se comptent d'une clôture à l'autre : clos le 15,
 * un mois va du 16 au 15. Un exercice compte ainsi des mois entiers, quel que soit son dernier jour.
 */
export interface ExerciceDuBien {
  exercice: number;
  debut: string;
  cloture: string;
  de: number;
  a: number;
}

const rangCivil = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;

/** Le dernier jour des mois de l'exercice : 31 quand il se clôt en fin de mois (28 février compris). */
function dernierJourDesMois(cloture: string): number {
  return cloture === finDuMois(cloture.slice(0, 7)) || cloture.endsWith("-02-28")
    ? 31
    : Number(cloture.slice(8));
}

/** Le rang du mois entamé à cette date, dans l'exercice qui la contient. */
export const rangDuJour = (e: ExerciceDuBien, date: string): number =>
  Math.max(e.de, rangCivil(date) + (Number(date.slice(8)) > dernierJourDesMois(e.cloture) ? 1 : 0));

/** Le premier et le dernier jour du mois de ce rang, dans son exercice. */
export function joursDuRang(e: ExerciceDuBien, rang: number): { premier: string; dernier: string } {
  const mois = (r: number): Mois =>
    `${Math.floor(r / 12)}-${String((r % 12) + 1).padStart(2, "0")}`;
  const jour = String(dernierJourDesMois(e.cloture)).padStart(2, "0");
  const fin = (r: number) => {
    const [voulu, dernier] = [`${mois(r)}-${jour}`, finDuMois(mois(r))];
    return voulu < dernier ? voulu : dernier;
  };
  return {
    premier: rang === e.de ? e.debut : lendemain(fin(rang - 1)),
    dernier: rang === e.a - 1 ? e.cloture : fin(rang),
  };
}

/**
 * Les exercices d'un bien, de sa mise en service jusqu'à `jusqua`.
 *
 * Un exercice doté garde sa clôture, quoi que dise la fiche ensuite. Après le dernier, la clôture de
 * la fiche s'applique : si elle a changé, l'exercice de transition va de l'ancienne clôture à la
 * première nouvelle, et dure moins de douze mois (code de l'IRPP et de l'IS, art. 10, II et IV).
 * La base tient le même découpage (`app.exercices_du_bien`).
 */
export function exercicesDuBien(input: {
  /** La clôture de la fiche, « MM-JJ ». */
  cloture: string;
  /** Les clôtures des exercices déjà dotés. */
  cloturesDotees: readonly string[];
  miseEnService: string;
  jusqua: string;
}): ExerciceDuBien[] {
  const exercices: ExerciceDuBien[] = [];
  /** La clôture qu'un exercice doté a suivie : le dernier jour du mois le reste, 29 février compris. */
  const regle = (cloture: string) =>
    cloture === finDuMois(cloture.slice(0, 7)) ? `${cloture.slice(5, 7)}-31` : cloture.slice(5);
  const ajouter = (cloture: string, suivie: string) => {
    const a = rangCivil(cloture) + 1;
    const avant = exercices.at(-1);
    const annee = Number(cloture.slice(0, 4));
    exercices.push({
      exercice: annee,
      debut: lendemain(avant?.cloture ?? clotureDeLExercice(suivie, annee - 1)),
      cloture,
      de: avant?.a ?? a - 12,
      a,
    });
  };
  /** Une clôture possible vient après la précédente, et pas avant la mise en service. */
  const possible = (cloture: string) => {
    const avant = exercices.at(-1);
    return avant ? cloture > avant.cloture : cloture >= input.miseEnService;
  };
  for (const dotee of [...input.cloturesDotees].sort()) {
    // Un exercice sauté entre deux dotations garde sa place.
    const sautees: string[] = [];
    for (let annee = Number(dotee.slice(0, 4)) - 1; ; annee -= 1) {
      const cloture = clotureDeLExercice(regle(dotee), annee);
      if (!possible(cloture)) break;
      sautees.unshift(cloture);
    }
    for (const cloture of [...sautees, dotee]) ajouter(cloture, regle(dotee));
  }
  let annee = Number((exercices.at(-1)?.cloture ?? input.miseEnService).slice(0, 4));
  while (exercices.length === 0 || exercices.at(-1)!.cloture < input.jusqua) {
    const cloture = clotureDeLExercice(input.cloture, annee);
    if (possible(cloture)) ajouter(cloture, input.cloture);
    annee += 1;
  }
  return exercices;
}

/*
 * ================================================== LES MOIS QU'UN ÉCRAN MONTRE
 *
 * 10 octobre 2026. Le commanditaire : « il faut que je voie tous les mois dans
 * mon UI », « tous les mois de l'année doivent tous apparaître dès janvier ».
 *
 * En le vérifiant, trois écrans proposaient de choisir un mois, et chacun
 * portait sa propre constante :
 *
 *     use-accueil.ts     FENETRE = 12         douze mois glissants
 *     pme.charges.tsx    HISTORY_MONTHS = 6
 *     pme.list.tsx       MOIS_VISIBLES = 4
 *
 * Douze, six, quatre. Trois nombres à trois endroits, qui ne se connaissent
 * pas, et dont aucun ne correspond à un objet du métier : un dossier se boucle
 * par EXERCICE. Le dirigeant qui cherchait mars le trouvait sur un écran et
 * pas sur les deux autres.
 *
 * La clôture vient de la fiche fiscale, pas d'ici (R4) : `debutDExercice` la
 * lit déjà, et un exercice décalé suit sans que ce code change (R5).
 */

/** Un mois, « AAAA-MM ». */
export type Mois = string;

/**
 * La période de TVA où une pièce datée `date` (AAAA-MM-JJ) se range : son mois,
 * celui que porte l'écriture (`pivot.v1.period`) et que la TVA déclare
 * (`tva.v1.period`). Une seule règle, pour l'écriture et pour le contrôle de
 * ses dates.
 */
export const periodeDeTva = (date: string): Mois => date.slice(0, 7);

export interface MoisDExercice {
  periode: Mois;
  /**
   * Vrai quand ce mois n'a pas encore eu lieu.
   *
   * Un mois à venir n'est pas un mois vide : en octobre, novembre fait partie
   * de l'exercice et n'a aucune donnée pour une raison qui n'est pas une
   * perte. Les afficher pareil ferait craindre un trou là où il n'y en a pas.
   */
  aVenir: boolean;
}

/** Le mois qui précède `periode` de `recul` mois. Un recul négatif avance. */
export function moisDecale(periode: Mois, recul: number): Mois {
  const [a, m] = periode.split("-").map(Number);
  return new Date(Date.UTC(a!, m! - 1 - recul, 1)).toISOString().slice(0, 7);
}

/**
 * Les douze mois de l'exercice qui CONTIENT `periode`, dans l'ordre.
 *
 * `aujourdHui` dit où s'arrête le passé. Il est explicite plutôt que lu de
 * l'horloge : une épreuve doit pouvoir se placer à n'importe quelle date, et
 * le Socle ne lit pas l'heure (R1).
 */
export function moisDeLExercice(
  cloture: string | null,
  periode: Mois,
  aujourdHui: Mois,
): MoisDExercice[] {
  const debut = debutDExercice(cloture, periode).slice(0, 7);
  return Array.from({ length: 12 }, (_, i) => {
    const p = moisDecale(debut, -i);
    return { periode: p, aVenir: p > aujourdHui };
  });
}

/**
 * Les `combien` derniers mois jusqu'à `periode` incluse, du plus ancien au
 * plus récent.
 *
 * C'est la fenêtre de CALCUL, et elle traverse le changement d'exercice —
 * EXPRÈS. L'accueil compare le mois courant au précédent et compte les mois de
 * progression consécutifs : couper la série au 1er janvier ferait perdre à
 * janvier son comparatif, son mois précédent étant décembre de l'exercice
 * d'avant, et remettrait la progression à zéro une fois par an, en silence.
 *
 * C'est la forme d'erreur que R4 nomme la pire : plausible, invisible, et
 * fausse. D'où deux fonctions et deux noms qui ne se confondent pas —
 * `moisDeLExercice` pour montrer, `moisGlissants` pour comparer.
 */
export function moisGlissants(periode: Mois, combien: number): Mois[] {
  return Array.from({ length: combien }, (_, i) => moisDecale(periode, combien - 1 - i));
}
