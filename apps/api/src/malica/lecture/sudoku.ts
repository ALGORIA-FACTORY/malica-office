/**
 * LE SUDOKU, BRANCHÉ — la désignation des montants par la preuve.
 *
 * ================================================================ CE QU'IL FAIT
 *
 * Les nombres d'une facture se désignent eux-mêmes : parmi toutes les
 * affectations des montants lus aux champs de la grille, celle qui ferme
 * l'arithmétique de la pièce (HT + TVA + droits = TTC, base × taux = TVA par
 * taux, droit fixe du pack…) est la lecture. Une seule : elle est PROUVÉE et
 * elle remplace la désignation des montants. Aucune ou plusieurs : rien ne
 * change, et la pièce garde la désignation du modèle avec ses contrôles.
 *
 * Contrat : `MEMOIRE-DU-PROJET.md`. Moteur : `@malica/sudoku`.
 *
 * ========================================================= CE QU'IL NE FAIT PAS
 *
 * - Il ne LIT aucun montant (règle ① de la fabrique). Les lectures viennent du
 *   treillis existant (`treillisMontant`) et des dates de `normalizeDate` ; il
 *   rend des désignations (page, ordinal), et l'aval de R2 relit les valeurs
 *   dans le plan, exactement comme pour le modèle et la recette.
 * - Il ne porte aucune constante réglementaire (R4) : la grille, ses preuves,
 *   les taux, les droits et les formats viennent de la base, par le pack.
 * - Il ne tranche ni l'émetteur, ni la date, ni le sens de la pièce : ce ne
 *   sont pas des montants, aucune arithmétique ne les prouve. Ils restent
 *   désignés par la chaîne existante.
 * - Il ne choisit pas encore le TYPE de document : la lecture citée lit des
 *   factures (contrat extract.v1), donc la grille « facture ». Le routage
 *   par type viendra avec les preuves des autres familles, banc par banc.
 *
 * ============================================================ SANS RÉGRESSION
 *
 * Un sudoku qui échoue — moteur absent, grille illisible, plafond atteint — ne
 * prive personne de sa lecture : il crie dans le journal et rend la lecture
 * telle qu'il l'a reçue. La seule décision de repli est vers le chemin éprouvé.
 */

import { grilleDeLaPiece, type ReglesDuTitre } from "./hors-facture/le-titre-designe-la-grille.ts";
import {
  jetonsDuReleveARelire,
  lireLaPieceTypee,
  OP_DU_RELEVE,
  relireLesJetonsDuReleve,
  type PieceTypee,
} from "./hors-facture/lecture-typee.ts";
import {
  affirmesParLaSecondeSeule,
  lectureTypeeEchouee,
  nomSelonLaFiche,
  secondeTypeeRetenue,
  type LectureTypee,
} from "./hors-facture/seconde-lecture.ts";
import { valeurDesignee } from "./hors-facture/designer-les-champs.ts";
import { relireLesCasesDuMatricule, type CasesDuMatricule } from "./cases-de-la-carte.ts";
import type { MotifDeLecture } from "./hors-facture/lecture-par-motifs.ts";
import { cleDeControle } from "@malica/socle/cle-de-controle";
import { lettreDeControle, normaliserMatricule } from "@malica/socle/matricule";
import { comparable } from "@malica/socle/mot-comparable";
import type { DeviseLue } from "@malica/socle/montant-imprime";
import type { ReadFlag } from "@malica/socle/ports/malica";
import { depuisUniteMineure } from "@malica/socle/somme-decimale";
import {
  resoudre,
  type Cite,
  type Connus,
  type EntreeDuSudoku,
  type Grille,
  type EntreeDuReleve,
  type JetonDuSudoku,
  type LectureDeMontant,
  type LexiqueDesLignes,
  type MarqueDuSudoku,
  type OmbreDuSudoku,
  type PackDuSudoku,
  type RefDeJeton,
  type SortieDuSudoku,
  type ChampDeGrille,
} from "@malica/sudoku";

import type { AppelApi } from "../appel-local.ts";
import type { Requete } from "../../db.ts";
import { dateDeLaPiece } from "../../depots/dates.ts";
import { REFERENCE_DE_L_IDENTIFIANT_ETRANGER } from "../../fabrique/recette.ts";
import {
  constatsDuMoteur,
  lignesNonRapprochees,
  totauxContredits,
  type RolesDesConstats,
} from "../../scan/constats-du-moteur.ts";
import type { ReglagesResolus } from "../../scan/reglages-comptables.ts";

import type { VerdictDuSudoku } from "./etapes-de-lecture.ts";
import {
  cleDeJeton,
  datesDuPlan,
  datesHorsPiece,
  identifiantsDuPlan,
  lettresDuPlan,
} from "./experts.ts";
import { treillisMontant } from "./montants.ts";
import {
  jetonsDeLaZone,
  type DemandeHauteDefinition,
  type SuiteDeLaDemande,
} from "./relecture-haute-definition.ts";
import {
  PASSES_PROMOUVABLES,
  enDesaccord,
  lignesSansPreuve,
  promouvoirLOmbre,
  sansChampProuve,
  type PasseDOmbre,
} from "./ombre-promue.ts";
import { geometrieDeLaPage, relireDesCellules } from "./paddle.ts";
import {
  arabeSurLaRangee,
  avecLesCasesRelues,
  avecLesConfirmations,
  avecLesDuelsRelus,
  avecLesLecturesDeLIa,
  casesDeduitesARelire,
  confirmablesEnArabe,
  jetonsALireParLIa,
  avecLesRelectures,
  cellulesContredites,
  jetonsDEnTeteARelire,
  jetonsEnDuel,
} from "./relecture.ts";
import { lireLesReglesDeLecture, type ReglesDeLecture } from "./regles-de-lecture.ts";
import {
  dansLaVue,
  resolveFromTokenPlan,
  type ConventionDeDate,
  type PageToken,
  type TokenRef,
} from "./token-plan.ts";
import { reperesQuiNommentLeClient } from "./repere-du-client.ts";
import {
  octetsDuDataUrl,
  type BornesDeLecture,
  type Lecteur,
  type PageLue,
  type Releve,
  type VisionRead,
  type VisionSelection,
} from "./vision.ts";
import { jetonDouteux } from "./lexique.ts";
import type { LectureDeZone } from "./zones-par-ia.ts";

/** La grille de la lecture citée : elle lit des factures (voir l'en-tête). */
export const GRILLE_DE_LA_LECTURE_CITEE = "facture";

/* ================================================ LES RÔLES DES CHAMPS (§2) = */

/** Un nom de champ d'une expression, sans son « ? » de champ facultatif. */
/**
 * La boîte d'un jeton dans l'IMAGE REÇUE, celle qu'on découpe pour le modèle de vision. Une photo
 * que l'OCR a redressée a ses jetons dans la page redressée : l'homographie (`versLaPhoto`) les
 * ramène dans la photo, comme pour la citation (`dansLaVue`). Sans elle, la boîte telle quelle.
 */
function boiteDansLaPhoto(t: PageToken): readonly [number, number, number, number] {
  const b = dansLaVue({ x0: t.x0, y0: t.y0, x1: t.x1, y1: t.y1 }, t.versLaPhoto);
  return [b.x0, b.y0, b.x1, b.y1] as const;
}

function nomDuChamp(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v.replace(/\?$/u, "") : null;
}

/** L'expression d'une preuve, lue comme un objet (le moteur en a vérifié la forme). */
function expressionDe(
  p: Pick<Grille["preuves"][number], "expression">,
): Readonly<Record<string, unknown>> {
  return p.expression !== null && typeof p.expression === "object"
    ? (p.expression as Record<string, unknown>)
    : {};
}

/**
 * Les champs que la sélection de la chaîne connaît, DÉDUITS des preuves de la
 * grille — aucun code de champ n'est écrit ici :
 *
 *   - `groupe_taux` : la base et le montant par taux, et le total des bases (le HT) ;
 *   - `somme` au rôle `ttc` : le TTC que la chaîne reçoit, variante par variante
 *     (le net à payer, quand le TTC est imprimé avant le timbre) ;
 *   - `lignes` : la cellule de chaque colonne du tableau, par la clé du moteur.
 */
export interface ChampsDeLaGrille {
  readonly ht: string | null;
  readonly base: string | null;
  readonly tva: string | null;
  readonly ttc: readonly { readonly variante: string | null; readonly champ: string }[];
  /**
   * La retenue à la source déduite du total au rôle `ttc` (attribut `retenue`
   * de la preuve `somme`, M04) : quand elle est imprimée, ce total est le net
   * à payer qu'elle laisse.
   */
  readonly retenue: readonly {
    readonly variante: string | null;
    readonly champ: string;
    /**
     * Le sens que l'équation de la variante donne à la retenue, lu dans ses parties :
     * « -montant » est retranchée (le montant s'imprime sans signe), « montant » est
     * additionnée avec son signe imprimé. `null` quand la preuve ne la place pas dans ses
     * parties : aucun sens n'est alors posé, jamais supposé.
     */
    readonly sens: "deducted" | "printed" | null;
  }[];
  /** Le champ du montant en lettres (preuve `lettres`), s'il y en a une. */
  readonly lettres: string | null;
  /** Clé de la sortie du moteur (`quantite`, `prix`…) → code du champ de la grille. */
  readonly lignes: Readonly<Record<string, string>>;
}

export function champsDeLaGrille(grille: Grille): ChampsDeLaGrille {
  const preuves = grille.preuves.map((p) => ({ p, e: expressionDe(p) }));
  const groupe = preuves.find((x) => x.e["op"] === "groupe_taux")?.e;
  const lignes = preuves.find((x) => x.e["op"] === "lignes")?.e;
  return {
    ht: nomDuChamp(groupe?.["total_base"]),
    base: nomDuChamp(groupe?.["base"]),
    tva: nomDuChamp(groupe?.["montant"]),
    lettres: nomDuChamp(preuves.find((x) => x.e["op"] === "lettres")?.e["champ"]),
    ttc: preuves.flatMap(({ p, e }) => {
      const champ = e["op"] === "somme" && e["role"] === "ttc" ? nomDuChamp(e["total"]) : null;
      return champ ? [{ variante: p.variante ?? null, champ }] : [];
    }),
    retenue: preuves.flatMap(({ p, e }) => {
      const champ = e["op"] === "somme" && e["role"] === "ttc" ? nomDuChamp(e["retenue"]) : null;
      if (!champ) return [];
      const parties = Array.isArray(e["parties"]) ? (e["parties"] as unknown[]) : [];
      const retranchee = parties.some(
        (x) => typeof x === "string" && nomDuChamp(x) === `-${champ}`,
      );
      const additionnee = parties.some((x) => nomDuChamp(x) === champ);
      return [
        {
          variante: p.variante ?? null,
          champ,
          sens: retranchee ? "deducted" : additionnee ? "printed" : null,
        } as const,
      ];
    }),
    lignes: Object.fromEntries(
      Object.entries(lignes ?? {}).flatMap(([cle, v]) => {
        const champ = cle === "op" ? null : nomDuChamp(v);
        return champ ? [[cle, champ]] : [];
      }),
    ),
  };
}

/* ======================================================== LES JETONS (§3) === */

/**
 * Le plan de jetons, au format du moteur.
 *
 * Une lecture décimale IMPRIMÉE est FORTE ; « milliers », « entier » et la
 * virgule perdue sont des lectures de repli, que le moteur n'accepte que si aucune solution forte
 * n'existe. C'est la distinction mesurée sur le banc : sans elle, une quantité
 * ou une année devient un montant qui ferme une somme par hasard.
 */
// « ٫ » est le séparateur décimal arabe (U+066B).
const SEPARATEUR = /[.,\u066B]/u;

export function jetonsDuSudoku(
  plan: readonly PageToken[],
  devise: DeviseLue,
  /**
   * Les règles de lecture du pack, la grille dont la preuve `lettres` nomme le champ, et
   * les formats d'identifiants du pack (`ref.identifiant_formats`), quand on les a.
   */
  contexte: Pick<ContexteDuSudoku, "regles" | "grille" | "datesHorsPiece"> & {
    readonly pack?: Pick<ContexteDuSudoku["pack"], "formats">;
  },
  /**
   * Le relevé vient d'un lecteur GÉNÉRATIF (`vision`, le modèle des cas difficiles) : il ne
   * donne aucune confiance, et un jeton sans confiance passe pour exact (la couche de texte
   * d'un PDF). Or un modèle récrit ce qu'il lit avec assurance — « Cartouche d'encore »,
   * « Sismara » pour « Sidmara », une date en 2066, un nom arabe remplacé par son libellé
   * (banc d'un modèle de vision, 8 novembre 2026 : 80 valeurs fausses affirmées). Chacun de ses mots est
   * donc DOUTEUX : un texte qu'aucun calcul ne prouve se montre, signalé, jamais affirmé.
   */
  lecteurGeneratif = false,
  /**
   * Les jetons viennent de la couche de texte d'un PDF : chaque mot est le texte exact de la
   * pièce, et les confusions d'un OCR (`jetonDouteux` : « I15 » pour « 115 ») ne s'y
   * appliquent pas. Pilote, 23 décembre 2026 : le numéro « …-I15-… » d'une facture
   * électronique restait « à vérifier » pour une confusion qu'aucun OCR n'avait pu faire.
   */
  texteExact = false,
): JetonDuSudoku[] {
  const lues = datesDuPlan(plan, contexte.regles);
  // Une date de naissance n'est la date d'aucun champ qui ne la demande pas : le moteur ne la
  // reçoit pas (`datesHorsPiece`).
  const horsPiece = datesHorsPiece(plan, lues, contexte.datesHorsPiece ?? []);
  const dates = lues.map((d, i) => (horsPiece.has(i) ? { date: null } : d));
  const identifiants = identifiantsDuPlan(plan, contexte.regles, contexte.pack?.formats ?? {});
  const lettres = lettresDuPlan(plan, contexte.regles, contexte.grille, devise);
  // La couche de texte d'un PDF porte les chiffres arabes eux-mêmes ; aucun autre lecteur n'est
  // cru sur eux (`treillisMontant`).
  const lecteur = texteExact ? "pdf-text" : undefined;
  return plan.map((t, i) => ({
    page: t.page,
    ordinal: t.ordinal,
    texte: t.text,
    x0: t.x0,
    y0: t.y0,
    x1: t.x1,
    y1: t.y1,
    ...(typeof t.confidence === "number" ? { confiance: t.confidence } : {}),
    // Un jeton qu'un modèle de vision a lu dans une zone découpée (`zones-par-ia.ts`) est douteux
    // comme tout mot d'un lecteur génératif : seul le calcul le prouve.
    // Un jeton qu'une relecture a contredit (`avecLesDuelsRelus`) l'est aussi.
    ...(lecteurGeneratif || t.luPar || t.douteux || (!texteExact && jetonDouteux(t.text))
      ? { douteux: true }
      : {}),
    ...(typeof t.faible === "number" ? { faible: t.faible } : {}),
    ...(typeof t.manque === "number" ? { manque: t.manque } : {}),
    ...(t.relu ? { relu: true } : {}),
    montants: montantsDuJeton(t.text, devise, t.luPar ? undefined : lecteur),
    ...dates[i]!,
    ...(identifiants[i]!.length > 0 ? { identifiants: identifiants[i]! } : {}),
    ...(lettres.has(cleDeJeton(t)) ? { lettres: lettres.get(cleDeJeton(t))! } : {}),
    ...decoupesDe(t.text, devise),
  }));
}

/**
 * Les lectures d'un jeton pour le moteur. « 16000 » se lit aussi 16,000 (virgule
 * perdue) : le treillis l'appelle décimale, mais aucun séparateur n'est imprimé. Elle
 * reste faible.
 *
 * Un point ou une virgule APRÈS des décimales complètes (« 534,443. », la ponctuation de
 * la phrase collée par l'OCR) : le lecteur unique refuse le texte, un montant finit par
 * un chiffre (« 8, » n'est pas fini). Ici les décimales de la devise sont toutes
 * imprimées : le texte sans sa marque finale se lit, en lecture FAIBLE — c'est
 * l'arithmétique de la pièce qui la retient ou non. Banc sans IA du 4 novembre 2026,
 * algoria-018 : « 19 % 2 812,858 534,443. », la TVA d'un taux perdue, la pièce non
 * prouvée.
 */
function montantsDuJeton(texte: string, devise: DeviseLue, lecteur?: Lecteur): LectureDeMontant[] {
  const lues = lecturesDuTexte(texte, devise, lecteur);
  return [...lues, ...substitutionsUnSept(texte, devise, lues)];
}

function lecturesDuTexte(texte: string, devise: DeviseLue, lecteur?: Lecteur): LectureDeMontant[] {
  const lues = treillisMontant(texte, devise, lecteur).map((h) => ({
    v: h.millimes,
    forte: h.lecture === "decimale" && SEPARATEUR.test(texte),
  }));
  if (lues.length > 0 || devise.decimales === 0) return lues;
  const complete = new RegExp(`[.,]\\d{${devise.decimales}}[.,]$`, "u");
  if (!complete.test(texte.trim())) return lues;
  return treillisMontant(texte.trim().slice(0, -1), devise)
    .filter((h) => h.lecture === "decimale")
    .map((h) => ({ v: h.millimes, forte: false }));
}

/**
 * Les lectures obtenues en échangeant « 1 » et « 7 » — la faute d'OCR la plus fréquente
 * (diagnostic du 8 novembre 2026 : « 7.971,144 » lu « 7.971,744 », « 41,304 » lu
 * « 91,304 », le timbre « 1,000 » lu « 7,000 » ; mesuré : +7 pièces prouvées, 0 faux
 * de montant). Elles sont PROPOSÉES pour tout texte qui porte ces chiffres ; le moteur ne
 * les retient que si le jeton est incertain au sens du pack, et toujours faibles : c'est
 * l'arithmétique de la pièce qui choisit (règle ①, le moteur ne lit pas). Au plus quatre
 * positions échangées (quinze variantes) : « 7.971,144 » en a quatre ; au-delà, le jeton
 * est une suite de chiffres, pas un montant mal lu.
 */
const POSITIONS_SUBSTITUABLES = 4;

function substitutionsUnSept(
  texte: string,
  devise: DeviseLue,
  deja: readonly LectureDeMontant[],
): LectureDeMontant[] {
  const positions = [...texte].flatMap((c, i) => (c === "1" || c === "7" ? [i] : []));
  if (positions.length === 0 || positions.length > POSITIONS_SUBSTITUABLES) return [];
  const connues = new Set(deja.map((l) => l.v));
  const variantes: LectureDeMontant[] = [];
  const lettres = [...texte];
  // Chaque sous-ensemble non vide de positions : 2^n − 1 variantes, n ≤ 3.
  for (let masque = 1; masque < 1 << positions.length; masque++) {
    const variante = [...lettres];
    positions.forEach((pos, k) => {
      if (masque & (1 << k)) variante[pos] = variante[pos] === "1" ? "7" : "1";
    });
    for (const l of lecturesDuTexte(variante.join(""), devise)) {
      if (connues.has(l.v)) continue;
      connues.add(l.v);
      variantes.push({ v: l.v, forte: false, substituee: true });
    }
  }
  return variantes;
}

/**
 * Les COUPES possibles d'un jeton où l'OCR a collé deux cellules voisines :
 * « 12400,000 » peut être « 1 » | « 2400,000 » (quantité, prix). Chaque partie
 * est lue par le lecteur de montants de production, ici, jamais par le moteur
 * (règle ①). Le moteur ne s'en sert que si la géométrie du tableau et le
 * calcul l'exigent (lecture middle-out) ; sinon il les ignore.
 *
 * Seulement un nombre sans espace, dont la partie gauche est un entier d'un à
 * trois chiffres et la droite un montant à décimales imprimées. Mesuré le
 * 1er novembre 2026 (jeu de 50 achats, pièce 11).
 */
function decoupesDe(
  texte: string,
  devise: DeviseLue,
): { decoupes?: { coupe: number; gauche: number; droite: { v: number; forte: boolean }[] }[] } {
  const brut = texte.trim();
  if (!/^\d{4,}[.,]\d+$/u.test(brut)) return {};
  const decoupes = [];
  for (let k = 1; k <= 3; k++) {
    const gauche = brut.slice(0, k);
    const droite = brut.slice(k);
    if (/^0/u.test(droite)) continue;
    const g = treillisMontant(gauche, devise).find((h) => h.lecture === "entier");
    const d = treillisMontant(droite, devise)
      .filter((h) => h.lecture === "decimale")
      .map((h) => ({ v: h.millimes, forte: SEPARATEUR.test(droite) }));
    if (g && d.length > 0) decoupes.push({ coupe: k, gauche: g.millimes, droite: d });
  }
  return decoupes.length > 0 ? { decoupes } : {};
}

/* ===================================================== LA GRILLE ET LE PACK = */

