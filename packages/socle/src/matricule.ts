/**
 * Lire un matricule fiscal tunisien, quelle qu'en soit l'écriture.
 *
 * ================================================================= POURQUOI
 *
 * Le 4 octobre 2026, une facture parfaitement lue a été rejetée parce que la
 * fiche du dossier portait `1856324/A/M/000` au lieu de `1876543W/A/M/000`.
 * Depuis, la saisie d'une fiche refuse une forme invalide.
 *
 * Mais sur une PIÈCE, le matricule arrive comme l'œil l'a vu : avec son
 * étiquette (« MF : », « المعرف الجبائي »), en chiffres arabes, séparé par des
 * espaces ou des tirets, et parfois abîmé par une confusion de caractères —
 * un « l » pour un « 1 », un « B » pour un « 8 ».
 *
 * Comparer deux matricules écrits différemment mot à mot ferait échouer toutes
 * les pièces d'un dossier. D'où ce module : UN SEUL normaliseur, dont la clé
 * sert à toutes les comparaisons du produit.
 *
 * ========================================== CE QU'IL NE FAIT PAS, ET POURQUOI
 *
 * Il ne VALIDE rien. Les séries réglementaires — codes de TVA, catégories
 * d'établissement — vivent dans `ref.identifiant_formats`, datées et
 * versionnées par juridiction, et la validation est faite par
 * `identifiant_verifier` au seul moment où elle doit être stricte : la saisie
 * de la fiche entreprise. Les recopier ici en ferait deux sources de vérité,
 * et R4 interdit la constante réglementaire dans le code.
 *
 * Ce module ne juge donc que la FORME : y a-t-il un noyau de chiffres et une
 * lettre de contrôle, et les groupes que le pack décrit suivent-ils ?
 *
 * Sur une pièce lue, un matricule incomplet doit produire une QUESTION, jamais
 * un rejet de la pièce : c'est pour cela que `forme` distingue « partielle »
 * de « illisible » au lieu de rendre un simple booléen.
 *
 * ============================================= CE QU'IL REÇOIT DE LA BASE (R4)
 *
 * La FORME d'un matricule — un noyau de sept chiffres, une lettre de contrôle,
 * puis « lettre / lettre / trois chiffres » — est tunisienne, et les étiquettes
 * qui le précèdent (« MF », « المعرف الجبائي ») aussi. Elles vivent dans
 * `ref.identifiant_formats` (`noyau_chiffres`, `groupes`, `separateur`,
 * `etiquettes`), datées par pack, et ce module les REÇOIT (`FormatDuMatricule`) :
 * le Socle reste pur (R1), et un autre pack apporte une autre forme sans fork
 * (R5). La règle de la lettre de contrôle (`ref.identifiant_controles`) arrive
 * avec elle ; la DGI ne la publie pas : elle avertit, elle ne bloque jamais
 * (décision du 1er novembre 2026).
 *
 * Les confusions d'OCR (« l » pour « 1 ») arrivent aussi avec la forme
 * (`confusions`, `ref.glyphes_confondus`) : une seule table, que le sudoku lit
 * aussi pour la lettre de contrôle (audit de la lecture du 11 décembre 2026 :
 * deux listes, dans deux langages, ne disaient pas la même chose).
 */

import { enChiffresLatins } from "./chiffres.ts";

/**
 * Ce qu'on a pu tirer d'une écriture de matricule.
 *
 *   complete    noyau + les trois groupes : la forme pleine
 *   courte      le noyau seul — « 1876543W », qui se compare très bien
 *   partielle   sept chiffres sans lettre de contrôle : une QUESTION, pas un rejet
 *   illisible   rien d'exploitable
 */
export type FormeDuMatricule = "complete" | "courte" | "partielle" | "illisible";

export interface MatriculeLu {
  /**
   * La clé de comparaison : sept chiffres et la lettre de contrôle, en
   * capitales. Quand la lettre manque, elle se calcule par la règle du pack ;
   * sans règle, `null` — comparer sur les sept chiffres seuls ferait coïncider
   * deux entreprises différentes, et une coïncidence silencieuse est pire
   * qu'une question.
   */
  cle: string | null;
  /** Les sept chiffres, même quand la lettre manque. Pour expliquer, jamais pour comparer. */
  chiffres: string | null;
  /** La forme pleine reconstituée, quand les trois groupes sont là. */
  complet: string | null;
  forme: FormeDuMatricule;
  /**
   * Ce qui a été corrigé pour arriver là. L'écran doit pouvoir le dire : une
   * correction invisible sur un identifiant est une correction qu'on ne peut
   * pas contester.
   */
  corrections: string[];
}

