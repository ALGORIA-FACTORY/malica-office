/**
 * La RÉFÉRENCE du dû sous la RÈGLE SIMPLE de facturation (décision du 28 novembre 2026) :
 * ce qu'une licence doit, période par période, calculé SANS le code qu'on éprouve.
 *
 * ============================================================ POURQUOI ELLE EST À PART
 *
 * Un test qui recalcule le dû avec les fonctions SQL de facturation (`echeance_de`, `devis_de_periode`,
 * `valeur_non_utilisee`, `fiscalite_en_vigueur`) juge le moteur par lui-même : si le moteur se
 * trompe, le test se trompe pareil. Ce fichier ne lit AUCUNE fonction de facturation. Il ne lit
 * que de la donnée : la grille des prix (par offre et par jour), les mois offerts de l'annuel, le
 * taux de TVA et le timbre en vigueur un jour, le délai de fermeture d'un dossier impayé,
 * passés par l'appelant. Tout le reste est du calcul pur, éprouvé à part (`reference.test.ts`,
 * sans base, avec un tableau d'exemples chiffrés à la main) puis comparé à `echeance_de` dans la
 * base (le test des invariants).
 *
 * ============================================================ LA RÈGLE
 *
 *  1. Un paiement d'avance = UNE période payée = UNE facture, UN timbre.
 *  2. La montée fait repartir la période : elle commence le jour du devis, d'ancre ce jour, et dure
 *     un mois (28 à 31 jours). La facture porte le cycle complet de la nouvelle offre moins la
 *     valeur non utilisée de l'ancienne :
 *
 *        VNU = floor((2·P·r + n) / (2·n))      P = prix BRUT du cycle remplacé (jamais le net
 *                                              encaissé), n = jours de ce cycle, r = jours restants
 *                                              (le jour de la montée compte comme non utilisé)
 *
 *     un seul arrondi, demi supérieur, sur la déduction. La TVA se calcule une fois, sur le HT net.
 *  3. La descente prend effet à la fin de la période effective ; ni facture ni crédit.
 *  4. La résiliation prend effet à la fin de la période effective ; aucun remboursement. Une
 *     montée est refusée tant qu'une résiliation est programmée.
 *  5. Le taux de TVA, le timbre et le prix sont ceux du JOUR OÙ LA PÉRIODE COMMENCE (jamais celui du
 *     paiement) : une période à cheval sur le 1er janvier garde un seul taux.
 *  6. La comptabilité ne prend en charge qu'à un renouvellement : jamais de franchise, jamais de
 *     plancher. Son effet est posé à la frontière de la période du titulaire.
 *  7. Un renouvellement payé dans le délai de fermeture garde son ancre ; payé après, c'est une
 *     réactivation : période neuve, ancre neuve, aucun jour fermé n'est dû.
 *  8. L'annuel : 12 mois depuis la souscription, payé en une fois (12 − mois offerts) × prix, au
 *     taux du jour de souscription ; une montée sur l'annuel relance 12 mois.
 *  9. Une société ARCHIVÉE ne compte ni dans le prix ni dans les places (décision du CEO, SOC-05) :
 *     elle sort du prix à la PROCHAINE période, jamais d'une période déjà facturée (aucun avoir,
 *     aucune facture, aucune montée : une baisse ne relance rien). La période facturée garde son
 *     compte : une société qui arrive dans la capacité déjà payée ne relance rien non plus. Une
 *     société rétablie recompte comme une société qui arrive.
 *
 * DÉCISIONS DU CEO que la référence applique (29 novembre 2026) : D2, un paiement tardif après la
 * fermeture ou une réactivation ouvre une période d'ancre neuve, les jours de fermeture sont
 * gratuits et déclarés ; D4, tout changement de part de la comptabilité (arrivée, hausse, baisse,
 * départ) prend effet à la frontière de période, jamais au jour du geste ; D5, passer en annuel en
 * cours de période est une montée (la période repart ce jour-là pour 12 mois, déduction exacte).
 * HYPOTHÈSE de la spécification, pas encore décidée : D3, l'octroi d'une place payante se traite
 * comme une montée.
 */

export type Jour = string;

const MS_PAR_JOUR = 86_400_000;

export function ajouterJours(jour: Jour, n: number): Jour {
  return new Date(Date.parse(`${jour}T00:00:00Z`) + n * MS_PAR_JOUR).toISOString().slice(0, 10);
}

/** Le nombre de jours de [du, au[. */
export function joursEntre(du: Jour, au: Jour): number {
  return Math.round((Date.parse(`${au}T00:00:00Z`) - Date.parse(`${du}T00:00:00Z`)) / MS_PAR_JOUR);
}

/** Les jours de [du, au[. */
export function jours(du: Jour, au: Jour): Jour[] {
  const sortie: Jour[] = [];
  for (let j = du; j < au; j = ajouterJours(j, 1)) sortie.push(j);
  return sortie;
}

