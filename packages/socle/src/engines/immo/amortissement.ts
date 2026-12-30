/**
 * Moteur d'amortissement — déterministe, sans réseau, sans base.
 * Durées, coefficients dégressifs et décimales viennent du pack (paramètres),
 * jamais d'une constante TypeScript.
 */
import { D, Decimal, toFixedStr } from "../../domain/decimal.ts";
import {
  exerciceDuDossier,
  exercicesDuBien,
  joursDuRang,
  rangDuJour,
  type ExerciceDuBien,
} from "../../exercice.ts";
import type {
  AmortissementLigne,
  AmortissementV1,
  CessionV1,
  DepreciationV1,
} from "../../contracts/amortissement.v1.ts";

/** Une perte de valeur (ou sa reprise, négative) inscrite sur le bien. */
export interface DepreciationInscrite {
  at: string;
  mouvement: string;
}

export interface AmortissementParams {
  currency: string;
  decimals: number;
  method: "lineaire" | "degressif";
  /** Durée d'usage, en années, issue du pack. */
  dureeAnnees: number;
  /** Coefficient dégressif issu du pack ; "1" pour le linéaire. */
  coefficient: string;
  valeurBrute: string;
  valeurResiduelle: string;
  /** Date de mise en service — prorata au mois entamé. */
  miseEnService: string;
  /**
   * La clôture de la fiche fiscale, « MM-JJ » : le plan se découpe par exercice, et l'exercice N est
   * celui qui se clôt en N. Le 31 décembre à défaut : l'année civile (loi n° 96-112, art. 22).
   */
  cloture?: string;
  /** Les clôtures des exercices déjà dotés, qui gardent leur découpage si la fiche change. */
  cloturesDotees?: readonly string[];
  /**
   * Les dépréciations et reprises inscrites. Chacune ouvre, le mois suivant, un nouveau plan sur la
   * valeur qui reste et les mois qui restent (NC 05, §62 et §70).
   */
  depreciations?: readonly DepreciationInscrite[];
  /**
   * Un bien de faible valeur : tout, l'année de sa mise en service, sans prorata. La base le décide,
   * au seuil du jour (`app.seuil_de_faible_valeur`) ; le moteur ne connaît aucun seuil.
   */
  enUneFois?: boolean;
}

export class AmortissementParamsInvalid extends Error {}

const ANNEE_CIVILE = "12-31";

/** L'exercice qui contient une date. */
const exerciceDu = (exercices: readonly ExerciceDuBien[], date: string): ExerciceDuBien =>
  exercices.find((e) => date <= e.cloture)!;

/** Les exercices que le plan suit, jusqu'à une date. */
const exercicesDuPlan = (plan: AmortissementV1, jusqua: string): ExerciceDuBien[] =>
  exercicesDuBien({
    cloture: plan.cloture,
    cloturesDotees: plan.clotures_dotees,
    miseEnService: plan.mise_en_service,
    jusqua,
  });

/** L'exercice où tombe une date de la vie du bien : l'année où il se clôt. */
export const exerciceDuPlan = (plan: AmortissementV1, date: string): number =>
  exerciceDu(exercicesDuPlan(plan, date), date).exercice;

/**
 * Les dates d'un exercice, telles que les plans le découpent ; celles de la clôture en vigueur quand
 * aucun ne le touche. Deux exercices clos la même année se lisent ensemble, comme leurs dotations.
 */
export function datesDeLExercice(
  plans: Iterable<AmortissementV1>,
  cloture: string,
  exercice: number,
): { debut: string; cloture: string } {
  const siennes = [...plans]
    .flatMap((p) => p.lignes.filter((l) => l.exercice === exercice))
    .sort((x, y) => x.cloture.localeCompare(y.cloture));
  const derniere = siennes.at(-1);
  return derniere
    ? { debut: siennes[0]!.debut, cloture: derniere.cloture }
    : exerciceDuDossier(cloture, exercice);
}