/**
 * La forme de lecture d'un matricule, telle que le pack la porte
 * (`ref.identifiant_formats`) : rien de tunisien n'est écrit ici.
 */
export interface FormatDuMatricule {
  /** Le nombre de chiffres du noyau. */
  readonly noyau: number;
  /** Les groupes qui suivent la lettre de contrôle : une lettre, ou n chiffres. */
  readonly groupes: readonly ("lettre" | number)[];
  /** Le séparateur de la forme pleine reconstituée. */
  readonly separateur: string;
  /** Les étiquettes qui précèdent le matricule (expressions régulières, sans casse). */
  readonly etiquettes: readonly string[];
  /** La règle de la lettre de contrôle (`ref.identifiant_controles`), s'il y en a une. */
  readonly controle: ControleDeLaLettre | null;
  /**
   * Les glyphes qu'une OCR rend à la place d'un chiffre (`ref.glyphes_confondus`) : réparés
   * aux positions de chiffres seulement.
   */
  readonly confusions: readonly GlypheConfondu[];
}

/** Un glyphe de même dessin qu'un chiffre : « O » pour « 0 », « l » pour « 1 ». */
export interface GlypheConfondu {
  /** Le chiffre imité. */
  readonly chiffre: string;
  /** Ce que l'OCR rend à sa place, en capitale (la minuscule se lit pareil). */
  readonly glyphe: string;
}

/** La lettre attendue : `alphabet[(Σ poids[i] × chiffre[i]) mod modulo]`. */
export interface ControleDeLaLettre {
  readonly poids: readonly number[];
  readonly modulo: number;
  readonly alphabet: string;
  /** `avertit` : une lettre discordante se dit, rien n'est refusé. */
  readonly effet: "avertit" | "bloque";
}

/**
 * Les diacritiques arabes, retirés avant de chercher une étiquette.
 *
 * « المعرّف » et « المعرف » sont le même mot : l'un porte une chadda. La mettre
 * dans une classe de caractères — `[فّ]` — mélange une lettre et une marque
 * combinante, ce qui ne veut rien dire et que le lint refuse à juste titre.
 * On nettoie le texte, et les motifs restent lisibles.
 */
function sansTashkeel(s: string): string {
  return s.replace(/[ؐ-ًؚ-ٰٟ]/g, "");
}

/**
 * Les confusions de l'œil, appliquées AUX POSITIONS DE CHIFFRES seulement.
 *
 * Jamais dans l'autre sens ICI. Un chiffre vu à la place de la lettre de contrôle
 * ne se « répare » pas en lisant une pièce : la lettre peut être n'importe
 * laquelle, donc toute réparation y serait une invention. Le matricule part alors
 * en question. La seule exception est `cleDeLaCase` (la case du matricule sur la
 * carte de la DGI, relue en grand) : le sens inverse n'y est retenu que pour un
 * candidat UNIQUE qui tient la règle de la lettre, et l'appelant exige en plus deux
 * lectures concordantes.
 *
 * Sept caractères qui devraient être des chiffres, réparés si besoin.
 */
function reparerLesChiffres(
  sept: string,
  confusions: readonly GlypheConfondu[],
): { chiffres: string; corrections: string[] } {
  const corrections: string[] = [];
  const chiffres = [...sept]
    .map((c) => {
      const g = confusions.find((x) => x.glyphe === c);
      if (!g) return c;
      const dit = `${g.glyphe} lu pour ${g.chiffre}`;
      if (!corrections.includes(dit)) corrections.push(dit);
      return g.chiffre;
    })
    .join("");
  return { chiffres, corrections };
}

/** Un caractère dans une classe `[...]` : ceux qui y ont un sens s'échappent. */
function dansUneClasse(c: string): string {
  return /[\\\]^-]/.test(c) ? `\\${c}` : c;
}

const RIEN: MatriculeLu = {
  cle: null,
  chiffres: null,
  complet: null,
  forme: "illisible",
  corrections: [],
};

