/**
 * Ce que la lecture a trouvé dans une pièce typée, regroupé pour être RELU : les soldes et les
 * lignes d'un relevé, les résolutions et les voix d'un procès-verbal.
 *
 * ================================================================== POURQUOI
 *
 * Recette du 27 novembre 2026 (OCR-26, OCR-27) : « Vérifier la lecture » ne montrait que
 * l'émetteur, la date et le total. Un relevé dont le solde final était faux, un PV dont une voix
 * était mal lue passaient sans que la personne puisse relire la somme. Le moteur inscrit déjà
 * chaque valeur, avec son statut (`capture.champs_lus`) ; cette vue les REGROUPE.
 *
 * ================================================================ CE QU'ELLE FAIT
 *
 * - Les champs se regroupent par RÔLE (`ref.grille_vue`, R3/R4) : aucun code de champ n'est écrit
 *   ici. Le résumé (soldes, quorum, affectation) vient par groupes ; les rangées (une par
 *   mouvement, une par résolution) par colonnes de rôles.
 * - Une valeur non lue reste NULLE : jamais zéro, jamais le silence.
 * - La FERMETURE d'un relevé se recompte sur les valeurs inscrites, en entiers (unités mineures) :
 *   ancien solde + crédits − débits = nouveau solde ; totaux imprimés = sommes des lignes ; et le
 *   statut de chaque ligne dit si son solde se déduit du précédent (le moteur l'a prouvé, le signe
 *   d'un solde de ligne n'étant pas inscrit). Pour un procès-verbal, elle reprend le statut de
 *   chaque résolution (voix = titres présents ou représentés). Ce qui ne se ferme pas est SIGNALÉ
 *   avec la ligne en cause : jamais corrigé, jamais deviné. Aucun verdict comptable ni juridique.
 *
 * Module pur : aucune base, aucun réseau. Les rôles qu'il connaît (`solde_initial`, `solde_final`,
 * `total_credits`, `total_debits`, `debit`, `credit`) sont le vocabulaire de `ref.grille_vue`.
 */
import {
  estUnFrais,
  GRANDEUR_TVA,
  reconnaitre,
  type LibelleDeFrais,
} from "./engines/banque/frais-de-ligne.ts";
import { totauxEnEcart } from "./engines/banque/totaux-du-releve.ts";

export type StatutDuChamp = "prouve" | "conforme" | "signale" | "absent" | "deduit" | "coupe";

/** Une ligne de `ref.grille_vue` : le champ de la grille qui porte un rôle de la vue. */
export interface RoleDeVue {
  readonly section: "resume" | "rangee";
  /** Le groupe du résumé (soldes, quorum…) ; nul pour une rangée. */
  readonly groupe: string | null;
  readonly role: string;
  readonly champ: string;
  /** Le champ qui dit le sens du montant (créditeur / débiteur), s'il y en a un. */
  readonly sensChamp: string | null;
  readonly ordre: number;
  /** Le type du champ de la grille : `montant` se met en forme, le reste se rend tel quel. */
  readonly type: string;
  /**
   * Nul : la valeur se rend en clair. n : seuls ses n derniers caractères (lettres et chiffres)
   * restent visibles ; 0 : entièrement masquée (`ref.grille_vue.masque`).
   */
  readonly masque?: number | null;
  /** Le domaine des valeurs d'une liste (`ref.concepts.domaine`) : l'écran nomme le code. */
  readonly domaine?: string | null;
  /** Le libellé du champ au référentiel, quand aucun rôle de la vue ne le nomme. */
  readonly libelle?: string | null;
  /** Le rôle est la somme des sorties de ces grandeurs de frais (`ref.grille_vue.grandeurs`). */
  readonly grandeurs?: readonly string[] | null;
}

/** La zone de la pièce qui porte une valeur : l'union des jetons qu'elle cite, sur sa page. */
export interface CitationDeLaVue {
  readonly page: number;
  readonly bbox: {
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
  };
}

/**
 * Le code réservé de `ref.grille_ecran` pour une pièce lue SANS grille : ni son titre ni sa
 * déclaration n'ont désigné de type (`20261231661810`). Son écran dit que le type n'est pas reconnu.
 */