export interface ContexteDuSudoku {
  /** Le jour où les règles se lisent : la date de la pièce, à défaut sa réception. */
  readonly jour: string;
  /**
   * Les essais en mode ombre (`lecture.ombre_*`) : transmis au moteur, sans effet sur la
   * décision ; une passe d'ombre rend sa sortie à part (`ombre` de la sortie), que l'API ne
   * lit pas. Absent : aucun essai.
   */
  readonly ombre?: OmbreDuSudoku;
  /**
   * Le plafond dur de la recherche relâchée des Lots 6 et 7 (`lecture.plafond_recherche_relachee`) :
   * le nombre de montants du pied au plus qu'un champ relâché peut prendre. Lu seulement quand
   * l'une de ces passes est allumée ; absent, elles s'abstiennent (le moteur n'a aucune valeur
   * de repli).
   */
  readonly plafondRechercheRelachee?: number;
  /**
   * Les passes d'ombre PROMUES (`lecture.promue_<passe>` à 1) : leur sortie tient lieu de la
   * sortie active, par la règle du banc (`promouvoirLOmbre`). Une passe promue doit aussi être
   * allumée (`lecture.ombre_<passe>`), sans quoi elle ne rejoue rien et l'actif reste. Seule la
   * grille de la facture en reçoit. Absent ou vide : la décision reste celle du moteur actif.
   */
  readonly passesPromues?: readonly PasseDOmbre[];
  /**
   * Relire en grand la zone que le moteur signale (`lecture.relecture_haute_definition` à 1,
   * `relecture-haute-definition.ts`). Éteinte, la demande s'inscrit au parcours et rien ne se relit.
   */
  readonly relectureHauteDefinition?: boolean;
  readonly grille: Grille;
  readonly pack: PackDuSudoku;
  /** Les formes juridiques du pack : le nom d'un tiers se compare sans elles. */
  readonly formesJuridiques: readonly string[];
  /** Comment le pack écrit une date, un matricule et un montant en lettres. */
  readonly regles: ReglesDeLecture;
  /**
   * La borne de l'image lue pour cette grille quand son type est connu avant la lecture (la
   * carte fiscale) : celle de la grille (`ref.grilles.cote_de_lecture`), sinon celle du pack
   * (`lecture.cote_de_lecture`).
   */
  readonly coteDeLecture: number;
  /**
   * Cadrer la feuille avant la borne quand le type est connu avant la lecture
   * (`ref.grilles.cadrer_la_feuille`, la carte fiscale). Absent : l'image est lue entière.
   */
  readonly cadrerLaFeuille?: boolean;
  /**
   * Les premières pages d'un PDF relues en image pour cette grille (`ref.grilles.pages_max`,
   * vingt pour un relevé), sinon celles du pack (`lecture.pages_max`).
   */
  readonly pagesMax?: number;
  /**
   * Ce que la base dit des relevés, quand la grille a un solveur de relevé (`op: releve`) :
   * natures d'opération, banques par leur code, mots d'une enseigne de banque.
   */
  readonly releve?: Pick<EntreeDuReleve, "natures" | "banques" | "mots_de_banque">;
  /**
   * Ce que l'écriture exige de prouvé pour lire la pièce SANS AUCUN MODÈLE
   * (`ref.lecture_sans_ia`). Absent ou vide : la porte ne s'ouvre jamais.
   */
  readonly exigencesSansIa?: readonly ExigenceSansIa[];
  /**
   * Les titres imprimés qui désignent la grille d'un type (`ref.formes_des_valeurs`, domaines
   * `grille_du_titre` et, pour la facture, `titre_de_la_grille`) : la pièce se lit par la grille
   * de son titre, la grille « facture » à défaut. Le titre de la facture concourt : « FACTURE »
   * en tête l'emporte sur un « Bon de livraison » cité dans le corps.
   */
  readonly titresDeGrille?: readonly { readonly grille: string; readonly forme: string }[];
  /** Le découpage de la page en blocs et le départage des titres (`ref.socle_params`). */
  readonly reglesDuTitre?: ReglesDuTitre;
  /**
   * Les motifs de lecture de la grille (`ref.grille_motifs`) : ce que le moteur arithmétique
   * ne lit pas, une phrase l'écrit (`hors-facture/lecture-par-motifs.ts`).
   */
  readonly motifsDeLecture?: readonly MotifDeLecture[];
  /**
   * Les tournures d'une date étrangère à la pièce (`ref.formes_des_valeurs`, domaine
   * `date_hors_piece` : « Date de naissance », « né le »), moins celles qu'un champ de date de la
   * grille porte en repère : une grille qui demande une date de naissance la lit.
   */
  readonly datesHorsPiece?: readonly string[];
  /**
   * Les grilles en vigueur et le type de document qu'elles lisent (`ref.grilles.document_type`) :
   * le type que la personne a DÉCLARÉ désigne la grille de la pièce quand aucun titre ne le fait
   * (`grilleDeLaPiece`).
   */
  readonly grillesDesTypes?: readonly { readonly grille: string; readonly type: string }[];
  /**
   * Ce que la grille attend toujours (`ref.grille_champs.obligatoire`) et qui dit QUI et COMBIEN :
   * un rôle, ou un montant. Il en manque un : le lecteur a échoué (`seconde-lecture.ts`).
   */
  readonly champsAttendus?: readonly string[];
  /**
   * La grille lit les lignes de la pièce et les attend toujours (le montant de sa preuve `lignes`
   * est obligatoire) : la pièce n'est prouvée que si elles font un de ses totaux.
   */
  readonly lignesAttendues?: boolean;
}

/** Une exigence de la lecture sans IA, telle que le pack la porte. */
export interface ExigenceSansIa {
  readonly exigence:
    "montants" | "sens" | "emetteur_matricule" | "emetteur_nom" | "numero" | "date";
  readonly champ: string | null;
  readonly minimum: "prouve" | "conforme";
}

/** Un nombre de la base en parties par million, sans flottant au bout. */
function ppm(x: unknown): number {
  return Math.round(Number(x) * 1_000_000);
}

/**
 * La grille et les paramètres du pack, lus par les vues `security_invoker`, AU
 * JOUR DIT — la date de la pièce, à défaut sa réception, comme le jugement
 * (`analyse.ts`) : jamais la date du jour.
 *
 * Rien n'a de valeur par défaut : un paramètre absent lève, une charge que le
 * pack définit deux fois avec deux valeurs différentes lève aussi — le moteur
 * ne choisit pas entre deux référentiels.
 */
export async function lireLeContexteDuSudoku(
  db: Requete,
  packId: string,
  grilleCode: string,
  /** La devise de la pièce : son exposant (`ref.devises`) met les montants à l'échelle. */
  deviseCode: string,
  /** Le jour des règles, `AAAA-MM-JJ`. */
  jour: string,
): Promise<ContexteDuSudoku> {
  if (dateDeLaPiece(jour, null) === null) throw new Error(`sudoku : jour illisible : ${jour}`);
  const { rows: grilles } = await db.query<{
    id: string;
    cote_de_lecture: number | null;
    cadrer_la_feuille: boolean;
    pages_max: number | null;
  }>(
    `select id, cote_de_lecture, cadrer_la_feuille, pages_max from ref_grilles_v
      where pack_version_id = $1 and code = $2
        and valid_from <= $3::date and (valid_to is null or valid_to >= $3::date)`,
    [packId, grilleCode, jour],
  );
  if (grilles.length !== 1) {
    throw new Error(`sudoku : grille « ${grilleCode} » — ${grilles.length} en vigueur, 1 attendue`);
  }
  const grilleId = grilles[0]!.id;

  const [
    champs,
    preuves,
    params,
    devises,
    taux,
    charges,
    tranches,
    formats,
    formes,
    regles,
    sansIa,
    retenues,
    titres,
    motifs,
    grillesDesTypes,
    lexique,
  ] = await Promise.all([
    // Chaque champ avec la famille d'experts de son concept, et sa parcelle : l'anneau 3
    // lit les champs que nulle preuve ne lit, par leur famille (`ref.concepts.expert`).
    db.query<{
      code: string;
      type: string;
      reperes_fr: string[] | null;
      reperes_ar: string[] | null;
      format_code: string | null;
      parcelle: string;
      expert: string;
      role: string | null;
      domaine: string | null;
      repetee: boolean;
      marque: string | null;
      forme_attendue: string | null;
      defaut_du_dossier: "devise" | null;
      obligatoire: string;
    }>(
      `select c.code, c.type, c.reperes_fr, c.reperes_ar, c.format_code, c.parcelle, k.expert, c.role,
                k.domaine, c.repetee, c.marque, c.forme_attendue, k.defaut_du_dossier,
                c.obligatoire
           from ref_grille_champs_v c join ref_concepts_v k on k.id = c.concept_id
          where c.grille_id = $1 order by c.code`,
      [grilleId],
    ),
    db.query<{
      code: string;
      expression: unknown;
      statut: string;
      variante: string | null;
      partielle: boolean;
    }>(
      `select code, expression, statut, variante, partielle from ref_grille_preuves_v
        where grille_id = $1 and expression is not null order by code`,
      [grilleId],
    ),
    db.query<{ code: string; value_num: string | null }>(
      `select distinct on (code) code, value_num from ref_socle_params_v
        where pack_version_id = $1
          and code in ('lecture.tolerance_arrondi_mineure', 'lecture.confiance_du_texte',
                       'lecture.confiance_du_caractere', 'lecture.manque_du_caractere',
                       'lecture.ecart_des_blocs_du_titre', 'lecture.tolerance_de_hauteur_du_titre',
                       'lecture.ombre_rangees_candidates', 'lecture.ombre_taux_implicites',
                       'lecture.ombre_reconciliation_globale', 'lecture.ombre_sudoku_complexe',
                       'lecture.plafond_recherche_relachee',
                       'lecture.promue_rangees_candidates', 'lecture.promue_taux_implicites',
                       'lecture.promue_reconciliation_globale', 'lecture.promue_sudoku_complexe',
                       'lecture.relecture_haute_definition')
          and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
        order by code, valid_from desc`,
      [packId, jour],
    ),
    db.query<{ exposant: number }>(`select exposant from ref.devises where code = $1`, [
      deviseCode,
    ]),
    // Un taux nul n'est pas un taux du barème : l'exonération est un chemin à
    // part dans la grille (la mention lue), jamais une instance « 0 % » que
    // n'importe quel zéro imprimé fermerait. Les taux nuls ne font que nommer
    // la part exonérée d'une exonération partielle (`pack.taux_nuls`).
    db.query<{ code: string; rate: string }>(
      `select code, rate from ref_tva_rates_v
        where pack_version_id = $1 and sens = 'tous'
          and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
        order by code`,
      [packId, jour],
    ),
    db.query<{
      code: string;
      fixed_amount: string | null;
      rate: string | null;
      taxable: boolean;
    }>(
      `select code, fixed_amount, rate, taxable from ref_fiscal_charges_v
        where pack_version_id = $1
          and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
        order by code`,
      [packId, jour],
    ),
    // Les montants qu'un barème admet pour un droit au jour dit, TOUTES
    // catégories d'émetteur (`ref.baremes_des_droits`) : le lecteur reconnaît
    // un montant admis ; il ne juge pas si c'est celui de l'émetteur — le
    // Socle le fait ensuite (`bareme-du-timbre.ts`).
    db.query<{ droit: string; montant: string }>(
      `select distinct droit, montant_du_droit::text as montant from ref.baremes_des_droits
        where pack_version_id = $1
          and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
        order by droit, montant`,
      [packId, jour],
    ),
    db.query<{ kind: string; pattern: string; apparent: string | null }>(
      // Le motif de LECTURE quand il diffère de celui de saisie (`pattern_lu`) : un
      // matricule imprimé sans sa lettre de contrôle se lit. La FORME (`pattern_apparent`)
      // reconnaît l'identifiant invalide, qui désigne sa partie sans se prouver.
      // Et l'identifiant fiscal ÉTRANGER (migration 20261231685000) : sous le format du champ
      // qui porte ce concept, la réunion des formes de chaque pays en vigueur au jour dit. Une
      // forme reconnue n'est pas vérifiée : le moteur ne le rend jamais prouvé.
      `select * from (
         select distinct on (kind) kind, coalesce(pattern_lu, pattern) as pattern,
                pattern_apparent as apparent
            from ref.identifiant_formats
          where pack_version_id = $1
            and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
          order by kind, valid_from desc) f
       union all
       select c.format_code as kind,
              (select string_agg('(?:' || e.pattern || ')', '|' order by e.pays, e.pattern)
                 from ref.identifiants_fiscaux_etrangers e
                where e.valid_from <= $2::date and (e.valid_to is null or e.valid_to >= $2::date))
                as pattern,
              null as apparent
         from ref.grille_champs c
         join ref.concepts k on k.id = c.concept_id and k.code = 'identifiant_fiscal_etranger'
         join ref.grilles g on g.id = c.grille_id and g.pack_version_id = $1
        where c.format_code is not null
        group by c.format_code`,
      [packId, jour],
    ),
    db.query<{ code: string }>(
      `select distinct code from ref.formes_juridiques
        where pack_version_id = $1 and dans_les_noms
          and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
        order by code`,
      [packId, jour],
    ),
    lireLesReglesDeLecture(db, packId, jour),
    db.query<ExigenceSansIa>(
      `select exigence, champ, statut_minimum as minimum from ref.lecture_sans_ia
        where pack_version_id = $1 and grille_code = $2
          and valid_from <= $3::date and (valid_to is null or valid_to >= $3::date)
        order by exigence, champ`,
      [packId, grilleCode, jour],
    ),
    // Les taux de retenue à la source qui se règlent sur le TTC d'une facture, au jour dit
    // (`ref.retenues_au_reglement`) : le barème qui fait lire une retenue sans signe sans la
    // confondre avec le net à payer (la preuve « taux » des variantes de retenue).
    db.query<{ code: string; taux: string }>(
      `select r.code, r.taux::text as taux
         from ref.retenues_au_reglement(
                (select jurisdiction from ref_packs_v where id = $1), $2::date) r
        where r.base = 'ttc' and r.taux > 0
        order by r.rang, r.code`,
      [packId, jour],
    ),
    // Les titres imprimés qui désignent une grille hors facture (migration 20261231420100),
    // et ceux de la facture (`titre_de_la_grille`, migration 20261231601300) : le moteur lit
    // le numéro imprimé juste après le titre de la grille.
    // Et les tournures d'une date étrangère à la pièce (`date_hors_piece`, migration
    // 20261231661800).
    db.query<{ domaine: string; grille: string; forme: string }>(
      `select domaine, code as grille, forme from ref_valeurs_des_domaines_v
        where domaine in ('grille_du_titre', 'titre_de_la_grille', 'date_hors_piece')
        order by domaine, code, forme`,
    ),
    // Les motifs de lecture de la grille (migration 20261231420200).
    db.query<{
      ordre: number;
      motif: string;
      repete: boolean;
      traductions: MotifDeLecture["traductions"];
      composition: MotifDeLecture["composition"];
    }>(
      `select ordre::int as ordre, motif, repete, traductions, composition from ref.grille_motifs
        where pack_version_id = $1 and grille_code = $2
          and valid_from <= $3::date and (valid_to is null or valid_to >= $3::date)
        order by ordre`,
      [packId, grilleCode, jour],
    ),
    db.query<{ grille: string; type: string }>(
      `select code as grille, document_type as type from ref_grilles_v
        where pack_version_id = $1 and document_type is not null
          and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
        order by code`,
      [packId, jour],
    ),
    // Le lexique des lignes d'articles (migration 20261231669200) : ce que le moteur reconnaît
    // d'écrit sur une rangée. Il n'en garde aucune valeur de repli.
    db.query<{ genre: string; forme: string }>(
      `select genre, forme from ref_lexique_des_lignes_v
        where pack_version_id = $1
          and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)
        order by genre, forme`,
      [packId, jour],
    ),
  ]);
  const titresDesGrilles = titres.rows.filter((t) => t.domaine !== "date_hors_piece");
  const releve = preuves.rows.some(
    (p) => (p.expression as { op?: string } | null)?.op === OP_DU_RELEVE,
  )
    ? await lireLeLexiqueDuReleve(db, packId, jour)
    : undefined;

  const param = (code: string): number => {
    const v = params.rows.find((r) => r.code === code)?.value_num;
    if (v === null || v === undefined)
      throw new Error(`sudoku : paramètre absent du pack : ${code}`);
    return Number(v);
  };
  const exposant = devises.rows[0]?.exposant;
  if (exposant === undefined)
    throw new Error(`sudoku : devise inconnue du référentiel : ${deviseCode}`);
  const decimales = Number(exposant);

  // Une charge par code. Le pack la porte une fois par sens de facture (achat,
  // vente) : identiques, elles n'en font qu'une ; différentes, on refuse.
  const mineures = (x: string) => Math.round(Number(x) * 10 ** decimales);
  const parCode = new Map<string, PackDuSudoku["charges"][number]>();
  for (const c of charges.rows) {
    const fixe = c.fixed_amount === null ? null : mineures(c.fixed_amount);
    const une = {
      code: c.code,
      montant_fixe: fixe,
      // Le droit standard, et chaque tranche du barème au jour dit.
      montants_admis: [
        ...new Set([
          ...(fixe === null ? [] : [fixe]),
          ...tranches.rows.filter((t) => t.droit === c.code).map((t) => mineures(t.montant)),
        ]),
      ].sort((a, b) => a - b),
      taux_ppm: c.rate === null ? null : ppm(c.rate),
      assiette_tva: c.taxable,
    };
    const deja = parCode.get(c.code);
    if (deja && JSON.stringify(deja) !== JSON.stringify(une)) {
      throw new Error(`sudoku : la charge ${c.code} a deux valeurs dans le pack`);
    }
    parCode.set(c.code, une);
  }

  // Les domaines des champs « liste » : chaque code et toutes ses formes imprimables
  // (son libellé dans les trois langues, ses marques), lus en base.
  const domaines = [...new Set(champs.rows.flatMap((c) => (c.domaine ? [c.domaine] : [])))];
  const { rows: formesDesDomaines } =
    domaines.length === 0
      ? { rows: [] as { domaine: string; code: string; forme: string }[] }
      : await db.query<{ domaine: string; code: string; forme: string }>(
          `select domaine, code, forme from ref_valeurs_des_domaines_v
            where domaine = any($1::text[]) order by domaine, code, forme`,
          [domaines],
        );
  const valeursDe = (domaine: string) => {
    const parCode = new Map<string, string[]>();
    for (const f of formesDesDomaines)
      if (f.domaine === domaine) parCode.set(f.code, [...(parCode.get(f.code) ?? []), f.forme]);
    return [...parCode].map(([code, f]) => ({ code, formes: f }));
  };

  // Les repères des champs de date de la grille : une tournure qu'elle demande n'est pas étrangère.
  const reperesDeDate = champs.rows
    .filter((c) => c.type === "date")
    .flatMap((c) => [...(c.reperes_fr ?? []), ...(c.reperes_ar ?? [])]);

  return {
    jour,
    champsAttendus: champs.rows
      .filter((c) => c.obligatoire === "oui" && !c.repetee && (c.role || c.type === "montant"))
      .map((c) => c.code),
    lignesAttendues: preuves.rows.some((p) => {
      const e = expressionDe(p);
      const montant = e["op"] === "lignes" ? nomDuChamp(e["montant"]) : null;
      return champs.rows.some((c) => c.code === montant && c.obligatoire === "oui");
    }),
    grille: {
      code: grilleCode,
      champs: champs.rows.map((c) => ({
        code: c.code,
        type: c.type,
        reperes_fr: c.reperes_fr ?? [],
        reperes_ar: c.reperes_ar ?? [],
        format_code: c.format_code,
        parcelle: c.parcelle,
        expert: c.expert,
        role: c.role,
        ...(c.repetee ? { repetee: true } : {}),
        ...(c.marque === "cachet" ? { marque: c.marque } : {}),
        ...(c.forme_attendue ? { forme_attendue: c.forme_attendue } : {}),
        ...(c.domaine ? { valeurs: valeursDe(c.domaine) } : {}),
        ...(c.defaut_du_dossier ? { defaut_du_dossier: c.defaut_du_dossier } : {}),
      })),
      preuves: preuves.rows.map((p) => ({
        code: p.code,
        expression: p.expression,
        statut: p.statut,
        variante: p.variante,
        ...(p.partielle ? { partielle: true } : {}),
      })),
      titres: titresDesGrilles.filter((t) => t.grille === grilleCode).map((t) => t.forme),
    },
    pack: {
      decimales,
      tolerance: param("lecture.tolerance_arrondi_mineure"),
      confiance_du_texte: param("lecture.confiance_du_texte"),
      confiance_du_caractere: param("lecture.confiance_du_caractere"),
      manque_du_caractere: param("lecture.manque_du_caractere"),
      baremes: {
        tva: taux.rows
          .filter((t) => ppm(t.rate) > 0)
          .map((t) => ({ code: t.code, ppm: ppm(t.rate) })),
        // Sans taux de retenue au référentiel, pas de barème : une preuve qui le nomme n'est pas
        // exécutée, jamais une retenue lue contre un barème vide.
        ...(retenues.rows.length > 0
          ? { retenue: retenues.rows.map((t) => ({ code: t.code, ppm: ppm(t.taux) })) }
          : {}),
      },
      taux_nuls: { tva: taux.rows.filter((t) => ppm(t.rate) === 0).map((t) => t.code) },
      ...lexiqueDesLignes(lexique.rows),
      charges: [...parCode.values()],
      formats: Object.fromEntries(formats.rows.map((f) => [f.kind, f.pattern])),
      apparences: Object.fromEntries(
        formats.rows.filter((f) => f.apparent).map((f) => [f.kind, f.apparent!]),
      ),
      // La lettre de contrôle du matricule, quand le pack en porte la règle : un matricule
      // imprimé sans elle se compare par la lettre calculée.
      controles: regles.matricule.controle
        ? {
            [regles.codeDuMatricule]: {
              poids: [...regles.matricule.controle.poids],
              modulo: regles.matricule.controle.modulo,
              alphabet: regles.matricule.controle.alphabet,
              glyphes_confondus: regles.matricule.confusions.map((g) => [g.chiffre, g.glyphe]),
            },
          }
        : {},
    },
    formesJuridiques: formes.rows.map((f) => f.code),
    regles,
    coteDeLecture: grilles[0]!.cote_de_lecture ?? regles.cotes.lecture,
    cadrerLaFeuille: grilles[0]!.cadrer_la_feuille,
    pagesMax: grilles[0]!.pages_max ?? regles.pagesMax,
    ...(releve ? { releve } : {}),
    exigencesSansIa: sansIa.rows,
    titresDeGrille: titresDesGrilles.map(({ grille, forme }) => ({ grille, forme })),
    reglesDuTitre: {
      ecart: param("lecture.ecart_des_blocs_du_titre"),
      tolerance: param("lecture.tolerance_de_hauteur_du_titre"),
    },
    motifsDeLecture: motifs.rows,
    datesHorsPiece: titres.rows
      .filter((t) => t.domaine === "date_hors_piece")
      .map((t) => t.forme)
      .filter((forme) => !reperesDeDate.some((r) => comparable(r) === comparable(forme))),
    grillesDesTypes: grillesDesTypes.rows,
    ...(param("lecture.ombre_reconciliation_globale") === 1 ||
    param("lecture.ombre_sudoku_complexe") === 1
      ? { plafondRechercheRelachee: param("lecture.plafond_recherche_relachee") }
      : {}),
    // Les passes promues, dans l'ordre des lots (celui du banc de clôture du Lot 8). Elles ne
    // sont prouvées que sur la facture : toute autre grille garde la décision du moteur actif.
    passesPromues:
      grilleCode === GRILLE_DE_LA_LECTURE_CITEE
        ? PASSES_PROMOUVABLES.filter((p) => param(`lecture.promue_${p}`) === 1)
        : [],
    relectureHauteDefinition: param("lecture.relecture_haute_definition") === 1,
    ombre: {
      // Les rangées candidates (Lot 4) : seulement allumées, le moteur ne les rejoue que
      // quand une rangée se rattache à sa voisine.
      ...(param("lecture.ombre_rangees_candidates") === 1 ? { rangees_candidates: true } : {}),
      // Les taux implicites (Lot 5) : seulement allumés, le moteur ne les rejoue que quand
      // un taux non imprimé se déduit.
      ...(param("lecture.ombre_taux_implicites") === 1 ? { taux_implicites: true } : {}),
      // La réconciliation globale (Lot 6) : seulement allumée, le moteur ne la rejoue que
      // quand des lignes lues attendent un total prouvé.
      ...(param("lecture.ombre_reconciliation_globale") === 1
        ? { reconciliation_globale: true }
        : {}),
      // Le sudoku complexe (Lot 7) : seulement allumé, le moteur ne le rejoue que quand des
      // lignes lues attendent un total HT net (remise globale, taxes annexes).
      ...(param("lecture.ombre_sudoku_complexe") === 1 ? { sudoku_complexe: true } : {}),
    },
  };
}

