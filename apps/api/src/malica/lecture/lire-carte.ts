/**
 * Lire une carte d'identification fiscale.
 *
 * ============================================ COMME UNE FACTURE : PAR LE MOTEUR, SANS MODÈLE
 *
 * 7 décembre 2026, décision du dirigeant : la carte se lit comme les pièces, de façon
 * déterministe, sans IA obligatoire. Elle passait par un désignateur payant (DeepSeek) : sa clé
 * absente levait une erreur que l'écran disait « erreur interne », et la carte ne se lisait plus.
 *
 * La chaîne est maintenant celle des pièces hors facture :
 *
 *   relevé       `relever()` — la couche de texte d'un PDF, PaddleOCR, le modèle de vision en
 *                dernier recours ;
 *   moteur       la grille `carte_identification_fiscale` du pack, au jour de la lecture : les
 *                repères des dates et du matricule (le moteur Sudoku), le domaine du régime (un
 *                CODE du référentiel, jamais le mot de la carte), les motifs de lecture de la
 *                raison sociale, de l'adresse et de l'activité (`lireLaPieceTypee`) ;
 *   contrat      chaque champ de la grille rendu au contrat `carte_fiscale.v1`, cité au plan.
 *
 * Aucune valeur ne vient d'un modèle (R2) : ce que le moteur rend cite les jetons qui le portent.
 *
 * ================================================== LES IA DE SECOURS, POUR CE QUI MANQUE
 *
 * Seulement pour ce que le moteur a laissé vide, et dans l'ordre que la tour règle (27 décembre
 * 2026) : Google relit la photo, un modèle désigne un EMPLACEMENT du plan — jamais une valeur,
 * jamais un régime. Leur échec n'échoue pas la lecture : il laisse le champ vide, comme sans eux.
 *
 * ============================================ LE RÉGIME EST UN CODE, PAS UN MOT
 *
 * Le régime d'imposition sort du domaine `regime_imposition` (les codes de `ref.regimes_fiscaux`
 * et leurs libellés), lu par le moteur derrière son repère. Le régime de TVA se lit sur la phrase
 * que la carte imprime (le libellé d'un régime du référentiel, ou l'une de ses phrases de carte).
 *
 * 11 décembre 2026, décision du dirigeant : la carte est standard, ses boutons se cochent seuls.
 * Sans phrase, chaque axe se lit sur la LETTRE de sa case (« Code TVA », « Code Catégorie »),
 * rangée en base avec sa source ; une lettre sans sens établi (B, D) n'est pas rangée et ne
 * coche rien. Une phrase et une lettre qui se contredisent ne cochent rien non plus.
 *
 * ================================================== POURQUOI CE DOCUMENT-CI
 *
 * Le référentiel porte déjà : « Condition d'application du taux 3 % aux personnes physiques :
 * présentation de la CARTE D'IDENTIFICATION FISCALE régime réel » — Article 52-I-a. Le droit
 * désigne lui-même cette carte comme la preuve du régime. La lire est plus sûr que de le
 * demander : un dirigeant se trompe sur son régime, la carte non.
 */

import { CarteFiscaleV1 } from "@malica/socle/contracts/carte-fiscale.v1";
import { codeDeLecture, estUnManqueDuLecteur } from "@malica/socle/issue-de-lecture";
import { lettreDeControle, normaliserMatricule } from "@malica/socle/matricule";
import type { DeviseLue } from "@malica/socle/montant-imprime";
import { comparable } from "@malica/socle/mot-comparable";

import {
  relireLesCasesDuMatricule,
  type CasesDuMatricule,
  type Relire,
} from "./cases-de-la-carte.ts";
import { Depense } from "./depense.ts";
import {
  designerEnChaine,
  ReponseInutilisable,
  type MaillonDeDesignation,
  type ReponseDeDesignation,
} from "./designation.ts";
import { RIEN_NE_PART, type PorteDEnvoi } from "./envoi-externe.ts";
import { lireLaPieceTypee } from "./hors-facture/lecture-typee.ts";
import { relireDesCellules } from "./paddle.ts";
import { jetonsDuSudoku, resoudreLaPiece, type ContexteDuSudoku } from "./sudoku.ts";
import { resolveFromTokenPlan, type FieldCitation, type ReadFlag } from "./token-plan.ts";
import type { LecteurGoogle } from "./google-docai.ts";
import {
  interroger,
  octetsDuDataUrl,
  parseJsonLoose,
  planPourLeModele,
  relever,
  toRef,
  type Lecteur,
  type Releve,
} from "./vision.ts";