export const GRILLE_DE_LA_PIECE_NON_RECONNUE = "sans_grille";

/** L'écran d'une famille de pièce, tel que `ref.grille_ecran` le décrit. */
export interface EcranDeLaFamille {
  readonly famille: string;
  /** Le groupe du résumé qui fait l'information clé ; nul pour le contrôle `type` (rien d'affirmé). */
  readonly groupeCle: string | null;
  /**
   * Ce qui se montre sous l'information clé. `type` : la pièce n'est pas reconnue, la personne
   * choisit son type (ce qui relance la lecture).
   */
  readonly controle: "matricule" | "fermeture" | "moteur" | "type";
  /** Dans l'ordre : `lecture`, `rangees`, `piece`, `suivi`, ou le code d'un groupe du résumé. */
  readonly onglets: readonly string[];
  /** La famille porte une échéance posée par le comptable : Malica ne la calcule jamais. */
  readonly echeancePosee: boolean;
}

/** Un champ tel que `capture.champs_lus` l'a inscrit. */
export interface ChampLuPourLaVue {
  readonly champ: string;
  readonly rang: number | null;
  readonly valeur: string | null;
  readonly statut: StatutDuChamp;
  readonly citation?: CitationDeLaVue | null;
  /** Le libellé de la valeur quand elle est un code de son domaine (le sens d'un solde). */
  readonly libelle?: string | null;
  /** La valeur est la parole d'une personne (`lecture-corrigee.ts`), plus celle du lecteur. */
  readonly corrige?: boolean;
}

export interface ValeurDeLaVue {
  readonly role: string;
  /** Le champ de la grille : ce que le crayon corrige. */
  readonly champ?: string;
  /** Son libellé au référentiel, quand aucun rôle de la vue ne le nomme. */
  readonly champLibelle?: string | null;
  /** Une personne a corrigé ou confirmé cette valeur. */
  readonly corrige?: boolean;
  /** Le type du champ de la grille : l'écran met en forme un montant, une date, un texte. */
  readonly type: string;
  /** Rendue pour l'écran (montant en décimal) ; nulle : non lue. */
  readonly valeur: string | null;
  /** Le sens du montant tel que la pièce le dit (« C », « D », « credit »), ou nul. */
  readonly sens: string | null;
  /** Le champ qui dit ce sens : un solde corrigé s'envoie avec lui, sinon il ne se ferme pas. */
  readonly sensChamp?: string | null;
  /** Le libellé du sens, quand il est un code de son domaine, dans la langue de l'écran. */
  readonly sensLibelle: string | null;
  /** Le libellé de la valeur, quand elle est un code de son domaine (la nature d'une ligne). */
  readonly libelle: string | null;
  readonly statut: StatutDuChamp | null;
  /** Masquée avant de quitter le serveur : la valeur rendue n'est qu'une fin de chaîne. */
  readonly masquee: boolean;
  readonly domaine: string | null;
  readonly citation: CitationDeLaVue | null;
  /** La valeur est la somme de ces lignes : elle se corrige sur elles, pas ici. */
  readonly lignes?: number;
  /** Les lignes que la somme devrait compter et dont le montant n'a pas été lu. */
  readonly manquantes?: number;
}

export interface RangeeDeLaVue {
  readonly rang: number;
  /** `signale` : le moteur a vu un écart ; `prouve` : une somme s'y ferme ; `lu` : ni l'un ni l'autre. */
  readonly statut: "prouve" | "signale" | "lu";
  /** Dans l'ordre de `colonnes`. */
  readonly valeurs: readonly ValeurDeLaVue[];
  /** Le solde que les lignes donnent jusqu'ici, signé ; nul sans solde de départ. */
  readonly soldeCalcule?: string | null;
}

/** Ce que donnent les lignes d'un relevé, à comparer à ce qu'il imprime. */
export interface CalculDeLaVue {
  readonly credits: string;
  readonly debits: string;
  /** Solde de départ + crédits − débits ; nul sans solde de départ. */
  readonly solde: string | null;
  /** Solde final imprimé − solde calculé ; nul si l'un des deux manque. */
  readonly ecart: string | null;
}