/**
 * Plan d'amortissement par exercice, prorata temporis au mois.
 *
 * Le dégressif bascule en linéaire sur la durée restante dès que celui-ci
 * devient plus favorable — règle de calcul, pas règle fiscale.
 *
 * Une dépréciation coupe le plan à la fin de son mois : l'exercice porte alors deux parts
 * (`parts`), celle de l'ancien plan et celle du nouveau, dans une seule dotation. La base tient le
 * même calcul (`app.plan_d_amortissement_au`) ; une épreuve compare les deux au millime.
 */
export function computeAmortissement(params: AmortissementParams): AmortissementV1 {
  const { decimals, dureeAnnees } = params;
  if (dureeAnnees <= 0) throw new AmortissementParamsInvalid("Durée invalide");
  if (decimals < 0) throw new AmortissementParamsInvalid("Décimales invalides");

  const brute = D(params.valeurBrute);
  const residuelle = D(params.valeurResiduelle);
  if (residuelle.gt(brute)) {
    throw new AmortissementParamsInvalid("Valeur résiduelle supérieure à la valeur brute");
  }

  const amortissable = brute.minus(residuelle);
  const cloture = params.cloture ?? ANNEE_CIVILE;
  const cloturesDotees = [...(params.cloturesDotees ?? [])].sort();
  const depreciationsParDate = [...(params.depreciations ?? [])].sort((x, y) =>
    x.at.localeCompare(y.at),
  );
  for (const date of [
    params.miseEnService,
    `2000-${cloture}`,
    ...cloturesDotees,
    ...depreciationsParDate.map((d) => d.at),
  ])
    if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date))
      throw new AmortissementParamsInvalid(`Date invalide: ${date}`);
  // Jusqu'à l'exercice qui suit la durée du bien, dépréciations tardives comprises.
  const finDeVie = `${Number(params.miseEnService.slice(0, 4)) + dureeAnnees + 1}-12-31`;
  const derniere = depreciationsParDate.at(-1)?.at ?? finDeVie;
  const exercices = exercicesDuBien({
    cloture,
    cloturesDotees,
    miseEnService: params.miseEnService,
    jusqua: derniere > finDeVie ? derniere : finDeVie,
  });
  const premier = exercices[0]!;
  const debut = rangDuJour(premier, params.miseEnService);
  const fin = debut + dureeAnnees * 12;
  const tauxLineaire = D(1).div(dureeAnnees);
  const coefficient = D(params.coefficient);
  const depreciations = depreciationsParDate.map((d) => ({
    apres: Math.max(
      rangDuJour(
        exerciceDu(exercices, d.at < params.miseEnService ? params.miseEnService : d.at),
        d.at,
      ) + 1,
      debut,
    ),
    mouvement: D(d.mouvement),
  }));
  const arrondi = (v: Decimal) => D(toFixedStr(v, decimals));

  const lignes: AmortissementLigne[] = [];
  const plan = (): AmortissementV1 => ({
    contract: "amortissement.v1",
    currency: params.currency,
    method: params.method,
    duree_annees: dureeAnnees,
    coefficient: toFixedStr(coefficient, 6),
    valeur_brute: toFixedStr(brute, decimals),
    valeur_residuelle: toFixedStr(residuelle, decimals),
    mise_en_service: params.miseEnService,
    cloture,
    clotures_dotees: cloturesDotees,
    en_une_fois: params.enUneFois ?? false,
    lignes,
    totals: {
      dotations: toFixedStr(cumul, decimals),
      vnc_finale: toFixedStr(brute.minus(cumul), decimals),
    },
  });
  let cumul = D(0);
  let depreciee = D(0);
  // Le plan en cours : celui d'origine, puis celui que chaque dépréciation ouvre.
  let segment = { debut, origine: true, base: amortissable, dote: D(0) };

  /** La dotation du plan en cours pour les mois `[de, a[` d'un même exercice, avant tout prorata. */
  const dotationDu = (de: number, a: number) => {
    const restant = segment.base.minus(segment.dote);
    const base = params.method === "degressif" ? restant : segment.base;
    let taux: Decimal;
    let due: Decimal;
    if (segment.origine) {
      taux = tauxLineaire;
      if (params.method === "degressif") {
        const anneesRestantes = Math.max(1, Math.floor((fin - de) / 12));
        taux = Decimal.max(tauxLineaire.times(coefficient), D(1).div(anneesRestantes));
      }
      due = base.times(taux).times(D(a - de).div(12));
    } else {
      const moisDuPlan = fin - segment.debut;
      const mois = base.times(a - de);
      taux = D(12).div(moisDuPlan);
      due = mois.div(moisDuPlan);
      if (params.method === "degressif") {
        taux = Decimal.max(taux.times(coefficient), D(12).div(fin - de));
        // Multiplier avant de diviser : la moitié d'un millime reste exacte.
        due = Decimal.max(mois.times(coefficient).div(moisDuPlan), mois.div(fin - de));
      }
    }
    // Chaque annuité est ARRONDIE à l'unité de la devise, comme elle sera
    // passée en écriture ; le cumul est la somme des annuités arrondies, et
    // la dernière solde ce qui reste. Arrondies une à une, trois annuités de
    // 33,333 faisaient 99,999 pour une base de 100 : un millime jamais amorti,
    // et une VNC finale non nulle (6 novembre 2026).
    const dotation = a === fin ? restant : Decimal.min(arrondi(due), restant);
    return { base, taux, dotation: Decimal.max(dotation, D(0)) };
  };

  if (params.enUneFois) {
    cumul = amortissable;
    const dotation = toFixedStr(amortissable, decimals);
    const from = joursDuRang(premier, premier.de).premier;
    lignes.push({
      exercice: premier.exercice,
      debut: premier.debut,
      cloture: premier.cloture,
      from,
      to: premier.cloture,
      months: 12,
      base: dotation,
      taux: toFixedStr(D(1), 6),
      dotation,
      cumul: dotation,
      vnc: toFixedStr(residuelle, decimals),
      parts: [{ from, months: 12, dotation }],
    });
    return plan();
  }

  for (const exercice of exercices) {
    if (exercice.de >= fin) break;
    const finDeLExercice = Math.min(fin, exercice.a);
    let de = Math.max(debut, exercice.de);
    const premierMois = de;
    const parts: AmortissementLigne["parts"] = [];
    let due = dotationDu(de, finDeLExercice);
    const inscrire = (jusque: number, dotation: Decimal) => {
      if (jusque > de) {
        parts.push({
          from: joursDuRang(exercice, de).premier,
          months: jusque - de,
          dotation: toFixedStr(dotation, decimals),
        });
      }
      cumul = cumul.plus(dotation);
      segment.dote = segment.dote.plus(dotation);
    };

    while (depreciations[0] && depreciations[0].apres <= finDeLExercice) {
      const { apres, mouvement } = depreciations.shift()!;
      // Le mois entamé compte : l'ancien plan court jusqu'à la fin du mois de la dépréciation.
      const mois = finDeLExercice - de;
      inscrire(apres, mois === 0 ? D(0) : arrondi(due.dotation.times(apres - de).div(mois)));
      depreciee = depreciee.plus(mouvement);
      segment = {
        debut: apres,
        origine: false,
        base: Decimal.max(brute.minus(cumul).minus(depreciee).minus(residuelle), D(0)),
        dote: D(0),
      };
      de = apres;
      if (de < finDeLExercice) due = dotationDu(de, finDeLExercice);
    }
    if (de < finDeLExercice) inscrire(finDeLExercice, due.dotation);

    const dotation = parts.reduce((t, p) => t.plus(D(p.dotation)), D(0));
    lignes.push({
      exercice: exercice.exercice,
      debut: exercice.debut,
      cloture: exercice.cloture,
      from: joursDuRang(exercice, premierMois).premier,
      to: joursDuRang(exercice, finDeLExercice - 1).dernier,
      months: finDeLExercice - premierMois,
      base: toFixedStr(due.base, decimals),
      taux: toFixedStr(due.taux, 6),
      dotation: toFixedStr(dotation, decimals),
      cumul: toFixedStr(cumul, decimals),
      vnc: toFixedStr(brute.minus(cumul), decimals),
      parts,
    });

    if (segment.base.lte(segment.dote) && depreciations.length === 0) break;
  }

  return plan();
}