/** Les motifs d'un format, compilés une fois. */
interface Motifs {
  readonly etiquettes: readonly RegExp[];
  readonly avecLettre: RegExp;
  readonly sansLettre: RegExp;
  readonly courte: RegExp;
  /** Toute la forme collée, sans un séparateur : « 1958330VAM000 ». */
  readonly compacte: RegExp;
  readonly noyau: RegExp;
}
const COMPILES = new WeakMap<FormatDuMatricule, Motifs>();

function motifsDe(format: FormatDuMatricule): Motifs {
  const deja = COMPILES.get(format);
  if (deja) return deja;
  /*
   * On raisonne sur la forme ÉCRITE, séparateurs compris.
   *
   * La première version compactait tout — « 1856324/A/M/000 » devenait
   * « 1856324AM000 » — puis cherchait sept chiffres suivis d'une lettre. Elle
   * prenait donc le CODE DE TVA pour la lettre de contrôle, et fabriquait la
   * clé « 1856324A » à partir d'un matricule qui n'en a pas. Exactement la
   * coïncidence silencieuse que ce module existe pour empêcher.
   *
   * Et elle trouvait un matricule dans « FA/2026/00412 », parce que sans les
   * séparateurs, « 2026 » et « 00412 » se touchent.
   *
   * Les séparateurs sont donc gardés, et c'est LE NOMBRE DE GROUPES qui dit si
   * la lettre de contrôle est là : trois lettres avant les trois chiffres, elle
   * est là ; deux lettres seulement, elle manque.
   */
  const SEP = "\\s*[/\\-.\\s]\\s*";
  // Les caractères qu'une OCR rend à la place d'un chiffre (`ref.glyphes_confondus`), en
  // capitale et en minuscule. Un groupe de sept ne se forme pas par hasard dans un mot :
  // « ALGORIA » n'en contient pas.
  const glyphes = [...new Set(format.confusions.flatMap((g) => [g.glyphe, g.glyphe.toLowerCase()]))]
    .map(dansUneClasse)
    .join("");
  const C = `[0-9${glyphes}]`;
  // Le groupe de sept doit commencer après autre chose qu'un chiffre, sinon on
  // le trouverait décalé dans un nombre plus long.
  const DEBUT = "(?:^|[^0-9])";

  /*
   * La lettre de contrôle est collée aux chiffres… ou séparée comme les autres
   * groupes.
   *
   * Relevé le 7 octobre 2026 sur la facture SUARL CASA-ELECT :
   *
   *     1589037 /M/P/M/000
   *
   * Sept chiffres, une ESPACE, puis QUATRE groupes. Les treize écritures
   * connues jusque-là collaient la lettre au numéro (« 1876543W/A/M/000 »).
   *
   * Le séparateur est donc FACULTATIF entre les chiffres et la lettre. Ce qui
   * distingue toujours les deux cas reste le nombre de groupes : quatre, la
   * lettre est là ; trois, elle manque. On ne devine rien, on compte.
   *
   * Ce qu'une écriture non reconnue a coûté, et c'est pour cela que la
   * correction est ici et non ailleurs : sans matricule lisible, la déduction
   * du sens ne pouvait pas se faire, le modèle a gardé la main, il a dit
   * « vente » sur un achat, et le contrôle du destinataire a rejeté une facture
   * d'achat parfaitement normale.
   */
  const noyau = `(${C}{${format.noyau}})`;
  const groupes = format.groupes
    .map((g) => `${SEP}(${g === "lettre" ? "[A-Za-z]" : `\\d{${g}}`})`)
    .join("");
  const motifs: Motifs = {
    etiquettes: format.etiquettes.map((e) => new RegExp(e, "gi")),
    avecLettre: new RegExp(`${DEBUT}${noyau}(?:${SEP}|\\s*)([A-Za-z])${groupes}`),
    sansLettre: new RegExp(`${DEBUT}${noyau}${groupes}`),
    courte: new RegExp(`${DEBUT}${noyau}\\s*([A-Za-z])(?![0-9A-Za-z])`),
    /*
     * La forme collée, relevée le 3 novembre 2026 : « 1958330VAM000 » (35 des
     * 120 factures du jeu d'ALGORIA l'impriment). Sans séparateur, rien ne
     * distingue un groupe d'un autre, sinon leur NATURE : la lettre de contrôle,
     * puis chaque groupe du pack, lettre ou chiffres, exactement — et rien de
     * collé avant ni après, pour qu'aucun numéro plus long ne s'y découpe.
     * Une lettre de moins (« 1958330AM000 ») ne s'y lit pas : sans séparateur,
     * on ne saurait pas laquelle manque.
     */
    compacte: new RegExp(
      `(?:^|[^0-9A-Za-z])${noyau}([A-Za-z])${format.groupes
        .map((g) => (g === "lettre" ? "([A-Za-z])" : `(\\d{${g}})`))
        .join("")}(?![0-9A-Za-z])`,
    ),
    noyau: new RegExp(`^\\d{${format.noyau}}$`),
  };
  COMPILES.set(format, motifs);
  return motifs;
}

