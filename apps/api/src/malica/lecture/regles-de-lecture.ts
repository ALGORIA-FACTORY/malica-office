/**
 * Les règles de lecture d'un pack : comment ses pièces écrivent une date, un
 * matricule et un montant en lettres.
 *
 * ================================================================= POURQUOI
 *
 * Ces règles étaient écrites dans le code de lecture : les noms de mois et
 * l'ordre jour/mois/année dans `normalizeDate`, la forme du matricule fiscal
 * tunisien et ses étiquettes dans `matricule.ts`. Elles vivent désormais en
 * base, datées par pack (migration `20261116090000`), et ce module est leur
 * seul lecteur : la chaîne, le jugement et le sudoku les reçoivent de lui.
 *
 * Rien n'a de valeur par défaut (R4, corollaire) : une règle absente lève, et
 * la pièce garde ce que le chemin éprouvé sait faire — elle ne se lit pas
 * « tunisien » par repli.
 */
import type { MotDeDate } from "@malica/socle/date-en-lettres";
import type { FormatDuMatricule } from "@malica/socle/matricule";
import type {
  LexiqueDesLettres,
  NatureDuMot,
  UniteEnLettres,
} from "@malica/socle/montant-en-lettres";

import type { Requete } from "../../db.ts";

import type { ReglagesDuPdf } from "./pdf-pages.ts";
import type { PertesAdmises } from "./pdf-text.ts";

import type { ControleDeCle } from "@malica/socle/cle-de-controle";

import type { ConventionDeDate } from "./token-plan.ts";

export interface ReglesDeLecture {
  readonly dates: ConventionDeDate;
  /** La forme de lecture du matricule fiscal, et la règle de sa lettre de contrôle. */
  readonly matricule: FormatDuMatricule;
  /** Le code de son format (`ref.identifiant_formats.kind`), tel que les grilles le nomment. */
  readonly codeDuMatricule: string;
  readonly lettres: LexiqueDesLettres;
  /** Ce que la couche de texte d'un PDF peut avoir perdu et se croire encore (`laCoucheSeCroit`). */
  readonly couche: PertesAdmises;
  /** Le nombre de premières pages d'un PDF relues en image (`lecture.pages_max`). */
  readonly pagesMax: number;
  /** Les bornes de la lecture d'un PDF, et ce qui fait regarder une page (`pdf-pages.ts`). */
  readonly pdf: ReglagesDuPdf;
  /**
   * Les bornes, en pixels sur le grand côté, d'une image que le second lecteur lit (`lecture` :
   * `/lire`, `lecture.cote_de_lecture`) et relit (`relecture` : `/relire`,
   * `lecture.cote_de_relecture`). Une grille peut porter la sienne pour la lecture
   * (`ref.grilles.cote_de_lecture`, la carte fiscale).
   */
  readonly cotes: { readonly lecture: number; readonly relecture: number };
  /**
   * Les boîtes au plus que la relecture HD lit par pièce pour les cellules déduites et les
   * duels (`lecture.relecture_cases_max`).
   */
  readonly relectureCasesMax: number;
  /**
   * Les clés de contrôle des identifiants bancaires (`ref.identifiant_controles` hors lettre
   * pondérée : l'IBAN, la clé du RIB), par format. Absentes : aucune clé n'est jugée.
   */
  readonly clesDeControle?: readonly ControleDeCle[];
}

/** Les réglages de la couche de texte perdue en partie (`ref.socle_params`). */
const PART_PERDUE = "lecture.part_perdue_admise";
const HAUTEUR_PERDUE = "lecture.hauteur_perdue_admise";
/** Les premières pages d'un PDF relues en image (`ref.socle_params`). */
const PAGES_MAX = "lecture.pages_max";
/** Les réglages de la lecture d'un PDF (`ref.socle_params`). */
const PDF: Readonly<Record<keyof ReglagesDuPdf, string>> = {
  delaiMs: "lecture.pdf_delai_ms",
  delaiParPageMs: "lecture.pdf_delai_par_page_ms",
  memoireMo: "lecture.pdf_memoire_mo",
  motsMax: "lecture.pdf_mots_max",
  partImagePleine: "lecture.part_image_pleine_page",
  partImageCourte: "lecture.part_image_page_courte",
};
/** Les bornes de lecture et de relecture d'une image (`ref.socle_params`). */
const COTE_DE_LECTURE = "lecture.cote_de_lecture";
const COTE_DE_RELECTURE = "lecture.cote_de_relecture";
/** Les boîtes au plus relues par pièce pour les cellules déduites et les duels. */
const RELECTURE_CASES_MAX = "lecture.relecture_cases_max";