export interface FermetureDeLaVue {
  readonly statut: "prouvee" | "signalee" | "non_prouvee";
  /** La rangée en cause (la première dont le moteur signale l'écart), ou nul. */
  readonly rang: number | null;
  /** Ce qui ne se ferme : une ligne, les totaux imprimés, le nouveau solde. */
  readonly motif: "ligne" | "totaux" | "solde" | null;
  /** Pour `solde` : le nouveau solde imprimé et celui que les lignes donnent. */
  readonly attendu?: string;
  readonly calcule?: string;
}

export interface VueDeLaLecture {
  readonly grille: string;
  readonly groupes: readonly {
    readonly code: string;
    readonly valeurs: readonly ValeurDeLaVue[];
  }[];
  readonly colonnes: readonly string[];
  readonly rangees: readonly RangeeDeLaVue[];
  /** Une rangée sans aucune valeur, dans l'ordre de `colonnes` : ce qu'une ligne ajoutée porte. */
  readonly rangeeVide?: readonly ValeurDeLaVue[];
  /** Nulle : aucune rangée lue, rien à fermer. */
  readonly fermeture: FermetureDeLaVue | null;
  /** Nul : la grille n'a pas de soldes (un procès-verbal). */
  readonly calcul?: CalculDeLaVue | null;
  /** Nul : la grille n'a pas d'écran de famille, la pièce garde l'écran commun. */
  readonly ecran: EcranDeLaFamille | null;
}

export interface MiseEnFormeDeLaVue {
  /** Un montant en unités mineures (entier en chaîne) rendu en décimal de la devise. */
  readonly montant: (mineure: string) => string;
}

const ENTIER = /^-?\d+$/u;

/** Le caractère qui remplace ce qui est masqué. */
const MASQUE = "•••";

/**
 * Une valeur masquée : ses `visibles` derniers caractères alphanumériques, derrière un masque.
 * Une valeur trop courte pour garder quelque chose de caché se masque entière.
 */
export function masquer(valeur: string, visibles: number): string {
  const signes = [...valeur.replace(/[^\p{L}\p{N}]/gu, "")];
  if (visibles <= 0 || signes.length <= visibles) return MASQUE;
  return `${MASQUE} ${signes.slice(-visibles).join("")}`;
}

/** +1 pour un solde créditeur (« C », « créditeur »), −1 pour un débiteur, nul sinon. */
function signeDuSens(sens: string | null): 1n | -1n | null {
  if (sens === null) return null;
  if (/^\s*d/iu.test(sens)) return -1n;
  if (/^\s*c/iu.test(sens)) return 1n;
  return null;
}