/**
 * Ce que la base dit des relevés au jour dit : les natures d'opération
 * (`ref.natures_operations_bancaires`), les banques par leur code (`ref.banques`) et les mots
 * d'une enseigne de banque (domaine `mot_de_banque`). Rien n'est écrit ici (R4).
 */
async function lireLeLexiqueDuReleve(
  db: Requete,
  packId: string,
  jour: string,
): Promise<NonNullable<ContexteDuSudoku["releve"]>> {
  const enVigueur = `pack_version_id = $1
          and valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)`;
  const [natures, banques, mots] = await Promise.all([
    db.query<{ code: string; soumise_a_tva: boolean; chiffres_de_carte: boolean }>(
      `select distinct on (code) code, soumise_a_tva, chiffres_de_carte
         from ref.natures_operations_bancaires
        where ${enVigueur} order by code, valid_from desc`,
      [packId, jour],
    ),
    db.query<{ code: string; nom: string; enseignes: string[] }>(
      `select distinct on (code_banque) code_banque as code, nom, enseignes from ref.banques
        where ${enVigueur} order by code_banque, valid_from desc`,
      [packId, jour],
    ),
    db.query<{ forme: string }>(
      `select forme from ref_valeurs_des_domaines_v where domaine = 'mot_de_banque' order by forme`,
    ),
  ]);
  return {
    natures: natures.rows,
    banques: banques.rows,
    mots_de_banque: mots.rows.map((m) => m.forme),
  };
}

/**
 * Le lexique des lignes du pack, par genre. Sans ligne en base, rien : le moteur n'évalue
 * alors pas la preuve `lignes` (il n'a aucune valeur de repli).
 */
export function lexiqueDesLignes(
  lignes: readonly { readonly genre: string; readonly forme: string }[],
): { lexique_des_lignes?: LexiqueDesLignes } {
  if (lignes.length === 0) return {};
  // Un ensemble par genre, rangé par point de code : la collation de la base n'y entre pas.
  const de = (genre: string) =>
    lignes
      .filter((l) => l.genre === genre)
      .map((l) => l.forme)
      .sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const motif = de("motif_pourcentage")[0];
  return {
    lexique_des_lignes: {
      ...(motif === undefined ? {} : { motif_pourcentage: motif }),
      marques_pourcentage: de("marque_pourcentage"),
      annotations_ouvrantes: de("annotation_ouvrante"),
      annotations_fermantes: de("annotation_fermante"),
      mots_d_une_lettre: de("mot_d_une_lettre"),
      operateurs_produit: de("operateur_produit"),
      prefixes_taux: de("prefixe_taux"),
    },
  };
}

/* ============================================== LE SUDOKU D'ABORD (8 nov.) === */

const RANG_DU_STATUT: Readonly<Record<string, number>> = {
  prouve: 3,
  conforme: 2,
  signale: 1,
  absent: 0,
};

/**
 * La pièce est-elle prouvée pour TOUT ce que l'écriture exige ?
 *
 * Chaque exigence du pack (`ref.lecture_sans_ia`) doit être tenue au niveau
 * qu'elle demande ; plusieurs lignes pour une même exigence : l'une suffit.
 * Aucune exigence : faux — la porte ne s'ouvre pas sur un référentiel muet.
 */
export function prouveePourLEcriture(
  sortie: SortieDuSudoku,
  exigences: readonly ExigenceSansIa[],
): boolean {
  return exigences.length > 0 && exigencesNonTenues(sortie, exigences).length === 0;
}

/**
 * Les exigences de l'écriture (`ref.lecture_sans_ia`) que la sortie ne tient pas, chacune
 * nommée une fois : ce qui oblige la pièce à appeler un modèle. Une exigence portée par
 * plusieurs champs (la date d'émission OU d'opération) est tenue dès que l'un la tient.
 */
export function exigencesNonTenues(
  sortie: SortieDuSudoku,
  exigences: readonly ExigenceSansIa[],
): string[] {
  return exigencesAuMieux(sortie, exigences)
    .filter(([, rang, minimum]) => rang < minimum)
    .map(([e]) => e);
}

/**
 * Parmi les exigences non tenues, celles dont le moteur PROPOSE une valeur (lue, mais à vérifier :
 * statut `signale` au moins) : une confirmation de la personne suffit à les tenir (décision du
 * 3 décembre 2026, « la correction au crayon valide »). Les autres sont à saisir.
 */
export function exigencesAConfirmer(
  sortie: SortieDuSudoku,
  exigences: readonly ExigenceSansIa[],
): string[] {
  return exigencesAuMieux(sortie, exigences)
    .filter(([, rang, minimum]) => rang < minimum && rang >= (RANG_DU_STATUT["signale"] ?? 1))
    .map(([e]) => e);
}

/** Le moteur a-t-il prouvé le sens de la pièce (ses parties prouvées le disent) ? */
function sensProuve(sortie: SortieDuSudoku): boolean {
  return sortie.parties?.statut === "prouve" && sortie.parties.sens !== null;
}

/**
 * Le moteur lit d'abord seul ; le sens déclaré à l'import ne lui sert que s'il ne prouve pas
 * le sens (décision du CEO, 23 décembre 2026). Un sens CONFIRMÉ (`connus.sens`) passe avant
 * tout : la lecture le reçoit déjà, et le déclaré n'a rien à ajouter.
 */
export function lireAvantLeSensDeclare(
  lire: (connus: Connus) => SortieDuSudoku,
  connus: Connus,
  sensDeclare: "achat" | "vente" | undefined,
): SortieDuSudoku {
  const seul = lire(connus);
  return connus.sens || !sensDeclare || sensProuve(seul)
    ? seul
    : lire({ ...connus, sens: sensDeclare });
}

/**
 * Chaque exigence, une fois, avec le meilleur rang qu'un de ses champs atteint et le rang que
 * l'écriture exige (le plus bas de ses lignes : la date d'émission OU d'opération).
 */
function exigencesAuMieux(
  sortie: SortieDuSudoku,
  exigences: readonly ExigenceSansIa[],
): [string, number, number][] {
  const parties = sortie.parties?.statut === "prouve" ? sortie.parties : null;
  const statutDe = (e: ExigenceSansIa): string => {
    switch (e.exigence) {
      case "montants":
        return sortie.issue === "prouvee" ? "prouve" : "absent";
      case "sens":
        return sensProuve(sortie) ? "prouve" : "absent";
      case "emetteur_matricule":
        // Un matricule INVALIDE (la forme du pack sans son motif) tient l'exigence : aucun
        // modèle ne le rendrait valide, il se montre à vérifier et rien ne bloque (décision du
        // 4 décembre 2026 : l'utilisateur le corrige au crayon et continue).
        return parties?.emetteur.matricule?.invalide
          ? e.minimum
          : (parties?.emetteur.matricule?.statut ?? "absent");
      case "emetteur_nom":
        return parties?.emetteur.nom?.statut ?? "absent";
      case "numero":
      case "date":
        return e.champ ? (sortie.champs[e.champ]?.statut ?? "absent") : "absent";
    }
  };
  const parExigence = new Map<string, [number, number]>();
  for (const e of exigences) {
    const rang = RANG_DU_STATUT[statutDe(e)] ?? 0;
    const minimum = RANG_DU_STATUT[e.minimum] ?? 99;
    const avant = parExigence.get(e.exigence);
    // tenue par l'un de ses champs : celui qui la tient ; sinon le mieux lu
    const mieux: [number, number] =
      !avant ||
      (rang >= minimum && avant[0] < avant[1]) ||
      (avant[0] < avant[1] && rang < minimum && rang > avant[0])
        ? [rang, minimum]
        : avant;
    parExigence.set(e.exigence, mieux);
  }
  return [...parExigence].map(([e, [rang, minimum]]) => [e, rang, minimum]);
}

/** Une sélection vide : aucune désignation, aucune valeur. */
function selectionVide(): VisionSelection {
  return {
    document_kind: null,
    currency: null,
    issuer: null,
    document_date: null,
    lines: [],
    articles: [],
    other_charges: [],
    totals: { base_ht: null, vat: null, ttc: null },
    references: {},
    overall_confidence: 0.5,
  };
}

/**
 * Le numéro et la date que la pièce porte au niveau que le pack exige pour s'écrire sans IA
 * (`ref.lecture_sans_ia`), cités ; rien quand ils ne le tiennent pas.
 */
function numeroEtDateTenus(
  sortie: SortieDuSudoku,
  exigences: readonly ExigenceSansIa[],
): { readonly numero: TokenRef | null; readonly date: TokenRef | null } {
  const tenu = (exigence: "numero" | "date") => {
    const deCelle = exigences.filter((e) => e.exigence === exigence);
    const minimum = Math.min(...deCelle.map((e) => RANG_DU_STATUT[e.minimum] ?? 99));
    const lu = deCelle
      .filter((e) => e.champ)
      .map((e) => sortie.champs[e.champ!])
      .find((c) => c && c.refs.length > 0 && (RANG_DU_STATUT[c.statut] ?? 0) >= minimum);
    return plage(lu?.refs);
  };
  return { numero: tenu("numero"), date: tenu("date") };
}

/**
 * La sélection d'une pièce lue SANS MODÈLE : rien que ce que le moteur a lu au
 * niveau que le pack exige. Les montants par la preuve (`selectionParLeSudoku`),
 * le sens et l'émetteur par l'anneau 2, le numéro et la date par leurs champs.
 */
export function selectionSansIa(
  sortie: SortieDuSudoku,
  grille: Grille,
  codesDeCharges: readonly string[],
  exigences: readonly ExigenceSansIa[],
): VisionSelection {
  const s = selectionParLeSudoku(selectionVide(), sortie, grille, codesDeCharges);
  const parties = sortie.parties?.statut === "prouve" ? sortie.parties : null;
  const suffit = (statut: string | undefined, exigence: ExigenceSansIa["exigence"]) =>
    exigences.some(
      (e) =>
        e.exigence === exigence &&
        (RANG_DU_STATUT[statut ?? "absent"] ?? 0) >= (RANG_DU_STATUT[e.minimum] ?? 99),
    );
  const nom = parties?.emetteur.nom;
  const { numero, date } = numeroEtDateTenus(sortie, exigences);
  return {
    ...s,
    document_kind:
      parties?.sens === "achat"
        ? "facture_achat"
        : parties?.sens === "vente"
          ? "facture_vente"
          : null,
    issuer: s.issuer ?? (nom && suffit(nom.statut, "emetteur_nom") ? plage(nom.refs) : null),
    document_date: date,
    references: { ...s.references, ...(numero ? { numero } : {}) },
  };
}

/* ============================================ LES VARIANTES D'UNE GRILLE === */

/**
 * Résoudre une pièce avec toutes les variantes de sa grille.
 *
 * Une même pièce s'imprime de plusieurs façons (le timbre dans le TTC, ou
 * après lui) : la grille porte des preuves communes et des preuves propres à
 * chaque variante, en base. Chaque variante se joue seule ; la pièce est
 * prouvée si toutes celles qui la prouvent s'accordent sur ses montants, et
 * ambiguë si deux la prouvent autrement. L'unicité reste la preuve.
 */
/**
 * La précision IMPRIMÉE de la pièce : le plus grand nombre de décimales que
 * portent ses montants lus en lecture forte.
 *
 * Une facture en dinars imprimée à deux décimales (« 204,21 ») arrondit déjà
 * chaque taux au centime : 1 074,80 × 19 % = 204,212 s'imprime 204,21. La
 * tolérance d'arrondi d'un TAUX ou d'un PRODUIT devient alors la moitié de
 * l'unité imprimée (5 millimes), jamais celle d'une SOMME, qui reste exacte.
 * Mesuré le 31 octobre 2026 (jeu de 100 factures, D-08).
 */
function precisionImprimee(jetons: readonly JetonDuSudoku[]): number | null {
  let max: number | null = null;
  for (const j of jetons) {
    if (!j.montants.some((m) => m.forte)) continue;
    const d = /[.,](\d+)\D*$/u.exec(j.texte);
    if (d) max = Math.max(max ?? 0, d[1]!.length);
  }
  return max;
}

function packALaPrecision(pack: PackDuSudoku, jetons: readonly JetonDuSudoku[]): PackDuSudoku {
  const imprimee = precisionImprimee(jetons);
  if (imprimee === null || imprimee === 0 || imprimee >= pack.decimales) return pack;
  const demiUnite = Math.ceil(10 ** (pack.decimales - imprimee) / 2);
  return demiUnite > pack.tolerance ? { ...pack, tolerance: demiUnite } : pack;
}

export function resoudreLaPiece(
  jetons: readonly JetonDuSudoku[],
  contexte: ContexteDuSudoku,
  moteurActif: (entree: EntreeDuSudoku) => SortieDuSudoku = resoudre,
  connus?: Connus,
  marques?: readonly MarqueDuSudoku[],
  /** Les jetons viennent de la couche de texte d'un PDF : le texte exact de la pièce. */
  texteExact = false,
  /** Les jetons viennent d'un lecteur génératif (`vision`) : voir `jetonsDuSudoku`. */
  lecteurGeneratif = false,
): SortieDuSudoku {
  // Les passes promues tiennent lieu de l'actif à CHAQUE appel du moteur (chaque variante),
  // avant la garde du jeton partagé, qui reste la dernière à parler.
  const moteur = contexte.passesPromues?.length
    ? promouvoirLOmbre(contexte.passesPromues.join(","), moteurActif)
    : moteurActif;
  const grille = contexte.grille;
  const pack = packALaPrecision(contexte.pack, jetons);
  const avecConnus = {
    ...(connus ? { connus } : {}),
    ...(marques?.length ? { marques } : {}),
    ...(texteExact ? { texte_exact: true } : {}),
    ...(lecteurGeneratif ? { lecteur_generatif: true } : {}),
    ...(contexte.ombre ? { ombre: contexte.ombre } : {}),
    ...(contexte.plafondRechercheRelachee !== undefined
      ? { plafond_recherche_relachee: contexte.plafondRechercheRelachee }
      : {}),
  };
  // Une preuve peut nommer le champ (`si_annoncee`) dont le libellé doit se lire sur la pièce pour
  // que sa variante serve : sans lui, la variante prouverait ce que sa jumelle prouve déjà, et la
  // jouer ne ferait que doubler le temps de résolution. Dans le doute (aucun repère en base), on joue.
  const sansAccent = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const texteDeLaPiece = sansAccent(jetons.map((j) => j.texte).join(" "));
  const annoncee = (champ: string): boolean => {
    const repere = grille.champs.find((c) => c.code === champ);
    const reperes = [...(repere?.reperes_fr ?? []), ...(repere?.reperes_ar ?? [])];
    return reperes.length === 0 || reperes.some((r) => texteDeLaPiece.includes(sansAccent(r)));
  };
  const attendue = (p: (typeof grille.preuves)[number]): boolean => {
    const champ = (p.expression as Record<string, unknown> | null)?.["si_annoncee"];
    return typeof champ !== "string" || annoncee(champ);
  };
  const noms = [
    ...new Set(grille.preuves.flatMap((p) => (p.variante && attendue(p) ? [p.variante] : []))),
  ].sort();
  if (noms.length === 0) {
    const seule = moteur({ jetons, grille, pack, ...avecConnus });
    const partage = seule.issue === "prouvee" ? jetonPartage([seule], grille) : null;
    return partage ? sansPreuve(seule, "jeton_partage", partage) : seule;
  }

  const jouees = noms.map((variante) => ({
    variante,
    sortie: moteur({
      jetons,
      pack,
      ...avecConnus,
      grille: {
        ...grille,
        preuves: grille.preuves.filter((p) => !p.variante || p.variante === variante),
      },
    }),
  }));
  // Une variante prouvée par ses chiffres l'emporte sur une variante qui ne se
  // prouve que par le montant en lettres. Le recours aux lettres ne vaut que
  // si AUCUNE affectation des chiffres imprimés ne ferme la pièce, toutes
  // variantes confondues (#203). 7 novembre 2026, 100/A-12 sur le staging :
  // « TTC hors timbre » fermait par les chiffres, « TTC avec timbre » par les
  // lettres seules, et l'ordre alphabétique faisait gagner les lettres. Le
  // « Total TTC » imprimé disparaissait, et le net à payer prenait sa place.
  //
  // Une variante PARTIELLE (la base le dit, `ref.grille_preuves.partielle`) ne prouve qu'un
  // noyau — HT, TVA par taux, TTC — jamais la pièce : elle ne compte ni parmi les variantes qui
  // la prouvent, ni parmi celles qui la signalent ; elle ne parle qu'en dernier (plus bas).
  // Le mutex de jeton (Lot final, 15 décembre 2026) : toutes variantes confondues, un jeton
  // ne porte qu'un champ. Deux lectures prouvées qui le lisent pour deux champs différents
  // (le « 1,000 » du timbre lu TVA 13 % par le noyau, L0-045) se contredisent sur la pièce :
  // aucune n'est retenue. Seuls deux champs que la grille déclare égaux (un total et sa
  // partie, des bases et leur total, un montant et ses lettres) peuvent citer le même jeton.
  const partage = jetonPartage(
    jouees.filter((j) => j.sortie.issue === "prouvee").map((j) => j.sortie),
    grille,
  );
  if (partage) {
    const lue = jouees.find((j) => j.sortie.issue === "prouvee")!;
    return sansPreuve(lue.sortie, "jeton_partage", partage);
  }
  const partielles = new Set(
    grille.preuves.flatMap((p) => (p.partielle && p.variante ? [p.variante] : [])),
  );
  const estPartielle = (j: { variante: string }) => partielles.has(j.variante);
  const entieres = jouees.filter((j) => !estPartielle(j));
  const toutesProuvees = entieres.filter((j) => j.sortie.issue === "prouvee");
  const parLesChiffres = toutesProuvees.filter((j) => !j.sortie.par_lettres);
  const prouvees = parLesChiffres.length > 0 ? parLesChiffres : toutesProuvees;
  const roles = champsDeLaGrille(grille);
  const empreinte = (o: SortieDuSudoku) =>
    JSON.stringify([
      roles.ht ? (o.champs[roles.ht]?.valeur ?? null) : null,
      (roles.tva ? (o.champs[roles.tva]?.instances ?? []) : []).map((i) => [i.taux, i.valeur]),
    ]);
  // Une mise en page qui admet plusieurs lectures les admet encore quand sa voisine n'en trouve
  // qu'une : tant que plusieurs solutions restent, aucun montant n'est prouvé.
  const plusieurs = entieres.find((j) => j.sortie.issue === "ambigue");
  if (prouvees.length > 0 && plusieurs) return plusieurs.sortie;
  if (prouvees.length === 0) {
    // Une variante dont les chiffres ferment mais que les lettres contredisent : la pièce
    // est signalée, et c'est ce qu'on en dit d'abord.
    const signalee = entieres.find((j) => j.sortie.issue === "signalee");
    if (signalee) return { ...signalee.sortie, variante: signalee.variante };
    if (plusieurs) return plusieurs.sortie;
    // Le noyau seul ferme : ses champs sortent prouvés, avec leurs citations, mais la pièce
    // n'est PAS prouvée (`aucune`) : ni court-circuit du rattrapage ni de la relecture de
    // nuit, ni écriture proposée sur cette seule base. Les autres montants restent signalés
    // (décision du dirigeant, 10 novembre 2026).
    const noyaux = jouees.filter((j) => estPartielle(j) && j.sortie.issue === "prouvee");
    const noyauxChiffres = noyaux.filter((j) => !j.sortie.par_lettres);
    const retenus = noyauxChiffres.length > 0 ? noyauxChiffres : noyaux;
    const noyau = retenus[0];
    if (noyau) {
      if (retenus.some((j) => empreinte(j.sortie) !== empreinte(noyau.sortie))) {
        return enDesaccord(noyau.sortie, retenus.length);
      }
      return { ...noyau.sortie, issue: "aucune", variante: noyau.variante };
    }
    return (entieres[0] ?? jouees[0]!).sortie;
  }
  /*
   * À preuve égale, la variante qui LIT la retenue imprimée l'emporte : les variantes de retenue
   * (M06 à M11) prouvent aussi, sans retenue, ce que `ttc_avec_timbre` ou `ttc_hors_timbre`
   * prouvent, et l'ordre des noms ne doit pas décider si le net à payer se lit ou se perd
   * (OCR-22, OCR-35, OCR-43).
   */
  const litLaRetenue = (j: (typeof prouvees)[number]) =>
    roles.retenue.some(
      (t) =>
        (t.variante === null || t.variante === j.variante) &&
        j.sortie.champs[t.champ]?.statut === "prouve" &&
        (j.sortie.champs[t.champ]?.refs.length ?? 0) > 0 &&
        j.sortie.champs[t.champ]?.valeur !== "0",
    );
  /*
   * Avant elle, la variante qui respecte les LIBELLÉS imprimés : « Total TTC 357,000 », timbre
   * 1,000, « Net à payer 358,000 » se prouve aussi avec 358,000 pour TTC, qui n'est pas le montant
   * imprimé sous ce libellé (`ecarts_de_libelle`).
   */
  const ecarts = (j: (typeof prouvees)[number]) => j.sortie.ecarts_de_libelle?.length ?? 0;
  const lesMoinsEcartees = Math.min(...prouvees.map(ecarts));
  const fideles = prouvees.filter((j) => ecarts(j) === lesMoinsEcartees);
  const premiere = fideles.find(litLaRetenue) ?? fideles[0]!;
  /*
   * Les montants que deux variantes disent TOUTES DEUX : les droits (timbre, FODEC) et la retenue.
   * Le TTC et le net en découlent — chaque variante les somme exactement —, leur nom change avec
   * la mise en page, et le libellé vient de trancher. Un droit absent vaut zéro ; un champ que la
   * variante ne lit pas ne la contredit pas, ni une retenue qu'elle n'a pas trouvée.
   */
  const dit = (o: SortieDuSudoku, champ: string): string | null => {
    const c = o.champs[champ];
    if (c?.statut === "absent") return "0";
    return c?.statut === "prouve" ? c.valeur : null;
  };
  const droits = Object.values(champsDesCharges(grille));
  const retenues = roles.retenue.map((t) => t.champ);
  const seContredisent = (a: SortieDuSudoku, b: SortieDuSudoku) =>
    droits.some((ch) => {
      const [va, vb] = [dit(a, ch), dit(b, ch)];
      return va !== null && vb !== null && va !== vb;
    }) ||
    retenues.some((ch) => {
      const [va, vb] = [dit(a, ch), dit(b, ch)];
      return va !== null && vb !== null && va !== "0" && vb !== "0" && va !== vb;
    });
  if (
    prouvees.some((j) => empreinte(j.sortie) !== empreinte(premiere.sortie)) ||
    fideles.some((j) => seContredisent(j.sortie, premiere.sortie))
  ) {
    return enDesaccord(premiere.sortie, prouvees.length);
  }
  return { ...premiere.sortie, variante: premiere.variante };
}