import type { CarteLue, LectureDeCarte, PageToken, TokenRef } from "@malica/socle/ports/malica";

/** La grille du pack qui lit une carte d'identification fiscale. */
export const GRILLE_DE_LA_CARTE = "carte_identification_fiscale";

/**
 * Le contrat `carte_fiscale.v1`, champ par champ, et le champ de la grille qui le porte. C'est
 * la seule correspondance écrite ici : ce que chaque champ de la grille sait lire (repères,
 * domaine, motifs) vit en base.
 */
const CHAMPS_DE_LA_GRILLE = {
  raison_sociale: "raison_sociale",
  matricule_fiscal: "matricule_fiscal_complet",
  adresse: "adresse",
  activite: "activite",
  debut_activite: "date_debut_activite",
  regime_imposition: "regime_fiscal",
} as const;

/** Où chaque champ se cite à l'écran (la zone de la carte). */
const ZONES: Readonly<Record<ChampDesigne, string>> = {
  raison_sociale: "entete",
  matricule_fiscal: "entete",
  adresse: "entete",
  activite: "corps",
  debut_activite: "corps",
  etablissement: "corps",
};

/** Les champs qui se lisent à un EMPLACEMENT du plan — ceux que le désignateur peut départager. */
const CHAMPS_DESIGNES = [
  "raison_sociale",
  "matricule_fiscal",
  "adresse",
  "activite",
  "debut_activite",
  "etablissement",
] as const;
type ChampDesigne = (typeof CHAMPS_DESIGNES)[number];

/** Un régime du référentiel, tel que `identite.regimesDisponibles` le rend. */
export interface RegimeDisponible {
  readonly axe: "imposition" | "tva";
  readonly code: string;
  readonly libelle: string;
  /** Les phrases qu'une carte imprime pour ce régime (`regime_<axe>`, en base). */
  readonly formes?: readonly string[];
  /** La lettre de sa case sur la carte (« Code TVA », « Code Catégorie »), en base. */
  readonly lettres?: readonly string[];
}

/** Le champ de la grille qui porte la lettre de chaque axe (la case de la carte). */
const CASE_DE_L_AXE = { tva: "code_tva", imposition: "code_categorie" } as const;

/** La grille de la carte et la devise du pack, au jour de la lecture (`capture.contexteDeLaCarte`). */
export interface ContexteDeLaCarte {
  readonly contexte: ContexteDuSudoku;
  readonly devise: DeviseLue;
  /**
   * Les cases du matricule imprimées en tableau, et la fenêtre relue autour de leurs en-têtes
   * (`ref.grille_cases`, 19 décembre 2026). Absentes : le matricule ne se relit pas en grand.
   */
  readonly cases?: CasesDuMatricule | null;
}

/**
 * Le lecteur n'a pas pu relever la carte : PaddleOCR muet et aucun modèle de vision, ou le
 * modèle de vision en panne. Ce n'est pas la photo : la route le dit par un 503, que l'écran
 * traduit (« le service a été interrompu »), jamais par une « erreur interne ».
 */
export class LecteurIndisponible extends Error {
  constructor() {
    super("lecture.indisponible");
    this.name = "LecteurIndisponible";
  }
}

/** Ce que la carte a donné, avant le départage. */
export interface CarteSurLePlan {
  readonly carte: CarteLue;
  readonly citations: FieldCitation[];
  readonly flags: ReadFlag[];
  /** Les champs restés vides qui appellent le départage (l'établissement n'en est pas). */
  readonly vides: ChampDesigne[];
  /** Ce que la grille a lu, champ par champ (`lireLaPieceTypee`) : la relecture des cases s'y adosse. */
  readonly champsLus?: Readonly<Record<string, string>>;
}

const SANS_CITATION = (field: string): ReadFlag => ({ field, code: "MISSING_CITATION" });

/** La plage de jetons, sur une page, que des références du moteur couvrent. */
function plageDe(refs: readonly { page: number; ordinal: number }[]): TokenRef | null {
  const premier = refs[0];
  if (!premier) return null;
  const surLaPage = refs.filter((r) => r.page === premier.page).map((r) => r.ordinal);
  const debut = Math.min(...surLaPage);
  const fin = Math.max(...surLaPage);
  return fin > debut
    ? { page: premier.page, ordinal: debut, ordinalEnd: fin }
    : { page: premier.page, ordinal: debut };
}