export function construireLaVue(
  grille: string,
  roles: readonly RoleDeVue[],
  lus: readonly ChampLuPourLaVue[],
  mise: MiseEnFormeDeLaVue,
  ecran: EcranDeLaFamille | null = null,
  /** Les libellés de frais du référentiel, par rang : ils classent les lignes d'un relevé. */
  libelles: readonly Pick<LibelleDeFrais, "motif" | "grandeur" | "avecUnFraisDuJour">[] = [],
): VueDeLaLecture {
  const parOrdre = [...roles].sort((a, b) => a.ordre - b.ordre);
  const enTete = new Map<string, ChampLuPourLaVue>();
  const parRang = new Map<number, Map<string, ChampLuPourLaVue>>();
  for (const c of lus) {
    if (c.rang === null) enTete.set(c.champ, c);
    else {
      const m = parRang.get(c.rang) ?? new Map<string, ChampLuPourLaVue>();
      m.set(c.champ, c);
      parRang.set(c.rang, m);
    }
  }

  const valeurDe = (
    role: RoleDeVue,
    lu: ChampLuPourLaVue | undefined,
    sensLu: ChampLuPourLaVue | undefined,
  ) => {
    const sens = sensLu && sensLu.valeur !== null && sensLu.valeur !== "" ? sensLu.valeur : null;
    const brute = lu && lu.valeur !== null && lu.valeur !== "" ? lu.valeur : null;
    const masque = role.masque ?? null;
    const valeur =
      brute === null
        ? null
        : masque !== null
          ? masquer(brute, masque)
          : role.type === "montant" && ENTIER.test(brute)
            ? mise.montant(brute)
            : brute;
    return {
      role: role.role,
      champ: role.champ,
      champLibelle: role.libelle ?? null,
      corrige: lu?.corrige ?? false,
      type: role.type,
      valeur,
      sens: valeur === null ? null : sens,
      sensChamp: role.sensChamp,
      sensLibelle: valeur === null || sens === null ? null : (sensLu?.libelle ?? null),
      libelle: valeur === null || masque !== null ? null : (lu?.libelle ?? null),
      statut: lu ? lu.statut : null,
      masquee: valeur !== null && masque !== null,
      domaine: role.domaine ?? null,
      citation: valeur === null ? null : (lu?.citation ?? null),
    } satisfies ValeurDeLaVue;
  };

  // Le résumé, par groupes dans l'ordre où ils apparaissent.
  const groupes: { code: string; valeurs: ValeurDeLaVue[] }[] = [];
  const frais = fraisDesRangees(parOrdre, parRang, libelles);
  for (const role of parOrdre.filter((x) => x.section === "resume")) {
    const somme = role.grandeurs ? sommeDesFrais(role, frais, mise) : null;
    if (role.grandeurs && !somme) continue;
    const code = role.groupe ?? "";
    let g = groupes.find((x) => x.code === code);
    if (!g) groupes.push((g = { code, valeurs: [] }));
    if (somme) {
      g.valeurs.push(somme);
      continue;
    }
    const sensLu = role.sensChamp === null ? undefined : enTete.get(role.sensChamp);
    g.valeurs.push(valeurDe(role, enTete.get(role.champ), sensLu));
  }

  // Les rangées : une par rang où quelque chose a été lu.
  const rolesDeRangee = parOrdre.filter((x) => x.section === "rangee");
  const rangees: RangeeDeLaVue[] = [...parRang.keys()]
    .sort((a, b) => a - b)
    .map((rang) => {
      const champs = parRang.get(rang)!;
      const valeurs = rolesDeRangee.map((role) =>
        valeurDe(role, champs.get(role.champ), undefined),
      );
      const statuts = valeurs.map((v) => v.statut);
      const statut: RangeeDeLaVue["statut"] = statuts.includes("signale")
        ? "signale"
        : statuts.includes("prouve")
          ? "prouve"
          : "lu";
      return { rang, statut, valeurs };
    })
    .filter((r) => r.valeurs.some((v) => v.valeur !== null));

  const { calcul, soldes } = calculer(parOrdre, enTete, parRang, mise);
  return {
    grille,
    groupes,
    colonnes: rolesDeRangee.map((x) => x.role),
    rangeeVide: rolesDeRangee.map((role) => valeurDe(role, undefined, undefined)),
    rangees: rangees.map((r) => ({ ...r, soldeCalcule: soldes.get(r.rang) ?? null })),
    calcul,
    fermeture: fermer(parOrdre, enTete, parRang, rangees, mise),
    ecran,
  };
}

/**
 * La grandeur d'un montant : c'est sa colonne, ou son sens, qui dit s'il entre ou s'il sort. Un
 * signe saisi au crayon n'y change rien, comme pour le moteur (`rejugerLeReleve`).
 */
const entier = (v: string | null | undefined): bigint | null => {
  if (v === null || v === undefined || !ENTIER.test(v)) return null;
  const n = BigInt(v);
  return n < 0n ? -n : n;
};

interface FraisDUneRangee {
  readonly grandeur: string;
  /** Nul : la ligne est un frais, et son montant n'a pas été lu. */
  readonly montant: bigint | null;
  readonly statut: StatutDuChamp;
}

/**
 * Les sorties d'un relevé dont le libellé répond au référentiel des frais. Une entrée n'en est pas
 * une ; une ligne sans aucun montant lu en est une, et le dit.
 */
