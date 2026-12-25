/**
 * Ce que dit l'écran d'un champ lu : PROUVÉ, ou À VÉRIFIER avec sa raison.
 *
 * ================================================================== POURQUOI
 *
 * Pilote, « Facture achat 2026/142 » : l'émetteur, la date et la TVA étaient marqués « à vérifier »
 * alors qu'ils étaient justes. La confiance de la DÉSIGNATION (le modèle qui dit quel jeton est
 * l'émetteur, la date, le TTC) est minimisée avec celle de chaque jeton (`confianceParChamp`) : à
 * 0,50, sous la réserve de 0,70, quinze champs sortaient sous la réserve, justes ou non, et l'écran
 * collait l'étiquette sur chaque ligne sans dire laquelle était réellement douteuse.
 *
 * Un champ n'est « à vérifier » que s'il y a une raison PROPRE à ce champ :
 *
 *   - ses montants ne ferment pas le total (`ne_ferme_pas`) ;
 *   - sa date est hors de la période de la pièce (`date_hors_periode`) ;
 *   - le jeton cité a été mal lu, sous la réserve du pack (`lecture_peu_sure`). Un jeton que
 *     l'OCR n'a pas su lire et qu'un modèle de vision a lu (`luParIa`) en est un : décision du
 *     dirigeant du 9 décembre 2026, l'écran dit « à vérifier », sans nommer l'IA.
 *
 * Sinon il est prouvé : par le calcul (HT + TVA + droits = TTC), par un recoupement (matricule,
 * période), ou par sa source (un jeton cité, bien lu). Une confiance qui n'est que GLOBALE ne
 * s'accroche à aucune ligne : elle se dit une fois (`globale`).
 *
 * LA CORRECTION AU CRAYON VALIDE (décision du dirigeant, 3 décembre 2026). Un champ que la
 * personne a donné elle-même (le nom de l'émetteur corrigé, une date saisie, un montant corrigé)
 * est prouvé PAR LA PERSONNE : la mauvaise lecture du jeton qu'il remplace ne le dit plus « à
 * vérifier ». Il est prouvé par la personne et non « par le calcul » : c'est elle qui l'a donné
 * (8 décembre 2026).
 *
 * LA PERSONNE L'EMPORTE, LA COMPTABILITÉ A LE MOT FINAL (décision du dirigeant, 25 décembre 2026).
 * Un contrôle que la personne a tranché en donnant une valeur (`controlesNonTranches`) reste au
 * jugement, pour la trace et pour l'écriture qu'il protège ; aucun écran ne le montre en échec.
 *
 * ================================================================ CE QUE C'EST
 *
 * Une règle PURE et déterministe (R1, R3) : elle reçoit des faits que le jugement a posés et le seuil
 * de réserve du pack (`lecture.confiance_reserve`, en base, R4) ; elle ne lit rien, ne calcule aucun
 * montant et n'efface aucune alerte. Le contrôle `confiance_lecture` garde son statut (réserve ou
 * anomalie) ; les alertes de `alerte-de-lecture.ts` (total en écart, non lu, avoir) sont intactes.
 */

/** Ce qui prouve un champ. */
export type PreuveDeLecture = "calcul" | "periode" | "matricule" | "source" | "personne";

/** Pourquoi un champ est à vérifier, en un mot que l'écran traduit (`pme.lecture.raison.<mot>`). */
export const RAISONS_DE_LECTURE = [
  "lecture_peu_sure",
  "ne_ferme_pas",
  "date_hors_periode",
] as const;
export type RaisonDeLecture = (typeof RAISONS_DE_LECTURE)[number];

/** Un mot reçu de la base est-il une raison que l'écran sait dire ? */
export const estUneRaisonDeLecture = (x: unknown): x is RaisonDeLecture =>
  (RAISONS_DE_LECTURE as readonly unknown[]).includes(x);

