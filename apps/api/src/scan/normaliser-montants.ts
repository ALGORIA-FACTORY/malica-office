/**
 * 3B-3 — Normaliser les montants d'une pièce : fonction pure.
 *
 * ============================================================== LE PROBLÈME
 *
 * Les pièces réelles écrivent un même montant de dix façons : « 1 234,560 »,
 * « 1234.560 », « 1,234.560 », « 1.234,560 », « 1'234.560 », « 1 234 560 »,
 * « 1234560 », « 1 234,56 », « 1234,5600 », « 1 234,560DT ». Plusieurs sont
 * AMBIGUËS prises seules : « 2.800 » est deux dinars huit cents millimes, ou
 * deux mille huit cents dinars ; « 1234560 » est écrit en dinars, ou en
 * millimes sans séparateur ; « 100.000 » est cent dinars, ou cent mille.
 * (« 1234.560 », lui, n'a qu'une lecture : un premier groupe de quatre
 * chiffres n'est pas un groupe de milliers ; « 100,000 » aussi, depuis le
 * 30 octobre 2026 : la virgule est le séparateur décimal du dinar, et le
 * référentiel le dit — `ref.devises.separateur_decimal`.) Les lectures d'un
 * texte viennent du lecteur unique du dépôt (`@malica/socle/montant-imprime`).
 *
 * ============================================================== LA RÈGLE
 *
 * La convention ne se devine JAMAIS sur un montant isolé. Elle se tranche par
 * la facture elle-même :
 *
 *     Σ HT × (1 + taux) + autres montants (timbre…) = TTC
 *     et, si elle est imprimée, TVA = Σ arrondi(HT × taux)
 *
 * On énumère les lectures possibles de chaque montant, et l'on ne garde que les
 * combinaisons qui vérifient ces égalités, à la tolérance d'arrondi près.
 * Une seule : la convention est tranchée. Aucune : la facture ne tient pas.
 * Plusieurs, distinctes : on ne choisit pas — aucun chiffre n'est rendu.
 *
 * L'ÉCHELLE se tranche d'elle-même quand l'arrondi laisse un reste : lu en
 * dinars, 1 234 560 × 1,19 laisse 400 millimes qui ne tombent pas sur le TTC.
 * Sans reste (100.000 × 1,19 = 119.000), lus tous en dinars ou tous en
 * millimes, les montants tiennent pareil — un timbre imprimé aussi, puisqu'il
 * est lui-même ambigu. Ce qui la rompt alors, c'est un droit dont le
 * PARAMÉTRAGE fixe la valeur (le timbre à 1,000 DT) : `autres[].attendu`.
 *
 * ============================================================== CE QU'ELLE NE PORTE PAS
 *
 * Aucune valeur fiscale : le taux, le nombre de décimales de la devise et la
 * tolérance d'arrondi viennent du paramétrage daté, par l'appelant. Tout se
 * calcule en unités mineures entières (BigInt), le taux lu comme un rationnel
 * exact : pas un nombre flottant sur le chemin d'un montant.
 */
import {
  lireUnMontantImprime,
  type DeviseLue,
  type LectureDeMontant,
} from "@malica/socle/montant-imprime";
import { depuisUniteMineure } from "@malica/socle/somme-decimale";

export interface Candidat {
  /** Le montant en unités mineures (millimes pour trois décimales). */
  mineur: number;
  /** Comment il a été lu. */
  convention: string;
}

export interface EntreeMontants {
  /**
   * Une base par taux : le HT tel qu'imprimé, et le taux du paramétrage
   * (« 0.19 »). `pied` : le HT global du pied de facture, quand la base vient
   * d'une ligne — il ne sert que si la ligne ne se lit pas (voir plus bas).
   */
  bases: Array<{ ht: string | null; taux: string | number; pied?: string | null }>;
  /** La TVA imprimée, si elle l'est. */
  tva?: string | null;
  /**
   * Les autres montants qui entrent dans le TTC (droit de timbre…), tels
   * qu'imprimés. Un droit FIXÉ par le paramétrage daté porte sa valeur attendue
   * (en unités mineures) : c'est lui qui ancre l'échelle quand l'égalité, sans
   * reste d'arrondi, la laisse ouverte.
   *
   * `brut: null` : la lecture NOMME le droit, mais n'en a pas cité le montant.
   * Il ne se retient alors que si l'arithmétique le prouve (voir `deduits`).
   *
   * `taxable` : le référentiel dit que ce droit entre dans la BASE de la TVA
   * (`ref.fiscal_charges.taxable` — le FODEC, Code de la TVA art. 6-I). Voir
   * « un droit taxable » plus bas.
   */
  autres?: Array<string | { brut: string | null; attendu?: number; taxable?: boolean }>;
  /** Le TTC imprimé. */
  ttc?: string | null;
  /**
   * La retenue à la source imprimée sur la facture et DÉDUITE du total
   * (« Retenue à la source 3 % -14,280 »), signée ou non. Présente, `ttc` est
   * le net à payer qu'elle laisse : HT + TVA + droits − retenue = net. Le
   * taux de la retenue n'est pas vérifié ici — il vit dans le référentiel, et
   * l'appelant le confronte (`analyse.ts`).
   */
  retenue?: string | null;
  /**
   * Le HT global du pied, sur une facture à PLUSIEURS taux. Il ne sert qu'à
   * prouver la base d'une ligne illisible (voir `deduits`).
   */
  htTotal?: string | null;
  /**
   * Le chemin de citation de chaque montant (« ht0 », « htTotal », « tva »,
   * « autre0 », « ttc », et « pied0 » pour le HT du pied d'une ligne seule),
   * pour que `fermes` nomme les champs tels que la lecture les cite.
   */
  chemins?: Readonly<Record<string, string>>;
}

export interface ParametresMontants extends DeviseLue {
  /** Écart d'arrondi admis, en unités mineures — du paramétrage. */
  toleranceMineure: number;
}

type EtatNormalisation =
  | "tranche" // une seule lecture vérifie la facture
  | "non_verifie" // rien à vérifier (pas de TTC ni de TVA) ; lecture unique
  | "ambigu" // plusieurs lectures distinctes vérifient, ou aucune vérification possible
  | "incoherent" // aucune lecture ne vérifie la facture
  | "illisible" // un montant n'a aucune lecture
  | "avoir"; // les montants s'impriment en négatif : un avoir, que le cabinet saisit