export function normaliserMatricule(
  brut: string | null | undefined,
  format: FormatDuMatricule,
): MatriculeLu {
  if (brut === null || brut === undefined) return RIEN;
  const { etiquettes, avecLettre, sansLettre, courte, compacte, noyau } = motifsDe(format);

  let texte = sansTashkeel(enChiffresLatins(String(brut)));
  const corrections: string[] = [];
  if (enChiffresLatins(String(brut)) !== String(brut))
    corrections.push("chiffres arabes convertis");

  for (const e of etiquettes) {
    if (e.test(texte)) {
      texte = texte.replace(e, " ");
      if (!corrections.includes("étiquette retirée")) corrections.push("étiquette retirée");
    }
  }

  const pleine = texte.match(avecLettre) ?? texte.match(compacte);
  if (pleine) {
    const { chiffres, corrections: reparees } = reparerLesChiffres(
      pleine[1]!.toUpperCase(),
      format.confusions,
    );
    if (noyau.test(chiffres)) {
      const cle = `${chiffres}${pleine[2]!.toUpperCase()}`;
      return {
        cle,
        chiffres,
        complet: [cle, ...pleine.slice(3).map((g) => g.toUpperCase())].join(format.separateur),
        forme: "complete",
        corrections: [...corrections, ...reparees],
      };
    }
  }

  /*
   * Trois groupes sans lettre de contrôle : c'est l'ancienne fiche du staging,
   * et c'est une forme qu'une pièce peut porter. Une QUESTION, jamais un rejet
   * de la pièce. DÉCISION du dirigeant (5 novembre 2026) : quand le pack porte la
   * règle de la lettre (`ref.identifiant_controles`), la clé se CALCULE — elle se
   * compare, elle ne s'affiche pas (`complet` reste nul, rien n'est inventé dans
   * la valeur rendue) ; la correction le dit. Sans règle, aucune clé, pour
   * qu'aucune comparaison ne réussisse par accident.
   */
  const sans = texte.match(sansLettre);
  if (sans) {
    const { chiffres, corrections: reparees } = reparerLesChiffres(
      sans[1]!.toUpperCase(),
      format.confusions,
    );
    if (noyau.test(chiffres)) {
      const lettre = lettreCalculee(chiffres, format.controle);
      return {
        cle: lettre === null ? null : `${chiffres}${lettre}`,
        chiffres,
        complet: null,
        forme: "partielle",
        corrections: [
          ...corrections,
          ...reparees,
          ...(lettre === null ? [] : [`lettre de contrôle calculée : ${lettre}`]),
        ],
      };
    }
  }

  const court = texte.match(courte);
  if (court) {
    const { chiffres, corrections: reparees } = reparerLesChiffres(
      court[1]!.toUpperCase(),
      format.confusions,
    );
    if (noyau.test(chiffres)) {
      return {
        cle: `${chiffres}${court[2]!.toUpperCase()}`,
        chiffres,
        complet: null,
        forme: "courte",
        corrections: [...corrections, ...reparees],
      };
    }
  }

  return { ...RIEN, corrections };
}

/**
 * Deux écritures désignent-elles le même matricule ?
 *
 * Sur la clé, donc sur sept chiffres ET la lettre de contrôle. Une comparaison
 * qui tomberait sur les sept chiffres seuls confondrait deux entreprises, et
 * c'est exactement le genre de coïncidence qui ne se voit jamais.
 */
export function memeMatricule(
  a: string | null | undefined,
  b: string | null | undefined,
  format: FormatDuMatricule,
): boolean {
  const ca = normaliserMatricule(a, format).cle;
  const cb = normaliserMatricule(b, format).cle;
  return ca !== null && ca === cb;
}