export type EtatDeChamp =
  { etat: "prouve"; preuve: PreuveDeLecture } | { etat: "a_verifier"; raison: RaisonDeLecture };

/** Les clés de citation que cette règle connaît : des noms de schéma, pas des valeurs réglementaires. */
const CHAMP_DATE = "document_date";
const CHAMP_EMETTEUR = "issuer";
const MONTANT = /^(totals\.|lines\[\d+\]\.|other_charges\[\d+\]\.)/;

/**
 * Ce qu'une personne donne et qui entre dans le calcul : les montants, et sur un article sa
 * quantité, son prix, son total et son taux. Sa désignation n'y entre pas.
 */
const ENTRE_DANS_LE_CALCUL = new RegExp(
  `${MONTANT.source}|^articles\\[\\d+\\]\\.(quantity|unit_price_ht|total_ht|tax_code)$`,
);

/** Le même motif, tel que PostgreSQL le lit aussi (`champ ~ motif`). */
export const MOTIF_DU_CALCUL = ENTRE_DANS_LE_CALCUL.source;

/** Les contrôles qu'une valeur donnée par une personne tranche, et le champ qui les tranche. */
const TRANCHE_PAR: Readonly<Record<string, (champ: string) => boolean>> = {
  coherence_arithmetique: (champ) => ENTRE_DANS_LE_CALCUL.test(champ),
  coherence_dates: (champ) => champ === CHAMP_DATE,
};

/**
 * Ce que le jugement met encore en défaut, une fois retiré ce qu'une personne a tranché en donnant
 * la valeur en cause. Vide : l'écran ne dit aucun échec, la valeur donnée est retenue et la
 * comptabilité décide de l'écriture. Le sens ou un doublon, que nulle valeur ne tranche, restent.
 */
export function controlesNonTranches(
  controlesEnDefaut: readonly string[],
  donnes: readonly string[],
): string[] {
  return controlesEnDefaut.filter((code) => {
    const regle = TRANCHE_PAR[code];
    return regle === undefined || !donnes.some(regle);
  });
}

/** Les états de normalisation où les montants lus ne ferment pas le total. */
const NE_FERMENT_PAS: ReadonlySet<string> = new Set(["incoherent", "ambigu", "illisible"]);

/** L'écart sous lequel deux confiances sont la même (les jetons se rangent en base à quatre décimales). */
const EPSILON = 1e-3;

export interface FaitsParChamp {
  /** La confiance de chaque champ lu : le minimum entre son jeton et la désignation. */
  confiance: Readonly<Record<string, number>>;
  /**
   * La confiance des seuls JETONS cités, sans la désignation. Absente (un jugement qui ne la porte
   * pas) : la confiance du champ est prise pour la sienne, ce qui est PRUDENT — le champ sous la
   * réserve reste « à vérifier », jamais l'inverse.
   */
  propres?: Readonly<Record<string, number>>;
  /** Le seuil de réserve du pack (`lecture.confiance_reserve`). */
  reserve: number;
  /** Les champs que l'arithmétique de la pièce a vérifiés (chemins de citation). */
  fermes: readonly string[];
  /** L'état de la normalisation des montants (`tranche`, `incoherent`…). */
  arithmetique: string;
  /** La date de la pièce rapportée à sa réception ; `null` : aucune date lue. */
  date: "dans_la_periode" | "hors_periode" | null;
  /** Le matricule de l'émetteur recoupe celui du dossier (le jugement du sens le dit). */
  emetteurRecoupe: boolean;
  /**
   * Les champs que la personne a donnés elle-même, au crayon (chemins de citation : `issuer`,
   * `document_date`, `totals.vat`…) : validés par elle (10 décembre 2026). Le calcul juge encore
   * la pièce, par ses contrôles.
   */
  donnes?: readonly string[];
  /**
   * Les champs qui citent un jeton lu par un modèle de vision (`PageToken.luPar`, drapeau
   * `LU_PAR_IA`). Le moteur n'avait pas su les lire ; le modèle les a lus dans une zone
   * découpée. Décision du dirigeant (9 décembre 2026) : prouvés seulement par le calcul, un
   * recoupement (le matricule du dossier, la période) ou la personne ; sinon « à vérifier ».
   */
  luParIa?: readonly string[];
}