/** Les champs que les constats comparent, pour la variante que la pièce a retenue. */
function rolesDesConstats(
  { grille, lignesAttendues }: Pick<ContexteDuSudoku, "grille" | "lignesAttendues">,
  variante: string | undefined,
): RolesDesConstats {
  const { ht, lettres, ttc, lignes } = champsDeLaGrille(grille);
  // Les totaux que la grille fait du total HT, et ce qu'elle y ajoute.
  const duHt = grille.preuves.flatMap((p) => {
    const e = expressionDe(p);
    const parties = (Array.isArray(e["parties"]) ? e["parties"] : []).map(nomDuChamp);
    const total = nomDuChamp(e["total"]);
    const joue = p.variante == null || p.variante === variante;
    return e["op"] === "somme" && joue && total && parties.includes(ht) ? [{ total, parties }] : [];
  });
  return {
    ht,
    lettres,
    ttc: ttc.find((t) => t.variante === null || t.variante === variante)?.champ ?? null,
    lignes: lignes["montant"]
      ? {
          attendues: lignesAttendues === true,
          brut: lignes["total_brut"] ?? null,
          remise: lignes["remise_globale"] ?? null,
          totaux: [...new Set(duHt.map((x) => x.total))],
          ajouts: [
            ...new Set(
              duHt.flatMap((x) =>
                x.parties.filter((c): c is string => c !== null && c !== ht && !c.startsWith("-")),
              ),
            ),
          ],
        }
      : null,
  };
}

/** Les paires de champs que la grille déclare égales quand elles citent le même jeton. */
function egalitesDeLaGrille(grille: Grille): Set<string> {
  const nu = (x: unknown) => (typeof x === "string" ? x.replace(/\?$/, "").trim() : null);
  const paire = (a: string, b: string) => [a, b].sort().join("|");
  const ok = new Set<string>();
  for (const p of grille.preuves) {
    const e = (p.expression ?? {}) as Record<string, unknown>;
    const totaux = [nu(e["total"]), nu(e["total_base"])].filter((x): x is string => !!x);
    const parties = [
      ...(Array.isArray(e["parties"]) ? e["parties"].map(nu) : []),
      nu(e["base"]),
    ].filter((x): x is string => !!x);
    for (const a of totaux) for (const b of parties) ok.add(paire(a, b));
    // Deux parties de signes contraires d'une même somme se compensent : un jeton lu pour les
    // deux n'ajoute rien à l'équation, il ne peut pas la faire fermer à tort (la TVA d'un taux
    // et la TVA suspendue qui l'annule, M14 : un seul montant imprimé sous les deux libellés).
    const signees = parties.filter((x) => !x.startsWith("-"));
    const retirees = parties.filter((x) => x.startsWith("-")).map((x) => nu(x.slice(1))!);
    for (const a of signees) for (const b of retirees) ok.add(paire(a, b));
    if (Array.isArray(e["egal_a"])) {
      const egaux = [nu(e["champ"]), ...e["egal_a"].map(nu)].filter((x): x is string => !!x);
      for (const a of egaux) for (const b of egaux) if (a !== b) ok.add(paire(a, b));
    }
  }
  return ok;
}

/**
 * Les champs comptables de la grille : ceux que nomme une preuve arithmétique (somme, groupe de
 * taux, charge, lignes, lettres). Les preuves de l'en-tête (`parties`, `format`, `ordre`) en
 * sont exclues : un matricule fiscal et la catégorie TVA qu'il porte se lisent sur un même
 * jeton, et ce ne sont pas des montants.
 */
function champsComptables(grille: Grille): Set<string> {
  const champs = new Set<string>();
  const nomme = (x: unknown): void => {
    if (typeof x === "string") champs.add(x.replace(/\?$/, "").trim());
    else if (Array.isArray(x)) x.forEach(nomme);
    else if (x && typeof x === "object") Object.values(x).forEach(nomme);
  };
  for (const p of grille.preuves) {
    const e = (p.expression ?? {}) as Record<string, unknown>;
    if (["parties", "format", "ordre"].includes(String(e["op"]))) continue;
    for (const [k, v] of Object.entries(e)) if (k !== "op") nomme(v);
  }
  return champs;
}

/**
 * Le premier jeton que des lectures prouvées citent pour deux champs comptables que la grille ne
 * déclare pas égaux (une instance d'un groupe de taux compte avec son taux : TVA 7 % et TVA 13 %
 * sont deux champs). `null` : chaque jeton ne porte qu'un champ comptable.
 */
export function jetonPartage(sorties: readonly SortieDuSudoku[], grille: Grille): string | null {
  const egaux = egalitesDeLaGrille(grille);
  const comptables = champsComptables(grille);
  const lus = new Map<string, Set<string>>();
  const cite = (refs: readonly RefDeJeton[] | undefined, champ: string) => {
    for (const r of refs ?? []) {
      const cle = `${r.page}:${r.ordinal}`;
      lus.set(cle, (lus.get(cle) ?? new Set()).add(champ));
    }
  };
  for (const s of sorties)
    for (const [code, c] of Object.entries(s.champs)) {
      if (c.statut !== "prouve" || !comptables.has(code)) continue;
      cite(c.refs, code);
      for (const i of c.instances ?? []) cite(i.refs, `${code}/${i.taux}`);
    }
  for (const [cle, champs] of lus) {
    const l = [...champs];
    for (const a of l)
      for (const b of l) {
        if (a === b) continue;
        const [ca, cb] = [a.split("/")[0]!, b.split("/")[0]!];
        // le même champ : un conflit seulement entre deux taux de son groupe
        const deuxTaux = ca === cb && a.includes("/") && b.includes("/");
        if (deuxTaux || (ca !== cb && !egaux.has([ca, cb].sort().join("|")))) return cle;
      }
  }
  return null;
}

/** Une lecture écartée par une garde de la pièce : plus rien n'y est prouvé. */
function sansPreuve(s: SortieDuSudoku, garde: string, jeton: string): SortieDuSudoku {
  const champs = sansChampProuve(s.champs);
  const lignes = s.lignes && lignesSansPreuve(s.lignes);
  return {
    ...s,
    issue: "aucune",
    champs,
    ...(lignes ? { lignes } : {}),
    raison: `${garde} : le jeton ${jeton} est lu pour deux champs`,
    abstention: { genre: "refuse_par_une_garde", garde },
  };
}

/* ============================================ LA SÉLECTION, PAR LA PREUVE === */

/** Une plage de jetons d'une même page : la désignation d'un article. */
function plage(refs: readonly RefDeJeton[] | undefined): TokenRef | null {
  if (!refs || refs.length === 0) return null;
  const page = refs[0]!.page;
  const ords = refs.filter((r) => r.page === page).map((r) => r.ordinal);
  const debut = Math.min(...ords);
  const fin = Math.max(...ords);
  return fin > debut ? { page, ordinal: debut, ordinalEnd: fin } : { page, ordinal: debut };
}

function ref(refs: readonly RefDeJeton[] | undefined): TokenRef | null {
  const r = refs?.[0];
  return r ? { page: r.page, ordinal: r.ordinal } : null;
}

/**
 * La sélection de la chaîne, dont les MONTANTS sont remplacés par ceux que le
 * sudoku a prouvés. Rendue telle quelle si la pièce n'est pas prouvée.
 *
 * Les champs se lisent par leur RÔLE dans les preuves de la grille
 * (`champsDeLaGrille`), jamais par un code écrit ici.
 *
 * - totaux : HT et TTC prouvés ; la TVA totale l'est quand la facture n'a
 *   qu'un taux (c'est alors l'instance unique). À plusieurs taux, le total de
 *   TVA n'est pas un champ de la grille : la chaîne garde le sien, et ses
 *   contrôles le vérifient contre les lignes prouvées.
 * - TTC : le total de la preuve `somme` au rôle `ttc` de la variante qui a
 *   prouvé la pièce — le montant qui ferme HT + TVA + droits.
 * - lignes de TVA : une par taux prouvé, nommée par le barème du pack. Une
 *   facture exonérée n'a aucune instance : les lignes de la chaîne restent.
 * - droits : ceux que la grille prouve (les codes de charges du pack) sont
 *   remplacés — ajoutés s'ils sont imprimés, retirés s'ils ne le sont pas ;
 *   les autres droits de la chaîne restent.
 */
export function selectionParLeSudoku(
  selection: VisionSelection,
  sortie: SortieDuSudoku,
  grille: Grille,
  codesDeCharges: readonly string[],
): VisionSelection {
  if (sortie.issue !== "prouvee") return selection;
  const c = sortie.champs;
  const roles = champsDeLaGrille(grille);
  const champsDeCharges = champsDesCharges(grille);

  const bases = (roles.base ? c[roles.base]?.instances : undefined) ?? [];
  const montants = (roles.tva ? c[roles.tva]?.instances : undefined) ?? [];
  const lignes =
    montants.length === 0
      ? selection.lines
      : montants.map((m) => {
          const deLaChaine = selection.lines.find((l) => l.tax_code === m.taux);
          return {
            label: deLaChaine?.label || "Ligne",
            tax_code: m.taux,
            base_ht: ref(bases.find((b) => b.taux === m.taux)?.refs),
            vat_amount: ref(m.refs),
            ttc: null,
          };
        });

  const prouvees = codesDeCharges.filter((code) => champsDeCharges[code] !== undefined);
  const droits = [
    ...selection.other_charges.filter((d) => !prouvees.includes(d.code)),
    ...prouvees.flatMap((code) => {
      const champ = c[champsDeCharges[code]!];
      const r = ref(champ?.refs);
      return r && champ?.valeur !== null && champ?.valeur !== "0" ? [{ code, amount: r }] : [];
    }),
  ];

  // L'anneau 1 : les lignes d'articles prouvées remplacent celles de la chaîne.
  // La rubrique de chaque article se résout ensuite comme avant, en base, sur
  // sa désignation (`charge_famille_resolve`) : rien n'est classé ici.
  // Une cellule déduite ou lue dans une coupe ne se relit pas dans son jeton
  // (il porte deux cases, ou aucune) : elle reste nulle dans la chaîne, et ne
  // vit qu'inscrite, avec son statut (`champsLusAInscrire`).
  const imprimee = (c: Cite | undefined) =>
    !c || c.statut === "deduit" || c.statut === "coupe" ? undefined : c.refs;
  const articles =
    sortie.lignes?.statut === "prouve"
      ? sortie.lignes.instances.map((l) => ({
          designation: plage(l.designation?.refs),
          quantity: ref(imprimee(l.quantite)),
          // Un prix imprimé TTC (la grille le déclare, `prix_ttc`) se rend comme tel.
          unit_price_ht: l.prix_ttc ? null : ref(imprimee(l.prix)),
          unit_price_ttc: l.prix_ttc ? ref(imprimee(l.prix)) : null,
          total_ht: ref(imprimee(l.montant)),
          tax_code: l.taux?.code ?? null,
        }))
      : selection.articles;

  // L'anneau 2 : les parties prouvées par le matricule du dossier. Seul ce qui
  // est PROUVÉ remplace la désignation de la chaîne ; un nom seulement
  // « conforme » (tiers inconnu) ne remplace rien.
  const parties = sortie.parties?.statut === "prouve" ? sortie.parties : null;
  const prouve = (v: { statut: string; refs: readonly RefDeJeton[] } | null | undefined) =>
    v && v.statut === "prouve" ? v.refs : undefined;
  const mfEmetteur = parties ? ref(prouve(parties.emetteur.matricule)) : null;
  const mfClient = parties ? ref(prouve(parties.client.matricule)) : null;
  const nomEmetteur = parties ? plage(prouve(parties.emetteur.nom)) : null;
  // L'identifiant fiscal ÉTRANGER du client d'une vente (migration 20261231685000) : rendu sous
  // sa clé à lui, jamais sous celle du matricule. Sa forme est reconnue, rien ne le vérifie ; il
  // ne vient que de parties prouvées par le matricule du dossier, et seulement sans matricule
  // du client.
  const etranger = parties && !mfClient ? plage(parties.client.identifiant_etranger?.refs) : null;
  const references = {
    ...selection.references,
    ...(mfEmetteur ? { matricule_fiscal: mfEmetteur } : {}),
    ...(mfClient ? { matricule_fiscal_client: mfClient } : {}),
    ...(etranger ? { [REFERENCE_DE_L_IDENTIFIANT_ETRANGER]: etranger } : {}),
  };

  // Le TTC que la chaîne reçoit : la preuve au rôle `ttc` de la variante qui a
  // prouvé (ou commune), dont le total est prouvé et cité. Sur une pièce qui
  // imprime son TTC AVANT le timbre, c'est le net à payer (M04).
  const ttcProuve = roles.ttc
    .filter((t) => t.variante === null || t.variante === sortie.variante)
    .map((t) => ({ champ: t.champ, lu: c[t.champ] }))
    .find((x) => x.lu?.statut === "prouve" && x.lu.refs.length > 0);
  /*
   * Un total que le moteur a pris dans le montant EN LETTRES (`par_lettres`) :
   * les chiffres relevés ne fermaient pas. Il se cite sur toute la phrase, pour
   * que l'aval relise ce que la pièce imprime — des mots, pas un nombre — et que
   * le contrôle le dise (« le total en chiffres ne se lit pas »).
   */
  /*
   * La retenue à la source que la variante prouvée déduit de son total
   * (21 novembre 2026, note d'honoraires de MAP : 476 + 1 − 14,280 = 462,720).
   * Sans elle, la chaîne recevait le net à payer comme TTC, et HT + TVA +
   * droits ne le faisaient jamais : la facture « ne tenait pas ».
   */
  const retenueProuvee = roles.retenue
    .filter((t) => t.variante === null || t.variante === sortie.variante)
    .map((t) => ({ lu: c[t.champ], sens: t.sens }))
    .find((x) => x.lu?.statut === "prouve" && x.lu.refs.length > 0 && x.lu.valeur !== "0");
  const retenue = retenueProuvee?.lu;
  const lettres = roles.lettres ? c[roles.lettres] : undefined;
  const ttc =
    ttcProuve && sortie.par_lettres === ttcProuve.champ
      ? plage(lettres?.refs ?? ttcProuve.lu?.refs)
      : ref(ttcProuve?.lu?.refs);

  return {
    ...selection,
    issuer: nomEmetteur ?? selection.issuer,
    references,
    lines: lignes,
    articles,
    other_charges: droits,
    totals: {
      base_ht: roles.ht ? ref(c[roles.ht]?.refs) : null,
      vat: montants.length === 1 ? ref(montants[0]!.refs) : selection.totals.vat,
      ttc,
      ...(retenue ? { withholding: ref(retenue.refs) } : {}),
    },
    // Le sens que la variante prouvée donne à la retenue : l'équation du total le suit.
    ...(retenue && retenueProuvee?.sens ? { withholding_sign: retenueProuvee.sens } : {}),
  };
}

/**
 * Ce que le sudoku a rendu, pour le journal (`etapes-de-lecture.ts`) : son
 * issue, ce qui tranche, et les montants qu'il prouve — en décimales de la
 * devise, comme la lecture les porte. Les champs se lisent par leur RÔLE dans
 * la grille, jamais par un code écrit ici.
 */
function verdictDuSudoku(
  sortie: SortieDuSudoku,
  contexte: Pick<ContexteDuSudokuBranche, "grille" | "mode">,
  jetons: readonly JetonDuSudoku[],
  designee: boolean,
  decimales: number,
): VerdictDuSudoku {
  const c = sortie.champs;
  const roles = champsDeLaGrille(contexte.grille);
  const enDecimales = (v: string | null | undefined): string | null =>
    v === null || v === undefined || !/^-?\d+$/u.test(v)
      ? null
      : depuisUniteMineure(Number(v), decimales);
  const somme = (valeurs: readonly (string | null)[]): string | null => {
    const lues = valeurs.filter((v): v is string => v !== null && /^-?\d+$/u.test(v));
    return lues.length === 0
      ? null
      : depuisUniteMineure(
          lues.reduce((s, v) => s + Number(v), 0),
          decimales,
        );
  };
  const champTtc = roles.ttc.find(
    (t) => (t.variante === null || t.variante === sortie.variante) && c[t.champ]?.valeur != null,
  )?.champ;
  const tva = roles.tva ? c[roles.tva] : undefined;
  const lettres = jetons.find((j) => j.lettres)?.lettres;
  const preuveLettres = contexte.grille.preuves.find((p) => expressionDe(p)["op"] === "lettres");
  return {
    mode: contexte.mode,
    issue: sortie.issue,
    designee,
    regle: sortie.par_lettres
      ? `lettres:${sortie.par_lettres}`
      : sortie.variante
        ? `variante:${sortie.variante}`
        : null,
    raison: sortie.raison ?? null,
    solutions: sortie.solutions,
    baseHt: roles.ht ? enDecimales(c[roles.ht]?.valeur) : null,
    tva: tva?.instances?.length
      ? somme(tva.instances.map((i) => i.valeur))
      : enDecimales(tva?.valeur),
    ttc: champTtc ? enDecimales(c[champTtc]?.valeur) : null,
    droits: somme(
      Object.values(champsDesCharges(contexte.grille)).map((ch) => c[ch]?.valeur ?? null),
    ),
    lettres: lettres ? depuisUniteMineure(lettres.v, decimales) : null,
    preuveLettres: preuveLettres ? (sortie.preuves[preuveLettres.code] ?? null) : null,
    erreur: null,
  };
}