function fraisDesRangees(
  roles: readonly RoleDeVue[],
  parRang: ReadonlyMap<number, ReadonlyMap<string, ChampLuPourLaVue>>,
  libelles: readonly Pick<LibelleDeFrais, "motif" | "grandeur" | "avecUnFraisDuJour">[],
): FraisDUneRangee[] {
  const de = (role: string) => roles.find((x) => x.role === role && x.section === "rangee")?.champ;
  const [champLibelle, champDebit, champCredit] = [de("libelle"), de("debit"), de("credit")];
  const champDate = de("date");
  if (!champLibelle || !champDebit) return [];
  const reconnues = [...parRang.values()].flatMap((champs) => {
    const debit = champs.get(champDebit);
    const montant = entier(debit?.valeur);
    const label = champs.get(champLibelle)?.valeur;
    const entree = champCredit === undefined ? null : entier(champs.get(champCredit)?.valeur);
    if (!label || montant === 0n || (montant === null && entree)) return [];
    const reconnu = reconnaitre({ label, reference: null }, libelles);
    return reconnu
      ? [
          {
            libelle: reconnu,
            jour: (champDate && champs.get(champDate)?.valeur) || null,
            grandeur: reconnu.grandeur,
            montant,
            statut: debit?.statut ?? ("signale" as const),
          },
        ]
      : [];
  });
  const imprime = (f: FraisDUneRangee) => f.montant?.toString() ?? null;
  return reconnues.filter((f) =>
    estUnFrais(
      f.libelle,
      imprime(f),
      reconnues
        .filter((x) => x.grandeur !== GRANDEUR_TVA && x.jour !== null && x.jour === f.jour)
        .map(imprime),
    ),
  );
}

/** Une somme de lignes n'est pas plus sûre que la moins sûre d'entre elles. Nulle : aucune ligne. */
function sommeDesFrais(
  role: RoleDeVue,
  frais: readonly FraisDUneRangee[],
  mise: MiseEnFormeDeLaVue,
): ValeurDeLaVue | null {
  const siennes = frais.filter((f) => role.grandeurs?.includes(f.grandeur));
  if (siennes.length === 0) return null;
  const lues = siennes.filter((f) => f.montant !== null);
  const manquantes = siennes.length - lues.length;
  const sures =
    manquantes === 0 && siennes.every((f) => f.statut === "prouve" || f.statut === "conforme");
  return {
    role: role.role,
    type: role.type,
    valeur:
      lues.length === 0
        ? null
        : mise.montant(lues.reduce((s, f) => s + (f.montant ?? 0n), 0n).toString()),
    sens: null,
    sensLibelle: null,
    libelle: null,
    statut: !sures
      ? "signale"
      : siennes.every((f) => f.statut === "prouve")
        ? "prouve"
        : "conforme",
    masquee: false,
    domaine: null,
    citation: null,
    lignes: lues.length,
    ...(manquantes > 0 ? { manquantes } : {}),
  };
}

/** Un solde de l'en-tête, signé par son sens ; zéro n'en a pas besoin. Nul : illisible. */
function soldeDEnTete(
  role: RoleDeVue | undefined,
  enTete: ReadonlyMap<string, ChampLuPourLaVue>,
): bigint | null {
  if (!role) return null;
  const v = entier(enTete.get(role.champ)?.valeur);
  if (v === null || v === 0n) return v;
  const sens = signeDuSens(
    role.sensChamp === null ? null : (enTete.get(role.sensChamp)?.valeur ?? null),
  );
  return sens === null ? null : v * sens;
}