/**
 * Le régime de TVA, s'il est IMPRIMÉ : le libellé d'un régime du référentiel, ou l'une de ses
 * phrases de carte (« Assujetti obligatoire pour toute l'activité »), mot pour mot, sur des
 * jetons qui se suivent. Un libellé pris dans un plus long (« assujetti à la TVA » dans
 * « non assujetti à la TVA ») n'en est pas un ; deux régimes lus, aucun n'est rendu.
 */
function regimeImprime(
  tokens: readonly PageToken[],
  regimes: readonly RegimeDisponible[],
): { code: string; ref: TokenRef } | null {
  const mots = (s: string) =>
    comparable(s)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((m) => m.length > 0);
  // Un mot par jeton découpé : la ponctuation collée ne sépare pas un libellé.
  const plan = [...tokens]
    .sort((a, b) => a.page - b.page || a.ordinal - b.ordinal)
    .flatMap((t) => mots(t.text).map((m) => ({ m, t })));
  const lus: { code: string; debut: number; fin: number }[] = [];
  for (const r of regimes) {
    for (const phrase of [r.libelle, ...(r.formes ?? [])]) {
      const cible = mots(phrase);
      if (cible.length === 0) continue;
      for (let i = 0; i + cible.length <= plan.length; i++) {
        if (cible.every((m, k) => plan[i + k]!.m === m))
          lus.push({ code: r.code, debut: i, fin: i + cible.length - 1 });
      }
    }
  }
  const maximaux = lus.filter(
    (l) =>
      !lus.some(
        (x) => x !== l && x.debut <= l.debut && x.fin >= l.fin && x.fin - x.debut > l.fin - l.debut,
      ),
  );
  const codes = new Set(maximaux.map((l) => l.code));
  if (codes.size !== 1) return null;
  const l = maximaux[0]!;
  const refs = plan.slice(l.debut, l.fin + 1).map(({ t }) => t);
  return { code: l.code, ref: plageDe(refs)! };
}

/**
 * Lire la carte sur un plan de jetons : le moteur, la grille, le contrat. Pur (aucune base,
 * aucun réseau) : la grille arrive avec son contexte.
 */