function estBissextile(annee: number): boolean {
  return (annee % 4 === 0 && annee % 100 !== 0) || annee % 400 === 0;
}

function joursDuMois(annee: number, mois: number): number {
  return [31, estBissextile(annee) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mois - 1]!;
}

function decouper(jour: Jour): [number, number, number] {
  const [a, m, j] = jour.split("-").map(Number) as [number, number, number];
  return [a, m, j];
}

function formater(a: number, m: number, j: number): Jour {
  return `${String(a).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(j).padStart(2, "0")}`;
}

/** `ancre` + `k` mois : le jour de l'ancre, ramené au dernier jour d'un mois plus court. */
export function ajouterMois(ancre: Jour, k: number): Jour {
  const [a, m, j] = decouper(ancre);
  const rang = a * 12 + (m - 1) + k;
  const annee = Math.floor(rang / 12);
  const mois = (((rang % 12) + 12) % 12) + 1;
  return formater(annee, mois, Math.min(j, joursDuMois(annee, mois)));
}

/** Le rang k de l'échéance anniversaire qui contient `jour` : [ancre + k mois, ancre + k+1 mois). */
function rangDeLEcheance(ancre: Jour, jour: Jour): number {
  const [aa, am] = decouper(ancre);
  const [ja, jm] = decouper(jour);
  let k = (ja - aa) * 12 + (jm - am);
  while (ajouterMois(ancre, k) > jour) k -= 1;
  while (ajouterMois(ancre, k + 1) <= jour) k += 1;
  return k;
}

/** L'échéance anniversaire qui contient `jour`, pour une suite commencée le `ancre`. */
export function echeanceDe(ancre: Jour, jour: Jour): { debut: Jour; fin: Jour } {
  const k = rangDeLEcheance(ancre, jour);
  return { debut: ajouterMois(ancre, k), fin: ajouterMois(ancre, k + 1) };
}

/** Le nombre de jours de l'échéance anniversaire qui contient `jour`. */
export function longueurDeLEcheance(ancre: Jour, jour: Jour): number {
  const e = echeanceDe(ancre, jour);
  return joursEntre(e.debut, e.fin);
}

/** Le nombre de jours du mois civil de `jour` (l'échéance de la comptabilité). */
export function longueurDuMois(jour: Jour): number {
  const [a, m] = decouper(jour);
  return joursDuMois(a, m);
}

/**
 * La prochaine date qui porte le jour et le mois demandés, à partir de `apres` (inclus), dans
 * une année bissextile ou non. Sert à choisir des ancres dont la première échéance a 28, 29, 30
 * ou 31 jours, sans dépendre de la date à laquelle on lance l'épreuve.
 */
export function prochaineAncre(
  spec: { mois: number; jour: number; bissextile: boolean },
  apres: Jour,
): Jour {
  const [a0] = decouper(apres);
  for (let annee = a0; annee < a0 + 12; annee++) {
    if (estBissextile(annee) !== spec.bissextile) continue;
    if (spec.jour > joursDuMois(annee, spec.mois)) continue;
    const candidate = formater(annee, spec.mois, spec.jour);
    if (candidate >= apres) return candidate;
  }
  throw new Error(
    `aucune ancre ${spec.jour}/${spec.mois} (bissextile: ${spec.bissextile}) après ${apres}`,
  );
}

// ------------------------------------------------------------------------------------ la règle

/**
 * La valeur non utilisée d'une période : `floor((2·P·r + n) / (2·n))`, le prix brut du cycle
 * `prixDuCycle` (P, en unités entières) prorata `joursRestants` (r) sur `joursDuCycle` (n), arrondi
 * au demi supérieur, UNE seule fois. Entiers exacts (BigInt) : aucune erreur de virgule flottante.
 */
export function valeurNonUtilisee(
  prixDuCycle: number,
  joursRestants: number,
  joursDuCycle: number,
): number {
  const [p, r, n] = [BigInt(prixDuCycle), BigInt(joursRestants), BigInt(joursDuCycle)];
  return Number((2n * p * r + n) / (2n * n));
}

/** TVA d'une facture : le taux, appliqué à la somme HT, arrondi à l'unité demi supérieure. */
export function tvaDe(htMillimes: number, tauxEnMillionnieme: number): number {
  return Number((BigInt(htMillimes) * BigInt(tauxEnMillionnieme) + 500_000n) / 1_000_000n);
}