/** Le format d'identifiant dont la forme de lecture est celle du matricule fiscal. */
const MATRICULE = "matricule_fiscal";

const EN_VIGUEUR = `valid_from <= $2::date and (valid_to is null or valid_to >= $2::date)`;

/** Les règles de lecture du pack, au jour dit (`AAAA-MM-JJ`). */
export async function lireLesReglesDeLecture(
  db: Requete,
  packId: string,
  jour: string,
): Promise<ReglesDeLecture> {
  const [
    conventions,
    mois,
    formats,
    controles,
    mots,
    unites,
    motsDesDates,
    reglages,
    glyphes,
    cles,
  ] = await Promise.all([
    db.query<{
      ordre: ConventionDeDate["ordre"];
      siecle: number | null;
      lettres: boolean;
      suffixes: string[];
      ordres_en_lettres: ("jma" | "mja")[];
      jours_mois_sans_annee: boolean;
    }>(
      `select ordre, siecle_des_annees_courtes as siecle, annees_courtes_en_lettres as lettres,
              suffixes_ordinaux as suffixes, ordres_en_lettres, jours_mois_sans_annee
         from ref.conventions_de_date
        where pack_version_id = $1 and ${EN_VIGUEUR}
        order by valid_from desc limit 1`,
      [packId, jour],
    ),
    db.query<{ nom: string; mois: number }>(
      `select nom, mois from ref.mois_en_lettres
        where pack_version_id = $1 and ${EN_VIGUEUR} order by nom collate "C"`,
      [packId, jour],
    ),
    db.query<{
      noyau: number | null;
      groupes: string[] | null;
      separateur: string | null;
      etiquettes: string[] | null;
    }>(
      `select noyau_chiffres as noyau, groupes, separateur, etiquettes
         from ref.identifiant_formats
        where pack_version_id = $1 and kind = $3 and ${EN_VIGUEUR}
        order by valid_from desc limit 1`,
      [packId, jour, MATRICULE],
    ),
    db.query<{ poids: number[]; modulo: number; alphabet: string; effet: "avertit" | "bloque" }>(
      `select poids, modulo, alphabet, effet from ref.identifiant_controles
        where pack_version_id = $1 and kind = $3 and ${EN_VIGUEUR}
        order by valid_from desc limit 1`,
      [packId, jour, MATRICULE],
    ),
    db.query<{ mot: string; nature: NatureDuMot; valeur: string }>(
      `select mot, nature, valeur::text as valeur from ref.nombres_en_lettres
        where pack_version_id = $1 and ${EN_VIGUEUR} order by langue, mot collate "C"`,
      [packId, jour],
    ),
    db.query<UniteEnLettres>(
      `select mot, devise, unite from ref.devises_en_lettres
        where pack_version_id = $1 and ${EN_VIGUEUR} order by langue, mot collate "C"`,
      [packId, jour],
    ),
    db.query<{ mot: string; nature: MotDeDate["nature"]; valeur: number | null }>(
      `select mot, nature, valeur from ref.mots_des_dates
        where pack_version_id = $1 and ${EN_VIGUEUR} order by langue, nature, mot collate "C"`,
      [packId, jour],
    ),
    db.query<{ code: string; value_num: string | null }>(
      `select distinct on (code) code, value_num from ref.socle_params
        where pack_version_id = $1 and ${EN_VIGUEUR} and code = any($3::text[])
        order by code, valid_from desc`,
      [
        packId,
        jour,
        [
          PART_PERDUE,
          HAUTEUR_PERDUE,
          PAGES_MAX,
          ...Object.values(PDF),
          COTE_DE_LECTURE,
          COTE_DE_RELECTURE,
          RELECTURE_CASES_MAX,
        ],
      ],
    ),
    // Les glyphes qu'une OCR rend à la place d'un chiffre : une table pour le Socle, l'écran
    // et le sudoku (audit de la lecture du 11 décembre 2026).
    db.query<{ chiffre: string; glyphe: string }>(
      `select chiffre, glyphe from ref.glyphes_confondus
        where pack_version_id = $1 and ${EN_VIGUEUR} order by glyphe collate "C"`,
      [packId, jour],
    ),
    db.query<ControleDeCle>(
      `select distinct on (kind) kind, algorithme, modulo, effet from ref.identifiant_controles
        where pack_version_id = $1 and algorithme <> 'lettre_ponderee' and ${EN_VIGUEUR}
        order by kind, valid_from desc`,
      [packId, jour],
    ),
  ]);

  const convention = conventions.rows[0];
  if (!convention) throw new Error(`lecture : aucune convention de date au pack (${jour})`);
  const format = formats.rows[0];
  if (!format?.noyau || !format.groupes || !format.separateur || !format.etiquettes) {
    throw new Error(`lecture : aucune forme de lecture du matricule au pack (${jour})`);
  }
  const controle = controles.rows[0];
  if (glyphes.rows.length === 0)
    throw new Error(`lecture : aucun glyphe confondu au pack (${jour})`);
  const reglage = (code: string): number => {
    const v = reglages.rows.find((r) => r.code === code)?.value_num;
    if (v === null || v === undefined)
      throw new Error(`lecture : réglage absent du pack : ${code}`);
    return Number(v);
  };
  const lettres: LexiqueDesLettres = {
    mots: mots.rows.map((m) => ({ mot: m.mot, nature: m.nature, valeur: Number(m.valeur) })),
    unites: unites.rows,
  };

  return {
    dates: {
      ordre: convention.ordre,
      siecleDesAnneesCourtes: convention.siecle === null ? null : Number(convention.siecle),
      anneesCourtesEnLettres: convention.lettres,
      suffixesOrdinaux: convention.suffixes,
      ordresEnLettres: convention.ordres_en_lettres,
      joursMoisSansAnnee: convention.jours_mois_sans_annee,
      mois: Object.fromEntries(mois.rows.map((m) => [m.nom, Number(m.mois)])),
      lettres: {
        nombres: lettres,
        mots: motsDesDates.rows.map((m) => ({
          mot: m.mot,
          nature: m.nature,
          valeur: m.valeur === null ? null : Number(m.valeur),
        })),
      },
      glyphes: glyphes.rows.map((g) => g.glyphe),
    },
    matricule: {
      noyau: Number(format.noyau),
      groupes: format.groupes.map((g) => (g === "lettre" ? "lettre" : Number(g))),
      separateur: format.separateur,
      etiquettes: format.etiquettes,
      controle: controle
        ? {
            poids: controle.poids.map(Number),
            modulo: Number(controle.modulo),
            alphabet: controle.alphabet,
            effet: controle.effet,
          }
        : null,
      confusions: glyphes.rows.map((g) => ({ chiffre: g.chiffre, glyphe: g.glyphe })),
    },
    codeDuMatricule: MATRICULE,
    lettres,
    couche: { part: reglage(PART_PERDUE), hauteur: reglage(HAUTEUR_PERDUE) },
    pagesMax: reglage(PAGES_MAX),
    pdf: {
      delaiMs: reglage(PDF.delaiMs),
      delaiParPageMs: reglage(PDF.delaiParPageMs),
      memoireMo: reglage(PDF.memoireMo),
      motsMax: reglage(PDF.motsMax),
      partImagePleine: reglage(PDF.partImagePleine),
      partImageCourte: reglage(PDF.partImageCourte),
    },
    clesDeControle: cles.rows.map((c) => ({ ...c, modulo: Number(c.modulo) })),
    cotes: { lecture: reglage(COTE_DE_LECTURE), relecture: reglage(COTE_DE_RELECTURE) },
    relectureCasesMax: reglage(RELECTURE_CASES_MAX),
  };
}