export function lireLaCarteSurLePlan(
  tokens: readonly PageToken[],
  { contexte, devise }: ContexteDeLaCarte,
  regimes: readonly RegimeDisponible[],
  releve: Pick<Releve, "lecteur" | "marques"> = { lecteur: "pdf-text", marques: [] },
): CarteSurLePlan {
  const generatif = releve.lecteur === "vision";
  const jetons = jetonsDuSudoku(tokens, devise, contexte, generatif);
  const sortie = resoudreLaPiece(
    jetons,
    contexte,
    undefined,
    { dossier: null, tiers: [], formes_juridiques: contexte.formesJuridiques, devise: devise.code },
    releve.marques,
    releve.lecteur === "pdf-text",
    generatif,
  );
  const typee = lireLaPieceTypee(sortie, jetons, contexte, devise.decimales);

  const citations: FieldCitation[] = [];
  const flags: ReadFlag[] = [];
  const vides: ChampDesigne[] = [];

  /** Le champ de la grille, cité au plan ; vide, il dit pourquoi (absent ou signalé). */
  const prendre = (champ: ChampDesigne & keyof typeof CHAMPS_DE_LA_GRILLE): string | null => {
    const code = CHAMPS_DE_LA_GRILLE[champ];
    const lu = typee.champs[code];
    const ref = lu ? plageDe(lu.refs) : null;
    if (!lu || !ref) {
      vides.push(champ);
      flags.push(
        sortie.champs[code]?.statut === "signale"
          ? { field: champ, code: "DESIGNATION_AMBIGUE" }
          : SANS_CITATION(champ),
      );
      return null;
    }
    const cite = resolveFromTokenPlan(tokens, champ, ref, "text", ZONES[champ], {
      zone: ZONES[champ],
      uiField: `carte.${champ}`,
    });
    if (cite.citation) citations.push(cite.citation);
    return lu.valeur;
  };

  /**
   * Le régime d'un axe, par la lettre de sa case (« Code TVA », « Code Catégorie ») : la lettre
   * lue, et le seul régime du référentiel qui la porte.
   */
  const parLaLettre = (axe: RegimeDisponible["axe"]) => {
    const lu = typee.champs[CASE_DE_L_AXE[axe]];
    if (!lu) return null;
    const lettre = lu.valeur.trim().toUpperCase();
    const codes = regimes.filter(
      (r) => r.axe === axe && (r.lettres ?? []).some((l) => l.toUpperCase() === lettre),
    );
    return codes.length === 1 ? { code: codes[0]!.code, ref: plageDe(lu.refs) } : null;
  };

  /**
   * La phrase imprimée d'abord, la lettre ensuite (décision du dirigeant, 11 décembre 2026 : la
   * carte est standard, le régime se coche seul). Une phrase et une lettre qui se contredisent :
   * rien n'est choisi, la personne tranche (« À vérifier »).
   */
  const trancher = (
    axe: RegimeDisponible["axe"],
    imprime: { code: string; ref: TokenRef | null } | null,
  ): string | null => {
    const champ = axe === "tva" ? "regime_tva" : "regime_imposition";
    const lettre = parLaLettre(axe);
    if (imprime && lettre && imprime.code !== lettre.code) {
      flags.push({ field: champ, code: "DESIGNATION_AMBIGUE" });
      return null;
    }
    const retenu = imprime ?? lettre;
    if (!retenu) {
      flags.push(SANS_CITATION(champ));
      return null;
    }
    const cite = retenu.ref
      ? resolveFromTokenPlan(tokens, champ, retenu.ref, "text", "corps", {
          zone: "corps",
          uiField: `carte.${champ}`,
        })
      : null;
    if (cite?.citation) citations.push(cite.citation);
    return retenu.code;
  };

  const regimeLu = typee.champs[CHAMPS_DE_LA_GRILLE.regime_imposition];
  const regimeConnu =
    regimeLu && regimes.some((r) => r.axe === "imposition" && r.code === regimeLu.valeur)
      ? { code: regimeLu.valeur, ref: plageDe(regimeLu.refs) }
      : null;
  const regimeImposition = trancher("imposition", regimeConnu);
  const regimeTva = trancher(
    "tva",
    regimeImprime(
      tokens,
      regimes.filter((r) => r.axe === "tva"),
    ),
  );

  const carte: CarteLue = {
    contract: "carte_fiscale.v1",
    raison_sociale: prendre("raison_sociale"),
    matricule_fiscal: prendre("matricule_fiscal"),
    adresse: prendre("adresse"),
    activite: prendre("activite"),
    debut_activite: prendre("debut_activite"),
    // Le siège ou l'établissement n'a ni repère ni motif dans la grille : seul le départage
    // peut le désigner.
    etablissement: null,
    regime_imposition: regimeImposition,
    regime_tva: regimeTva,
    // La carte ne porte pas la clôture d'exercice : l'expert la renseigne.
    cloture_exercice: null,
    field_confidence: {},
  };
  // L'établissement ne déclenche pas le départage à lui seul (aucun écran ne le remplit) ; il
  // est demandé quand le départage a lieu pour un autre champ.
  flags.push(SANS_CITATION("etablissement"));
  const { matricule, flag } = matriculeDuPack(carte.matricule_fiscal, contexte);
  return {
    carte: { ...carte, matricule_fiscal: matricule },
    citations,
    flags: flag ? [...flags, flag] : flags,
    vides,
    champsLus: Object.fromEntries(Object.entries(typee.champs).map(([k, v]) => [k, v.valeur])),
  };
}

/**
 * Le matricule relu case par case, en grand (19 décembre 2026, `cases-de-la-carte.ts`) : quand
 * la grille porte ses cases, que le second lecteur a lu la page, et que le matricule manque ou
 * que sa lettre est discordante. Sans condition sur ce que la page a lu des autres cases.
 * Composé, il remplace ce que la page a lu, cité sur un jeton RELU ajouté au plan ; sinon la
 * lecture reste celle de la page, et les cases relues se rendent à part (`matricule_cases`).
 */
