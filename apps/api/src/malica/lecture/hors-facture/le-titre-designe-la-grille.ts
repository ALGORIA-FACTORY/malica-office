/**
 * Le titre imprimé en tête d'une pièce désigne la grille de son type.
 *
 * Les titres viennent de la base (`ref.formes_des_valeurs`, domaines `grille_du_titre` et, pour la
 * facture, `titre_de_la_grille`), jamais d'ici : le cabinet en ajoute sans déploiement.
 * Déterministe :
 *
 * - un titre COMMENCE un bloc de la PREMIÈRE page : une ligne visuelle, coupée aux grands blancs
 *   horizontaux (`ecart`, en hauteurs de ligne, réglage du pack). « ALGORIA FACTORY SARL
 *   ⟶ BULLETIN DE PAIE » porte son titre à droite de la raison sociale ; « Règlement par
 *   quittance » dans le corps d'une facture n'est pas un titre ;
 * - la forme se compare sans les blancs, que l'OCR perd (« BONDELIVRAISON »), et finit sur une
 *   fin de mot ;
 * - sur un bloc, la forme la plus LONGUE l'emporte (« Facture d'avoir » n'est pas « Facture ») ;
 * - un titre qui nomme deux types à la suite (« Bon de livraison / Facture ») les désigne tous
 *   deux ;
 * - une forme suivie d'un deux-points est une ÉTIQUETTE du corps (« Contrat de bail : BAIL-… »),
 *   pas un titre ;
 * - parmi les blocs qui restent, le titre est imprimé le plus GRAND : seuls comptent ceux dont la
 *   hauteur atteint celle du plus grand, à la `tolerance` près (réglage du pack). « FACTURE » en
 *   tête l'emporte sur « Bon de livraison N° 45 » cité en petit dans le corps ;
 * - zéro ou deux grilles à égalité : le titre ne désigne rien — le moteur ne devine pas un type.
 *   `grilleDeLaPiece` décide alors : le type déclaré, sinon aucune grille ;
 * - une ligne arabe se lit de droite à gauche : ses blocs se rangent du bord droit ;
 * - un titre long peut passer à la ligne : le bloc juste dessous, aussi grand et qui le chevauche,
 *   le continue (« PROCÈS-VERBAL DE L'ASSEMBLÉE / GÉNÉRALE EXTRAORDINAIRE »). Plus PETIT, il ne le
 *   continue que si la première ligne ne nomme encore aucun type ;
 * - un titre qui commence comme un titre connu sans en être un (« PROCÈS-VERBAL DE L'ASSEMBLÉE
 *   GÉNÉRALE MIXTE ») reste le titre de la pièce : un intertitre plus petit (« Feuille de
 *   présence ») ne prend pas sa place, et rien n'est désigné.
 *
 * Sans réglage (`regles` nul), la règle stricte d'origine : la forme commence la ligne entière, et
 * toute concurrence ne désigne rien.
 */
import { comparable } from "@malica/socle/mot-comparable";

import type { PageToken } from "../token-plan.ts";

export interface TitreDeGrille {
  readonly grille: string;
  readonly forme: string;
}

/** Les réglages du pack (`ref.socle_params`) qui découpent la page en blocs et départagent. */
export interface ReglesDuTitre {
  /** Un blanc horizontal plus large que tant de hauteurs de ligne coupe la ligne en deux blocs. */
  readonly ecart: number;
  /** La part de hauteur en deçà du plus grand titre qui reste « aussi grande » (0,1 : 10 %). */
  readonly tolerance: number;
}