/**
 * Ce que le plan dit d'un bien pour un exercice donné : l'écran du registre et « Parler à Malica »
 * lisent la même situation.
 *
 * Trois cas distincts : l'exercice est dans le plan (une ligne, une dotation) ; il est après la
 * fin du plan (le bien est amorti, cumul et valeur nette sont ceux de la dernière ligne) ; il est
 * avant la mise en service (rien : le bien n'existe pas encore pour cet exercice).
 */
export function situationDuPlan(
  plan: AmortissementV1,
  exercice: number,
): { ligne: AmortissementLigne | null; cumul: string; vnc: string } | null {
  // Deux exercices clos la même année (la clôture a changé) : leurs dotations s'additionnent.
  const siennes = plan.lignes.filter((l) => l.exercice === exercice);
  const ligne = siennes.at(-1);
  if (ligne) {
    const decimales = ligne.dotation.split(".")[1]?.length ?? 0;
    const dotation = siennes.reduce((t, l) => t.plus(D(l.dotation)), D(0));
    return {
      ligne: { ...ligne, dotation: toFixedStr(dotation, decimales) },
      cumul: ligne.cumul,
      vnc: ligne.vnc,
    };
  }
  const premiere = plan.lignes[0];
  const derniere = plan.lignes[plan.lignes.length - 1];
  if (!premiere || !derniere || exercice < premiere.exercice) return null;
  return { ligne: null, cumul: derniere.cumul, vnc: derniere.vnc };
}