async function relireLeMatricule(
  tokens: readonly PageToken[],
  lue: CarteSurLePlan,
  releve: Releve,
  { contexte, cases }: ContexteDeLaCarte,
  relire: Relire,
): Promise<CarteSurLePlan> {
  const page = releve.pages?.[0];
  const discordante = matriculeDiscordant(lue);
  const seuil = contexte.pack.confiance_du_caractere;
  if (!cases || !page || seuil === undefined) return lue;
  if (lue.carte.matricule_fiscal !== null && !discordante) return lue;
  const lusSurLaPage = Object.fromEntries(
    cases.cases.filter((c) => c.groupe > 0).map((c) => [c.groupe, lue.champsLus?.[c.champ]]),
  );
  let relues;
  try {
    relues = await relireLesCasesDuMatricule({
      tokens,
      page,
      octets: octetsDuDataUrl(page.dataUrl),
      cases,
      format: contexte.regles.matricule,
      coteDeRelecture: contexte.regles.cotes.relecture,
      seuil,
      lusSurLaPage,
      relire,
    });
  } catch (erreur) {
    // Le second lecteur en panne ne coupe pas la carte : la lecture de la page reste.
    console.error("[carte] relecture des cases du matricule impossible", erreur);
    return lue;
  }
  if (!relues) return lue;
  const matricule_cases = { cle: relues.cle, groupes: [...relues.groupes] };
  if (!relues.complet || !relues.boite) {
    return { ...lue, carte: { ...lue.carte, matricule_cases } };
  }
  const [x0, y0, x1, y1] = relues.boite;
  // La boîte est sur la page lue (cadrée, redressée) : le jeton relu porte la transformation
  // de sa page vers la photo, comme ses voisins, pour se surligner au bon endroit.
  const homographie = tokens.find((t) => t.page === relues.page && t.versLaPhoto)?.versLaPhoto;
  const relu: PageToken = {
    page: relues.page,
    ordinal: Math.max(-1, ...tokens.map((t) => t.ordinal)) + 1,
    text: relues.complet,
    x0,
    y0,
    x1,
    y1,
    relu: true,
    ...(homographie ? { versLaPhoto: homographie } : {}),
  };
  const cite = resolveFromTokenPlan(
    [...tokens, relu],
    "matricule_fiscal",
    { page: relu.page, ordinal: relu.ordinal },
    "text",
    ZONES.matricule_fiscal,
    { zone: ZONES.matricule_fiscal, uiField: "carte.matricule_fiscal" },
  );
  return {
    ...lue,
    carte: { ...lue.carte, matricule_fiscal: relues.complet, matricule_cases },
    citations: [
      ...lue.citations.filter((c) => c.field !== "matricule_fiscal"),
      ...(cite.citation ? [cite.citation] : []),
    ],
    flags: lue.flags.filter((f) => f.field !== "matricule_fiscal"),
    vides: lue.vides.filter((c) => c !== "matricule_fiscal"),
  };
}

/**
 * Le matricule rendu sous la forme du pack, et sa lettre de contrôle jugée par la règle du pack.
 * Une lettre discordante AVERTIT (l'effet de la règle en base est `avertit`) : le matricule
 * reste, et le drapeau le dit à l'écran.
 */
function matriculeDuPack(
  imprime: string | null,
  contexte: ContexteDuSudoku,
): { matricule: string | null; flag: ReadFlag | null } {
  if (imprime === null) return { matricule: null, flag: null };
  const format = contexte.regles.matricule;
  const lu = normaliserMatricule(imprime, format);
  const matricule = lu.forme === "complete" && lu.complet ? lu.complet : imprime;
  return lettreDeControle(lu, format) === "discordante"
    ? {
        matricule,
        flag: {
          field: "matricule_fiscal",
          code: "LETTRE_DE_CONTROLE_DISCORDANTE",
          detail: matricule,
        },
      }
    : { matricule, flag: null };
}

/**
 * Ce que le désignateur rend : des emplacements, lus comme une PROPOSITION, jamais comme une
 * saisie.
 *
 * ============================================ 6 DÉCEMBRE 2026, « L'IMPORT ÉCHOUE »
 *
 * La réponse passait par un schéma strict. Le désignateur rend l'absence d'un champ sous la forme
 * de son gabarit — `{"page":null,"ordinal":null}` — : le schéma levait, et la route rendait
 * `refus.saisie.mal_formee` à quelqu'un qui n'avait rien saisi. Pire, un `ordinal` nul était
 * COERCÉ en 0 : le premier token du plan était cité. L'emplacement passe donc par `toRef`, la
 * même conversion que celle des pièces : ce qui ne désigne pas un token vaut `null`, et la plage
 * (`ordinal_end`) arrive au plan.
 */
function designationDeLaCarte(reponse: unknown): Record<ChampDesigne, TokenRef | null> {
  const brut =
    typeof reponse === "object" && reponse !== null ? (reponse as Record<string, unknown>) : {};
  return Object.fromEntries(CHAMPS_DESIGNES.map((c) => [c, toRef(brut[c])])) as Record<
    ChampDesigne,
    TokenRef | null
  >;
}