/** Quel champ de la grille porte quelle charge du pack ? Les preuves `charge` le disent. */
function champsDesCharges(grille: Grille): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of grille.preuves) {
    const e = expressionDe(p);
    const champ = nomDuChamp(e["montant"]);
    if (e["op"] === "charge" && typeof e["code"] === "string" && champ) out[e["code"]] = champ;
  }
  return out;
}

/* ================================================== LE BRANCHEMENT ======= */

/** Une ligne de `capture.champs_lus`, telle que la porte la reçoit. */
interface ChampLuAInscrire {
  /** Le code du champ de la grille ; nul : la ligne de tentative. */
  readonly champ: string | null;
  /** La n-ième ligne d'un tableau, à partir de 1. */
  readonly rang: number | null;
  /** L'instance d'un champ de groupe : le code du taux. */
  readonly instance: string | null;
  readonly valeur: string | null;
  readonly statut: string | null;
  readonly citations: readonly (RefDeJeton | { readonly case: object })[];
  /** Ce que l'expert dit du champ sans le refuser (`ref.avertissements_de_lecture`). */
  readonly avertissement?: string;
}

/** Ce que `capture.inscrireChampsLus` reçoit : la sortie, champ par champ. */
export interface ChampsLusAInscrire {
  readonly pieceId: string;
  /** Le pack et le jour où la porte résout la grille et ses champs. */
  readonly packId: string;
  readonly jour: string;
  /** Nulle : la pièce est lue SANS GRILLE (`lueSansGrille`) — son type n'est pas reconnu. */
  readonly grille: string | null;
  readonly issue: SortieDuSudoku["issue"];
  readonly champs: readonly ChampLuAInscrire[];
}

/**
 * Les lignes à inscrire. Un champ SIGNALÉ s'inscrit aussi, sans valeur ni
 * citation : c'est la trace d'une lecture que le sudoku n'a pas pu prouver, et
 * la mesure du recours à la chaîne en dépend. Une valeur, elle, n'est jamais
 * écrite sans sa citation (R2) : sans citation, elle s'inscrit nulle, avec son
 * statut. Si aucun champ n'est lu, une ligne de tentative (champ nul) porte
 * l'issue : un échec ne disparaît pas.
 *
 * Le rang d'une ligne de tableau et le taux d'une instance ont leur colonne ;
 * le code de chaque cellule vient de la preuve `lignes` de la grille.
 */
/**
 * L'avertissement de la lettre de contrôle : un matricule lu, de la forme du pack,
 * dont la lettre ne tient pas la règle (`ref.identifiant_controles`). Il ne bloque
 * rien — la DGI ne publie pas l'algorithme (décision du 1er novembre 2026).
 */
const LETTRE_DISCORDANTE = "lettre_de_controle_discordante";

/** L'avertissement d'une clé d'identifiant bancaire discordante (`ref.avertissements_de_lecture`). */
const CLE_DISCORDANTE = "cle_de_controle_discordante";

/** L'avertissement d'une pièce dont des pages ne sont pas lues (`ref.avertissements_de_lecture`). */
const LECTURE_TRONQUEE = "lecture_tronquee";

/** L'avertissement d'un calcul arrêté avant la fin (`ref.avertissements_de_lecture`). */
const RECHERCHE_INTERROMPUE = "recherche_interrompue";

function avertissementDe(
  champ: string,
  valeur: string | null,
  contexte: Pick<ContexteDuSudoku, "grille" | "regles">,
): { avertissement?: string; bloque?: true } {
  const format = contexte.grille.champs.find((c) => c.code === champ)?.format_code;
  if (valeur === null || !format) return {};
  // La clé d'un identifiant bancaire (IBAN, RIB) : discordante, elle avertit, ou bloque si le
  // pack le dit — la valeur reste montrée, jamais affirmée.
  const cle = contexte.regles.clesDeControle?.find((c) => c.kind === format);
  if (cle && cleDeControle(valeur, cle) === "discordante")
    return { avertissement: CLE_DISCORDANTE, ...(cle.effet === "bloque" ? { bloque: true } : {}) };
  if (format !== contexte.regles.codeDuMatricule) return {};
  const lu = normaliserMatricule(valeur, contexte.regles.matricule);
  return lettreDeControle(lu, contexte.regles.matricule) === "discordante"
    ? { avertissement: LETTRE_DISCORDANTE }
    : {};
}

/** Le statut d'un champ lu et son avertissement : une clé qui bloque ne laisse rien d'affirmé. */
function avecSonAvertissement(
  champ: string,
  valeur: string | null,
  statut: string,
  contexte: Pick<ContexteDuSudoku, "grille" | "regles">,
): { statut: string; avertissement?: string } {
  const { avertissement, bloque } = avertissementDe(champ, valeur, contexte);
  return {
    statut: bloque && (statut === "prouve" || statut === "conforme") ? "signale" : statut,
    ...(avertissement ? { avertissement } : {}),
  };
}

export function champsLusAInscrire(
  piece: { readonly pieceId: string; readonly packId: string },
  contexte: Pick<ContexteDuSudoku, "jour" | "grille" | "regles">,
  sortie: SortieDuSudoku,
): ChampsLusAInscrire {
  const ligne = (
    champ: string,
    statut: string,
    valeur: string | null,
    citations: ChampLuAInscrire["citations"],
    place: { rang?: number; instance?: string } = {},
  ): ChampLuAInscrire => ({
    champ,
    rang: place.rang ?? null,
    instance: place.instance ?? null,
    valeur: citations.length > 0 ? valeur : null,
    citations,
    // Une valeur prouvée que nul jeton n'imprime (le taux d'une ligne sans colonne de TVA) est
    // déduite, jamais lue.
    ...avecSonAvertissement(
      champ,
      citations.length > 0 ? valeur : null,
      citations.length === 0 && statut === "prouve" ? "deduit" : statut,
      contexte,
    ),
  });

  // Une valeur prouvée au prix d'un chiffre SUBSTITUÉ (« 7,000 » retenu 1,000) n'est pas ce que
  // le jeton cité porte : elle s'inscrit signalée, à vérifier, jamais comme pleinement sûre.
  const substituee = (champ: string, taux?: string): boolean =>
    (sortie.lectures_faibles ?? []).some(
      (f) => f.substituee && f.champ === champ && f.taux === taux,
    );
  // Un total que la pièce contredit ailleurs (un autre total imprimé, que ni la solution ni le
  // reste de la pièce n'explique) n'est plus sûr, même quand les lettres le confirment.
  const ecartes = totauxContredits(sortie).map((e) => e.champ);
  const roles = rolesDesConstats(contexte, sortie.variante);
  const contredits = new Set(
    ecartes.flatMap((ch) => (ch === roles.ht ? [ch] : [ch, ...(roles.ttc ? [roles.ttc] : [])])),
  );
  const statutDe = (champ: string, statut: string, taux?: string): string =>
    statut === "prouve" && (substituee(champ, taux) || contredits.has(champ)) ? "signale" : statut;
  const champs: ChampLuAInscrire[] = Object.entries(sortie.champs).flatMap(([champ, lu]) => {
    if (lu.statut === "absent") return [];
    const inst = lu.instances ?? [];
    if (inst.length > 0) {
      return inst.map((i) =>
        ligne(champ, statutDe(champ, lu.statut, i.taux), i.valeur, i.refs, { instance: i.taux }),
      );
    }
    return [ligne(champ, statutDe(champ, lu.statut), lu.valeur, lu.refs)];
  });

  // Les lignes d'articles : une ligne inscrite par cellule citée.
  const lignes = sortie.lignes;
  if (lignes && lignes.statut !== "absent") {
    const roles = champsDeLaGrille(contexte.grille).lignes;
    const champDe = (cle: string): string => {
      const champ = roles[cle];
      if (!champ) throw new Error(`sudoku : la preuve « lignes » ne nomme pas la cellule ${cle}`);
      return champ;
    };
    lignes.instances.forEach((l, i) => {
      const cellules: Array<[string, Cite | null]> = [
        ["designation", l.designation],
        ["quantite", l.quantite ?? null],
        [l.prix_ttc ? "prix_ttc" : "prix", l.prix ?? null],
        ["remise", l.remise],
        ["montant", l.montant],
        ["taux", l.taux ? { valeur: l.taux.code, refs: l.taux.refs } : null],
      ];
      for (const [cle, c] of cellules) {
        if (!c) continue;
        // Une cellule DÉDUITE (lecture middle-out) n'est pas imprimée : elle
        // s'inscrit comme telle, avec l'endroit où elle devrait l'être, pour
        // une relecture ciblée — jamais comme une valeur prouvée et citée.
        // Une cellule lue dans une COUPE cite son jeton et la coupe retenue :
        // la valeur n'est pas tout le texte du jeton.
        const deduite = c.statut === "deduit";
        const coupee = c.statut === "coupe";
        // Une désignation INCERTAINE, ou une ligne lue sans preuve : signalée, « lu, non
        // vérifié » (décision du 5 novembre 2026) — jamais inscrite comme prouvée.
        const nonVerifiee = c.statut === "incertain" || lignes.statut === "signale";
        // Une désignation n'est jamais PROUVÉE : aucun calcul ne vérifie un texte, et l'OCR en
        // lit de travers avec assurance (« Ø12 » lu « 012 » à 0,98 ; jeu des factures
        // tunisiennes photographiées, 6 décembre 2026). Elle s'inscrit « lue » (conforme),
        // même quand la somme des lignes est prouvée — décision du dirigeant du 6 décembre.
        const statutDeLaLigne =
          cle === "designation" && lignes.statut === "prouve" ? "conforme" : lignes.statut;
        champs.push(
          ligne(
            champDe(cle),
            deduite || coupee ? c.statut! : nonVerifiee ? "signale" : statutDeLaLigne,
            c.valeur,
            deduite && c.case
              ? [{ case: c.case }]
              : coupee
                ? c.refs.map((r) => ({ ...r, coupe: c.coupe }))
                : c.refs,
            { rang: i + 1 },
          ),
        );
      }
    });
    // La remise globale qui a fermé les lignes, quand le centre ne l'a pas déjà lue.
    const remise = lignes.remise_globale;
    const champRemise = remise ? champDe("remise_globale") : null;
    if (remise && champRemise && !champs.some((c) => c.champ === champRemise)) {
      champs.push(ligne(champRemise, lignes.statut, remise.valeur, remise.refs));
    }
  }
  const inscrits: ChampsLusAInscrire = {
    pieceId: piece.pieceId,
    packId: piece.packId,
    jour: contexte.jour,
    grille: contexte.grille.code,
    issue: sortie.issue,
    champs:
      champs.length > 0
        ? champs
        : [{ champ: null, rang: null, instance: null, valeur: null, statut: null, citations: [] }],
  };
  return avecLaRechercheInterrompue(inscrits, sortie);
}

/** L'issue d'une lecture dont des pages manquent : ce qui se ferme ne se ferme que sur le reste. */
const issueSansPreuve = (issue: SortieDuSudoku["issue"]): SortieDuSudoku["issue"] =>
  issue === "prouvee" ? "signalee" : issue;

/**
 * L'inscription d'une FACTURE dont des pages n'ont pas été lues : ce qu'elle a lu se montre, rien
 * n'y est prouvé, et chaque champ le dit (`lecture_tronquee`) — comme une pièce typée
 * (`lireLaPieceTypee`, étape 5). Une facture de huit pages lue sur cinq sortait « prouvée ».
 */
function sansPreuveCarTronquee(lus: ChampsLusAInscrire): ChampsLusAInscrire {
  return {
    ...lus,
    issue: issueSansPreuve(lus.issue),
    champs: lus.champs.map((c) =>
      c.champ === null
        ? c
        : {
            ...c,
            statut: c.statut === "prouve" ? "signale" : c.statut,
            avertissement: LECTURE_TRONQUEE,
          },
    ),
  };
}

/**
 * Une recherche arrêtée à son plafond n'a rien prouvé ni rien contredit : chaque champ resté
 * signalé le dit. Un avertissement déjà posé (lettre de contrôle, pages non lues) reste.
 */
function avecLaRechercheInterrompue(
  lus: ChampsLusAInscrire,
  sortie: SortieDuSudoku,
): ChampsLusAInscrire {
  if (sortie.abstention?.genre !== "hors_budget" || sortie.abstention.budget !== "recherche")
    return lus;
  return {
    ...lus,
    champs: lus.champs.map((c) =>
      c.statut === "signale" && !c.avertissement
        ? { ...c, avertissement: RECHERCHE_INTERROMPUE }
        : c,
    ),
  };
}

/**
 * Un champ qui cite un mot ÉCRIT par un modèle de vision (`PageToken.luPar`) n'est jamais affirmé :
 * le modèle a pu écrire justement le chiffre qui ferme les sommes. La même règle que le moteur
 * applique à un lecteur génératif, mot par mot. Il s'inscrit signalé, et la pièce avec lui. Le
 * plan gardé en base ne nomme pas l'auteur du mot : il y porte une confiance nulle, qu'aucun
 * lecteur local ne donne à un mot qu'il a lu (`avecLesLecturesDeLIa`).
 */
function sansPreuveParUnModele(
  lus: ChampsLusAInscrire,
  tokens: readonly PageToken[],
): ChampsLusAInscrire {
  const ecrits = new Set(
    tokens.filter((t) => t.luPar || t.confidence === 0).map((t) => `${t.page}:${t.ordinal}`),
  );
  const affirme = (c: ChampLuAInscrire): boolean =>
    (c.statut === "prouve" || c.statut === "conforme") &&
    c.citations.some((r) => "page" in r && ecrits.has(`${r.page}:${r.ordinal}`));
  if (!lus.champs.some(affirme)) return lus;
  return {
    ...lus,
    issue: issueSansPreuve(lus.issue),
    champs: lus.champs.map((c) => (affirme(c) ? { ...c, statut: "signale" } : c)),
  };
}

/**
 * La grille facture a-t-elle prise sur la pièce ? Son arithmétique y trouve une issue (prouvée,
 * signalée ou ambiguë), ou des lignes d'articles. Une pièce où elle ne trouve rien, et qu'aucun
 * titre ni aucune déclaration ne désigne, n'est pas lue comme une facture.
 */
function laFactureSeReconnait(sortie: SortieDuSudoku): boolean {
  return sortie.issue !== "aucune" || (sortie.lignes?.instances.length ?? 0) > 0;
}

/**
 * L'inscription d'une pièce LUE SANS GRILLE : une seule ligne de tentative, sans grille ni valeur.
 * Elle remplace la lecture précédente (la plus récente fait foi) et dit à l'écran que le type de
 * la pièce n'est pas reconnu (`type_non_reconnu`).
 */
function lueSansGrille(
  piece: { readonly pieceId: string; readonly packId: string },
  contexte: Pick<ContexteDuSudoku, "jour">,
): ChampsLusAInscrire {
  return {
    pieceId: piece.pieceId,
    packId: piece.packId,
    jour: contexte.jour,
    grille: null,
    issue: "aucune",
    champs: [
      { champ: null, rang: null, instance: null, valeur: null, statut: null, citations: [] },
    ],
  };
}

/**
 * Les champs d'une pièce d'un type hors facture, à inscrire sous la grille de son type : chaque
 * valeur citée, une rangée par mouvement ou par résolution (`rang`). L'issue dit ce que la pièce a
 * FERMÉ : « prouvee » quand une somme se ferme et qu'aucune ne casse, « signalee » quand une somme
 * casse, « aucune » quand rien n'est fermé (des valeurs lues derrière leur phrase, sans preuve).
 */
function champsLusDeLaPieceTypee(
  piece: { readonly pieceId: string; readonly packId: string },
  contexte: Pick<ContexteDuSudoku, "jour" | "grille" | "regles">,
  lue: PieceTypee,
): ChampsLusAInscrire {
  const champs: ChampLuAInscrire[] = [];
  const ajouter = (champ: string, c: PieceTypee["champs"][string], rang: number | null): void => {
    champs.push({
      champ,
      rang,
      instance: null,
      valeur: c.refs.length > 0 ? c.valeur : null,
      citations: c.refs,
      ...(lue.tronque
        ? { statut: c.statut, avertissement: LECTURE_TRONQUEE }
        : avecSonAvertissement(champ, c.refs.length > 0 ? c.valeur : null, c.statut, contexte)),
    });
  };
  for (const [champ, c] of Object.entries(lue.champs)) ajouter(champ, c, null);
  lue.rangees.forEach((r, i) => {
    for (const [champ, c] of Object.entries(r)) ajouter(champ, c, i + 1);
  });
  const statuts = champs.map((c) => c.statut);
  const issue: ChampsLusAInscrire["issue"] =
    champs.length === 0
      ? "aucune"
      : statuts.includes("signale")
        ? "signalee"
        : statuts.includes("prouve")
          ? "prouvee"
          : "aucune";
  return {
    pieceId: piece.pieceId,
    packId: piece.packId,
    jour: contexte.jour,
    grille: contexte.grille.code,
    issue,
    champs:
      champs.length > 0
        ? champs
        : [{ champ: null, rang: null, instance: null, valeur: null, statut: null, citations: [] }],
  };
}

/**
 * Ce que la fiche du dossier dit des champs lus : le nom, lettre pour lettre (`nomSelonLaFiche`), et
 * le matricule entier. Un nom coupé par des points imprimés reprend les séparateurs de la fiche ; une
 * valeur qui en diffère reste telle qu'elle a été lue, et rien n'en est confirmé.
 */
function selonLaFiche(
  lue: PieceTypee,
  fiche: { readonly matricule: string | null; readonly raisonSociale: string },
  { grille, regles }: Pick<ContexteDuSudoku, "grille" | "regles">,
): { piece: PieceTypee; confirmes: ReadonlySet<string> } {
  const inscrit = normaliserMatricule(fiche.matricule, regles.matricule).complet;
  const confirmes = new Set<string>();
  const champs = { ...lue.champs };
  for (const { code, type, format_code: format } of grille.champs) {
    const c = champs[code];
    if (!c) continue;
    if (type === "texte") {
      const nom = nomSelonLaFiche(c.valeur, fiche.raisonSociale);
      if (nom === null) continue;
      champs[code] = { ...c, valeur: nom };
      confirmes.add(code);
    } else if (
      inscrit !== null &&
      format &&
      format === regles.codeDuMatricule &&
      normaliserMatricule(c.valeur, regles.matricule).complet === inscrit
    )
      confirmes.add(code);
  }
  return { piece: { ...lue, champs }, confirmes };
}

/* ================================================ LE MODE, PAR UN RÉGLAGE === */

/** Le réglage qui branche le sudoku, et ses deux options (`ref.reglages_comptables`). */
const REGLAGE_DU_SUDOKU = "lecture.sudoku";
const MODES = ["observe", "designe"] as const;
type ModeDuSudoku = (typeof MODES)[number];

/**
 * Le mode du dossier : `observe` (le défaut du pack) ou `designe`. Le cabinet
 * l'arrête comme tout réglage (« Réglages comptabilité », sujet `lecture`) ;
 * aucun déploiement n'est requis. Absent ou inconnu : une erreur nommée, que
 * le sudoku crie au journal — il ne devine pas un mode (R4).
 */
export function modeDuSudoku(r: ReglagesResolus): ModeDuSudoku {
  const v = r.get(REGLAGE_DU_SUDOKU);
  const mode = MODES.find((m) => m === v);
  if (!mode) throw new Error("reglage.lecture.illisible");
  return mode;
}

/** Le réglage qui relit les cellules contredites (`ref.reglages_comptables`). */
const REGLAGE_DE_LA_RELECTURE = "lecture.relecture_cellules";

/**
 * La relecture des cellules est-elle active pour le dossier ? Le cabinet la coupe comme
 * tout réglage. Absent ou inconnu : une erreur nommée, comme pour le mode (R4) — le sudoku
 * la crie et la lecture continue sans relecture.
 */
export function relectureDesCellules(r: ReglagesResolus): boolean {
  const v = r.get(REGLAGE_DE_LA_RELECTURE);
  if (v === "active") return true;
  if (v === "coupee") return false;
  throw new Error("reglage.lecture.illisible");
}

/** Le réglage qui fait lire par l'IA les zones que le moteur n'a pas su lire (`ref.reglages_comptables`). */
const REGLAGE_DES_ZONES_PAR_IA = "lecture.zones_ia";
/** `lecture.zones_ia_max` : le plus de zones qu'une page envoie au modèle. */
const REGLAGE_DU_PLAFOND_DES_ZONES = "lecture.zones_ia_max";