export interface ResultatNormalisation {
  etat: EtatNormalisation;
  montants: {
    bases: Array<{ ht: number | null; taux: string }>;
    tva: number | null;
    autres: Array<number | null>;
    /**
     * Ce que la pièce doit AVANT la retenue à la source : HT + TVA + droits.
     * Sur une pièce qui déduit une retenue, le net imprimé en est le reste.
     */
    ttc: number | null;
    /**
     * La retenue à la source imprimée, en valeur absolue — `null` quand la
     * pièce n'en déduit pas. Absente des jugements posés avant le
     * 21 novembre 2026 : un lecteur lit `?? null`.
     */
    retenue?: number | null;
  };
  /**
   * Ce que la pièce PORTE, tel qu'imprimé — indépendamment de ce qui a été
   * retenu.
   *
   * ================================================================= POURQUOI
   *
   * Le 5 octobre 2026. La facture de loyer imprimait sa base, sa TVA et son
   * total en gras, et le produit répondait : « Mentions obligatoires absentes
   * ou illisibles : Base imposable hors taxes, Montant de la TVA, Total toutes
   * taxes comprises. » Trois reproches sur quatre étaient faux.
   *
   * La cause : quand cette normalisation conclut `incoherent` ou `illisible`,
   * `vide()` met tous les montants à `null` — ce qui est juste, on ne retient
   * aucun chiffre — et le contrôle des mentions lisait cette sortie pour juger
   * de la PRÉSENCE d'une mention. Un montant qu'on refuse de retenir devenait
   * un montant que la pièce ne porte pas.
   *
   * Les deux questions sont distinctes, et doivent être posées à deux endroits
   * différents : « la pièce imprime-t-elle un total ? » se lit ici ; « quelle
   * est sa valeur ? » se lit dans `montants`, et peut légitimement rester vide.
   */
  imprime: {
    bases: Array<string | null>;
    tva: string | null;
    autres: Array<string | null>;
    ttc: string | null;
    /** Absente des jugements posés avant le 21 novembre 2026. */
    retenue?: string | null;
  };
  /**
   * Les codes de taux qui font tous tenir la facture et qu'aucune mention ne sépare
   * (EXO et EXPORT, 23 décembre 2026) : la personne en choisit un. Absent sinon.
   */
  tauxAChoisir?: string[];
  /** Indice de confiance, de 0 à 1 — 0 quand aucun chiffre n'est rendu. */
  confiance: number;
  /** Les conventions retenues, montant par montant. */
  conventions: string[];
  /** Nombre de combinaisons distinctes qui vérifient la facture. */
  lecturesValides: number;
  /**
   * Le TTC imprimé qu'aucune lecture ne rend — `null` quand il s'est lu, ou
   * quand la pièce n'en imprime pas.
   *
   * Ce champ existe pour que l'écart SE VOIE. Écarter le total d'une
   * vérification sans le dire serait un repli implicite : la facture
   * passerait, et personne ne saurait qu'un montant imprimé a été laissé de
   * côté. Le contrôle arithmétique le lit et pose une réserve.
   */
  totalNonLu: string | null;
  /**
   * La base imprimée sur la LIGNE qu'aucune lecture ne rend, quand c'est le HT
   * du pied de facture qui a été retenu à sa place — `null` sinon. Comme
   * `totalNonLu`, il existe pour que la substitution se voie : le contrôle
   * arithmétique le lit et pose une réserve.
   */
  ligneNonLue: string | null;
  /**
   * Les valeurs que la pièce n'a pas laissé LIRE, et que son arithmétique
   * PROUVE (30 octobre 2026). Vide quand tout a été lu.
   *
   * Absent des jugements posés avant cette date : un lecteur lit `?? []`.
   */
  deduits: Deduction[];
  /**
   * Les champs cités que l'équation retenue a VÉRIFIÉS, à leur chemin de
   * citation : ni une valeur déduite, ni un total écarté, ni un montant qui
   * n'entre pas dans l'équation (la TVA d'une ligne, son TTC). Le contrôle de
   * confiance ne lève que ceux-là (revue de la PR 142).
   */
  fermes: string[];
  /**
   * La valeur retenue n'est décidée que par le séparateur décimal de la
   * devise : la lecture qu'il écarte (« 100,000 » lu 100 000) ferait tenir la
   * facture elle aussi (revue de la PR 144). Le contrôle arithmétique pose une
   * réserve, et la confiance n'est jamais pleine.
   *
   * Absent des jugements posés avant le 30 octobre 2026 : un lecteur lit `?? false`.
   */
  parConvention: boolean;
  /**
   * La base que l'arithmétique proposerait si la personne retirait SA saisie :
   * le code de TVA est à taux nul, la base saisie ne fait pas tenir la facture,
   * et sans elle la base vaut TTC − droits (21 novembre 2026, le per diem du
   * pilote saisi à 0,00). Posée par l'appelant (`analyse.ts`), jamais ici :
   * une saisie n'est pas écrasée, elle se propose de remplacer — un geste.
   */
  baseProposee?: string;
  /**
   * Les droits que le référentiel dit TAXABLES (`autres[i].taxable`) et que
   * la lecture retenue laisse HORS de la base de la TVA : la facture ne tient
   * qu'ainsi, contre la règle (31 octobre 2026). Leurs chemins de citation
   * (`chemins`) ; absent quand la règle est suivie, ou qu'aucun droit n'est
   * taxable. Le contrôle arithmétique pose une réserve.
   */
  droitsHorsAssiette?: string[];
  /**
   * La devise de la pièce, décidée par `deviseDeLaPiece` (lue, imprimée, à
   * défaut celle du dossier) — null quand elle ne se décide pas. La
   * proposition la relit ici, et nulle part ailleurs.
   */
  devise: string | null;
  /**
   * D'où vient cette devise, et si elle attend une personne (25 décembre 2026). Posée par
   * l'appelant (`analyse.ts`) ; absente des jugements posés avant cette date.
   */
  origineDeLaDevise?: OrigineDeLaDevise;
  raison: string;
}

/** Une devise que la pièce imprime ; `total` : le total tel qu'imprimé dans cette devise. */
interface DeviseImprimee {
  code: string;
  total: string | null;
}

export interface OrigineDeLaDevise {
  /** Dite par une personne, lue, imprimée ; `dossier` : prise faute de mieux ; nulle, indécise. */
  source: "dite" | "lue" | "imprimee" | "dossier" | null;
  /** Rien ne la prouve, ou plusieurs s'impriment : aucune écriture avant qu'une personne la dise. */
  aConfirmer: boolean;
  /** Les devises en présence, quand la personne doit les départager. */
  imprimees: DeviseImprimee[];
}

/**
 * Une valeur déduite, jamais devinée : la formule qui la donne, et les
 * montants imprimés et cités qui l'alimentent. Le contrôle arithmétique la
 * lit et pose une RÉSERVE — une déduction se dit toujours au cabinet.
 */
interface Deduction {
  /** Le champ déduit, au chemin de l'extraction : « totals.vat », « other_charges[0].amount »… */
  champ: string;
  /** La valeur retenue : un montant en écriture décimale, ou un code de taux. */
  valeur: string;
  /** La formule, en clair : « TVA = TTC − HT − droits ». */
  formule: string;
  /** Les opérandes, tels qu'imprimés et cités — et ce que la pièce imprimait à la place, s'il y a lieu. */
  operandes: Record<string, string>;
}