export const SYSTEM_CARTE = `Tu es un désignateur. On te donne le plan de tokens relevé sur une CARTE
D'IDENTIFICATION FISCALE tunisienne, et la liste des champs que la lecture n'a pas trouvés.

Tu ne transcris JAMAIS une valeur : tu renvoies uniquement l'emplacement du token qui la porte,
sous la forme {"page":n,"ordinal":n}. Si un élément est absent de la carte, renvoie null — ne
devine jamais, ne complète jamais depuis ce que tu crois savoir d'une carte tunisienne.

Réponds STRICTEMENT en JSON, avec les seuls champs demandés, parmi :
{"raison_sociale":{"page":1,"ordinal":3,"ordinal_end":5},
 "matricule_fiscal":{"page":1,"ordinal":12},
 "adresse":{"page":1,"ordinal":20,"ordinal_end":26},
 "activite":{"page":1,"ordinal":30,"ordinal_end":33},
 "debut_activite":{"page":1,"ordinal":40},
 "etablissement":{"page":1,"ordinal":45,"ordinal_end":47}}

Le plan est découpé sur les ESPACES : une valeur peut donc occuper plusieurs tokens contigus. Dans
ce cas, ajoute "ordinal_end" pour couvrir tous ses tokens — une raison sociale, une adresse, une
activité, et aussi une date écrite en toutes lettres (« 1 septembre 2026 » est TROIS tokens).
Le MATRICULE FISCAL fait exception : désigne un seul token. Un matricule tunisien s'écrit sous la
forme 1234567A/A/M/000 ; s'il est éclaté sur plusieurs tokens, désigne celui qui porte le numéro à
sept chiffres.

N'invente aucun champ. Une carte illisible se rend entièrement à null : c'est une réponse.`;

/** Rien ne manque : tout champ de la fiche est lu, et la lettre du matricule n'est pas contredite. */
const estComplete = (lue: CarteSurLePlan): boolean =>
  lue.vides.length === 0 && !matriculeDiscordant(lue);

const matriculeDiscordant = (lue: CarteSurLePlan): boolean =>
  lue.flags.some(
    (f) => f.field === "matricule_fiscal" && f.code === "LETTRE_DE_CONTROLE_DISCORDANTE",
  );

/**
 * Compléter la lecture par une seconde, de Google : elle ne remplit que ce qui manque, et le
 * matricule que sa lettre contredit. Ce que notre lecteur a lu ne bouge pas.
 */
function completer(lue: CarteSurLePlan, seconde: CarteSurLePlan): CarteSurLePlan {
  const aPrendre = new Set<string>(
    lue.vides.filter((c) => c !== "etablissement" && seconde.carte[c] !== null),
  );
  if (matriculeDiscordant(lue)) aPrendre.add("matricule_fiscal");
  if (matriculeDiscordant(seconde) || seconde.carte.matricule_fiscal === null)
    aPrendre.delete("matricule_fiscal");
  for (const regime of ["regime_imposition", "regime_tva"] as const)
    if (lue.carte[regime] === null && seconde.carte[regime] !== null) aPrendre.add(regime);
  if (aPrendre.size === 0) return lue;
  const pris = <T extends { field: string }>(avant: readonly T[], apres: readonly T[]): T[] => [
    ...avant.filter((x) => !aPrendre.has(x.field)),
    ...apres.filter((x) => aPrendre.has(x.field)),
  ];
  return {
    ...lue,
    carte: {
      ...lue.carte,
      ...Object.fromEntries(Object.entries(seconde.carte).filter(([champ]) => aPrendre.has(champ))),
    },
    citations: pris(lue.citations, seconde.citations),
    flags: pris(lue.flags, seconde.flags),
    vides: lue.vides.filter((c) => !aPrendre.has(c)),
  };
}

/** Les champs vides qu'un modèle a désignés, relus au plan. Aucun : `null`, il n'a pas départagé. */
function departager(
  tokens: readonly PageToken[],
  lue: CarteSurLePlan,
  contexte: ContexteDuSudoku,
  refs: Record<ChampDesigne, TokenRef | null>,
): CarteSurLePlan | null {
  const carte: CarteLue = { ...lue.carte };
  const citations = [...lue.citations];
  let flags = [...lue.flags];
  for (const champ of champsADepartager(lue)) {
    const ref = refs[champ];
    if (!ref) continue;
    const r = resolveFromTokenPlan(
      tokens,
      champ,
      ref,
      champ === "debut_activite" ? { date: contexte.regles.dates } : "text",
      ZONES[champ],
      { zone: ZONES[champ], uiField: `carte.${champ}` },
    );
    if (r.value === null) continue;
    flags = flags.filter((f) => f.field !== champ);
    if (champ === "matricule_fiscal") {
      const { matricule, flag } = matriculeDuPack(r.value, contexte);
      carte.matricule_fiscal = matricule;
      if (flag) flags.push(flag);
    } else carte[champ] = r.value;
    if (r.citation) citations.push(r.citation);
  }
  const vides = lue.vides.filter((c) => carte[c] === null);
  return vides.length < lue.vides.length ? { ...lue, carte, citations, flags, vides } : null;
}