/** Les mots d'une écriture : sans accent ni casse, apostrophes et traits d'union comme espaces. */
function mots(s: string): string[] {
  return comparable(s)
    .replace(/[’'`´-]/g, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((m) => m !== "");
}

const ECRITURE_ARABE = /\p{Script=Arabic}/u;

interface Bloc {
  readonly mots: readonly string[];
  /** Après chaque mot, le texte brut qui le termine porte-t-il un deux-points ? */
  readonly deuxPoints: readonly boolean[];
  readonly hauteur: number;
  /** Le cadre du bloc sur la page, pour trouver la ligne qui le continue. */
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

/**
 * Les blocs de la page 1 : des mots dont les centres verticaux sont à une demi-hauteur (une
 * ligne), coupés là où le blanc entre deux jetons dépasse `ecart` hauteurs de ligne.
 */
function blocsDeLaPage(plan: readonly PageToken[], ecart: number): Bloc[] {
  const lignes: { y: number; h: number; jetons: PageToken[] }[] = [];
  for (const t of [...plan.filter((p) => p.page === 1)].sort((a, b) => a.y0 - b.y0)) {
    const y = (t.y0 + t.y1) / 2;
    const h = t.y1 - t.y0;
    const ligne = lignes.find((l) => Math.abs(l.y - y) <= Math.min(l.h, h) / 2);
    if (ligne) ligne.jetons.push(t);
    else lignes.push({ y, h, jetons: [t] });
  }
  const blocs: Bloc[] = [];
  for (const l of lignes) {
    // Une ligne arabe se lit de droite à gauche : ses mots, un jeton chacun (la couche de texte
    // d'un PDF), se rangent dans l'ordre de lecture, le premier à droite.
    const arabes = l.jetons.filter((t) => ECRITURE_ARABE.test(t.text)).length;
    const rtl = arabes * 2 > l.jetons.length;
    const jetons = l.jetons.sort((a, b) => (rtl ? b.x1 - a.x1 : a.x0 - b.x0));
    let courant: PageToken[] = [];
    const fermer = () => {
      if (courant.length === 0) return;
      const ms: string[] = [];
      const dp: boolean[] = [];
      for (const t of courant) {
        const m = mots(t.text);
        ms.push(...m);
        // le deux-points collé au jeton (« bail: ») ou imprimé seul après lui (« bail | : »)
        m.forEach((_, k) => dp.push(k === m.length - 1 && /:\s*$/u.test(t.text)));
        if (m.length === 0 && /:/u.test(t.text) && dp.length > 0) dp[dp.length - 1] = true;
      }
      blocs.push({
        mots: ms,
        deuxPoints: dp,
        hauteur: Math.max(...courant.map((t) => t.y1 - t.y0)),
        x0: Math.min(...courant.map((t) => t.x0)),
        x1: Math.max(...courant.map((t) => t.x1)),
        y0: Math.min(...courant.map((t) => t.y0)),
        y1: Math.max(...courant.map((t) => t.y1)),
      });
      courant = [];
    };
    for (const t of jetons) {
      const avant = courant[courant.length - 1];
      const blanc = avant ? (rtl ? avant.x0 - t.x1 : t.x0 - avant.x1) : 0;
      if (avant && blanc > ecart * Math.min(l.h, t.y1 - t.y0)) fermer();
      courant.push(t);
    }
    fermer();
  }
  return blocs;
}

/**
 * La longueur (en lettres, sans blancs) de la forme lue en tête du bloc, et l'indice du mot où
 * elle finit ; nulle si le bloc ne commence pas par elle. Comparées SANS LES BLANCS : l'OCR en
 * perd (« BONDELIVRAISON », « BON DELIVRAISON ») ; la forme finit toujours sur une fin de mot
 * (« Devis » ne se lit pas dans « Devise »).
 */
function formeEnTete(
  bloc: Bloc,
  forme: readonly string[],
): { lettres: number; mot: number } | null {
  const f = forme.join("");
  let lu = "";
  for (let k = 0; k < bloc.mots.length && lu.length < f.length; k++) {
    lu += bloc.mots[k];
    if (lu.length >= f.length) return lu === f ? { lettres: f.length, mot: k } : null;
    if (!f.startsWith(lu)) return null;
  }
  return null;
}

/** Une suite plus petite que cette part du titre est une ligne du corps, pas sa continuation. */
const PART_D_UNE_SUITE = 0.5;

/**
 * Le bloc qui CONTINUE `bloc` à la ligne suivante, nul s'il n'y en a pas : un titre long passe
 * souvent sur deux lignes (« PROCÈS-VERBAL DE L'ASSEMBLÉE / GÉNÉRALE EXTRAORDINAIRE »). C'est le
 * plus proche bloc juste dessous, à moins d'une hauteur de ligne, qui chevauche le bloc en largeur
 * et est imprimé aussi grand, à la `tolerance` près — ou plus petit, quand `plusPetite` l'admet
 * (« PROCÈS-VERBAL », puis « DE L'ASSEMBLÉE GÉNÉRALE ORDINAIRE » en plus petit).
 */
function suiteALaLigne(
  bloc: Bloc,
  blocs: readonly Bloc[],
  tolerance: number,
  plusPetite: boolean,
): Bloc | null {
  const suites = blocs.filter(
    (b) =>
      b !== bloc &&
      b.y0 >= bloc.y1 - bloc.hauteur / 2 &&
      b.y0 - bloc.y1 <= Math.max(bloc.hauteur, b.hauteur) &&
      Math.min(b.x1, bloc.x1) > Math.max(b.x0, bloc.x0) &&
      bloc.hauteur >= b.hauteur * (1 - tolerance) &&
      b.hauteur >= bloc.hauteur * (plusPetite ? PART_D_UNE_SUITE : 1 - tolerance),
  );
  if (suites.length === 0) return null;
  return suites.reduce((a, b) => (b.y0 < a.y0 ? b : a));
}

/** Le bloc suivi de sa ligne de continuation, quand le titre passe sur deux lignes. */
function surDeuxLignes(bloc: Bloc, suite: Bloc): Bloc {
  return {
    ...bloc,
    mots: [...bloc.mots, ...suite.mots],
    deuxPoints: [...bloc.deuxPoints, ...suite.deuxPoints],
    hauteur: Math.max(bloc.hauteur, suite.hauteur),
  };
}

/** Les mots qu'un titre partage avec un titre connu pour en être un : « Procès-verbal … ». */
const MOTS_D_UN_DEBUT_DE_TITRE = 2;

/** Le bloc commence-t-il comme un titre connu, sans le nommer jusqu'au bout ? */
function commenceUnTitre(bloc: Bloc, formes: readonly { mots: readonly string[] }[]): boolean {
  return (
    !bloc.deuxPoints.slice(0, MOTS_D_UN_DEBUT_DE_TITRE).includes(true) &&
    formes.some(
      (f) =>
        f.mots.length > MOTS_D_UN_DEBUT_DE_TITRE &&
        f.mots.slice(0, MOTS_D_UN_DEBUT_DE_TITRE).every((m, i) => bloc.mots[i] === m),
    )
  );
}

/** La grille que le titre de la pièce désigne ; nulle si aucun titre, ou si deux grilles. */
export function grilleDuTitre(
  plan: readonly PageToken[],
  titres: readonly TitreDeGrille[],
  regles: ReglesDuTitre | null = null,
): string | null {
  const formes = titres
    .map((t) => ({ grille: t.grille, mots: mots(t.forme) }))
    .filter((f) => f.mots.length > 0);
  const candidats: { grille: string; hauteur: number }[] = [];
  /** La hauteur du plus grand titre qu'aucune forme ne lit jusqu'au bout. */
  let nonLu = 0;
  const blocs = blocsDeLaPage(plan, regles?.ecart ?? Number.POSITIVE_INFINITY);
  for (const seul of blocs) {
    if (!regles) {
      // la règle stricte d'origine : mot pour mot, sur une seule ligne
      for (const f of formes)
        if (f.mots.every((m, i) => seul.mots[i] === m))
          candidats.push({ grille: f.grille, hauteur: seul.hauteur });
      continue;
    }
    // Le titre peut passer à la ligne : une forme lue sur le bloc ET sa suite ne compte que si
    // elle déborde sur la suite, et la plus longue l'emporte comme sur une seule ligne.
    const surLaLigneSeule = formes.some((f) => formeEnTete(seul, f.mots));
    const suite = suiteALaLigne(seul, blocs, regles.tolerance, !surLaLigneSeule);
    const joint = suite ? surDeuxLignes(seul, suite) : null;
    const lire = (b: Bloc, debordant: boolean) =>
      formes.flatMap((f) => {
        const l = formeEnTete(b, f.mots);
        return l && (!debordant || l.mot >= seul.mots.length) ? [{ grille: f.grille, ...l }] : [];
      });
    const surLaLigne = lire(seul, false);
    const debordantes = joint ? lire(joint, true) : [];
    const bloc =
      debordantes.length > 0 &&
      Math.max(...debordantes.map((l) => l.lettres)) >
        Math.max(0, ...surLaLigne.map((l) => l.lettres))
        ? joint!
        : seul;
    const lues = bloc === seul ? surLaLigne : debordantes;
    if (lues.length === 0) {
      if (commenceUnTitre(seul, formes)) nonLu = Math.max(nonLu, seul.hauteur);
      continue;
    }
    const longueur = Math.max(...lues.map((l) => l.lettres));
    const plusLongues = lues.filter((l) => l.lettres === longueur);
    // une étiquette du corps : la forme est suivie d'un deux-points
    if (plusLongues.some((l) => bloc.deuxPoints[l.mot])) continue;
    for (const l of plusLongues) candidats.push({ grille: l.grille, hauteur: bloc.hauteur });
    // Un titre qui nomme deux types (« Bon de livraison / Facture ») : la forme qui suit concourt
    // aussi ; deux grilles, rien n'est désigné.
    const reste: Bloc = {
      ...bloc,
      mots: bloc.mots.slice(plusLongues[0]!.mot + 1),
      deuxPoints: bloc.deuxPoints.slice(plusLongues[0]!.mot + 1),
    };
    for (const f of formes)
      if (formeEnTete(reste, f.mots)) candidats.push({ grille: f.grille, hauteur: bloc.hauteur });
  }
  if (candidats.length === 0) return null;
  const plusHaut = Math.max(...candidats.map((c) => c.hauteur));
  if (regles && plusHaut < nonLu * (1 - regles.tolerance)) return null;
  const retenus = regles
    ? candidats.filter((c) => c.hauteur >= plusHaut * (1 - regles.tolerance))
    : candidats;
  const designees = new Set(retenus.map((c) => c.grille));
  return designees.size === 1 ? [...designees][0]! : null;
}

/** Ce que la pièce dit de son type, et ce que le référentiel sait des grilles. */
export interface ReperesDuType {
  readonly titresDeGrille?: readonly TitreDeGrille[];
  readonly reglesDuTitre?: ReglesDuTitre;
  /** Les grilles en vigueur et le type de document de chacune (`ref.grilles.document_type`). */
  readonly grillesDesTypes?: readonly { readonly grille: string; readonly type: string }[];
}

/**
 * La grille par laquelle la pièce se lit, ou `null` : AUCUNE n'est désignée (pilote du
 * 8 décembre 2026 : un titre non reconnu ne retombe plus en silence sur la grille facture).
 *
 * 1. Le titre imprimé désigne sa grille (`grilleDuTitre`), la facture comprise.
 * 2. Sinon, le type que la personne a DÉCLARÉ : une déclaration de facture garde la grille de la
 *    facture (`grilleDeFacture`, parmi celles du type) ; un type que lit une seule grille la
 *    désigne. Un type que plusieurs grilles lisent (« document de gouvernance », « contrat ») ne
 *    désigne rien : le moteur ne choisit pas entre elles.
 * 3. Sinon, `null` : à l'appelant de dire honnêtement que le type n'est pas reconnu.
 */
export function grilleDeLaPiece(
  plan: readonly PageToken[],
  reperes: ReperesDuType,
  typeDeclare: string | null,
  grilleDeFacture: string,
): string | null {
  const titre = grilleDuTitre(plan, reperes.titresDeGrille ?? [], reperes.reglesDuTitre ?? null);
  if (titre !== null || typeDeclare === null) return titre;
  const duType = (reperes.grillesDesTypes ?? [])
    .filter((g) => g.type === typeDeclare)
    .map((g) => g.grille);
  if (duType.includes(grilleDeFacture)) return grilleDeFacture;
  return duType.length === 1 ? duType[0]! : null;
}