export interface LectureParChamp {
  champs: Record<string, EtatDeChamp>;
  /**
   * La confiance de la désignation, quand c'est ELLE qui abaisse des champs sous la réserve : à
   * dire UNE fois en tête, sans étiquette par ligne. `null` : elle ne limite aucun champ sous la
   * réserve — ou on ne peut pas le savoir (`propres` absent).
   */
  globale: number | null;
}

export function etatsDeLecture(f: FaitsParChamp): LectureParChamp {
  const champs: Record<string, EtatDeChamp> = {};
  // Un champ donné sans jeton lu (un montant que la lecture n'avait pas trouvé) a son état aussi.
  const tous = new Set([...Object.keys(f.confiance), ...(f.donnes ?? [])]);
  for (const champ of tous) {
    const confiance = f.confiance[champ] ?? 0;
    const propre = f.propres?.[champ] ?? confiance;
    const bienLu = propre >= f.reserve;
    const donne = f.donnes?.includes(champ) ?? false;
    /*
     * Règle générale du dirigeant (10 décembre 2026) : dès que la personne a agi sur une case —
     * confirmée (« C'est juste ») ou corrigée —, elle n'est plus « à vérifier », elle est validée.
     * Le calcul garde le dernier mot sur la PIÈCE, pas sur la case : un total qui ne ferme pas
     * (`coherence_arithmetique`) ou une date hors de la période (`coherence_dates`) restent des
     * contrôles du jugement, qui bloquent l'écriture et se disent à part.
     */
    if (donne) {
      champs[champ] = { etat: "prouve", preuve: "personne" };
    } else if (f.fermes.includes(champ)) {
      champs[champ] = { etat: "prouve", preuve: "calcul" };
    } else if (champ === CHAMP_DATE && f.date === "hors_periode") {
      champs[champ] = { etat: "a_verifier", raison: "date_hors_periode" };
    } else if (champ === CHAMP_EMETTEUR && f.emetteurRecoupe) {
      champs[champ] = { etat: "prouve", preuve: "matricule" };
    } else if (MONTANT.test(champ) && NE_FERMENT_PAS.has(f.arithmetique)) {
      champs[champ] = { etat: "a_verifier", raison: "ne_ferme_pas" };
    } else if (f.luParIa?.includes(champ) ?? false) {
      // Lu par l'IA là où l'OCR n'a rien su lire : seule une preuve le dit sûr, sa source n'en
      // est pas une, et la période non plus : elle prouve le mois, pas le jour (9 décembre 2026).
      // L'écran dit « à vérifier », comme pour toute lecture peu sûre.
      champs[champ] = { etat: "a_verifier", raison: "lecture_peu_sure" };
    } else if (!bienLu) {
      champs[champ] = { etat: "a_verifier", raison: "lecture_peu_sure" };
    } else if (champ === CHAMP_DATE && f.date === "dans_la_periode") {
      champs[champ] = { etat: "prouve", preuve: "periode" };
    } else {
      champs[champ] = { etat: "prouve", preuve: "source" };
    }
  }
  return { champs, globale: laConfianceGlobale(f) };
}

/** Celle de la désignation, si elle abaisse un champ dont le jeton, lui, passe la réserve. */
function laConfianceGlobale(f: FaitsParChamp): number | null {
  if (!f.propres) return null;
  const limites = Object.entries(f.confiance).filter(
    ([champ, c]) => c < (f.propres?.[champ] ?? c) - EPSILON && c < f.reserve,
  );
  return limites.length > 0 ? Math.min(...limites.map(([, c]) => c)) : null;
}