const champsADepartager = (lue: CarteSurLePlan): ChampDesigne[] => [...lue.vides, "etablissement"];

/**
 * LES IA DE SECOURS, DANS L'ORDRE DE LA TOUR (27 décembre 2026) : il manque un champ à la carte.
 * Google relit la photo, un modèle désigne sur le texte lu ; celui qui échoue passe la main. Toute
 * panne rend la carte telle que le moteur l'a lue.
 */
async function secourir(
  premiere: CarteSurLePlan,
  releve: Releve,
  s: {
    contexte: ContexteDuSudoku;
    envoi: PorteDEnvoi;
    depense: Depense;
    chaine: () => Promise<readonly MaillonDeDesignation[]>;
    appeler?: Parameters<typeof interroger>[0]["appeler"];
    /** Lire la photo par Google, quand il peut la lire. */
    google: { rang: number; lire: () => Promise<CarteSurLePlan> } | null;
  },
): Promise<{ lue: CarteSurLePlan; passe: ReponseDeDesignation | null; modele: string | null }> {
  let lue = premiere;
  const { google } = s;
  try {
    const issue = await designerEnChaine<ReponseDeDesignation, true>({
      chaine: lue.vides.length > 0 && s.envoi.permet("texte") ? await s.chaine() : [],
      appeler: (maillon) =>
        interroger({
          envoi: s.envoi,
          depense: s.depense,
          appeler: s.appeler,
          // L'invite se compose au tour du maillon : Google a pu remplir des champs entre-temps.
          invite: {
            system: SYSTEM_CARTE,
            user:
              `Champs à désigner : ${champsADepartager(lue).join(", ")}\n\n` +
              `Plan de tokens — une ligne par mot, colonnes séparées par une tabulation :\n` +
              `page.ordinal\tx0,y0,x1,y1\ttexte\n` +
              `Les coordonnées sont normalisées entre 0 et 1, l'origine en haut à gauche : deux mots ` +
              `de même y appartiennent à la même ligne imprimée, et x croît de gauche à droite.\n\n${planPourLeModele(releve.tokens)}`,
          },
          lire: (r) => {
            const refs = designationDeLaCarte(parseJsonLoose(r.answer));
            const mieux = departager(releve.tokens, lue, s.contexte, refs);
            if (!mieux) throw new ReponseInutilisable("aucun champ désigné");
            lue = mieux;
            return r;
          },
        })(maillon),
      ...(google
        ? {
            lecteur: {
              rang: google.rang,
              relire: async () => {
                try {
                  lue = completer(lue, await google.lire());
                } catch (erreur) {
                  console.error("[carte] Google n'a pas relu : la suite de la file", erreur);
                }
                return estComplete(lue) ? true : null;
              },
            },
          }
        : {}),
    });
    if (issue.issue === "designee")
      return { lue, passe: issue.reponse, modele: issue.maillon.modele };
  } catch (erreur) {
    console.error("[carte] départage indisponible : la lecture du moteur est rendue", erreur);
  }
  return { lue, passe: null, modele: null };
}