/**
 * Ce que le plan dit d'un bien qui sort (cession, mise au rebut) à une date.
 *
 * La dotation de l'exercice de sortie court jusqu'au mois de sortie INCLUS —
 * le mois entamé compte, comme à la mise en service (`computeAmortissement`).
 * Elle est la part de la dotation annuelle du plan, au prorata des mois :
 * aucun taux n'est recalculé, la règle de l'exercice reste celle du plan.
 * La valeur nette d'une dépréciation en cours d'année se lit de même.
 * Après la fin du plan, le bien est amorti : rien à doter. Avant la mise en
 * service, il n'existe pas.
 *
 * `cumul` est le cumul des dotations à la sortie, exercice par exercice
 * arrondi — la porte `immo_sortir` le compare à ce que les livres portent, et
 * refuse si un exercice manque.
 *
 * Le mois entamé compte à l'entrée comme à la sortie : c'est l'usage retenu. Aucun texte ne fixe le
 * prorata au mois ou au jour ; à la vente, le résultat total de l'exercice est le même.
 */
export function sortieDuPlan(
  plan: AmortissementV1,
  at: string,
  decimals: number,
): {
  exercice: number;
  cloture: string;
  mois: number;
  dotation: string;
  cumul: string;
  vncAmortie: string;
} {
  if (at < plan.mise_en_service) {
    throw new AmortissementParamsInvalid("Sortie avant la mise en service");
  }
  const lExercice = exerciceDu(exercicesDuPlan(plan, at), at);
  const { exercice, cloture } = lExercice;
  const sortie = rangDuJour(lExercice, at);
  const brute = D(plan.valeur_brute);
  const ligne = plan.lignes.find((l) => l.cloture === lExercice.cloture);
  // Le cumul des dotations ARRONDIES de chaque exercice — ce que les livres
  // portent —, pas le cumul du plan, arrondi à part : 33,333 + 33,333 font
  // 66,666 au grand livre quand le plan dit 66,667 (revue de #249).
  const cumulAvant = plan.lignes
    .filter((l) => l.cloture < lExercice.cloture)
    .reduce((t, l) => t.plus(D(l.dotation)), D(0));
  if (!ligne) {
    return {
      exercice,
      cloture,
      mois: 0,
      dotation: toFixedStr(D(0), decimals),
      cumul: toFixedStr(cumulAvant, decimals),
      vncAmortie: toFixedStr(brute.minus(cumulAvant), decimals),
    };
  }
  // Chaque part de l'exercice court pour elle-même : celles d'avant la dépréciation, celle d'après.
  let mois = 0;
  let dotation = D(0);
  for (const part of ligne.parts) {
    // Sans prorata, l'exercice entier est dû dès le premier jour.
    const courus = plan.en_une_fois
      ? part.months
      : Math.min(part.months, sortie - rangDuJour(lExercice, part.from) + 1);
    if (courus <= 0) continue;
    mois += courus;
    dotation = dotation.plus(toFixedStr(D(part.dotation).times(courus).div(part.months), decimals));
  }
  const cumul = cumulAvant.plus(dotation);
  return {
    exercice,
    cloture,
    mois,
    dotation: toFixedStr(dotation, decimals),
    cumul: toFixedStr(cumul, decimals),
    vncAmortie: toFixedStr(brute.minus(cumul), decimals),
  };
}