/** Ce que la référence lit en base, jamais en dur : la grille, la fiscalité, les réglages. */
export interface Regles {
  /** Le prix mensuel HT d'une offre à la grille d'un jour (millimes). */
  prix: (offre: string, jour: Jour) => number;
  /** Les places incluses d'une offre à la grille d'un jour (le dirigeant compte). */
  siegesInclus: (offre: string, jour: Jour) => number;
  /** Le prix mensuel d'une place payante à la grille d'un jour (millimes). */
  prixSiege: (offre: string, jour: Jour) => number;
  /** Les sociétés incluses d'une offre (DÉCISION PROPOSÉE AU CEO, D3) : absent, aucune société payante. */
  organisationsIncluses?: (offre: string, jour: Jour) => number;
  /** Le prix mensuel d'une société payante à la grille d'un jour (millimes). */
  prixOrganisation?: (offre: string, jour: Jour) => number;
  /** Les mois offerts de l'engagement annuel. */
  moisOfferts: number;
  /** Le taux de TVA (millionièmes : 0,19 → 190 000) et le timbre (millimes) en vigueur un jour. */
  fiscalite: (jour: Jour) => { taux: number; timbre: number };
  /** Le délai de fermeture d'un dossier impayé (jours après l'échéance). */
  delaiDeFermeture: number;
}

/** Un geste du script d'un scénario : ce que le client demande, ce que le robot fait, jour par jour. */
export type Etape =
  | { jour: Jour; quoi: "passage"; payer?: boolean }
  | { jour: Jour; quoi: "monter"; offre: string }
  | { jour: Jour; quoi: "descendre"; offre: string }
  | { jour: Jour; quoi: "annuler_la_descente" }
  | { jour: Jour; quoi: "resilier" }
  | { jour: Jour; quoi: "annuler_la_resiliation" }
  | { jour: Jour; quoi: "reactiver" }
  | { jour: Jour; quoi: "annuel" }
  | { jour: Jour; quoi: "place" }
  | { jour: Jour; quoi: "place_retiree" }
  | { jour: Jour; quoi: "societe" }
  | { jour: Jour; quoi: "societe_archivee" }
  | { jour: Jour; quoi: "societe_retablie" }
  | { jour: Jour; quoi: "perimetre_coupe"; perimetre: "pme" | "cabinets" }
  | { jour: Jour; quoi: "transmettre" }
  | { jour: Jour; quoi: "releve_repaye" }
  | { jour: Jour; quoi: "paiement_en_double" }
  | { jour: Jour; quoi: "solde_rembourse" }
  | { jour: Jour; quoi: "cabinet_arrive"; offre: string }
  | { jour: Jour; quoi: "cabinet_en_place"; offre: string }
  | { jour: Jour; quoi: "cabinet_change"; offre: string }
  | { jour: Jour; quoi: "cabinet_part" }
  | { jour: Jour; quoi: "suspendre" }
  | { jour: Jour; quoi: "reprendre" };

export interface Scenario {
  /** Le jour où la licence naît : sa première échéance est due ce jour-là. */
  ancre: Jour;
  offre: string;
  etapes: Etape[];
  /**
   * La licence est en essai jusqu'à ce jour (exclu) : aucune période avant, et la première période
   * naît ce jour-là si rien ne l'a convertie. Absent : pas d'essai.
   */
  essaiJusqua?: Jour;
  /**
   * T14 : le fuseau que lit la SESSION de chaque geste du client (montée, descente, résiliation,
   * place, société, comptabilité, paiement). Le jour de la plateforme reste celui de son fuseau : la
   * référence ne lit pas ce champ, c'est la base qui doit dater tout geste au jour de la plateforme.
   */
  fuseauDeSession?: string;
  /**
   * La grille ne chiffre pas le jour de naissance (naissance avant la grille publiée) : R8, la
   * licence est DÉCLARÉE sans tarif, sa période de naissance n'est ni chiffrée ni facturée. Les
   * périodes ouvertes plus tard (montée, réactivation) se chiffrent à leur propre jour.
   */
  sansTarifALaNaissance?: boolean;
  /**
   * Le rattrapage du robot des comptabilités (`plateforme.reglages_facturation_auto.rattrapage_mois`, 1 dans le
   * décor) : au premier passage qui établit un relevé de la comptabilité, le robot ne remonte que de
   * `rattrapage_mois` mois clos ; rien n'est facturé d'office sur les mois d'avant son premier relevé (P4, T15).
   */
  rattrapage?: number;
}

type Cause =
  "naissance" | "renouvellement" | "montee" | "reactivation" | "annuel" | "reprise_titulaire";

/** Une période payée attendue : une facture, un paiement, un timbre. */
interface PeriodeAttendue {
  cause: Cause;
  /** Le jour du devis, première étape qui l'a fait naître. */
  indexEtape: number;
  du: Jour;
  /** Exclu. */
  au: Jour;
  ancre: Jour;
  offre: string;
  annuelle: boolean;
  /** Le prix BRUT du cycle : la part du titulaire, jamais le net encaissé. */
  prixCycle: number;
  /** Le rang (dans `periodes`) de la période remplacée, ou -1. */
  remplace: number;
  deduction: number;
  joursRestants: number | null;
  joursDuCycle: number | null;
  ht: number;
  taux: number;
  tva: number;
  timbre: number;
  ttc: number;
}