/**
 * Combien de zones qu'il n'a pas su lire le moteur peut-il faire lire, au plus, par page, à un
 * modèle de vision, pour ce dossier ? 0 : aucune (le cabinet a coupé le réglage : les découpes
 * partent chez le fournisseur du modèle). Le budget de la tour décide ensuite : à 0 $, rien ne
 * part (`lecteurDeZonesDeLaChaine`). Absent ou inconnu : une erreur nommée (R4), que le sudoku
 * crie — la lecture continue sans.
 */
export function zonesParIa(r: ReglagesResolus): number {
  const v = r.get(REGLAGE_DES_ZONES_PAR_IA);
  if (v === "coupee") return 0;
  if (v !== "active") throw new Error("reglage.lecture.illisible");
  const max = Number(r.get(REGLAGE_DU_PLAFOND_DES_ZONES) ?? Number.NaN);
  if (!Number.isInteger(max) || max < 0) throw new Error("reglage.lecture.illisible");
  return max;
}

/**
 * Ce que la relecture des cellules a fait : le plan à garder, et pourquoi. `sans_objet` :
 * elle n'avait pas lieu d'être (un autre lecteur, un réglage coupé, rien de contredit). Le
 * journal la trace (`read-flow.ts`) : ce module ne connaît pas le journal, qui ouvre la base
 * dès qu'on l'importe — le banc, lui, tourne sans elle.
 */
export interface RelectureDesCellules {
  readonly tokens: readonly PageToken[];
  readonly issue: "sans_objet" | "inchangee" | "retenue" | "ecartee" | "erreur";
  readonly cellules?: number;
  readonly changees?: number;
  /** Les cellules que le modèle de vision a lues et que la relecture a retenues (`lireParIa`). */
  readonly parIa?: number;
  readonly erreur?: string;
  /** La zone que le moteur a demandé de relire en grand, et ce qui en a été fait. */
  readonly hauteDefinition?: SuiteDeLaDemande;
  readonly dureeMs: number;
}

/**
 * Lire des cellules par un modèle de vision : l'image de la page et des boîtes normalisées
 * entrent ; les lectures, dans l'ordre des boîtes, et le modèle qui les a faites sortent. `null` :
 * aucune lecture (réglage coupé, budget épuisé, panne).
 */
export type LecteurDeZonesParIa = (
  image: Uint8Array,
  boites: readonly (readonly [number, number, number, number])[],
) => Promise<{ readonly lectures: readonly LectureDeZone[]; readonly modele: string } | null>;

/** Le contexte d'une pièce, avec le mode que son dossier a arrêté. */
export interface ContexteDuSudokuBranche extends ContexteDuSudoku {
  readonly mode: ModeDuSudoku;
  /** `lecture.relecture_cellules` = `active` : relire les cellules que l'arithmétique contredit. */
  readonly relectureDesCellules: boolean;
  /**
   * Le plus de zones que l'IA lit par page quand le second lecteur n'a pas su les relire
   * (`lecture.zones_ia`, `lecture.zones_ia_max`) ; 0 : elle ne lit rien.
   */
  readonly zonesParIa: number;
  /** Les cases du matricule que la grille imprime en tableau (`ref.grille_cases`) ; aucune sinon. */
  readonly cases?: CasesDuMatricule;
}

/**
 * Une relecture des cellules est-elle retenue ? La règle est faite pour ne rien casser :
 *
 *   - la pièce reste PROUVÉE, et ses lignes le DEVIENNENT (c'est le seul gain cherché) ;
 *   - aucun champ prouvé avant ne change de valeur ni ne perd sa preuve, et des parties
 *     prouvées gardent leur preuve et leur sens : une relecture ne déplace jamais un total,
 *     une TVA, un droit, une date ou une partie déjà prouvés.
 *
 * Sinon le plan reste celui du relevé, à l'octet près.
 */
/**
 * Une lecture de champs par l'IA ne fait rien perdre : une pièce prouvée le reste, des parties
 * prouvées gardent leur preuve et leur sens, et chaque champ prouvé garde sa preuve et sa
 * valeur. Elle peut en gagner (un total qui ferme enfin) ; elle n'en retire aucune.
 */
function rienDePerdu(avant: SortieDuSudoku, apres: SortieDuSudoku): boolean {
  if (avant.issue === "prouvee" && apres.issue !== "prouvee") return false;
  if (
    avant.parties?.statut === "prouve" &&
    (apres.parties?.statut !== "prouve" || apres.parties.sens !== avant.parties.sens)
  )
    return false;
  return Object.entries(avant.champs).every(([code, c]) => {
    if (c.statut !== "prouve") return true;
    const d = apres.champs[code];
    return d !== undefined && d.statut === "prouve" && d.valeur === c.valeur;
  });
}

export function relectureRetenue(avant: SortieDuSudoku, apres: SortieDuSudoku): boolean {
  if (avant.issue !== "prouvee" || apres.issue !== "prouvee") return false;
  // Les MONTANTS des lignes : une relecture lit des chiffres, et c'est le calcul des lignes
  // qu'elle doit faire fermer. Une désignation que le moteur tient pour incertaine (un mot
  // douteux) reste « à vérifier » de son côté ; elle ne doit pas interdire de garder des
  // montants enfin prouvés — la facture réelle du jeu d'or n'en gardait jamais aucun
  // (9 décembre 2026). Elle ne doit pas non plus devenir plus incertaine.
  if (avant.lignes?.statut === "prouve" || apres.lignes?.statut !== "prouve") return false;
  if (designationsIncertaines(apres) > designationsIncertaines(avant)) return false;
  return rienDePerdu(avant, apres);
}

/** Le rang des lignes : prouvées au-dessus de signalées, au-dessus d'absentes. */
const rangDesLignes = (s: SortieDuSudoku) =>
  s.lignes?.statut === "prouve" ? 2 : s.lignes?.statut === "signale" ? 1 : 0;

/**
 * Les cases déduites relues (`avecLesCasesRelues`) se gardent si la pièce reste prouvée, que
 * rien de prouvé ne se perd ni ne change, et qu'elle s'en trouve mieux prouvée : des lignes
 * prouvées qui ne l'étaient pas, ou moins de cellules seulement déduites. `relectureRetenue`
 * exige des lignes qui ne l'étaient pas ; une case déduite est celle d'un tableau souvent déjà
 * prouvé, que la relecture lit enfin.
 */
export function casesReluesRetenues(avant: SortieDuSudoku, apres: SortieDuSudoku): boolean {
  if (avant.issue !== "prouvee" || apres.issue !== "prouvee") return false;
  if (rangDesLignes(apres) < rangDesLignes(avant)) return false;
  if (designationsIncertaines(apres) > designationsIncertaines(avant)) return false;
  const mieux =
    rangDesLignes(apres) > rangDesLignes(avant) ||
    (apres.lignes?.deduites ?? 0) < (avant.lignes?.deduites ?? 0);
  return mieux && rienDePerdu(avant, apres);
}

/**
 * Un duel relu se garde si la pièce, ambiguë, est désormais prouvée sans rien perdre, et que sa
 * solution cite un jeton que la relecture a confirmé (`relu`) : deux lectures qui s'accordent
 * ont tranché, pas un texte nouveau.
 */
export function duelTranche(
  avant: SortieDuSudoku,
  apres: SortieDuSudoku,
  confirmes: readonly PageToken[],
): boolean {
  if (avant.issue !== "ambigue" || apres.issue !== "prouvee") return false;
  const cite = Object.values(apres.champs).some((c) =>
    c.refs.some((r) => confirmes.some((t) => t.page === r.page && t.ordinal === r.ordinal)),
  );
  return cite && rienDePerdu(avant, apres);
}

/**
 * Le jour des règles d'une lecture : la date que la chaîne a lue
 * (`selection.document_date`, relue dans le plan par `normalizeDate`), à
 * défaut celle de la réception de la pièce — la règle du jugement.
 */
export function jourDeLaLecture(
  lecture: VisionRead,
  recueLe: string,
  dates: ConventionDeDate,
): string {
  const lue = resolveFromTokenPlan(
    lecture.tokens,
    "document_date",
    lecture.selection.document_date,
    { date: dates },
  ).value;
  return dateDeLaPiece(lue, null) ?? recueLe;
}

export interface Sudoku {
  /** La lecture, dont les montants sont désignés par la preuve quand elle est prouvée. */
  lire(lecture: VisionRead): Promise<VisionRead>;
  /**
   * Le Sudoku d'abord : le plan de jetons, par le moteur seul. Rend la
   * sélection quand la pièce est prouvée pour TOUT ce que l'écriture exige
   * (`ref.lecture_sans_ia`) — aucun modèle ne sera appelé ; `null` sinon, et
   * la chaîne de désignation part comme avant. Ne lève jamais : une panne du
   * moteur rend `null`.
   */
  sansIa(
    tokens: readonly PageToken[],
    releve?: Pick<VisionRead, "marques" | "lecteur">,
  ): Promise<VisionSelection | null>;
  /**
   * LA GRILLE HORS FACTURE (16 décembre 2026) : la grille hors facture que la pièce désigne
   * (choix au crayon, titre imprimé, type déclaré), au jour de sa réception ; `null` pour une
   * facture, pour rien, ou quand le contexte manque. Sa présence coupe l'invite de désignation
   * de facture (`vision.ts`). Ne lève jamais : dans le doute, la chaîne part comme avant.
   */
  grilleHorsFacture(tokens: readonly PageToken[]): Promise<string | null>;
  /**
   * LES BORNES DE LECTURE D'UNE GRILLE (19 décembre 2026) : sa cote, son cadrage et ses pages
   * (`ref.grilles`), au jour de la réception, pour relire sous elles une pièce dont le type ne
   * s'est connu qu'après la première lecture (`vision.ts`). Ne lève jamais : `null`.
   */
  bornesDeLaGrille(grille: string): Promise<BornesDeLecture | null>;
  /**
   * LES CASES DU MATRICULE d'une pièce typée, relues une à une dans l'encre noire
   * (`cases-de-la-carte.ts`) quand sa grille les porte : le matricule composé s'ajoute au plan,
   * sur un jeton RELU. Sans image (la relecture de Google), celui de la première lecture est
   * repris. Ne lève jamais : le plan reçu.
   */
  relireLesCasesDuType(
    grille: string,
    tokens: readonly PageToken[],
    releve: Pick<Releve, "pages" | "lecteur">,
  ): Promise<readonly PageToken[]>;
  /**
   * LE SECOURS HORS FACTURE (27 décembre 2026) : la lecture a-t-elle échoué à lire ce que la grille
   * de son type attend ? Faux pour une facture : sa preuve et son contrat en décident
   * (`read-flow.ts`).
   */
  typeeEchouee(lecture: VisionRead): boolean;
  /** La lecture est-elle celle d'un type hors facture reconnu, complète ou non ? */
  estTypee(lecture: VisionRead): boolean;
  /** Aucune grille n'a reconnu la pièce : ni une facture, ni un autre type. */
  sansType(lecture: VisionRead): boolean;
  /** La grille de la pièce typée, et ce qu'elle attend sans que rien ne soit lu : à désigner. */
  champsADesigner(lecture: VisionRead): { grille: string; champs: readonly ChampDeGrille[] } | null;
  /**
   * Remplir ces champs aux emplacements qu'un modèle désigne : la valeur se relit au plan et
   * s'inscrit SIGNALÉE, une personne la regarde. Rend le nombre de champs remplis.
   */
  remplirLesChamps(lecture: VisionRead, refs: Readonly<Record<string, TokenRef | null>>): number;
  /**
   * La seconde lecture d'une pièce hors facture se garde-t-elle (`secondeTypeeRetenue`) ? Gardée,
   * ce qu'elle seule affirme sans preuve s'inscrira signalé.
   */
  retenirLaSecondeTypee(premiere: VisionRead, seconde: VisionRead): boolean;
  /**
   * LA RELECTURE SOUS LE TYPE CHOISI (10 décembre 2026) : la personne a changé le type au
   * crayon après la lecture. Le plan déjà relevé se relit par le MOTEUR SEUL sous la grille
   * qu'elle a choisie — sinon celle de son type déclaré, quel que soit le titre imprimé — et
   * ce qu'il lit s'inscrit (`inscrireChampsLus`). Ni lecteur, ni modèle, ni lecture décomptée.
   * Rend `relue`, ou `facture` quand le type est lu par la grille de facture (la chaîne entière
   * en décide, pas ce rejeu), ou `sans_type` quand aucune grille unique ne le lit.
   */
  relireSousLeType(
    tokens: readonly PageToken[],
    releve: Pick<VisionRead, "marques" | "lecteur" | "pagesNonLues">,
  ): Promise<"relue" | "facture" | "sans_type">;
  /**
   * Ce que le sudoku a lu sur la lecture RETENUE, à inscrire AVEC elle, dans la
   * même transaction (`persisterLecture`) : une pièce n'est jamais « lue » sans
   * ses champs. Un rattrapage écarté ne laisse pas de champs dont les citations
   * pointeraient dans un plan de jetons qui n'est pas celui de la pièce (R2).
   * `null` : le sudoku n'a rien résolu sur cette lecture.
   */
  champsAInscrire(retenue: VisionRead): ChampsLusAInscrire | null;
  /**
   * Ce que le moteur a vu contredire les montants de la lecture RETENUE, à garder avec elle pour le
   * jugement (`scan/constats-du-moteur.ts`). Vide en observation, qui ne change rien à la chaîne.
   */
  constats(retenue: VisionRead): readonly ReadFlag[];
  /**
   * Cette lecture a-t-elle été DÉSIGNÉE par une preuve ? Vrai seulement en mode
   * `designe` et pour une pièce prouvée : ses totaux sont alors ceux de la
   * preuve, et un rattrapage par un autre lecteur ne peut pas faire mieux.
   * En observation, toujours faux : la chaîne garde son comportement entier.
   */
  prouvee(lecture: VisionRead): boolean;
  /**
   * LA RELECTURE DES CELLULES (24 novembre 2026) : sur le plan que PaddleOCR vient de
   * relever, quand le centre est prouvé et que les lignes ne le sont pas, les cellules du
   * tableau sont relues SEULES, dans leur boîte (`relecture.ts`, `POST /relire`). Rend le
   * plan à garder : relu si la relecture est retenue (`relectureRetenue`), celui du relevé
   * sinon. Ne lève jamais : une panne, un lecteur occupé, un réglage coupé rendent le plan
   * reçu.
   */
  relireLesCellules(
    tokens: readonly PageToken[],
    releve: Pick<Releve, "lecteur" | "marques" | "pages">,
  ): Promise<RelectureDesCellules>;
  /**
   * Les repères imprimés qui nomment le client d'une facture, lus de la grille du pack
   * (`reperesQuiNommentLeClient`) : ils servent à ne pas retenir comme émetteur le nom que
   * la pièce imprime sous « السيد » ou « Client » (OCR-43). Ne lève jamais : sans devise, ou
   * sur une panne, aucun repère — la lecture est alors celle d'avant.
   */
  reperesDuClient(): Promise<readonly string[]>;
  /** Ce que le sudoku a rendu de cette lecture, pour le journal ; rien s'il ne l'a pas vue. */
  verdict(lecture: VisionRead): VerdictDuSudoku | null;
  /**
   * L'état des lignes d'articles de cette lecture : `prouvees` (la somme les prouve, chaque
   * désignation sûre), `a_verifier` (lues sans preuve, ou une désignation incertaine :
   * décision du 5 novembre 2026, la nuit les reprend) ou `sans` (rien à en dire).
   */
  lignes(lecture: VisionRead): EtatDesLignes;
}

export type EtatDesLignes = "prouvees" | "a_verifier" | "sans";

/** L'état des lignes d'une sortie du moteur. */
/** Le nombre de désignations de lignes que le moteur tient pour incertaines. */
function designationsIncertaines(sortie: SortieDuSudoku): number {
  return (sortie.lignes?.instances ?? []).filter((i) => i.designation?.statut === "incertain")
    .length;
}

export function etatDesLignes(sortie: SortieDuSudoku): EtatDesLignes {
  const l = sortie.lignes;
  if (!l || l.instances.length === 0) return "sans";
  const incertaine = l.instances.some((i) => i.designation?.statut === "incertain");
  if (l.statut === "prouve" && !incertaine) return "prouvees";
  return "a_verifier";
}

/** Le verdict d'un sudoku qui n'a pas pu juger : seule son erreur est dite. */
const SANS_VERDICT: VerdictDuSudoku = {
  mode: null,
  issue: "panne",
  designee: false,
  regle: null,
  raison: null,
  solutions: null,
  baseHt: null,
  tva: null,
  ttc: null,
  droits: null,
  lettres: null,
  preuveLettres: null,
  erreur: null,
};

/**
 * Le sudoku branché sur la base, pour une pièce.
 *
 * DEUX MODES, réglés par dossier (`lecture.sudoku`), et le premier est le
 * défaut du pack :
 *
 *   OBSERVE  — il lit chaque pièce et inscrit ce qu'il a lu dans
 *              `capture.champs_lus`, prouvé ou non, mais la lecture de la
 *              chaîne ressort à l'identique, à l'octet près. C'est l'épreuve
 *              en vrai : sur les vraies pièces, à côté de la chaîne, sans rien
 *              pouvoir casser.
 *   DÉSIGNE  — quand la pièce est prouvée, les montants désignés par la preuve
 *              remplacent ceux de la chaîne.
 *
 * Le passage de l'un à l'autre se décide sur les mesures de l'observation, et
 * le cabinet l'arrête dans « Réglages comptabilité » : aucun déploiement.
 *
 * Les règles se lisent au jour de la pièce (`jourDeLaLecture`) ; le contexte
 * est gardé par jour.
 */