/**
 * La lettre de contrôle d'un matricule lu tient-elle sa règle ?
 *
 * `null` quand il n'y a rien à dire : pas de règle au pack, ou pas de lettre lue
 * (un matricule partiel est déjà une question). `discordante` n'est un refus que
 * si le pack le dit (`effet`) ; tant que la règle n'est pas publiée, elle avertit.
 */
/** La lettre que la règle attend pour ces chiffres, ou `null` sans règle applicable. */
function lettreCalculee(chiffres: string, regle: ControleDeLaLettre | null): string | null {
  if (!regle || regle.poids.length !== chiffres.length) return null;
  const somme = [...chiffres].reduce((s, c, i) => s + Number(c) * regle.poids[i]!, 0);
  return regle.alphabet[somme % regle.modulo] ?? null;
}

export function lettreDeControle(
  lu: MatriculeLu,
  format: FormatDuMatricule,
): "conforme" | "discordante" | null {
  const regle = format.controle;
  if (!regle || lu.cle === null || lu.chiffres === null) return null;
  // Une clé calculée (forme partielle) n'a pas de lettre lue à juger.
  if (lu.forme === "partielle") return null;
  const attendue = lettreCalculee(lu.chiffres, regle);
  if (attendue === null) return null;
  return attendue === lu.cle.slice(-1) ? "conforme" : "discordante";
}

/**
 * L'identité du dossier que la lecture compare aux parties d'une pièce pour en dire le sens.
 *
 * Le matricule inscrit d'abord, tel quel. À défaut, l'identifiant unique RNE (le noyau : les
 * chiffres et la lettre), mais SEULEMENT quand sa lettre de contrôle tient la règle du pack :
 * un identifiant saisi avec une lettre fausse ne désigne personne de sûr, et un sens « prouvé »
 * sur lui serait une fausse preuve. Sans règle au pack, rien ne le garantit : il ne sert pas.
 * Décision du dirigeant du 12 décembre 2026 (l'identifiant aide le sens, il ne bloque rien).
 */
export function identiteDuDossier(
  legalId: string | null | undefined,
  identifiantUnique: string | null | undefined,
  format: FormatDuMatricule,
): string | null {
  if (legalId?.trim()) return legalId;
  if (!identifiantUnique?.trim()) return null;
  const lu = normaliserMatricule(identifiantUnique, format);
  return lettreDeControle(lu, format) === "conforme" ? lu.cle : null;
}

/**
 * ============================== LA CLÉ IMPRIMÉE DANS SA CASE (19 décembre 2026)
 *
 * La carte d'identification fiscale de la DGI imprime le matricule en tableau, et
 * la clé (le noyau et sa lettre) dans sa propre case : petite, à cheval sur le filet
 * ou sur son intitulé. Relue seule et en grand, la case rend la clé avec les
 * confusions de l'œil dans les DEUX sens : un « S » pour un « 5 » dans le noyau, un
 * « 5 » pour la lettre « S ».
 *
 * Décision du dirigeant (19 décembre 2026) : la normalisation se fait PAR POSITION,
 * dans les deux sens, par la seule table du pack (`ref.glyphes_confondus`) :
 *
 *   positions du noyau    glyphe → chiffre (« S » → 5, « B » → 8) ;
 *   position de la lettre chiffre → glyphe, quand le glyphe est une lettre de
 *                         l'alphabet de la règle (5 → S, 8 → B).
 *
 * Et la clé n'est rendue que si UN SEUL candidat distinct tient la règle de la
 * lettre (`ref.identifiant_controles`). Sans règle au pack, rien n'est rendu : rien
 * ne départagerait deux lectures. Ce n'est pas une preuve à elle seule (la règle
 * n'est pas publiée par la DGI) : l'appelant exige aussi la confiance des
 * caractères et deux lectures qui concordent (`lire-carte.ts`).
 */
export interface CleDeLaCase {
  /** La clé (le noyau et sa lettre), quand un seul candidat tient la règle ; sinon `null`. */
  readonly cle: string | null;
  /** Les candidats distincts qui tiennent la règle : plusieurs, rien n'est rendu. */
  readonly candidats: readonly string[];
  /**
   * La plus faible probabilité des caractères de la clé rendue, quand la lecture en donne une
   * par caractère ; `null` sinon.
   */
  readonly confiance: number | null;
  /** Ce qui a été corrigé pour arriver à la clé rendue (l'écran doit pouvoir le dire). */
  readonly corrections: readonly string[];
}