/*
 * L'échelle de confiance. Ce ne sont pas des seuils métier — rien ne se décide
 * dessus ici — mais le sens donné à chaque cas, pour que le verdict en aval
 * puisse les comparer au seuil qu'il lit, lui, dans le paramétrage.
 */
/** Chaque montant n'avait qu'une lecture, et la facture la vérifie. */
const CONFIANCE_LECTURE_UNIQUE_VERIFIEE = 1;
/** Des lectures concurraient ; l'arithmétique en a gardé une seule. */
const CONFIANCE_TRANCHEE_PAR_ARITHMETIQUE = 0.9;
/**
 * Le HT imprimé comprend les autres montants (le timbre) : la base taxable
 * s'en déduit, et la TVA comme le total la confirment tous deux.
 */
const CONFIANCE_HT_AUTRES_COMPRIS = 0.9;
/** Lecture unique, mais rien pour la vérifier. */
const CONFIANCE_NON_VERIFIEE = 0.5;
/**
 * Vérifiée, mais par la TVA seule : le total imprimé n'a pas pu être lu.
 *
 * Entre la lecture pleinement confirmée et celle que rien ne vérifie — la
 * facture tient, mais une de ses deux confirmations manque.
 */
const CONFIANCE_VERIFIEE_SANS_LE_TOTAL = 0.8;

/**
 * Les lectures possibles d'un montant imprimé, pour la normalisation. Vide :
 * illisible.
 *
 * ======================================================== LA POLITIQUE DU SCAN
 *
 * Le texte se lit par le lecteur unique du dépôt (`@malica/socle/montant-imprime`,
 * qui en écrit les règles) ; rien ne se relit ici. La normalisation en garde
 * TOUTES les lectures : c'est l'arithmétique de la facture qui tranche entre
 * elles, plus bas, et ce qu'elle ne tranche pas reste sans valeur.
 *
 * Les chiffres arabes et persans se lisent, comme au relevé du 29 octobre
 * 2026 (`un-montant-repete-en-colonnes.test.ts`). La lecture au plan de jetons
 * les refuse, parce que son modèle de vision les rend inversés ; ici, une
 * valeur en chiffres arabes n'est retenue que si l'arithmétique de la facture
 * la CONFIRME — une lecture inversée ne passe pas l'égalité. Non vérifiée,
 * elle est refusée (revue de la PR 144 : « ٤ ٣٢١٫٥٦٥ », une base seule
 * inversée, partait au journal).
 */
export function candidatsMontant(entree: string, devise: DeviseLue): Candidat[] {
  return lireLeChamp(entree, devise).candidats;
}

/** Un champ lu : ses candidats, et ce que la lecture en dit pour la politique du scan. */
function lireLeChamp(
  entree: string,
  devise: DeviseLue,
): { candidats: Candidat[]; chiffresArabes: boolean; ecartees: number[] } {
  const lu = lireUnMontantImprime(entree, devise);
  return {
    candidats: lu.lectures.map((l) => ({ mineur: l.mineur, convention: conventionDe(l) })),
    chiffresArabes: lu.chiffresArabes,
    ecartees: lu.ecarteesParConvention,
  };
}

/** Comment un montant a été lu, en clair : ce que la preuve du contrôle arithmétique montre. */
function conventionDe(l: LectureDeMontant): string {
  const sep = l.separateur === " " ? "espace" : `« ${l.separateur ?? ""} »`;
  switch (l.forme) {
    case "decimale":
      return `décimale ${sep}`;
    case "milliers":
      return `milliers ${sep}, entier`;
    case "entier":
      return "entier en unités";
    case "mineures":
      return l.separateur === null
        ? "unités mineures sans séparateur"
        : "unités mineures, milliers séparés par une espace";
  }
}

/** Un taux décimal (« 0.19 ») en rationnel exact : numérateur, dénominateur. */
function rationnel(taux: string | number): [bigint, bigint] {
  const t = String(taux).trim().replace(",", ".");
  const m = /^(\d+)(?:\.(\d+))?$/.exec(t);
  if (!m) throw new Error(`taux illisible : ${taux}`);
  const frac = m[2] ?? "";
  return [BigInt(m[1]! + frac), 10n ** BigInt(frac.length)];
}

/** Arrondi au plus proche, demi vers le haut, d'un rationnel positif ou nul. */
function arrondi(num: bigint, den: bigint): bigint {
  const q = num / den;
  return (num % den) * 2n >= den ? q + 1n : q;
}

const abs = (x: bigint) => (x < 0n ? -x : x);

/** Ce que la base imprimée dit des droits taxables (« un droit taxable »). */
type Assiette = "ajoutee" | "comprise" | "hors";

const PHRASE_DE_L_ASSIETTE: Record<Exclude<Assiette, "hors">, string> = {
  ajoutee: " ; les droits taxables entrent dans la base de la TVA",
  comprise:
    " ; la base imprimée est celle de la TVA, droits taxables compris : le HT en est le reste",
};