/**
 * Dépréciation ou reprise : la VNC est comparée à la valeur recouvrable.
 *
 * Une reprise a deux plafonds : ce qui a été déprécié, et la valeur nette que le bien aurait eue
 * sans aucune dépréciation (`vncSansDepreciation`, NC 05 §66). Après un plan révisé, le second est
 * le plus bas : les dotations réduites ne se rendent pas.
 */
export function computeDepreciation(input: {
  currency: string;
  decimals: number;
  at: string;
  vnc: string;
  valeurRecouvrable: string;
  cumulAvant: string;
  vncSansDepreciation: string;
}): DepreciationV1 {
  const vnc = D(input.vnc);
  const recouvrable = D(input.valeurRecouvrable);
  const cumulAvant = D(input.cumulAvant);
  const perte = vnc.minus(recouvrable);
  const mouvement = perte.lt(0)
    ? Decimal.min(
        perte.abs(),
        cumulAvant,
        Decimal.max(D(input.vncSansDepreciation).minus(vnc), D(0)),
      ).negated()
    : perte;

  return {
    contract: "depreciation.v1",
    currency: input.currency,
    at: input.at,
    vnc: toFixedStr(vnc, input.decimals),
    valeur_recouvrable: toFixedStr(recouvrable, input.decimals),
    // `plus(0)` : une reprise nulle s'écrit « 0 », pas « -0 ».
    mouvement: toFixedStr(mouvement.plus(0), input.decimals),
    cumul_apres: toFixedStr(cumulAvant.plus(mouvement), input.decimals),
  };
}

/** Cession : résultat = prix - VNC à la date de sortie. */
export function computeCession(input: {
  currency: string;
  decimals: number;
  at: string;
  prix: string;
  vnc: string;
}): CessionV1 {
  const prix = D(input.prix);
  const vnc = D(input.vnc);
  return {
    contract: "cession.v1",
    currency: input.currency,
    at: input.at,
    prix: toFixedStr(prix, input.decimals),
    vnc: toFixedStr(vnc, input.decimals),
    resultat: toFixedStr(prix.minus(vnc), input.decimals),
  };
}

/**
 * VNC nette de dépréciation : la valeur nette comptable amortie diminuée du
 * cumul de dépréciations déjà constatées. Arithmétique du Socle, jamais du front.
 */
export function vncNette(input: {
  decimals: number;
  vncAmortie: string;
  cumulDepreciation: string;
}): string {
  const v = D(input.vncAmortie).minus(D(input.cumulDepreciation));
  return toFixedStr(v.lt(0) ? D(0) : v, input.decimals);
}