interface Refus {
  indexEtape: number;
  motif: string;
}

/** Une ligne de relevé de la comptabilité : un morceau de mois civil, au prorata des jours. */
interface LigneDeReleveAttendue {
  du: Jour;
  au: Jour;
  ht: number;
}

export interface Attendu {
  periodes: PeriodeAttendue[];
  /** La fin effective de chaque période : la fin payée, ou le début de celle qui la remplace. */
  finsEffectives: Jour[];
  refus: Refus[];
  descentes: Array<{
    offre: string;
    demandeeLe: Jour;
    effet: Jour;
    /** « programmee » tant que rien n'a bougé, « annulee » par une montée, « appliquee » au renouvellement. */
    statut: "programmee" | "annulee" | "appliquee" | "refusee";
  }>;
  resiliations: Array<{ demandeeLe: Jour; effet: Jour }>;
  releves: LigneDeReleveAttendue[];
  /** Le jour où la comptabilité prend effet (null : jamais, ou pas encore). */
  effetsDeLaComptabilite: Jour[];
  /**
   * Le solde créditeur du titulaire (DÉCISION DU CEO du 25/11, « à la manière d'Anthropic ») : un
   * second paiement ne crée aucune facture ; son montant est REÇU, puis IMPUTÉ à la période suivante
   * (qui naît réglée, avec sa facture à ce moment-là) ou RENDU par la tour. Rien ne se perd :
   * recu = impute + rendu + restant, au millime. Montants TTC.
   */
  solde: { recu: number; impute: number; rendu: number; restant: number };
}

interface Interne {
  du: Jour;
  au: Jour;
  fin: Jour;
  offre: string;
  prixCycle: number;
  virtuelle: boolean;
  annuelle: boolean;
  rang: number;
  supplementPayant: number;
  supplementSocietes: number;
}

interface Cabinet {
  offre: string;
  effet: Jour | null;
  fin: Jour | null;
  departEnAttente: boolean;
}

const DENOMINATEUR_DU_MOIS = 377_580n;

/** Le premier du mois qui contient `jour`, et celui du mois suivant. */
function moisCivil(jour: Jour): { debut: Jour; fin: Jour } {
  const [a, m] = decouper(jour);
  return { debut: formater(a, m, 1), fin: ajouterMois(formater(a, m, 1), 1) };
}

/**
 * Joue le script d'un scénario selon la règle simple et rend ce que la base DOIT avoir produit :
 * les périodes payées (une facture chacune), les refus, les descentes et résiliations
 * programmées, les lignes de relevé de la comptabilité. `etapes` est dans l'ordre d'exécution.
 */