/** Un caractère de la case, sa probabilité, et s'il suit un séparateur. */
interface CaractereDeLaCase {
  readonly c: string;
  readonly p: number | null;
  readonly apresUnBlanc: boolean;
}

export function cleDeLaCase(
  texte: string,
  format: FormatDuMatricule,
  caracteres?: readonly number[] | null,
): CleDeLaCase {
  const regle = format.controle;
  const vide: CleDeLaCase = { cle: null, candidats: [], confiance: null, corrections: [] };
  if (!regle || regle.poids.length !== format.noyau) return vide;
  const { etiquettes } = motifsDe(format);
  const probabilites = caracteres && caracteres.length === texte.length ? caracteres : null;

  // Les étiquettes (« Matricule fiscal », « المعرف الجبائي ») sont blanchies, position par
  // position : les probabilités restent alignées sur le texte.
  // (une conversion caractère pour caractère : la longueur ne change pas)
  const latin = enChiffresLatins(texte);
  const blanchi = [...latin];
  for (const e of etiquettes) {
    for (const m of latin.matchAll(new RegExp(e.source, "gi"))) {
      for (let k = m.index; k < m.index + m[0].length; k++) blanchi[k] = " ";
    }
  }
  const sansMarque = new RegExp("[\u0610-\u061a\u064b-\u065f\u0670]");
  const lus: CaractereDeLaCase[] = [];
  let blanc = true;
  blanchi.forEach((c, k) => {
    if (sansMarque.test(c)) return;
    if (/[0-9A-Za-z|]/.test(c)) {
      lus.push({
        c: c.toUpperCase(),
        p: probabilites ? probabilites[k]! : null,
        apresUnBlanc: blanc,
      });
      blanc = false;
    } else blanc = true;
  });

  const versChiffre = new Map(format.confusions.map((g) => [g.glyphe, g.chiffre]));
  const versLettres = new Map<string, string[]>();
  for (const g of format.confusions) {
    if (!regle.alphabet.includes(g.glyphe)) continue;
    versLettres.set(g.chiffre, [...(versLettres.get(g.chiffre) ?? []), g.glyphe]);
  }
  const chiffreDe = (c: string) => (/[0-9]/.test(c) ? c : (versChiffre.get(c) ?? null));
  const estUnChiffre = (x: CaractereDeLaCase | undefined) => !!x && /[0-9]/.test(x.c);

  const retenus = new Map<string, { confiance: number | null; corrections: string[] }>();
  for (let i = 0; i + format.noyau < lus.length; i++) {
    // Le noyau ne se découpe pas dans un nombre plus long : pas de chiffre collé avant, ni
    // après la lettre.
    if (!lus[i]!.apresUnBlanc && estUnChiffre(lus[i - 1])) continue;
    const apres = lus[i + format.noyau + 1];
    if (apres && !apres.apresUnBlanc && estUnChiffre(apres)) continue;
    const corrections: string[] = [];
    let chiffres = "";
    for (let k = 0; k < format.noyau; k++) {
      const x = lus[i + k]!;
      const d = chiffreDe(x.c);
      if (d === null) break;
      if (d !== x.c) corrections.push(`${x.c} lu pour ${d} (position ${String(k + 1)})`);
      chiffres += d;
    }
    if (chiffres.length !== format.noyau) continue;
    const x = lus[i + format.noyau]!;
    const lettres = /[0-9]/.test(x.c)
      ? (versLettres.get(x.c) ?? [])
      : regle.alphabet.includes(x.c)
        ? [x.c]
        : [];
    const attendue = lettreCalculee(chiffres, regle);
    for (const lettre of lettres) {
      if (lettre !== attendue) continue;
      const cle = `${chiffres}${lettre}`;
      const ps = lus.slice(i, i + format.noyau + 1).map((y) => y.p);
      const confiance = ps.every((p) => p !== null) ? Math.min(...(ps as number[])) : null;
      if (retenus.has(cle)) continue;
      retenus.set(cle, {
        confiance,
        corrections: [
          ...corrections,
          ...(lettre !== x.c ? [`${x.c} lu pour la lettre ${lettre}`] : []),
        ],
      });
    }
  }
  const candidats = [...retenus.keys()];
  if (candidats.length !== 1) return { ...vide, candidats };
  const seul = retenus.get(candidats[0]!)!;
  return {
    cle: candidats[0]!,
    candidats,
    confiance: seul.confiance,
    corrections: seul.corrections,
  };
}