/** Les sommes des lignes et le solde après chacune, pour une grille qui porte des soldes. */
function calculer(
  roles: readonly RoleDeVue[],
  enTete: ReadonlyMap<string, ChampLuPourLaVue>,
  parRang: ReadonlyMap<number, ReadonlyMap<string, ChampLuPourLaVue>>,
  mise: MiseEnFormeDeLaVue,
): { calcul: CalculDeLaVue | null; soldes: ReadonlyMap<number, string> } {
  const de = (role: string, section: RoleDeVue["section"]) =>
    roles.find((x) => x.role === role && x.section === section);
  const debit = de("debit", "rangee");
  const credit = de("credit", "rangee");
  const soldes = new Map<number, string>();
  if (!de("solde_final", "resume") || (!debit && !credit)) return { calcul: null, soldes };
  const depart = soldeDEnTete(de("solde_initial", "resume"), enTete);
  const final = soldeDEnTete(de("solde_final", "resume"), enTete);
  let credits = 0n;
  let debits = 0n;
  for (const rang of [...parRang.keys()].sort((a, b) => a - b)) {
    const champs = parRang.get(rang)!;
    credits += (credit && entier(champs.get(credit.champ)?.valeur)) || 0n;
    debits += (debit && entier(champs.get(debit.champ)?.valeur)) || 0n;
    if (depart !== null) soldes.set(rang, mise.montant((depart + credits - debits).toString()));
  }
  const solde = depart === null ? null : depart + credits - debits;
  return {
    calcul: {
      credits: mise.montant(credits.toString()),
      debits: mise.montant(debits.toString()),
      solde: solde === null ? null : mise.montant(solde.toString()),
      ecart: solde === null || final === null ? null : mise.montant((final - solde).toString()),
    },
    soldes,
  };
}

function fermer(
  roles: readonly RoleDeVue[],
  enTete: Map<string, ChampLuPourLaVue>,
  parRang: Map<number, Map<string, ChampLuPourLaVue>>,
  rangees: readonly RangeeDeLaVue[],
  mise: MiseEnFormeDeLaVue,
): FermetureDeLaVue | null {
  if (rangees.length === 0) return null;
  const signalee = rangees.find((r) => r.statut === "signale");
  const toutesProuvees = rangees.every((r) => r.statut === "prouve");
  const ligne: FermetureDeLaVue = {
    statut: "signalee",
    rang: signalee?.rang ?? null,
    motif: "ligne",
  };

  const champDuRole = (role: string, section: RoleDeVue["section"]) =>
    roles.find((x) => x.role === role && x.section === section);
  const final = champDuRole("solde_final", "resume");
  const aDesSoldes =
    final !== undefined &&
    rangees.length > 0 &&
    (champDuRole("debit", "rangee") !== undefined || champDuRole("credit", "rangee") !== undefined);
  // Sans soldes (procès-verbal) : ce que le moteur a prouvé rangée par rangée.
  if (!aDesSoldes) {
    if (signalee) return ligne;
    return toutesProuvees
      ? { statut: "prouvee", rang: null, motif: null }
      : { statut: "non_prouvee", rang: null, motif: null };
  }
  if (signalee) return ligne;

  const imprime = (role: string): bigint | null => {
    const r = champDuRole(role, "resume");
    return r ? entier(enTete.get(r.champ)?.valeur) : null;
  };
  const somme = (role: string): bigint => {
    const r = champDuRole(role, "rangee");
    if (!r) return 0n;
    let s = 0n;
    for (const champs of parRang.values()) s += entier(champs.get(r.champ)?.valeur) ?? 0n;
    return s;
  };
  const sCredits = somme("credit");
  const sDebits = somme("debit");

  // Les totaux imprimés se retrouvent dans les lignes, ancien solde repris ou non.
  const depart = soldeDEnTete(champDuRole("solde_initial", "resume"), enTete);
  const enEcart = totauxEnEcart({
    imprimes: { credits: imprime("total_credits"), debits: imprime("total_debits") },
    sommes: { credits: sCredits, debits: sDebits },
    ancienSolde: depart,
  });
  if (enEcart.length > 0) return { statut: "signalee", rang: null, motif: "totaux" };

  const attendu = soldeDEnTete(final, enTete);
  if (depart === null || attendu === null)
    return { statut: "non_prouvee", rang: null, motif: null };
  const calcule = depart + sCredits - sDebits;
  if (calcule !== attendu)
    return {
      statut: "signalee",
      rang: null,
      motif: "solde",
      attendu: mise.montant(attendu.toString()),
      calcule: mise.montant(calcule.toString()),
    };
  return toutesProuvees
    ? { statut: "prouvee", rang: null, motif: null }
    : { statut: "non_prouvee", rang: null, motif: null };
}