export function creerLeSudoku(
  api: AppelApi,
  piece: {
    readonly pieceId: string;
    /** Le dossier de la pièce : son réglage dit le mode. */
    readonly dossierId: string;
    readonly packId: string;
    /** Le jour de réception de la pièce (`AAAA-MM-JJ`) : le jour des règles à défaut de date lue. */
    readonly recueLe: string;
    /** La convention de date du pack : le jour des règles se lit dans la date de la pièce. */
    readonly dates: ConventionDeDate;
    /** La devise du dossier, telle que `lireLesDevises` la rend ; absente, il ne lit pas. */
    readonly devise: DeviseLue | undefined;
    /** Le dossier et ses tiers, tels que la base les connaît (anneau 2). */
    readonly dossier: { readonly matricule: string | null; readonly raisonSociale: string };
    /**
     * Le sens de la pièce, quand la personne l'a confirmé (`document_kind_statut`
     * « confirme ») ; absent, le moteur le cherche sur la pièce.
     */
    readonly sens?: "achat" | "vente";
    /**
     * Le sens du type déclaré à l'import (`capture.pieces.type_declare`), resté à confirmer.
     * Il ne sert que si le moteur, seul, ne prouve pas le sens : quand il le prouve, il fait
     * foi (décision du CEO, 23 décembre 2026). La comptabilité garde le dernier mot.
     */
    readonly sensDeclare?: "achat" | "vente";
    /**
     * Le type de document que la personne a DÉCLARÉ (`document_kind`, statut « confirme ») :
     * sans titre reconnu, il désigne la grille de la pièce (`grilleDeLaPiece`).
     */
    readonly typeDeclare?: string;
    /**
     * La grille que la personne a choisie AU CRAYON parmi celles d'un même type : elle
     * l'emporte sur le titre imprimé et sur le type déclaré.
     */
    readonly grilleChoisie?: string;
    readonly tiers: readonly {
      readonly code: string;
      readonly identifiantFiscal: string | null;
      readonly raisonSociale: string;
    }[];
  },
  /** Le second lecteur qui relit une cellule seule ; injectable pour une épreuve sans service. */
  relire: typeof relireDesCellules = relireDesCellules,
  /**
   * Le modèle de vision qui lit, découpées seules, les cellules que ni la page ni le second
   * lecteur n'ont su lire (`zones-par-ia.ts`, décision du dirigeant du 9 décembre 2026). Injecté :
   * ce module ne connaît ni la chaîne, ni le budget, ni le journal. Absent, ou s'il rend `null`
   * (réglage coupé, budget épuisé, panne), rien ne change.
   */
  lireParIa?: LecteurDeZonesParIa,
): Sudoku {
  const contextes = new Map<string, Promise<ContexteDuSudokuBranche>>();
  const lus = new WeakMap<VisionRead, ChampsLusAInscrire>();
  const designees = new WeakSet<VisionRead>();
  const verdicts = new WeakMap<VisionRead, VerdictDuSudoku>();
  const constats = new WeakMap<VisionRead, readonly ReadFlag[]>();
  const lignes = new WeakMap<VisionRead, EtatDesLignes>();
  /** Les pièces lues sous une grille hors facture ; `sansType` : aucune grille ne les a reconnues. */
  const typees = new WeakMap<
    VisionRead,
    {
      lue: LectureTypee;
      estUnReleve: boolean;
      ctx: ContexteDuSudokuBranche;
      /** Les champs que la fiche du dossier confirme : son nom, son matricule. */
      confirmes: ReadonlySet<string>;
    }
  >();
  const sansType = new WeakSet<VisionRead>();
  /** Le matricule composé des cases relues de cette pièce, tel que la première lecture l'a posé. */
  let matriculeRelu: PageToken | null = null;
  /** Le contexte du jour, gardé : la même pièce se rejoue au même jour sans relire la base. */
  const contexteDuJour = (
    jour: string,
    devise: DeviseLue,
    grille: string = GRILLE_DE_LA_LECTURE_CITEE,
  ): Promise<ContexteDuSudokuBranche> => {
    const cle = `${grille}|${jour}`;
    let contexte = contextes.get(cle);
    if (!contexte) {
      contexte = api.rpc<ContexteDuSudokuBranche>("capture", "contexteSudoku", [
        piece.dossierId,
        piece.packId,
        grille,
        devise.code,
        jour,
      ]);
      contextes.set(cle, contexte);
    }
    return contexte;
  };
  /** Une panne : tout contexte de ce jour (toutes grilles) se relira. */
  const oublier = (jour: string) => {
    for (const cle of [...contextes.keys()]) if (cle.endsWith(`|${jour}`)) contextes.delete(cle);
  };
  /** Le moteur, sur un plan, aux règles d'un jour. */
  const resoudreAuJour = async (
    tokens: readonly PageToken[],
    jour: string,
    devise: DeviseLue,
    lecture?: Pick<VisionRead, "marques" | "lecteur">,
    grille: string = GRILLE_DE_LA_LECTURE_CITEE,
  ) => {
    const ctx = await contexteDuJour(jour, devise, grille);
    const connus: Connus = {
      dossier: piece.dossier.matricule
        ? { matricule: piece.dossier.matricule, raison_sociale: piece.dossier.raisonSociale }
        : null,
      tiers: piece.tiers.flatMap((t) =>
        t.identifiantFiscal
          ? [{ code: t.code, matricule: t.identifiantFiscal, raison_sociale: t.raisonSociale }]
          : [],
      ),
      formes_juridiques: ctx.formesJuridiques,
      // Le sens que la personne a confirmé : il place le dossier, l'autre matricule
      // est le tiers.
      ...(piece.sens ? { sens: piece.sens } : {}),
      // La devise du dossier : celle d'une pièce qui n'en imprime aucune.
      devise: devise.code,
    };
    const generatif = lecture?.lecteur === "vision";
    const exact = lecture?.lecteur === "pdf-text";
    const jetons = jetonsDuSudoku(tokens, devise, ctx, generatif, exact);
    // Une passe promue rend sa sortie sans la demande du moteur : elle se relève à la source.
    const demandes: DemandeHauteDefinition[] = [];
    const moteur = (entree: Parameters<typeof resoudre>[0]) => {
      const s = resoudre(entree);
      if (s.ombre?.demande_relecture_fhd) demandes.push(s.ombre.demande_relecture_fhd);
      return s;
    };
    const sortie = lireAvantLeSensDeclare(
      (c) => resoudreLaPiece(jetons, ctx, moteur, c, lecture?.marques, exact, generatif),
      connus,
      piece.sensDeclare,
    );
    // Ses lignes prouvées par une autre passe, la pièce n'a plus rien à relire.
    const demande = sortie.lignes?.statut === "prouve" ? undefined : demandes[0];
    return { ctx, jetons, sortie, ...(demande ? { demande } : {}) };
  };
  /**
   * Le moteur au jour que la pièce imprime, quand aucun modèle n'a désigné sa date. Sans
   * désignation, le jour des règles est celui de la réception ; une date lue autre se rejoue à
   * son propre jour — une facture de 2025 se prouve aux taux de 2025, jamais à ceux du jour où
   * elle arrive.
   */
  const resoudreASaDate = async (
    tokens: readonly PageToken[],
    devise: DeviseLue,
    lecture?: Pick<VisionRead, "marques" | "lecteur">,
  ) => {
    const r = await resoudreAuJour(tokens, piece.recueLe, devise, lecture);
    const lue = (r.ctx.exigencesSansIa ?? [])
      .filter((e) => e.exigence === "date" && e.champ)
      .map((e) => dateDeLaPiece(r.sortie.champs[e.champ!]?.valeur ?? null, null))
      .find((d): d is string => d !== null);
    if (!lue || lue === piece.recueLe) return r;
    try {
      return await resoudreAuJour(tokens, lue, devise, lecture);
    } catch (e: unknown) {
      oublier(lue);
      throw e;
    }
  };
  /**
   * La grille que la personne a choisie au crayon ; sinon celle que le titre imprimé, sinon le
   * type déclaré, désigne (`grilleDeLaPiece`).
   */
  const grilleDesignee = (tokens: readonly PageToken[], ctx: ContexteDuSudoku) =>
    piece.grilleChoisie ??
    grilleDeLaPiece(tokens, ctx, piece.typeDeclare ?? null, GRILLE_DE_LA_LECTURE_CITEE);
  /** La grille d'un type HORS facture que la pièce désigne ; nulle : une facture, ou rien. */
  const grilleDuType = async (
    tokens: readonly PageToken[],
    jour: string,
    devise: DeviseLue,
  ): Promise<string | null> => {
    const g = grilleDesignee(tokens, await contexteDuJour(jour, devise));
    return g !== null && g !== GRILLE_DE_LA_LECTURE_CITEE ? g : null;
  };
  /** Les jetons d'en-tête signalés, relus seuls ; rendus `relu` quand la relecture concorde. */
  const confirmerLEnTete = async (
    tokens: readonly PageToken[],
    resolu: { ctx: ContexteDuSudokuBranche; sortie: SortieDuSudoku },
    releve: { readonly pages?: ReadonlyArray<PageLue> },
  ): Promise<readonly PageToken[]> => {
    const seuil = resolu.ctx.pack.confiance_du_texte;
    if (typeof seuil !== "number") return tokens;
    const genres = new Map(resolu.ctx.grille.champs.map((c) => [c.code, c.type] as const));
    // L'arabe se demande : le service ne le relit qu'avec son modèle arabe, et le dit.
    const aRelire = jetonsDEnTeteARelire(tokens, resolu.sortie, genres, true);
    if (aRelire.length === 0) return tokens;
    const page = tokens[aRelire[0]!]!.page;
    const surLaPage = aRelire.filter((i) => tokens[i]!.page === page);
    const image = releve.pages?.find((p) => p.page === page);
    if (!image) return tokens;
    const arabe = surLaPage.some((i) => arabeSurLaRangee(tokens, tokens[i]!));
    // Le second lecteur en panne ne coupe pas la suite : l'en-tête reste tel que lu, et le modèle
    // de vision garde sa chance sur ce qui reste signalé (`champsParLIa`).
    const lues = await relire(
      octetsDuDataUrl(image.dataUrl),
      surLaPage.map((i) => [tokens[i]!.x0, tokens[i]!.y0, tokens[i]!.x1, tokens[i]!.y1] as const),
      {
        ...geometrieDeLaPage(image),
        cote: resolu.ctx.regles.cotes.relecture,
        ...(arabe ? { arabe } : {}),
      },
    ).catch((e: unknown) => {
      console.error(`relecture de l'en-tête : second lecteur en panne — ${message(e)}`);
      return null;
    });
    if (!lues) return tokens;
    // Un jeton arabe ne se confirme que si le service l'a relu en arabe.
    const confirmables = new Set(confirmablesEnArabe(tokens, surLaPage, lues.arabe === true));
    const gardes = surLaPage.flatMap((i, k) => {
      const l = lues[k];
      return confirmables.has(i) && l ? [[i, l] as const] : [];
    });
    const confirmes = avecLesConfirmations(
      tokens,
      gardes.map(([i]) => i),
      gardes.map(([, l]) => l),
      seuil,
    );
    return confirmes.some((t, i) => t !== tokens[i]) ? confirmes : tokens;
  };
  /**
   * Les champs restés signalés que l'IA lit : un montant, un identifiant, une date, dont le
   * jeton cité n'a été ni confirmé par le second lecteur ni déjà lu par elle. Une page, un
   * appel. `null` : rien à lire, réglage coupé, plafond dépassé, rien de changé, ou une lecture
   * qui ferait perdre une preuve.
   */
  const champsParLIa = async (
    tokens: readonly PageToken[],
    resolu: Awaited<ReturnType<typeof resoudreAuJour>>,
    releve: Pick<Releve, "pages" | "marques" | "lecteur">,
  ): Promise<{
    tokens: PageToken[];
    resolu: Awaited<ReturnType<typeof resoudreAuJour>>;
    changees: number;
  } | null> => {
    const plafond = resolu.ctx.zonesParIa;
    if (!lireParIa || plafond === 0 || !piece.devise) return null;
    const genres = new Map(resolu.ctx.grille.champs.map((c) => [c.code, c.type] as const));
    const aLire = jetonsALireParLIa(tokens, resolu.sortie, genres);
    if (aLire.length === 0) return null;
    const page = tokens[aLire[0]!]!.page;
    const surLaPage = aLire.filter((i) => tokens[i]!.page === page);
    const image = releve.pages?.find((p) => p.page === page);
    if (!image || surLaPage.length > plafond) return null;
    const lu = await lireParIa(
      octetsDuDataUrl(image.dataUrl),
      surLaPage.map((i) => boiteDansLaPhoto(tokens[i]!)),
    );
    if (!lu) return null;
    const parIa = avecLesLecturesDeLIa(tokens, surLaPage, lu.lectures, lu.modele);
    const changees = parIa.filter((t, i) => t !== tokens[i]).length;
    if (changees === 0) return null;
    const apres = await resoudreAuJour(parIa, piece.recueLe, piece.devise, releve);
    return rienDePerdu(resolu.sortie, apres.sortie)
      ? { tokens: parIa, resolu: apres, changees }
      : null;
  };
  /**
   * LA RELECTURE DE L'EN-TÊTE D'UN RELEVÉ (R2, 23 et 24 décembre 2026). Un relevé dont le tableau
   * n'a pas d'en-tête reconnu ne se lit pas du tout (photo du 21 décembre : « Debr », « Crédt »).
   * Le solveur nomme les jetons de l'en-tête probable qui ne nomment aucune colonne (`a_relire`) ;
   * ils sont relus seuls, au plus `lecture.relecture_cases_max` : par le second lecteur en grand
   * d'abord, puis, s'il n'a rien sauvé, par le modèle de vision (`lireParIa`, au plus
   * `lecture.zones_ia_max` zones ; 24 décembre, le dirigeant : « Oui, vision sur l'en-tête »).
   * Le modèle ne reçoit que les découpes et ne fait que proposer un mot : un plan n'est gardé que
   * si le relevé s'en trouve MIEUX fermé sans qu'un champ prouvé change (`releveMieuxLu`), et ses
   * jetons restent douteux. `null` : rien gardé, ou la pièce n'est pas un relevé.
   */
  const relireLEnTeteDuReleve = async (
    tokens: readonly PageToken[],
    jour: string,
    devise: DeviseLue,
    releve: Pick<Releve, "pages" | "marques" | "lecteur">,
  ): Promise<{
    tokens: readonly PageToken[];
    cellules: number;
    changees: number;
    parIa?: number;
  } | null> => {
    const grille = await grilleDuType(tokens, jour, devise);
    if (grille === null) return null;
    const lirePiece = async (plan: readonly PageToken[]) => {
      const t = await resoudreAuJour(plan, jour, devise, releve, grille);
      return { ctx: t.ctx, lue: lireLaPieceTypee(t.sortie, t.jetons, t.ctx, devise.decimales) };
    };
    const avant = await lirePiece(tokens);
    const aRelire = jetonsDuReleveARelire(tokens, avant.lue, avant.ctx.regles.relectureCasesMax);
    if (!aRelire) return null;
    const { page, indices } = aRelire;
    const image = releve.pages?.find((p) => p.page === page);
    if (!image) return null;
    const octets = octetsDuDataUrl(image.dataUrl);
    const parLeSecondLecteur = async (
      aLire: readonly number[],
    ): Promise<readonly PageToken[] | null> => {
      const lues = await relire(
        octets,
        aLire.map((i) => [tokens[i]!.x0, tokens[i]!.y0, tokens[i]!.x1, tokens[i]!.y1] as const),
        {
          ...geometrieDeLaPage(image),
          cote: avant.ctx.regles.cotes.relecture,
          ...(aLire.some((i) => arabeSurLaRangee(tokens, tokens[i]!)) ? { arabe: true } : {}),
        },
      ).catch((e: unknown) => {
        console.error(`relecture de l'en-tête du relevé : second lecteur en panne — ${message(e)}`);
        return null;
      });
      return lues ? avecLesRelectures(tokens, aLire, lues) : null;
    };
    // Coupé, ou plus de jetons que le plafond réglé : le modèle ne lit rien.
    const parLeModele = async (aLire: readonly number[]): Promise<readonly PageToken[] | null> => {
      if (!lireParIa || aLire.length > avant.ctx.zonesParIa) return null;
      const lu = await lireParIa(
        octets,
        aLire.map((i) => boiteDansLaPhoto(tokens[i]!)),
      ).catch((e: unknown) => {
        console.error(
          `relecture de l'en-tête du relevé : modèle de vision en panne — ${message(e)}`,
        );
        return null;
      });
      return lu ? avecLesLecturesDeLIa(tokens, aLire, lu.lectures, lu.modele) : null;
    };
    const lecteurs = [parLeSecondLecteur, parLeModele];
    const garde = await relireLesJetonsDuReleve(
      tokens,
      indices,
      avant.lue,
      async (plan) => (await lirePiece(plan)).lue,
      lecteurs,
    );
    if (!garde) return null;
    return {
      tokens: garde.tokens,
      cellules: indices.length,
      changees: garde.changees,
      ...(lecteurs[garde.lecteur] === parLeModele ? { parIa: garde.changees } : {}),
    };
  };
  /**
   * LA RELECTURE HD DES CASES DÉDUITES ET DES DUELS (lot 2.3, 12 décembre 2026). Les cellules
   * que le calcul a déduites sont relues dans la case où elles devraient être imprimées, puis les
   * jetons en duel d'une pièce ambiguë : au plus `lecture.relecture_cases_max` boîtes par pièce.
   * Une case n'ajoute un jeton que si sa relecture vaut exactement la valeur déduite
   * (`avecLesCasesRelues`) ; un duel ne se tranche que par confirmation (`avecLesDuelsRelus`).
   * Chaque pas n'est gardé que s'il prouve mieux la pièce sans rien perdre. `null` : rien gardé.
   */
  const relireLesCasesEtLesDuels = async (
    tokens: readonly PageToken[],
    resolu: Awaited<ReturnType<typeof resoudreAuJour>>,
    releve: Pick<Releve, "pages" | "marques" | "lecteur">,
  ): Promise<{
    tokens: readonly PageToken[];
    resolu: Awaited<ReturnType<typeof resoudreAuJour>>;
    hauteDefinition?: SuiteDeLaDemande;
  } | null> => {
    const seuil = resolu.ctx.pack.confiance_du_texte;
    const devise = piece.devise;
    if (typeof seuil !== "number" || !devise) return null;
    let budget = resolu.ctx.regles.relectureCasesMax;
    let plan = tokens;
    let courant = resolu;
    let garde = false;
    const relireSurLaPage = async (
      page: number,
      boites: readonly Pick<PageToken, "page" | "x0" | "y0" | "x1" | "y1">[],
    ) => {
      const image = releve.pages?.find((p) => p.page === page);
      if (!image || boites.length === 0) return null;
      budget -= boites.length;
      const arabe = boites.some((b) => arabeSurLaRangee(plan, b));
      return relire(
        octetsDuDataUrl(image.dataUrl),
        boites.map((b) => [b.x0, b.y0, b.x1, b.y1] as const),
        {
          ...geometrieDeLaPage(image),
          cote: courant.ctx.regles.cotes.relecture,
          ...(arabe ? { arabe } : {}),
        },
      ).catch((e: unknown) => {
        console.error(`relecture des cases : second lecteur en panne — ${message(e)}`);
        return null;
      });
    };
    // Les cases déduites.
    const cases = casesDeduitesARelire(courant.sortie, budget);
    const luesCases = cases.length > 0 ? await relireSurLaPage(cases[0]!.page, cases) : null;
    if (luesCases) {
      const relus = avecLesCasesRelues(plan, cases, luesCases, seuil, (texte) =>
        montantsDuJeton(texte, devise)
          .filter((l) => !l.substituee)
          .map((l) => l.v),
      );
      if (relus.length > plan.length) {
        const apres = await resoudreAuJour(relus, piece.recueLe, devise, releve);
        if (casesReluesRetenues(courant.sortie, apres.sortie)) {
          plan = relus;
          courant = apres;
          garde = true;
        }
      }
    }
    // Les duels.
    const enDuel = jetonsEnDuel(plan, courant.sortie, budget);
    const luesDuels =
      enDuel.length > 0
        ? await relireSurLaPage(
            plan[enDuel[0]!]!.page,
            enDuel.map((i) => plan[i]!),
          )
        : null;
    if (luesDuels) {
      const relus = avecLesDuelsRelus(plan, enDuel, luesDuels, seuil);
      const confirmes = relus.filter((t, i) => t.relu && !plan[i]!.relu);
      if (confirmes.length > 0) {
        const apres = await resoudreAuJour(relus, piece.recueLe, devise, releve);
        if (duelTranche(courant.sortie, apres.sortie, confirmes)) {
          plan = relus;
          courant = apres;
          garde = true;
        }
      }
    }
    // La zone que le moteur demande de relire : inscrite au parcours, et relue si c'est allumé.
    const { demande } = courant;
    if (!demande) return garde ? { tokens: plan, resolu: courant } : null;
    const zone = jetonsDeLaZone(plan, demande, budget);
    const luesZone =
      courant.ctx.relectureHauteDefinition && zone.length > 0
        ? await relireSurLaPage(
            plan[zone[0]!]!.page,
            zone.map((i) => plan[i]!),
          )
        : null;
    let suite: SuiteDeLaDemande["suite"] = luesZone ? "sans_gain" : "non_relue";
    if (luesZone) {
      const relus = avecLesRelectures(plan, zone, luesZone);
      if (relus.some((t, i) => t !== plan[i])) {
        const apres = await resoudreAuJour(relus, piece.recueLe, devise, releve);
        if (relectureRetenue(courant.sortie, apres.sortie)) {
          plan = relus;
          courant = apres;
          suite = "retenue";
        }
      }
    }
    return {
      tokens: plan,
      resolu: courant,
      hauteDefinition: { motif: demande.motif, jetons: zone.length, suite },
    };
  };
  return {
    async relireLesCellules(tokens, releve) {
      const debut = Date.now();
      let hauteDefinition: SuiteDeLaDemande | undefined;
      const rendre = (
        issue: RelectureDesCellules["issue"],
        plan: readonly PageToken[] = tokens,
        detail: Partial<
          Pick<RelectureDesCellules, "cellules" | "changees" | "parIa" | "erreur">
        > = {},
      ): RelectureDesCellules => ({
        tokens: plan,
        issue,
        ...detail,
        ...(hauteDefinition ? { hauteDefinition } : {}),
        dureeMs: Date.now() - debut,
      });
      if (releve.lecteur !== "paddle" || !releve.pages?.length || !piece.devise)
        return rendre("sans_objet");
      const jour = piece.recueLe;
      const devise = piece.devise;
      try {
        // Le réglage d'abord : coupée, la relecture ne coûte pas même un passage du moteur.
        if (!(await contexteDuJour(jour, piece.devise)).relectureDesCellules)
          return rendre("sans_objet");
        // Un relevé dont l'en-tête ne se lit pas : ses seuls jetons d'en-tête, relus en grand (R2).
        const enTete = await relireLEnTeteDuReleve(tokens, jour, devise, releve);
        if (enTete)
          return rendre("retenue", enTete.tokens, {
            cellules: enTete.cellules,
            changees: enTete.changees,
            ...(enTete.parIa ? { parIa: enTete.parIa } : {}),
          });
        const premier = await resoudreAuJour(tokens, jour, piece.devise, releve);
        // La relecture zoomée d'abord : un numéro, une date, un matricule restés signalés,
        // relus seuls ; confirmés, ils sont `relu` (`relecture.ts`, `jetonsDEnTeteARelire`).
        const confirmes = await confirmerLEnTete(tokens, premier, releve);
        const relusALEnTete = confirmes !== tokens;
        let avant = relusALEnTete
          ? await resoudreAuJour(confirmes, jour, piece.devise, releve)
          : premier;
        tokens = confirmes;
        // Ce qui reste signalé — un total, un numéro, une date, un matricule — et que le second
        // lecteur n'a pas confirmé, le modèle de vision le lit, découpé seul. Gardé seulement si
        // rien de ce qui était prouvé ne se perd ; un total qui ferme alors est prouvé par le
        // calcul, le reste demeure « à vérifier » (ses jetons sont douteux).
        const champs = await champsParLIa(tokens, avant, releve);
        if (champs) {
          tokens = champs.tokens;
          avant = champs.resolu;
        }
        const parIaALEnTete = champs?.changees ?? 0;
        // Les cases déduites et les duels, relus en grand (lot 2.3).
        const planAvantHd = tokens;
        const hd = await relireLesCasesEtLesDuels(tokens, avant, releve);
        if (hd) {
          hauteDefinition = hd.hauteDefinition;
          tokens = hd.tokens;
          avant = hd.resolu;
        }
        const ht = champsDeLaGrille(avant.ctx.grille).ht;
        const indices = ht ? cellulesContredites(tokens, avant.sortie, ht) : [];
        const relusOuLus = () =>
          relusALEnTete || parIaALEnTete > 0 || tokens !== planAvantHd
            ? rendre("retenue", tokens, {
                changees: tokens.filter((t) => t.relu || t.luPar).length,
                ...(parIaALEnTete > 0 ? { parIa: parIaALEnTete } : {}),
              })
            : null;
        if (indices.length === 0) return relusOuLus() ?? rendre("sans_objet");
        // Les cellules contredites sont toutes sur la page du total HT (`cellulesContredites`).
        const page = tokens[indices[0]!]!.page;
        const image = releve.pages.find((p) => p.page === page);
        if (!image) return rendre("sans_objet");
        /*
         * Ce que le second lecteur n'a pas su relire, le modèle de vision le lit, découpé seul :
         * les mêmes cellules, sur le plan d'avant. Sa lecture n'est retenue qu'aux mêmes
         * conditions que celle du second lecteur — la pièce mieux prouvée, aucun total prouvé
         * changé — et ses jetons restent douteux (`avecLesLecturesDeLIa`).
         */
        const parLIa = async (repli: RelectureDesCellules): Promise<RelectureDesCellules> => {
          // Coupée, ou trop de cases à lire : la page est trop mal lue pour qu'une lecture de
          // cases la sauve, et rien ne part.
          const plafond = (await contexteDuJour(jour, devise)).zonesParIa;
          if (!lireParIa || indices.length > plafond) return repli;
          const lu = await lireParIa(
            octetsDuDataUrl(image.dataUrl),
            indices.map((i) => boiteDansLaPhoto(tokens[i]!)),
          );
          if (!lu) return repli;
          const parIa = avecLesLecturesDeLIa(tokens, indices, lu.lectures, lu.modele);
          const changeesParIa = parIa.filter((t, i) => t !== tokens[i]).length;
          if (changeesParIa === 0) return { ...repli, parIa: 0 };
          const apresIa = await resoudreAuJour(parIa, jour, devise, releve);
          return relectureRetenue(avant.sortie, apresIa.sortie)
            ? rendre("retenue", parIa, {
                cellules: indices.length,
                changees: changeesParIa,
                parIa: changeesParIa,
              })
            : { ...repli, parIa: 0 };
        };
        /*
         * Le second lecteur en panne (délai, réponse refusée, lecteur occupé) ne prive pas la pièce
         * du modèle de vision : la panne se dit au journal, et les cellules passent au repli.
         */
        let lues: Awaited<ReturnType<typeof relire>>;
        try {
          lues = await relire(
            octetsDuDataUrl(image.dataUrl),
            indices.map((i) => {
              const t = tokens[i]!;
              return [t.x0, t.y0, t.x1, t.y1] as const;
            }),
            {
              ...geometrieDeLaPage(image),
              cote: avant.ctx.regles.cotes.relecture,
              ...(indices.some((i) => arabeSurLaRangee(tokens, tokens[i]!)) ? { arabe: true } : {}),
            },
          );
        } catch (e: unknown) {
          console.error(
            `relecture des cellules : second lecteur en panne — pièce ${piece.pieceId} : ${message(e)}`,
          );
          return parLIa(
            rendre("erreur", tokens, {
              cellules: indices.length,
              erreur: e instanceof Error ? e.name : typeof e,
            }),
          );
        }
        if (!lues) return parLIa(rendre("sans_objet", tokens, { cellules: indices.length }));
        const relus = avecLesRelectures(tokens, indices, lues);
        const changees = relus.filter((t, i) => t !== tokens[i]).length;
        if (changees === 0)
          return parLIa(rendre("inchangee", tokens, { cellules: indices.length }));
        const apres = await resoudreAuJour(relus, jour, piece.devise, releve);
        return relectureRetenue(avant.sortie, apres.sortie)
          ? rendre("retenue", relus, { cellules: indices.length, changees })
          : parLIa(rendre("ecartee", tokens, { cellules: indices.length, changees }));
      } catch (e: unknown) {
        oublier(jour);
        console.error(
          `relecture des cellules : plan gardé — pièce ${piece.pieceId} : ${message(e)}`,
        );
        return rendre("erreur", tokens, { erreur: e instanceof Error ? e.name : typeof e });
      }
    },

    async bornesDeLaGrille(grille) {
      if (!piece.devise) return null;
      try {
        const ctx = await contexteDuJour(piece.recueLe, piece.devise, grille);
        return {
          cote: ctx.coteDeLecture,
          cadrer: ctx.cadrerLaFeuille ?? false,
          pagesMax: ctx.pagesMax ?? ctx.regles.pagesMax,
        };
      } catch (e: unknown) {
        oublier(piece.recueLe);
        console.error(
          `sudoku : bornes de la grille illisibles — pièce ${piece.pieceId} : ${message(e)}`,
        );
        return null;
      }
    },

    async relireLesCasesDuType(grille, tokens, releve) {
      if (!piece.devise) return tokens;
      const avec = (t: PageToken): PageToken[] => [
        ...tokens,
        {
          ...t,
          ordinal:
            Math.max(-1, ...tokens.filter((x) => x.page === t.page).map((x) => x.ordinal)) + 1,
        },
      ];
      if (!releve.pages) return matriculeRelu ? avec(matriculeRelu) : tokens;
      const page = releve.pages[0];
      if (releve.lecteur !== "paddle" || !page) return tokens;
      try {
        const ctx = await contexteDuJour(piece.recueLe, piece.devise, grille);
        const seuil = ctx.pack.confiance_du_caractere;
        if (!ctx.cases || typeof seuil !== "number") return tokens;
        const lue = lireLaPieceTypee(
          ...(await (async () => {
            const r = await resoudreAuJour(tokens, piece.recueLe, piece.devise!, releve, grille);
            return [r.sortie, r.jetons, r.ctx] as const;
          })()),
          piece.devise.decimales,
        );
        const relues = await relireLesCasesDuMatricule({
          tokens,
          page,
          octets: octetsDuDataUrl(page.dataUrl),
          cases: ctx.cases,
          format: ctx.regles.matricule,
          coteDeRelecture: ctx.regles.cotes.relecture,
          seuil,
          lusSurLaPage: Object.fromEntries(
            ctx.cases.cases
              .filter((c) => c.groupe > 0)
              .map((c) => [c.groupe, lue.champs[c.champ]?.valeur]),
          ),
          relire,
        });
        if (!relues?.complet || !relues.boite) return tokens;
        const [x0, y0, x1, y1] = relues.boite;
        const vers = tokens.find((t) => t.page === relues.page && t.versLaPhoto)?.versLaPhoto;
        matriculeRelu = {
          page: relues.page,
          ordinal: 0,
          text: relues.complet,
          x0,
          y0,
          x1,
          y1,
          relu: true,
          ...(vers ? { versLaPhoto: vers } : {}),
        };
        return avec(matriculeRelu);
      } catch (e: unknown) {
        console.error(`cases du matricule : non relues — pièce ${piece.pieceId} : ${message(e)}`);
        return tokens;
      }
    },

    typeeEchouee(lecture) {
      const t = typees.get(lecture);
      return t !== undefined && lectureTypeeEchouee(t.lue, t.estUnReleve);
    },

    estTypee(lecture) {
      return typees.has(lecture);
    },

    sansType(lecture) {
      return sansType.has(lecture);
    },

    champsADesigner(lecture) {
      const t = typees.get(lecture);
      if (!t) return null;
      return {
        grille: t.lue.grille,
        champs: t.ctx.grille.champs.filter(
          (c) => t.lue.attendus.includes(c.code) && !t.lue.piece.champs[c.code],
        ),
      };
    },

    remplirLesChamps(lecture, refs) {
      const t = typees.get(lecture);
      const inscrits = lus.get(lecture);
      if (!t || !inscrits || !piece.devise) return 0;
      const remplis: ChampLuAInscrire[] = [];
      for (const champ of this.champsADesigner(lecture)?.champs ?? []) {
        const ref = refs[champ.code];
        const lu = ref
          ? valeurDesignee(champ, ref, lecture.tokens, t.ctx.regles, piece.devise.decimales)
          : null;
        // Un identifiant que sa propre clé contredit n'est pas une lecture.
        if (!lu || avertissementDe(champ.code, lu.valeur, t.ctx).avertissement) continue;
        const { matricule, codeDuMatricule } = t.ctx.regles;
        if (
          champ.format_code &&
          champ.format_code === codeDuMatricule &&
          normaliserMatricule(lu.valeur, matricule).forme !== "complete"
        )
          continue;
        remplis.push({
          champ: champ.code,
          rang: null,
          instance: null,
          valeur: lu.valeur,
          citations: lu.refs,
          statut: "signale",
        });
      }
      if (remplis.length === 0) return 0;
      const codes = new Set(remplis.map((c) => c.champ));
      lus.set(lecture, {
        ...inscrits,
        issue: "signalee",
        champs: [
          ...inscrits.champs.filter(
            (c) => c.champ !== null && !(c.rang === null && codes.has(c.champ)),
          ),
          ...remplis,
        ],
      });
      return remplis.length;
    },

    retenirLaSecondeTypee(premiere, seconde) {
      const avant = typees.get(premiere)?.lue ?? null;
      const apres = typees.get(seconde);
      const inscrits = lus.get(seconde);
      if (!apres || !inscrits || (avant === null && !sansType.has(premiere))) return false;
      if (!secondeTypeeRetenue(avant, apres.lue, apres.estUnReleve)) return false;
      // Ce que la fiche du dossier confirme n'est plus la parole d'une seule IA.
      const seuls = new Set(
        [...affirmesParLaSecondeSeule(avant, apres.lue)].filter((c) => !apres.confirmes.has(c)),
      );
      lus.set(seconde, {
        ...inscrits,
        champs: inscrits.champs.map((c) =>
          (c.rang === null ? c.champ !== null && seuls.has(c.champ) : c.statut === "conforme")
            ? { ...c, statut: "signale" }
            : c,
        ),
      });
      return true;
    },

    async grilleHorsFacture(tokens) {
      if (!piece.devise) return null;
      try {
        return await grilleDuType(tokens, piece.recueLe, piece.devise);
      } catch (e: unknown) {
        oublier(piece.recueLe);
        console.error(
          `sudoku : grille hors facture illisible — pièce ${piece.pieceId} : ${message(e)}`,
        );
        return null;
      }
    },

    async sansIa(tokens, releve) {
      let jour: string | null = null;
      try {
        if (!piece.devise) return null;
        // Le lecteur et les marques du relevé passent au moteur, comme à `lire` et au banc
        // (24 novembre 2026) : la couche de texte d'un PDF est le texte exact, et les mots
        // d'un lecteur génératif sont douteux — sans le dire, le Sudoku d'abord affirmait
        // un texte que le modèle de vision avait pu récrire.
        jour = piece.recueLe;
        // Un relevé, un procès-verbal, une quittance ne sont pas des factures : aucune preuve de
        // facture ne les « prouve » (la grille de leur type les lit, `lire`).
        if ((await grilleDuType(tokens, jour, piece.devise)) !== null) return null;
        const r = await resoudreASaDate(tokens, piece.devise, releve);
        const ex = r.ctx.exigencesSansIa ?? [];
        if (!prouveePourLEcriture(r.sortie, ex)) return null;
        return selectionSansIa(
          r.sortie,
          r.ctx.grille,
          r.ctx.pack.charges.map((ch) => ch.code),
          ex,
        );
      } catch (e: unknown) {
        if (jour !== null) oublier(jour);
        console.error(`sudoku d'abord : pas de preuve — pièce ${piece.pieceId} : ${message(e)}`);
        return null;
      }
    },

    async lire(lecture) {
      /*
       * Personne n'a rien désigné (`sansModele`), ou la grille d'un autre type l'est : seuls les
       * champs du moteur portent alors la lecture. S'il tombe, il n'y a rien à rendre.
       */
      let lueParLeMoteurSeul = lecture.sansModele !== undefined;
      // En observation, le moteur ne contrôle rien de la pièce : sa panne n'y change rien non plus.
      let enObservation = false;
      const essayer = async (): Promise<VisionRead> => {
        let jour: string | null = null;
        try {
          if (!piece.devise) throw new Error("la devise du dossier est absente du référentiel");
          jour = jourDeLaLecture(lecture, piece.recueLe, piece.dates);
          enObservation = (await contexteDuJour(jour, piece.devise)).mode === "observe";
          let resolue = await resoudreAuJour(lecture.tokens, jour, piece.devise, lecture);
          /*
           * UN TYPE HORS FACTURE (OCR-26, OCR-27, OCR-38). Le titre imprimé désigne la grille de sa
           * famille : la pièce se lit par elle (le moteur, les phrases, les lignes), s'inscrit sous
           * elle, et la désignation de montants de FACTURE n'a pas lieu d'être — ni proposée, ni
           * affirmée. La lecture rendue est celle du lecteur, telle quelle.
           */
          const grilleTypee = grilleDesignee(lecture.tokens, resolue.ctx);
          if (grilleTypee !== null && grilleTypee !== GRILLE_DE_LA_LECTURE_CITEE) {
            lueParLeMoteurSeul = true;
            const typee = await resoudreAuJour(
              lecture.tokens,
              jour,
              piece.devise,
              lecture,
              grilleTypee,
            );
            const { piece: lue, confirmes } = selonLaFiche(
              lireLaPieceTypee(typee.sortie, typee.jetons, typee.ctx, piece.devise.decimales, {
                tronque: (lecture.pagesNonLues ?? 0) > 0,
              }),
              piece.dossier,
              typee.ctx,
            );
            typees.set(lecture, {
              confirmes,
              lue: {
                grille: grilleTypee,
                piece: lue,
                attendus: typee.ctx.champsAttendus ?? [],
                textes: new Set(
                  typee.ctx.grille.champs.filter((c) => c.type === "texte").map((c) => c.code),
                ),
              },
              estUnReleve: typee.ctx.releve !== undefined,
              ctx: typee.ctx,
            });
            lus.set(
              lecture,
              sansPreuveParUnModele(
                avecLaRechercheInterrompue(
                  champsLusDeLaPieceTypee(piece, typee.ctx, lue),
                  typee.sortie,
                ),
                lecture.tokens,
              ),
            );
            return lecture;
          }
          // Aucun modèle n'a désigné la date : celle que le moteur a lue donne le jour des règles.
          if (lecture.sansModele !== undefined && laFactureSeReconnait(resolue.sortie))
            resolue = await resoudreASaDate(lecture.tokens, piece.devise, lecture);
          const { ctx, jetons, sortie } = resolue;
          /*
           * AUCUNE GRILLE DÉSIGNÉE (pilote du 8 décembre 2026). Ni titre reconnu, ni type déclaré :
           * la grille facture n'est retenue que si l'arithmétique d'une facture y trouve prise (une
           * issue, des lignes). Sinon la pièce n'est PAS une facture lue de travers — statuts,
           * extrait, attestation — : elle s'inscrit « lue sans grille », sans aucune valeur, et
           * l'écran dit que son type n'est pas reconnu. Une date de naissance ne devient plus une
           * date d'opération, un identifiant unique un registre de commerce.
           */
          const tronque = (lecture.pagesNonLues ?? 0) > 0;
          const reconnue = grilleTypee !== null || laFactureSeReconnait(sortie);
          const roles = rolesDesConstats(ctx, sortie.variante);
          const imprimes = new Set(
            jetons.flatMap((j) => j.montants.filter((m) => m.forte).map((m) => Math.abs(m.v))),
          );
          const { tolerance } = packALaPrecision(ctx.pack, jetons);
          // Ses montants se ferment, mais ses lignes ne font aucun de ses totaux : chaque montant
          // garde sa preuve, la pièce entière n'est pas prouvée (`lignesNonRapprochees`).
          const lignesEnEcart = lignesNonRapprochees(sortie, roles, imprimes, tolerance) !== null;
          const deLaFacture = (): ChampsLusAInscrire => {
            const l = champsLusAInscrire(piece, ctx, sortie);
            return lignesEnEcart ? { ...l, issue: issueSansPreuve(l.issue) } : l;
          };
          const inscrits = !reconnue
            ? lueSansGrille(piece, ctx)
            : tronque
              ? sansPreuveCarTronquee(deLaFacture())
              : deLaFacture();
          const aInscrire = sansPreuveParUnModele(inscrits, lecture.tokens);
          if (inscrits.grille === null) sansType.add(lecture);

          /*
           * SANS MODÈLE, LA PREUVE DÉSIGNE, quel que soit le mode du dossier.
           * Les deux budgets épuisés (`designation.ts`), la chaîne n'a rien
           * désigné : il n'y a rien à observer à côté, et la seule valeur qu'on
           * puisse affirmer est celle que l'arithmétique prouve. Non prouvée,
           * la pièce reste vide et drapée — jamais devinée. Son numéro et sa date
           * suivent, au niveau que le pack exige sans IA (25 décembre 2026 : ils
           * se perdaient avec le matricule qui avait fermé la porte) ; ni le sens
           * ni l'émetteur, que ce matricule seul désigne.
           */
          const designe =
            ctx.mode === "designe" ||
            lecture.sansModele !== undefined ||
            lecture.prouveeSansIa === true;
          const parLaPreuve = () => {
            const s = selectionParLeSudoku(
              lecture.selection,
              sortie,
              ctx.grille,
              ctx.pack.charges.map((ch) => ch.code),
            );
            if (lecture.sansModele === undefined) return s;
            const { numero, date } = numeroEtDateTenus(sortie, ctx.exigencesSansIa ?? []);
            return {
              ...s,
              document_date: s.document_date ?? date,
              references: { ...(numero ? { numero } : {}), ...s.references },
            };
          };
          const rendue: VisionRead =
            !designe || sortie.issue !== "prouvee"
              ? lecture
              : { ...lecture, selection: parLaPreuve() };
          lus.set(rendue, aInscrire);
          lignes.set(rendue, etatDesLignes(sortie));
          if (designe && reconnue)
            constats.set(
              rendue,
              constatsDuMoteur(sortie, roles, imprimes, piece.devise.decimales, tolerance),
            );
          if (rendue !== lecture) designees.add(rendue);
          verdicts.set(
            rendue,
            verdictDuSudoku(
              tronque || lignesEnEcart || aInscrire !== inscrits
                ? { ...sortie, issue: issueSansPreuve(sortie.issue) }
                : sortie,
              ctx,
              jetons,
              rendue !== lecture,
              piece.devise.decimales,
            ),
          );
          return rendue;
        } catch (e: unknown) {
          // Le contexte de ce jour se relira : l'essai suivant ne reprend pas ce qui a échoué.
          if (jour !== null) oublier(jour);
          throw e;
        }
      };
      try {
        return await essayer();
      } catch (premiere: unknown) {
        console.error(`sudoku : un second essai — pièce ${piece.pieceId} : ${message(premiere)}`);
      }
      try {
        return await essayer();
      } catch (e: unknown) {
        console.error(`sudoku : lecture non prouvée — pièce ${piece.pieceId} : ${message(e)}`);
        // Rendue, cette lecture s'inscrirait vide et réussie : l'échec se dit, et la file le garde.
        if (lueParLeMoteurSeul) throw e;
        const erreur = e instanceof Error ? e.name : typeof e;
        verdicts.set(lecture, { ...SANS_VERDICT, erreur });
        // Un modèle l'a désignée : elle reste utilisable, et porte avec elle que rien n'y est contrôlé.
        if (!enObservation)
          constats.set(lecture, [{ field: "moteur", code: "moteur.non_execute", detail: erreur }]);
        return lecture;
      }
    },

    async relireSousLeType(tokens, releve) {
      if (!piece.devise) throw new Error("la devise du dossier est absente du référentiel");
      // Le jour des règles est celui de la réception, comme au Sudoku d'abord : seule la
      // grille change, les règles d'une pièce relue restent celles de sa réception.
      const jour = piece.recueLe;
      const ctx = await contexteDuJour(jour, piece.devise);
      // Le type que la personne vient de poser l'emporte sur le titre : le plan n'est pas
      // regardé pour désigner la grille, seul son choix l'est.
      const grille =
        piece.grilleChoisie ??
        grilleDeLaPiece([], ctx, piece.typeDeclare ?? null, GRILLE_DE_LA_LECTURE_CITEE);
      if (grille === null) return "sans_type";
      if (grille === GRILLE_DE_LA_LECTURE_CITEE) return "facture";
      const typee = await resoudreAuJour(tokens, jour, piece.devise, releve, grille);
      const lue = lireLaPieceTypee(typee.sortie, typee.jetons, typee.ctx, piece.devise.decimales, {
        tronque: (releve.pagesNonLues ?? 0) > 0,
      });
      await api.rpc<void>("capture", "inscrireChampsLus", [
        sansPreuveParUnModele(
          avecLaRechercheInterrompue(champsLusDeLaPieceTypee(piece, typee.ctx, lue), typee.sortie),
          tokens,
        ),
      ]);
      return "relue";
    },

    verdict(lecture) {
      return verdicts.get(lecture) ?? null;
    },

    champsAInscrire(retenue) {
      return lus.get(retenue) ?? null;
    },

    constats(retenue) {
      return constats.get(retenue) ?? [];
    },

    async reperesDuClient() {
      if (!piece.devise) return [];
      try {
        return reperesQuiNommentLeClient(
          (await contexteDuJour(piece.recueLe, piece.devise)).grille.champs,
        );
      } catch (e) {
        console.error(
          `sudoku : repères du client illisibles — pièce ${piece.pieceId} : ${message(e)}`,
        );
        return [];
      }
    },

    prouvee(lecture) {
      return designees.has(lecture);
    },

    lignes(lecture) {
      return lignes.get(lecture) ?? "sans";
    },
  };
}

function message(e: unknown): string {
  return e instanceof Error ? e.message.slice(0, 400) : String(e);
}