export function simuler(s: Scenario, r: Regles): Attendu {
  const periodes: PeriodeAttendue[] = [];
  const internes: Interne[] = [];
  const refus: Refus[] = [];
  const descentes: Attendu["descentes"] = [];
  const resiliations: Attendu["resiliations"] = [];
  const effetsDeLaComptabilite: Jour[] = [];
  const cabinets: Cabinet[] = [];

  let courante: Interne | null = null;
  let frontiere: Jour = s.essaiJusqua ?? s.ancre;
  let ancre = s.essaiJusqua ?? s.ancre;
  let offre = s.offre;
  let societes = 1;
  /** Les sociétés en plus archivées, que le script peut rétablir (une archivée ne compte plus). */
  let archivees = 0;
  let membres = 0; // le titulaire n occupe aucune place (places_v l exclut)
  // DÉCISION PROPOSÉE AU CEO (C36, T17bis) : un périmètre coupé fige la facturation sans rien
  // facturer ; une montée sur un périmètre coupé est refusée par un refus nommé.
  let pmeCoupee = false;
  let cabinetsCoupes = null as Jour | null;
  let descente: { offre: string; rang: number } | null = null;
  let resiliation: { effet: Jour } | null = null;
  let fermee = false;
  let suspendue = false;
  let dernierPassage: Jour = s.ancre;
  /** Chaque passage du robot, payé ou non : le premier qui clôt un mois fixe la fenêtre de rattrapage. */
  const passagesDuRobot: Array<{ jour: Jour; du: Interne | null }> = [];
  // Le solde créditeur : reçu, imputé aux périodes suivantes, rendu par la tour (décision du 25/11).
  const solde = { recu: 0, impute: 0, rendu: 0, restant: 0 };

  const cabinetActif = (): Cabinet | null => cabinets[cabinets.length - 1] ?? null;
  /** La comptabilité qui paie `jour` : la dernière dont l'effet est posé et la fin n'est pas venue. */
  const cabinetDuJour = (jour: Jour): Cabinet | null =>
    [...cabinets]
      .reverse()
      .find((x) => x.effet !== null && x.effet <= jour && (x.fin === null || jour < x.fin)) ?? null;
  const payantes = (o: string, jour: Jour): number =>
    Math.max(0, membres - r.siegesInclus(o, jour));
  const societesPayantes = (o: string, jour: Jour): number =>
    r.organisationsIncluses ? Math.max(0, societes - r.organisationsIncluses(o, jour)) : 0;
  const total = (o: string, jour: Jour): number =>
    r.prix(o, jour) +
    payantes(o, jour) * r.prixSiege(o, jour) +
    societesPayantes(o, jour) * (r.prixOrganisation?.(o, jour) ?? 0);
  const partDeLaComptabilite = (jour: Jour, tot: number): number => {
    const c = cabinetDuJour(jour);
    return c ? Math.min(r.prix(c.offre, jour), tot) : 0;
  };

  /** Ouvre une période : un devis chiffré à `du`, une facture si le titulaire doit quelque chose. */
  const ouvrir = (
    cause: Cause,
    indexEtape: number,
    du: Jour,
    nouvelleAncre: Jour,
    au: Jour,
    o: string,
    annuelle: boolean,
    remplacee: Interne | null,
    reporterLaValeur = true,
  ): Interne => {
    const tot = total(o, du);
    const prixCycle = annuelle
      ? r.prix(o, du) * (12 - r.moisOfferts)
      : tot - partDeLaComptabilite(du, tot);
    const virtuelle = !annuelle && prixCycle <= 0;
    const rang = virtuelle ? -1 : periodes.length;
    let deduction = 0;
    let joursRestants: number | null = null;
    let joursDuCycle: number | null = null;
    if (remplacee && !remplacee.virtuelle && reporterLaValeur) {
      joursRestants = joursEntre(du, remplacee.au);
      joursDuCycle = joursEntre(remplacee.du, remplacee.au);
      deduction = valeurNonUtilisee(remplacee.prixCycle, joursRestants, joursDuCycle);
    }
    if (remplacee) remplacee.fin = du;
    const interne: Interne = {
      du,
      au,
      fin: au,
      offre: o,
      prixCycle: virtuelle ? 0 : prixCycle,
      virtuelle,
      annuelle,
      rang,
      supplementPayant: payantes(o, du),
      supplementSocietes: societesPayantes(o, du),
    };
    internes.push(interne);
    if (!virtuelle) {
      const ht = prixCycle - deduction;
      if (ht < 0) throw new Error(`scénario incohérent : un HT négatif (${ht}) le ${du}`);
      const f = r.fiscalite(du);
      const tva = tvaDe(ht, f.taux);
      // La période suivante naît réglée par le solde créditeur, dans la limite de son TTC.
      const imputation = Math.min(solde.restant, ht + tva + f.timbre);
      solde.restant -= imputation;
      solde.impute += imputation;
      periodes.push({
        cause,
        indexEtape,
        du,
        au,
        ancre: nouvelleAncre,
        offre: o,
        annuelle,
        prixCycle,
        remplace: remplacee && !remplacee.virtuelle ? remplacee.rang : -1,
        deduction,
        joursRestants,
        joursDuCycle,
        ht,
        taux: f.taux,
        tva,
        timbre: f.timbre,
        ttc: ht + tva + f.timbre,
      });
    }
    ancre = nouvelleAncre;
    offre = o;
    courante = interne;
    frontiere = au;
    return interne;
  };

  /**
   * R3 : une descente programmée prend effet à la frontière, sans facture ni crédit. Décision
   * proposée au CEO (C21) : elle n'est refusée que si l'usage du jour dépasse les limites de
   * l'offre visée. Décision du CEO du 29/11 (R3, R4, D2) : si la résiliation a fermé la licence
   * entre-temps, la descente reste valable ; la réactivation est un renouvellement d'ancre neuve
   * et la période neuve naît à l'offre basse, sans facture de descente et sans crédit.
   */
  const appliquerLaDescente = (jour: Jour): void => {
    if (!descente) return;
    if (membres > r.siegesInclus(descente.offre, jour)) {
      descentes[descente.rang]!.statut = "refusee";
    } else {
      offre = descente.offre;
      descentes[descente.rang]!.statut = "appliquee";
    }
    descente = null;
  };

  /** Le robot a posé le dû de chaque frontière échue ; le titulaire le paie le jour du passage. */
  const renouveler = (jour: Jour, indexEtape: number): void => {
    // R8 : une naissance que la grille ne chiffre pas n'ouvre aucune période (déclarée, jamais tue).
    if (s.sansTarifALaNaissance && !courante && internes.length === 0) return;
    for (let garde = 0; garde < 8; garde++) {
      if (courante && courante.au > jour) return;
      const f: Jour = courante ? courante.au : frontiere;
      if (f > jour) return;
      if (fermee || suspendue) return;
      if (courante && resiliation && resiliation.effet <= f) {
        fermee = true;
        resiliation = null;
        courante = null;
        frontiere = f;
        return;
      }
      // Décision D4 du CEO : tout changement de part du comptable (arrivée, hausse, baisse, départ)
      // prend effet à la frontière de la période, jamais au jour du geste.
      const arrivees: Cabinet[] = [];
      for (const c of cabinets) {
        if (c.effet === null) {
          c.effet = f;
          effetsDeLaComptabilite.push(f);
          arrivees.push(c);
        }
        if (c.departEnAttente) {
          c.fin = f;
          c.departEnAttente = false;
        }
      }
      appliquerLaDescente(f);
      // L'offre que la comptabilité paie s'ouvre avec sa prise en charge, si elle dépasse celle du client.
      for (const c of arrivees)
        if (r.prix(c.offre, f) > r.prix(offre, f)) {
          offre = c.offre;
          descente = null;
        }
      const cause: Cause =
        periodes.length === 0 && !internes.length ? "naissance" : "renouvellement";
      if (jour > ajouterJours(f, r.delaiDeFermeture)) {
        // Payé après la fermeture du dossier : une réactivation, ancre neuve.
        ouvrir("reactivation", indexEtape, jour, jour, ajouterMois(jour, 1), offre, false, null);
      } else {
        ouvrir(cause, indexEtape, f, ancre, echeanceDe(ancre, f).fin, offre, false, null);
      }
    }
  };

  /**
   * Une société de plus (arrivée ou rétablie) compte. DÉCISION PROPOSÉE AU CEO (C24, D3) : une société
   * payante relance la période comme une montée. Elle se juge contre le compte de la période en
   * cours, celui qu'elle a figé à son ouverture : une société qui entre dans la capacité déjà payée
   * (la place d'une société archivée) ne relance rien.
   */
  const uneSocieteDePlus = (jour: Jour, indexEtape: number): void => {
    societes += 1;
    if (courante && courante.du <= jour && jour < courante.au && !resiliation) {
      if (societesPayantes(courante.offre, jour) > courante.supplementSocietes) {
        ouvrir(
          "montee",
          indexEtape,
          jour,
          jour,
          ajouterMois(jour, 1),
          courante.offre,
          false,
          courante,
        );
      }
    }
  };

  s.etapes.forEach((e, i) => {
    switch (e.quoi) {
      case "passage": {
        // Un passage sans paiement n'établit aucun relevé payé : la comptabilité paie plus tard.
        if (e.payer !== false) {
          dernierPassage = e.jour > dernierPassage ? e.jour : dernierPassage;
          if (!pmeCoupee) renouveler(e.jour, i);
        }
        // Le dû que ce passage a posé sans qu'il soit payé : l'offre de l'instant, figée dans le relevé que ce
        // passage établit (R7 : un relevé établi ne change plus, une descente du même jour ne le réécrit pas).
        let du: Interne | null = null;
        if (e.payer === false && !fermee && !suspendue && !pmeCoupee) {
          const f: Jour = courante ? courante.au : frontiere;
          if (f <= e.jour)
            du = {
              du: f,
              au: echeanceDe(ancre, f).fin,
              fin: echeanceDe(ancre, f).fin,
              offre,
              prixCycle: 0,
              virtuelle: true,
              annuelle: false,
              rang: -1,
              supplementPayant: payantes(offre, f),
              supplementSocietes: societesPayantes(offre, f),
            };
        }
        passagesDuRobot.push({ jour: e.jour, du });
        break;
      }
      case "perimetre_coupe":
        if (e.perimetre === "pme") pmeCoupee = true;
        else cabinetsCoupes = e.jour;
        break;
      case "transmettre": {
        // DÉCISION PROPOSÉE AU CEO (C33) : le nouveau titulaire paie une période neuve dès le jour
        // de la reprise ; rien n'est reporté de l'ancien titulaire (aucune déduction).
        if (courante && courante.du <= e.jour && e.jour < courante.au && !resiliation) {
          ouvrir(
            "reprise_titulaire",
            i,
            e.jour,
            e.jour,
            ajouterMois(e.jour, 1),
            courante.offre,
            false,
            courante,
            false,
          );
        }
        break;
      }
      case "paiement_en_double": {
        // Règle 1 : aucune facture de plus. Le second paiement du dernier paiement de période est
        // REÇU : son montant devient un solde créditeur du titulaire.
        const derniere = periodes[periodes.length - 1];
        if (derniere) {
          solde.recu += derniere.ttc;
          solde.restant += derniere.ttc;
        }
        break;
      }
      case "solde_rembourse":
        // La tour rend ce qui reste du solde : seul remboursement admis, jamais automatique. Sans
        // solde, rien à rendre : refus nommé (R8, jamais de silence).
        if (solde.restant === 0) refus.push({ indexEtape: i, motif: "solde_aucun" });
        solde.rendu += solde.restant;
        solde.restant = 0;
        break;
      case "releve_repaye":
        // Un relevé payé deux fois : le second paiement est refusé, aucune écriture de plus.
        break;
      case "monter": {
        if (pmeCoupee) {
          refus.push({ indexEtape: i, motif: "perimetre_coupe" });
          break;
        }
        if (resiliation) {
          refus.push({ indexEtape: i, motif: "resiliation_programmee" });
          break;
        }
        const couvre = courante && courante.du <= e.jour && e.jour < courante.au ? courante : null;
        if (descente) descentes[descente.rang]!.statut = "annulee";
        descente = null;
        // Une montée sur l'annuel relance les 12 mois.
        const duree = couvre?.annuelle ? 12 : 1;
        ouvrir(
          "montee",
          i,
          e.jour,
          e.jour,
          ajouterMois(e.jour, duree),
          e.offre,
          !!couvre?.annuelle,
          couvre,
        );
        break;
      }
      case "descendre": {
        // Décision proposée au CEO (C21) : refusée à la demande si l'usage dépasse l'offre visée.
        if (membres > r.siegesInclus(e.offre, e.jour)) {
          refus.push({ indexEtape: i, motif: "descente_hors_limites" });
          break;
        }
        // DÉCISION PROPOSÉE AU CEO (C22, T21) : sans période payée en cours (essai, retard), la
        // descente vaut tout de suite pour la prochaine période, sans facture ni crédit.
        if (!(courante && courante.du <= e.jour && e.jour < courante.au)) {
          offre = e.offre;
          descentes.push({
            offre: e.offre,
            demandeeLe: e.jour,
            effet: e.jour,
            statut: "appliquee",
          });
          break;
        }
        descentes.push({
          offre: e.offre,
          demandeeLe: e.jour,
          effet: courante.au,
          statut: "programmee",
        });
        descente = { offre: e.offre, rang: descentes.length - 1 };
        break;
      }
      case "annuler_la_descente":
        if (descente) descentes[descente.rang]!.statut = "annulee";
        descente = null;
        break;
      case "resilier": {
        if (courante && courante.au > e.jour) {
          resiliation = { effet: courante.au };
          resiliations.push({ demandeeLe: e.jour, effet: courante.au });
        } else {
          fermee = true;
          courante = null;
          resiliations.push({ demandeeLe: e.jour, effet: e.jour });
        }
        break;
      }
      case "annuler_la_resiliation":
        resiliation = null;
        break;
      case "reactiver": {
        if (fermee) {
          fermee = false;
          appliquerLaDescente(e.jour);
          ouvrir("reactivation", i, e.jour, e.jour, ajouterMois(e.jour, 1), offre, false, null);
        }
        break;
      }
      case "annuel": {
        // Décision D5 du CEO : l'annuel souscrit au milieu d'une période est une montée : la période
        // repart ce jour-là pour 12 mois, avec la déduction exacte de la valeur non utilisée.
        const couvre = courante && courante.du <= e.jour && e.jour < courante.au ? courante : null;
        ouvrir("annuel", i, e.jour, e.jour, ajouterMois(e.jour, 12), offre, true, couvre);
        break;
      }
      case "place": {
        const avant = courante ? payantes(courante.offre, e.jour) : 0;
        membres += 1;
        // Une place payante relance la période comme une montée (une seule règle pour la capacité).
        if (courante && courante.du <= e.jour && e.jour < courante.au) {
          if (payantes(courante.offre, e.jour) > avant && !resiliation) {
            ouvrir(
              "montee",
              i,
              e.jour,
              e.jour,
              ajouterMois(e.jour, 1),
              courante.offre,
              false,
              courante,
            );
          }
        }
        break;
      }
      case "societe":
        uneSocieteDePlus(e.jour, i);
        break;
      case "societe_archivee": {
        // SOC-05 : la société sort du compte, rien d'autre ne bouge : ni facture, ni avoir, ni période.
        if (societes <= 1)
          throw new Error(`scénario incohérent : aucune société en plus à archiver le ${e.jour}`);
        societes -= 1;
        archivees += 1;
        break;
      }
      case "societe_retablie": {
        if (archivees === 0)
          throw new Error(`scénario incohérent : aucune société archivée à rétablir le ${e.jour}`);
        archivees -= 1;
        uneSocieteDePlus(e.jour, i);
        break;
      }
      case "place_retiree":
        // Une place qui part ne rend rien : aucun avoir, aucune facture, la période suivante se
        // chiffre à l'état du jour (règle 4 : aucun remboursement).
        membres = Math.max(0, membres - 1);
        break;
      case "cabinet_arrive": {
        // DÉCISION PROPOSÉE AU CEO (C54, D10) : pendant l'essai, l'effet est posé à la fin de l'essai.
        const enEssai = !courante && s.essaiJusqua !== undefined && e.jour < s.essaiJusqua;
        const couvre = (courante && courante.du <= e.jour && e.jour < courante.au) || enEssai;
        cabinets.push({
          offre: e.offre,
          effet: couvre ? null : e.jour,
          fin: null,
          departEnAttente: false,
        });
        if (!couvre) effetsDeLaComptabilite.push(e.jour);
        break;
      }
      case "cabinet_en_place": {
        cabinets.push({ offre: e.offre, effet: e.jour, fin: null, departEnAttente: false });
        effetsDeLaComptabilite.push(e.jour);
        break;
      }
      case "cabinet_change": {
        const c = [...cabinets].reverse().find((x) => x.fin === null && !x.departEnAttente);
        if (!c || c.offre === e.offre) break;
        if (c.effet === null) {
          c.offre = e.offre;
          break;
        }
        const couvre = courante && courante.du <= e.jour && e.jour < courante.au;
        if (couvre) {
          c.departEnAttente = true;
          cabinets.push({ offre: e.offre, effet: null, fin: null, departEnAttente: false });
        } else {
          c.fin = e.jour;
          cabinets.push({ offre: e.offre, effet: e.jour, fin: null, departEnAttente: false });
          effetsDeLaComptabilite.push(e.jour);
        }
        break;
      }
      case "cabinet_part": {
        const c = cabinetActif();
        if (!c) break;
        // Décision D4 : le départ prend effet à la frontière de la période du titulaire.
        if (courante && courante.du <= e.jour && e.jour < courante.au) c.departEnAttente = true;
        else c.fin = e.jour;
        break;
      }
      case "suspendre":
        suspendue = true;
        break;
      case "reprendre":
        suspendue = false;
        break;
    }
  });

  const finsEffectives = periodes.map((p) => {
    const interne = internes.find((x) => !x.virtuelle && x.rang === periodes.indexOf(p))!;
    return interne.fin;
  });

  // Les lignes de relevé : un mois civil clos, la part de la comptabilité jour par jour.
  const releves: LigneDeReleveAttendue[] = [];
  const dernierMoisClos = moisCivil(dernierPassage).debut;
  for (const c of cabinets) {
    if (c.effet === null) continue;
    let mois = moisCivil(c.effet).debut;
    // Les passages (le périmètre des relevés ouvert) qui peuvent établir un mois : ceux qui le closent.
    const passagesOuverts = passagesDuRobot
      .filter((p) => cabinetsCoupes === null || p.jour < cabinetsCoupes)
      .sort((x, y) => (x.jour < y.jour ? -1 : 1));
    const premierQuiClot = passagesOuverts.find((p) => moisCivil(p.jour).debut > mois);
    if (premierQuiClot !== undefined) {
      // Le premier passage qui établit un relevé de cette comptabilité ne remonte que de `rattrapage` mois.
      const plancher = ajouterMois(moisCivil(premierQuiClot.jour).debut, -(s.rattrapage ?? 1));
      if (plancher > mois) mois = plancher;
    }
    while (ajouterMois(mois, 1) <= dernierMoisClos) {
      if (cabinetsCoupes !== null && ajouterMois(mois, 1) > cabinetsCoupes) break;
      const fenetre = { du: mois > c.effet ? mois : c.effet, au: ajouterMois(mois, 1) };
      if (c.fin !== null && c.fin < fenetre.au) fenetre.au = c.fin;
      let fraction = 0n;
      const longueur = BigInt(joursEntre(mois, ajouterMois(mois, 1)));
      // Le passage qui établit ce mois : le premier qui le clôt ; le dû qu'il a posé garde l'offre de son instant.
      const etabli = passagesOuverts.find((x) => x.jour >= ajouterMois(mois, 1));
      for (const jour of jours(fenetre.du, fenetre.au)) {
        const figee =
          etabli?.du && etabli.du.du <= jour && jour < etabli.du.au ? etabli.du : undefined;
        const p = figee ?? internes.find((x) => x.du <= jour && jour < x.fin);
        if (!p) continue;
        const tot =
          r.prix(p.offre, jour) +
          p.supplementPayant * r.prixSiege(p.offre, jour) +
          p.supplementSocietes * (r.prixOrganisation?.(p.offre, jour) ?? 0);
        const part = Math.min(r.prix(c.offre, jour), tot);
        fraction += BigInt(part) * (DENOMINATEUR_DU_MOIS / longueur);
      }
      if (fraction > 0n && fenetre.du < fenetre.au)
        releves.push({
          du: fenetre.du,
          au: fenetre.au,
          ht: Number((2n * fraction + DENOMINATEUR_DU_MOIS) / (2n * DENOMINATEUR_DU_MOIS)),
        });
      mois = ajouterMois(mois, 1);
    }
  }
  return {
    periodes,
    finsEffectives,
    refus,
    descentes,
    resiliations,
    releves,
    effetsDeLaComptabilite,
    solde,
  };
}