export function normaliserMontants(
  entree: EntreeMontants,
  p: ParametresMontants,
): ResultatNormalisation {
  /*
   * ============================== LA LIGNE ILLISIBLE, LE PIED LISIBLE (29 octobre 2026)
   *
   * Sur une facture à une base, le HT de la ligne et le HT du pied sont le
   * même montant, imprimé deux fois. Quand la ligne ne se lit pas — sa
   * citation a couvert deux colonnes différentes, par exemple — le pied, lui,
   * peut se lire : on le retient, à une condition, que la facture ENTIÈRE le
   * vérifie (`tranche` : la TVA imprimée vaut arrondi(HT × taux), le total
   * vaut la somme). Sinon, rien ne change : la ligne reste illisible.
   *
   * Rien n'est déduit — le HT retenu est imprimé et cité — et la substitution
   * se dit (`ligneNonLue`) : le contrôle arithmétique pose une réserve, la
   * personne qui supervise la voit. Plusieurs bases : le pied ne se ventile
   * pas entre elles, on n'y touche pas.
   */
  const [seule] = entree.bases;
  const pied = seule?.pied?.trim() ?? "";
  const ligne = seule?.ht?.trim() ?? "";
  if (
    entree.bases.length === 1 &&
    ligne !== "" &&
    pied !== "" &&
    pied !== ligne &&
    candidatsMontant(ligne, p).length === 0
  ) {
    const parLePied = normaliserMontants(
      {
        ...entree,
        bases: [{ ht: pied, taux: seule!.taux }],
        chemins: { ...entree.chemins, ht0: entree.chemins?.["pied0"] ?? "pied0" },
      },
      p,
    );
    if (parLePied.etat === "tranche")
      return {
        ...parLePied,
        ligneNonLue: ligne,
        raison: `${parLePied.raison} ; la base de la ligne « ${ligne} » ne se lit pas, celle du pied de facture est retenue`,
      };
  }

  const taux = entree.bases.map((b) => String(b.taux));

  /*
   * Ce que la piece porte, releve UNE fois et rendu par toutes les sorties.
   * Un texte vide vaut absent : une chaine blanche n'est pas une mention.
   */
  const texte = (v: string | null | undefined): string | null => {
    const s = (v ?? "").trim();
    return s === "" ? null : s;
  };
  const imprime = {
    bases: entree.bases.map((b) => texte(b.ht)),
    tva: texte(entree.tva),
    autres: (entree.autres ?? []).map((a) => texte(typeof a === "string" ? a : a.brut)),
    ttc: texte(entree.ttc),
    retenue: texte(entree.retenue),
  };

  /**
   * Le total imprimé qu'on n'a pas su lire, s'il y en a un.
   *
   * Déclaré ici parce que `vide` et `construire` doivent tous deux le rendre :
   * un total perdu se dit, que la facture tienne ensuite ou non.
   */
  let totalNonLu: string | null = null;

  const vide = (
    etat: EtatNormalisation,
    raison: string,
    lecturesValides = 0,
  ): ResultatNormalisation => ({
    etat,
    montants: {
      bases: entree.bases.map((_, i) => ({ ht: null, taux: taux[i]! })),
      tva: null,
      autres: (entree.autres ?? []).map(() => null),
      ttc: null,
      retenue: null,
    },
    imprime,
    confiance: 0,
    conventions: [],
    lecturesValides,
    totalNonLu,
    ligneNonLue: null,
    deduits: [],
    fermes: [],
    parConvention: false,
    devise: p.code,
    raison,
  });

  const seLit = (v: string | null | undefined) =>
    texte(v) !== null && candidatsMontant(v!, p).length > 0;

  /*
   * ============================== CE QUE LA FACTURE PROUVE SANS LE LAISSER LIRE
   *
   * 30 octobre 2026, le dirigeant : « le Socle doit PROPOSER, et être EXACT ».
   * Une TVA, une base de ligne ou un timbre illisibles laissaient la pièce
   * sans écriture, alors que la facture imprimait tout ce qu'il faut pour les
   * PROUVER. Une valeur n'est déduite que si l'arithmétique la ferme :
   *
   *   TVA      = TTC − Σ HT − droits, quand Σ arrondi(HT × taux) la vérifie
   *              à la tolérance d'arrondi près ;
   *   base k   = HT du pied − autres bases, quand la TVA et le TTC imprimés
   *              vérifient la facture entière (plusieurs taux) ;
   *   droit    = TTC − Σ HT − TVA, quand ce reste vaut EXACTEMENT le montant
   *              que le paramétrage fixe à ce droit.
   *
   * Une seule déduction par pièce : deux inconnues se compensent, et une
   * égalité qui les absorbe toutes deux ne prouve plus rien. La déduction se
   * nomme (`deduits`) avec sa formule et ses opérandes cités, et le contrôle
   * arithmétique pose une RÉSERVE : le cabinet voit pourquoi. Quand rien ne
   * ferme, rien n'est rendu — comme avant.
   */
  /*
   * ============================== LA BASE D'UN TAUX NUL (21 novembre 2026)
   *
   *   base     = TTC − droits, quand la seule base porte un taux NUL du
   *              paramétrage (EXPORT, EXO) : rien ne s'y ajoute que les
   *              droits, et une TVA imprimée doit valoir zéro.
   *
   * Au pilote, un per diem facturé à l'export : « Total 360 », aucune base
   * lue, et la pièce restait sans écriture. Le taux nul vient du paramétrage
   * (aucun code n'est nommé ici, R4) ; tous les droits doivent se lire, sinon
   * deux inconnues se compenseraient.
   */
  const baseDuTauxNul =
    entree.bases.length === 1 &&
    !seLit(entree.bases[0]!.ht) &&
    tauxNul(entree.bases[0]!.taux) &&
    seLit(entree.ttc) &&
    (texte(entree.tva) === null || seLit(entree.tva)) &&
    // Une retenue imprimée se lit, comme les droits : elle se rajoute au net.
    (texte(entree.retenue) === null || seLit(entree.retenue)) &&
    (entree.autres ?? []).every((a) =>
      typeof a === "string" ? seLit(a) : seLit(a.brut) && !a.taxable,
    );

  const illisibles = entree.bases.flatMap((b, i) => (seLit(b.ht) ? [] : [i]));
  const baseDeduite =
    entree.bases.length > 1 &&
    illisibles.length === 1 &&
    seLit(entree.htTotal) &&
    seLit(entree.tva) &&
    seLit(entree.ttc)
      ? illisibles[0]!
      : null;

  // Les champs, dans un ordre fixe : bases, TVA, autres, TTC.
  type Champ = { nom: string; brut: string; chiffresArabes?: boolean; ecartees?: number[] };
  const champs: Champ[] = [];
  entree.bases.forEach((b, i) => {
    if (b.ht === null || b.ht.trim() === "" || i === baseDeduite || baseDuTauxNul) return;
    champs.push({ nom: `ht${i}`, brut: b.ht });
  });
  if (baseDeduite !== null) champs.push({ nom: "htTotal", brut: entree.htTotal! });
  else if (!baseDuTauxNul && entree.bases.some((b) => b.ht === null || b.ht.trim() === ""))
    return vide("illisible", "un HT est absent : la facture ne peut pas être vérifiée");
  if (entree.tva) champs.push({ nom: "tva", brut: entree.tva });
  const attendus = new Map<string, number>();
  (entree.autres ?? []).forEach((a, i) => {
    const nom = `autre${i}`;
    if (typeof a === "string") return champs.push({ nom, brut: a });
    if (a.attendu !== undefined) attendus.set(nom, a.attendu);
    return champs.push({ nom, brut: a.brut ?? "" });
  });
  if (texte(entree.retenue) !== null) champs.push({ nom: "retenue", brut: entree.retenue! });
  if (entree.ttc) champs.push({ nom: "ttc", brut: entree.ttc });

  const brutes = champs.map((c) => {
    const lu = lireLeChamp(c.brut, p);
    c.chiffresArabes = lu.chiffresArabes;
    c.ecartees = lu.ecartees;
    return lu.candidats;
  });

  /*
   * ======================================= UN AVOIR NE SE PROPOSE PAS EN ACHAT
   *
   * Revue de la PR 144 : « -100,000 / -19,000 / -119,000 » finissait
   * « incohérente » — une base négative ne vérifie pas l'équation —, ce qui
   * est faux : la pièce tient, c'est un AVOIR. Ses écritures ne sont pas
   * encore conçues ; il se dit, et le cabinet le saisit. Toutes les bases, la
   * TVA et le total imprimés en négatif : le signe ne se devine pas ailleurs.
   */
  const signes = champs.flatMap((c, i) =>
    c.nom.startsWith("autre") || c.nom === "retenue" ? [] : [brutes[i]!],
  );
  if (signes.length > 0 && signes.every((l) => l.length > 0 && l.every((c) => c.mineur < 0)))
    return vide(
      "avoir",
      "les montants s'impriment en négatif : un avoir, à saisir par la comptabilité",
    );

  /*
   * ======================================= LE TOTAL EST UN RAPPEL, PAS UNE DONNÉE
   *
   * 13 octobre 2026. Sur une facture réelle, « 4 135,183 » est imprimé en
   * blanc sur bande noire, et la reconnaissance y lit « + 135,183 » : le « 4 »
   * devient un « + ». Rien ne peut lire ce texte.
   *
   * Jusqu'ici, cela mettait TOUS les montants à `null` — les deux bases, la
   * TVA, le timbre, tous lus et cités — et la pièce finissait « anomalie à
   * signaler », sans écriture, le cabinet lisant « rien à superviser ».
   *
   * Or le TTC n'ajoute rien : c'est la somme des autres, imprimée une seconde
   * fois. Quand il manque et que la TVA reste lisible, la facture se vérifie
   * encore — par sa TVA. On l'écarte donc de l'équation, et on le NOMME.
   *
   * Les autres champs ne se recomposent pas ainsi : une base, une TVA ou un
   * droit ne se DEVINENT pas. Ils ne se retiennent que si l'arithmétique les
   * prouve (plus haut), sans quoi la pièce reste illisible.
   */
  const iTtc = champs.findIndex((c) => c.nom === "ttc");
  if (iTtc >= 0 && brutes[iTtc]!.length === 0) {
    totalNonLu = champs[iTtc]!.brut;
    champs.splice(iTtc, 1);
    brutes.splice(iTtc, 1);
  }
  const suffixe = totalNonLu ? ` ; le total imprimé « ${totalNonLu} » n'a pas pu être lu` : "";
  const lu = (nom: string) => {
    const i = champs.findIndex((c) => c.nom === nom);
    return i >= 0 && brutes[i]!.length > 0;
  };

  // La TVA illisible : écartée de l'équation, que le TTC LU ferme seul.
  let tvaNonLue: string | null = null;
  const iTva = champs.findIndex((c) => c.nom === "tva");
  if (iTva >= 0 && !lu("tva") && lu("ttc") && baseDeduite === null && !baseDuTauxNul) {
    tvaNonLue = champs[iTva]!.brut;
    champs.splice(iTva, 1);
    brutes.splice(iTva, 1);
  }

  // Le droit illisible ou non cité, que le paramétrage fixe : il ne prend que
  // sa valeur fixée, et l'égalité devra tomber juste au millime (`verifie`).
  const droitsDeduits = new Set<string>();
  if (tvaNonLue === null && baseDeduite === null && !baseDuTauxNul && lu("tva") && lu("ttc")) {
    const candidats = champs.flatMap((c, i) =>
      c.nom.startsWith("autre") && brutes[i]!.length === 0 && attendus.has(c.nom) ? [i] : [],
    );
    if (candidats.length === 1) {
      const i = candidats[0]!;
      brutes[i] = [{ mineur: attendus.get(champs[i]!.nom)!, convention: "déduit de la facture" }];
      droitsDeduits.add(champs[i]!.nom);
    }
  }

  const illisible = champs.findIndex((_, i) => brutes[i]!.length === 0);
  if (illisible >= 0)
    return vide(
      "illisible",
      champs[illisible]!.brut.trim() === ""
        ? `le montant d'un droit hors TVA n'est pas cité${suffixe}`
        : `montant illisible « ${champs[illisible]!.brut} »${suffixe}`,
    );

  // Un droit fixé par le paramétrage ne se lit qu'à sa valeur. Imprimé
  // autrement, il n'ancre rien et garde toutes ses lectures.
  let ancre = false;
  // Les droits que leur valeur fixée a effectivement ancrés : l'EFFET, pas la
  // seule présence d'une valeur attendue (revue de la PR 144, Codex).
  const ancres = new Set<string>();
  const lectures = brutes.map((l, i) => {
    const attendu = attendus.get(champs[i]!.nom);
    if (attendu === undefined) return l;
    const retenues = l.filter((c) => c.mineur === attendu);
    if (retenues.length === 0) return l;
    ancres.add(champs[i]!.nom);
    if (retenues.length < l.length) ancre = true;
    return retenues;
  });

  const rats = entree.bases.map((b) => rationnel(b.taux));
  /*
   * ======================================== UN DROIT TAXABLE (31 octobre 2026)
   *
   * Jeu synthétique, cas 005, 017, 042, 081 : quatre achats avec FODEC
   * refusés « incohérents ». Le référentiel dit le FODEC TAXABLE
   * (`ref.fiscal_charges.taxable`, Code de la TVA art. 6-I : la base comprend
   * « tous frais, droits et taxes ») ; l'équation ne le savait pas. Sur une
   * facture à UNE base, trois lectures de l'assiette :
   *
   *   « ajoutée »  la base imprimée est le HT ; la TVA porte sur HT + droits
   *                taxables (la règle) ;
   *   « comprise » la base imprimée EST la base de la TVA, droits taxables
   *                compris (la règle) ; le HT de l'écriture en est le reste.
   *                Sans total lu, rien ne la distingue de la suivante ;
   *   « hors »     la TVA porte sur la seule base imprimée — l'équation
   *                d'avant. Contraire au texte, elle reste lue telle que la
   *                pièce l'imprime (la facture réelle du 18 octobre 2026 en
   *                est une), et se DIT (`droitsHorsAssiette`).
   *
   * Plusieurs taux : on ne sait pas à quelle base le droit se rattache, rien
   * ne se répartit — seule l'équation d'avant s'essaie.
   */
  const taxables = (entree.autres ?? []).flatMap((a, i) =>
    typeof a !== "string" && a.taxable ? [i] : [],
  );
  const assiettes: Assiette[] =
    taxables.length > 0 && entree.bases.length === 1 ? ["ajoutee", "comprise", "hors"] : ["hors"];
  const tol = BigInt(p.toleranceMineure);
  // Le TTC imprimé ne comprend pas les droits (« le TTC imprimé avant le timbre »).
  let ttcAvantLesDroits = false;
  // Un total qu'on n'a pas su lire ne vérifie rien : il ne compte plus ici.
  const aVerifier = lu("ttc") || lu("tva");
  // L'ambiguïté se mesure sur ce qui est IMPRIMÉ : une lecture levée par
  // l'ancre n'était pas unique.
  const unique = brutes.every((l) => l.length === 1);

  /*
   * Une valeur en chiffres arabes n'est retenue que si l'arithmétique la
   * confirme (voir `candidatsMontant`) : sans TTC ni TVA lus, rien ne la
   * confirme ; sans TTC lu, un droit hors TVA n'entre dans aucune égalité.
   */
  const arabeNonVerifie = champs.find(
    (c) => c.chiffresArabes && (!aVerifier || (c.nom.startsWith("autre") && !lu("ttc"))),
  );
  if (arabeNonVerifie)
    return vide(
      "illisible",
      `montant en chiffres arabes que rien ne vérifie « ${arabeNonVerifie.brut} » : à saisir${suffixe}`,
    );

  if (!aVerifier) {
    if (!unique)
      return vide(
        "ambigu",
        `montant ambigu et rien pour le vérifier : aucune convention ne se devine seule${suffixe}`,
      );
    return construire(
      lectures.map((l) => l[0]!),
      "non_verifie",
      CONFIANCE_NON_VERIFIEE,
      1,
      totalNonLu
        ? `lecture unique, non vérifiée${suffixe}`
        : "lecture unique, non vérifiée : ni TTC ni TVA imprimés",
    );
  }

  /**
   * Les combinaisons de lectures qui vérifient la facture, sans doublon de
   * valeurs : deux combinaisons aux mêmes valeurs ne sont pas deux lectures.
   * Bornées : chaque montant a au plus trois lectures.
   */
  function combinaisonsValides(
    listes: readonly Candidat[][],
    autresCompris = false,
    assiette: Assiette = "hors",
  ): Map<string, Candidat[]> {
    const distinctes = new Map<string, Candidat[]>();
    const combiner = (i: number, pris: Candidat[]) => {
      if (i === listes.length) {
        if (verifie(pris, autresCompris, assiette))
          distinctes.set(pris.map((c) => c.mineur).join("|"), [...pris]);
        return;
      }
      for (const c of listes[i]!) {
        pris.push(c);
        combiner(i + 1, pris);
        pris.pop();
      }
    };
    combiner(0, []);
    return distinctes;
  }
  // Les lectures valides, toutes assiettes confondues, sans doublon de
  // VALEURS RENDUES : deux assiettes qui rendent la même écriture n'en font
  // qu'une ; deux qui en rendent deux sont une ambiguïté.
  const parAssiette = new Map<string, { pris: Candidat[]; assiette: Assiette }>();
  for (const assiette of assiettes)
    for (const pris of combinaisonsValides(lectures, false, assiette).values()) {
      const v = valeurs(pris, false, assiette);
      parAssiette.set([...v.hts, v.tva, ...v.autres, v.ttc].join("|"), { pris, assiette });
    }
  const distinctes = new Map([...parAssiette].map(([cle, x]) => [cle, x.pris]));

  /*
   * ============================== LE HT QUI COMPREND DÉJÀ LE TIMBRE (26 octobre 2026)
   *
   * Facture MYTEK réelle : « TOTAL HT 428,731 », « Base TVA 427,731 »,
   * « TVA 81,269 », « Timbre fiscal 1,000 », « Total avec Timbre 428,731 »,
   * « TTC 510,000 ». Le HT imprimé COMPREND le timbre ; la base taxable est
   * 427,731. Lue comme une base, elle comptait le timbre deux fois
   * (428,731 + 81,269 + 1,000 = 511,000) : « la facture ne tient pas », et
   * plus aucun montant n'était rendu.
   *
   * Seconde lecture, seulement quand la première n'a rien gardé, sur UNE
   * base, avec des autres montants et une TVA imprimée : base = HT imprimé −
   * autres. Elle n'est retenue que si la TVA imprimée vaut arrondi(base ×
   * taux) — l'écart d'un timbre de 1,000 au taux de 19 % fait 190 millimes,
   * bien au-delà de l'arrondi — ET, si le total est lu, si base + TVA +
   * autres = TTC. Sans total lu, la confiance est celle d'une lecture que la
   * seule TVA vérifie. Rien n'est inventé : la base est la différence de deux
   * montants imprimés et cités.
   */
  if (
    distinctes.size === 0 &&
    entree.bases.length === 1 &&
    (entree.autres ?? []).length > 0 &&
    lu("tva") &&
    droitsDeduits.size === 0
  ) {
    const compris = new Map<string, Candidat[]>();
    const essayer = (i: number, pris: Candidat[]) => {
      if (i === lectures.length) {
        if (verifie(pris, true)) compris.set(pris.map((c) => c.mineur).join("|"), [...pris]);
        return;
      }
      for (const c of lectures[i]!) {
        pris.push(c);
        essayer(i + 1, pris);
        pris.pop();
      }
    };
    essayer(0, []);
    if (compris.size === 1) {
      const [retenue] = [...compris.values()];
      return construire(
        retenue!,
        "tranche",
        champs.some((c) => c.nom === "ttc")
          ? CONFIANCE_HT_AUTRES_COMPRIS
          : CONFIANCE_VERIFIEE_SANS_LE_TOTAL,
        1,
        (champs.some((c) => c.nom === "ttc")
          ? "le HT imprimé comprend les autres montants (timbre) : la base taxable en est déduite, et la TVA comme le total imprimés la vérifient"
          : "le HT imprimé comprend les autres montants (timbre) : la base taxable en est déduite, et la TVA imprimée la vérifie") +
          suffixe,
        true,
      );
    }
  }

  /*
   * ======================================= LE TTC IMPRIMÉ AVANT LE TIMBRE (8 novembre 2026)
   *
   * Recette au clic du staging : « Total HT 1 800,000 », « TVA 342,000 »,
   * « Total TTC 2 142,000 », « Timbre 1,000 », « Net à payer 2 143,000 ».
   * La mise en page la plus courante ici : le timbre vient APRÈS le TTC.
   * L'équation l'ajoutait au TTC, la facture « ne tenait pas », et aucune
   * écriture ne se proposait sur des montants pourtant tous prouvés.
   *
   * Seconde lecture, seulement quand la première n'a rien gardé, avec une TVA
   * et un TTC lus, et aucun droit taxable : le TTC imprimé doit valoir
   * exactement HT + TVA. Ce que le tiers doit est alors TTC + droits : deux
   * montants imprimés et cités, rien n'est inventé.
   */
  if (
    distinctes.size === 0 &&
    (entree.autres ?? []).length > 0 &&
    taxables.length === 0 &&
    lu("tva") &&
    lu("ttc") &&
    droitsDeduits.size === 0 &&
    tvaNonLue === null &&
    baseDeduite === null &&
    !baseDuTauxNul &&
    !lu("retenue")
  ) {
    ttcAvantLesDroits = true;
    const avant = combinaisonsValides(lectures);
    if (avant.size === 1) {
      const [retenue] = [...avant.values()];
      return construire(
        retenue!,
        "tranche",
        CONFIANCE_HT_AUTRES_COMPRIS,
        1,
        "le TTC imprimé précède les autres montants (timbre) : le total dû les y ajoute" + suffixe,
      );
    }
    ttcAvantLesDroits = false;
  }

  if (distinctes.size === 0)
    return vide(
      "incoherent",
      "aucune lecture ne vérifie Σ HT × (1 + taux) + autres = TTC" +
        (entree.tva ? " ni la TVA imprimée" : "") +
        suffixe,
    );
  if (distinctes.size > 1) {
    const [a, b] = [...distinctes.values()];
    const facteur = a![0]!.mineur !== 0 ? b![0]!.mineur / a![0]!.mineur : 0;
    const echelle = Number.isInteger(Math.log10(Math.abs(facteur || 1))) && facteur !== 1;
    return vide(
      "ambigu",
      (echelle
        ? "l'échelle ne se tranche pas : lus en dinars ou en millimes, les montants vérifient tous deux la facture — il faut un montant d'échelle connue (timbre, TVA)"
        : "plusieurs lectures distinctes vérifient la facture") + suffixe,
      distinctes.size,
    );
  }

  const [{ pris: retenue, assiette }] = [...parAssiette.values()] as [
    { pris: Candidat[]; assiette: Assiette },
  ];
  const pleine = unique ? CONFIANCE_LECTURE_UNIQUE_VERIFIEE : CONFIANCE_TRANCHEE_PAR_ARITHMETIQUE;
  const deduite =
    tvaNonLue !== null || baseDeduite !== null || baseDuTauxNul || droitsDeduits.size > 0;
  return construire(
    retenue,
    "tranche",
    // Vérifiée par la seule TVA, la lecture ne vaut pas celle que le total
    // confirme aussi : on ne lui donne pas la note pleine. Une valeur déduite
    // non plus : elle est vérifiée, pas lue. (Ni une valeur que la seule
    // convention du séparateur a décidée : `construire` le tranche.)
    deduite || totalNonLu ? Math.min(pleine, CONFIANCE_VERIFIEE_SANS_LE_TOTAL) : pleine,
    1,
    (deduite
      ? "une valeur illisible est déduite des montants imprimés, que la facture vérifie"
      : unique
        ? "lecture unique, vérifiée par la facture"
        : ancre
          ? "convention tranchée par l'arithmétique de la facture, l'échelle ancrée par un droit que fixe le paramétrage"
          : "convention tranchée par l'arithmétique de la facture") +
      (assiette === "hors" ? "" : PHRASE_DE_L_ASSIETTE[assiette]) +
      suffixe,
    false,
    assiette,
  );

  /*
   * ======================================= DÉCIDÉ PAR LA CONVENTION SEULE
   *
   * Revue de la PR 144. « 100,000 / 19,000 / 119,000 », sans timbre : la
   * virgule du dinar est décimale (`ref.devises.separateur_decimal`), donc
   * 100 dinars, en confiance pleine. Mais lus à l'anglaise — 100 000 dinars —
   * les mêmes montants vérifient aussi la facture. La valeur n'est alors
   * décidée que par la convention, pas par la pièce : elle se retient, et se
   * DIT (réserve au contrôle arithmétique, confiance jamais pleine).
   *
   * Ce contrôle vit dans `construire`, la SEULE sortie qui rend des montants :
   * deux branches l'avaient contourné (le droit fixé qui n'ancrait rien, puis
   * le HT qui comprend les droits, revue Codex). Aucune branche ne peut plus
   * rendre une valeur sans y passer ; `vide` ne rend aucun montant. Il rejoue
   * l'égalité MÊME qui a retenu la lecture (`autresCompris`), avec les
   * lectures que la convention a écartées, sauf sur un droit que sa valeur
   * fixée ANCRE effectivement (`ancres`).
   *
   * INCERTAIN : la fréquence de ces factures (montants ronds, sans timbre ni
   * reste d'arrondi, écrits à l'anglaise sans millimes) n'est pas mesurée ;
   * elle se lit sur les jugements posés (`capture.analyses`, `parConvention`).
   */
  function decideeParLaConvention(autresCompris: boolean, assiette: Assiette): boolean {
    const avecLaConvention = lectures.map((l, i) => [
      ...l,
      ...(ancres.has(champs[i]!.nom) ? [] : (champs[i]!.ecartees ?? [])).map((mineur) => ({
        mineur,
        convention: "écartée par le séparateur décimal de la devise",
      })),
    ]);
    return (
      avecLaConvention.some((l, i) => l.length > lectures[i]!.length) &&
      combinaisonsValides(avecLaConvention, autresCompris, assiette).size > 1
    );
  }

  function valeursImprimees(pris: Candidat[]) {
    const par = new Map(champs.map((c, i) => [c.nom, BigInt(pris[i]!.mineur)]));
    // La base déduite : le HT du pied, moins les bases lues.
    const lues = entree.bases.reduce(
      (s, _, i) => (i === baseDeduite || baseDuTauxNul ? s : s + par.get(`ht${i}`)!),
      0n,
    );
    const autres = (entree.autres ?? []).map((_, i) => par.get(`autre${i}`)!);
    const brute = par.get("retenue");
    // Imprimée en négatif ou non, une retenue se retranche : on en garde la valeur.
    const retenue = brute === undefined ? undefined : brute < 0n ? -brute : brute;
    const ttc = par.get("ttc");
    return {
      hts: entree.bases.map((_, i) =>
        baseDuTauxNul
          ? ttc! + (retenue ?? 0n) - (par.get("tva") ?? 0n) - autres.reduce((s, a) => s + a, 0n)
          : i === baseDeduite
            ? par.get("htTotal")! - lues
            : par.get(`ht${i}`)!,
      ),
      tva: par.get("tva"),
      autres,
      retenue,
      ttc,
    };
  }

  /**
   * `autresCompris` : le HT imprimé comprend les autres montants ; la base
   * taxable est HT − autres (une seule base, voir plus haut).
   *
   * `assiette` : ce que la base imprimée dit des droits taxables (« un droit
   * taxable », plus haut). Comprise, le HT de l'écriture est la base moins
   * ces droits. `enPlus` : ce qui s'ajoute à la base pour asseoir la TVA.
   */
  function valeurs(pris: Candidat[], autresCompris = false, assiette: Assiette = "hors") {
    const v = valeursImprimees(pris);
    const somme = (rangs: readonly number[]) => rangs.reduce((s, i) => s + v.autres[i]!, 0n);
    const tous = v.autres.map((_, i) => i);
    const retires =
      (autresCompris ? somme(tous) : 0n) + (assiette === "comprise" ? somme(taxables) : 0n);
    return {
      ...v,
      hts: v.hts.map((h) => h - retires),
      enPlus: assiette === "hors" ? 0n : somme(taxables),
    };
  }

  function verifie(pris: Candidat[], autresCompris = false, assiette: Assiette = "hors"): boolean {
    const v = valeurs(pris, autresCompris, assiette);
    if (v.hts.some((h) => h < 0n)) return false;
    // Une seule base quand un droit s'y ajoute (`assiettes`) : il va à elle.
    const tvaCalculee = v.hts.reduce(
      (s, h, i) => s + arrondi((h + (i === 0 ? v.enPlus : 0n)) * rats[i]![0], rats[i]![1]),
      0n,
    );
    if (v.tva !== undefined && abs(v.tva - tvaCalculee) > tol) return false;
    if (v.ttc !== undefined) {
      const tva = v.tva ?? tvaCalculee;
      const droits = ttcAvantLesDroits ? 0n : v.autres.reduce((s, a) => s + a, 0n);
      const total = v.hts.reduce((s, h) => s + h, 0n) + tva + droits - (v.retenue ?? 0n);
      // Un droit déduit vaut EXACTEMENT le reste : l'arrondi admis porte sur
      // la TVA, jamais sur un montant que le paramétrage fixe.
      if (abs(total - v.ttc) > (droitsDeduits.size > 0 ? 0n : tol)) return false;
    }
    return true;
  }

  /**
   * LA SEULE SORTIE qui rend des montants : toute lecture retenue y passe, et
   * le contrôle de la convention (`decideeParLaConvention`) y est fait, une
   * fois, quelle que soit la branche qui a tranché.
   */
  function construire(
    pris: Candidat[],
    etat: EtatNormalisation,
    confiance: number,
    lecturesValides: number,
    raison: string,
    autresCompris = false,
    assiette: Assiette = "hors",
  ): ResultatNormalisation {
    const parConvention = decideeParLaConvention(autresCompris, assiette);
    const phrase =
      etat === "tranche"
        ? " ; décidé par la convention du séparateur décimal de la devise : lus à l'anglaise, les montants vérifient aussi la facture"
        : " ; l'échelle n'est décidée que par la convention du séparateur décimal de la devise";
    // La phrase se place avant ce que la pièce n'a pas laissé lire (`suffixe`).
    const sansSuffixe = raison.endsWith(suffixe)
      ? raison.slice(0, raison.length - suffixe.length)
      : raison;
    const raisonRendue = parConvention ? `${sansSuffixe}${phrase}${suffixe}` : raison;
    const confianceRendue = parConvention
      ? Math.min(confiance, CONFIANCE_VERIFIEE_SANS_LE_TOTAL)
      : confiance;
    const v = valeurs(pris, autresCompris, assiette);
    const somme = (xs: bigint[]) => xs.reduce((s, x) => s + x, 0n);
    // La TVA illisible vaut le reste du TTC lu : l'écriture tombe sur le total imprimé.
    // Sur une pièce qui déduit une retenue, le total lu est le NET : la retenue
    // s'y rajoute, sans quoi la TVA déduite en serait amputée (revue de #415).
    const tva =
      tvaNonLue !== null && v.ttc !== undefined
        ? v.ttc + (v.retenue ?? 0n) - somme(v.hts) - somme(v.autres)
        : v.tva;
    const avecRetenue = v.retenue !== undefined && v.retenue !== 0n;
    const montant = (x: bigint) => depuisUniteMineure(Number(x), p.decimales);
    // Les montants imprimés qui alimentent la formule, et ce que la pièce
    // imprimait à la place de la valeur déduite.
    const operandes = (sauf: string, aLaPlace: string | null): Record<string, string> => ({
      ...Object.fromEntries(champs.filter((c) => c.nom !== sauf).map((c) => [c.nom, c.brut])),
      imprime: aLaPlace ?? "",
    });
    const deduits: Deduction[] = [];
    if (tvaNonLue !== null && tva !== undefined)
      deduits.push({
        champ: "totals.vat",
        valeur: montant(tva),
        formule: avecRetenue
          ? "TVA = net + retenue − HT − droits, vérifiée par HT × taux"
          : "TVA = TTC − HT − droits, vérifiée par HT × taux",
        operandes: operandes("tva", tvaNonLue),
      });
    if (baseDuTauxNul)
      deduits.push({
        champ: "lines[0].base_ht",
        valeur: montant(v.hts[0]!),
        formule: avecRetenue
          ? "base = net + retenue − droits (taux nul)"
          : (entree.autres ?? []).length > 0
            ? "base = TTC − droits (taux nul)"
            : "base = TTC (taux nul, aucun droit)",
        operandes: operandes("", entree.bases[0]!.ht),
      });
    if (baseDeduite !== null)
      deduits.push({
        champ: `lines[${baseDeduite}].base_ht`,
        valeur: montant(v.hts[baseDeduite]!),
        formule: "base = HT du pied − autres bases, vérifiée par la TVA et le TTC",
        operandes: operandes("", entree.bases[baseDeduite]!.ht),
      });
    for (const nom of droitsDeduits) {
      const i = Number(nom.slice("autre".length));
      deduits.push({
        champ: `other_charges[${i}].amount`,
        valeur: montant(v.autres[i]!),
        formule: "droit = TTC − HT − TVA, égal au montant que fixe le paramétrage",
        operandes: operandes(nom, imprime.autres[i] ?? null),
      });
    }
    return {
      etat,
      montants: {
        bases: v.hts.map((h, i) => ({ ht: Number(h), taux: taux[i]! })),
        tva: tva === undefined ? null : Number(tva),
        autres: v.autres.map(Number),
        // Le dû avant la retenue : le net imprimé, plus ce qu'elle en retranche.
        ttc:
          v.ttc === undefined
            ? null
            : Number((ttcAvantLesDroits ? v.ttc + somme(v.autres) : v.ttc) + (v.retenue ?? 0n)),
        retenue: v.retenue === undefined ? null : Number(v.retenue),
      },
      imprime,
      confiance: confianceRendue,
      conventions: pris.map((c, i) => `${champs[i]!.nom} : ${c.convention}`),
      lecturesValides,
      totalNonLu,
      ligneNonLue: null,
      deduits,
      fermes: champs
        .filter((c) => !droitsDeduits.has(c.nom))
        .map((c) => entree.chemins?.[c.nom] ?? c.nom),
      parConvention,
      // Un droit taxable laissé hors de l'assiette se dit (« un droit taxable »).
      ...(assiette === "hors" && taxables.length > 0
        ? { droitsHorsAssiette: taxables.map((i) => entree.chemins?.[`autre${i}`] ?? `autre${i}`) }
        : {}),
      devise: p.code,
      raison: raisonRendue,
    };
  }
}

/**
 * La TVA d'une base, en unités mineures : arrondi(HT × taux), le taux lu comme
 * un rationnel exact — le calcul même qui vérifie la facture.
 */
/** Le taux du paramétrage est-il nul (EXPORT, EXO) ? Lu comme un rationnel exact. */
export function tauxNul(taux: string | number): boolean {
  return rationnel(taux)[0] === 0n;
}

export function tvaDeBase(htMineur: number, taux: string | number): number {
  const [num, den] = rationnel(taux);
  return Number(arrondi(BigInt(htMineur) * num, den));
}