export async function lireCarteFiscale(params: {
  dataUrl: string;
  mime?: string;
  bytes?: Uint8Array;
  /** Les régimes que la juridiction connaît, tels que la base les porte. */
  regimes: readonly RegimeDisponible[];
  /** La grille de la carte et la devise du pack, au jour de la lecture. */
  contexte: ContexteDeLaCarte;
  /** Les modèles de secours, dans l'ordre de la tour (`lireLaChaine`). Absent : aucun. */
  chaine?: () => Promise<readonly MaillonDeDesignation[]>;
  /** L'appel d'un maillon ; les épreuves le simulent. */
  appeler?: Parameters<typeof interroger>[0]["appeler"];
  /** Où se notent les appels payés, relevés et modèles ; l'appelant les journalise. */
  depense?: Depense;
  /** Ce qui peut partir chez un fournisseur extérieur (`envoi-externe.ts`). Absent : rien. */
  envoi?: PorteDEnvoi;
  /** Le lecteur Google en marche (`google-docai.ts`), à sa place parmi les IA de secours. */
  google?: LecteurGoogle;
  /** Le port de la relecture des cases (`relireDesCellules`) ; les épreuves le simulent. */
  relire?: Relire;
}): Promise<LectureDeCarte> {
  const debut = Date.now();
  const envoi = params.envoi ?? RIEN_NE_PART;

  const depense = params.depense ?? new Depense();
  const lireLaPhoto = (seconde?: Releve) =>
    relever({
      dataUrl: params.dataUrl,
      mime: params.mime ?? "image/jpeg",
      ...(params.bytes ? { bytes: params.bytes } : {}),
      pertesAdmises: params.contexte.contexte.regles.couche,
      reglagesDuPdf: params.contexte.contexte.regles.pdf,
      // Les pages de sa grille : la personne attend devant l'écran.
      pagesMax: params.contexte.contexte.pagesMax ?? params.contexte.contexte.regles.pagesMax,
      // La carte est connue avant la lecture : sa grille porte sa borne (2339 px, le MF
      // s'imprime en petit par-dessus son libellé), sinon celle du pack.
      cote: params.contexte.contexte.coteDeLecture,
      // Une carte photographiée sur un fond sombre garde ses pixels (`ref.grilles.cadrer_la_feuille`).
      ...(params.contexte.contexte.cadrerLaFeuille ? { cadrer: true } : {}),
      envoi,
      ...(params.google ? { google: params.google } : {}),
      depense,
      ...(seconde ? { sansPaddle: true, appui: seconde } : {}),
    });
  let releve: Releve;
  try {
    releve = await lireLaPhoto();
  } catch (erreur) {
    /*
     * Un code de lecture (la photo illisible, trop dense, trop longue) passe tel quel : l'écran
     * le dit. Toute autre panne du relevé est celle du LECTEUR — PaddleOCR muet sans modèle de
     * vision, ou le modèle de vision tombé : un code aussi, jamais « erreur interne ».
     */
    const code = codeDeLecture(erreur instanceof Error ? erreur.message : null);
    if (code && !estUnManqueDuLecteur(code)) throw new Error(code, { cause: erreur });
    console.error("[carte] relevé impossible", erreur);
    throw new LecteurIndisponible();
  }
  const tokens = releve.tokens;
  // Rien de lisible sur la carte : un code que l'écran dit, pas une panne anonyme.
  if (tokens.length === 0) throw new Error("lecture.vide");

  let lue = lireLaCarteSurLePlan(tokens, params.contexte, params.regimes, releve);
  lue = await relireLeMatricule(
    tokens,
    lue,
    releve,
    params.contexte,
    params.relire ?? relireDesCellules,
  );

  const { google } = params;
  let passe: ReponseDeDesignation | null = null;
  let modele: string | null = null;
  if (!estComplete(lue))
    ({ lue, passe, modele } = await secourir(lue, releve, {
      contexte: params.contexte.contexte,
      envoi,
      depense,
      chaine: params.chaine ?? (async () => []),
      appeler: params.appeler,
      google:
        google && releve.lecteur === "paddle" && google.disponible() && envoi.permet("image")
          ? {
              rang: google.rang,
              lire: async () => {
                const second = await lireLaPhoto(releve);
                return lireLaCarteSurLePlan(second.tokens, params.contexte, params.regimes, second);
              },
            }
          : null,
    }));

  const { carte, flags } = lue;

  // Une carte dont rien ne se lit n'est pas une carte lue : la photo est à reprendre.
  const lus = Object.entries(carte).filter(
    ([k, v]) =>
      k !== "contract" && k !== "field_confidence" && k !== "matricule_cases" && v != null,
  );
  if (lus.length === 0) throw new Error("lecture.illisible");

  const parsed = CarteFiscaleV1.safeParse(carte);
  const lecteur: Lecteur = releve.lecteur;
  return {
    contract: parsed.success ? "carte_fiscale.v1" : "carte_fiscale.v1.partiel",
    carte,
    citations: lue.citations,
    flags,
    valid: parsed.success,
    // Le modèle qui a départagé, sinon le lecteur qui a relevé : jamais un nom inventé.
    model: modele ?? (releve.source || lecteur),
    latencyMs: Date.now() - debut,
    tokensIn: (releve.tokensIn ?? 0) + (passe?.tokensIn ?? 0) || null,
    tokensOut: (releve.tokensOut ?? 0) + (passe?.tokensOut ?? 0) || null,
  };
}
