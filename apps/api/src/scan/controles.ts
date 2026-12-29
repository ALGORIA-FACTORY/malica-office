/**
 * 3B-4 et 3B-5 — Les contrôles d'une pièce, et le verdict qu'ils motivent.
 *
 * Fonctions pures : une pièce lue, un contexte (le tenant, le paramétrage
 * daté, les autres pièces du tenant) — des statuts motivés, puis un verdict.
 *
 * ============================================================== UN STATUT, PAS UN BOOLÉEN
 *
 * Chaque contrôle dit ce qu'il a vu (preuves), ce qu'il en conclut (statut) et
 * pourquoi (motif, en clair). Par gravité croissante :
 *
 *   conforme      rien à redire
 *   non_evaluable le contrôle ne peut pas conclure — il le dit, sans aggraver
 *   reserve       comptabilisable, mais quelqu'un doit le savoir
 *   rapprocher    ressemble à une autre pièce : à rapprocher avant toute écriture
 *   anomalie      quelque chose ne tient pas : à signaler au cabinet
 *   rejet         ce n'est pas une pièce à comptabiliser ici
 *
 * ============================================================== LE VERDICT
 *
 * Le verdict est le plus grave des statuts ; il porte TOUS les contrôles de ce
 * rang comme motifs. Un verdict sans motif est un bug : `rendreVerdict` lève.
 *
 * Aucune valeur fiscale ici : les mentions obligatoires, les types de documents
 * et les seuils de confiance arrivent par le contexte, lus dans le paramétrage.
 */

import { periodeDeTva } from "@malica/socle/exercice";
import {
  memeMatricule,
  normaliserMatricule,
  type FormatDuMatricule,
} from "@malica/socle/matricule";
import { enChiffresLatins } from "@malica/socle/chiffres";
import { texteSansUnicode } from "@malica/socle/texte-sans-unicode";

import { D } from "@malica/socle/domain/decimal";
import { etatsDeLecture } from "@malica/socle/lecture-par-champ";
import type { Dit, ParLangue, Phrase, ValeurDite } from "@malica/socle/phrase";

import type { ChangeDuJugement } from "./cours-de-change.ts";
import { enFrancais, phrase } from "./dire-le-jugement.ts";
import { lignesCitees } from "./le-haut-de-la-piece.ts";
import type { ResultatNormalisation } from "./normaliser-montants.ts";
import type { ReglageDesAvoirs, ReglageDImmobilisation } from "./reglages-comptables.ts";

type Statut =
  "conforme" | "non_applicable" | "non_evaluable" | "reserve" | "rapprocher" | "anomalie" | "rejet";

export interface ResultatControle {
  code:
    | "coherence_arithmetique"
    | "mentions_obligatoires"
    | "nature_piece"
    | "destinataire"
    | "doublon"
    | "coherence_dates"
    | "confiance_lecture"
    /** Le sens lu contredit ce que la pièce porte (5 octobre 2026). */
    | "sens_de_la_piece"
    /** Une pièce en devise : le cours qui la convertit, ou celui qui manque (31 octobre 2026). */
    | "cours_de_change"
    /** Un achat qui désigne un bien susceptible d'être immobilisé : le cabinet tranche (31 octobre 2026). */
    | "immobilisation_a_trancher"
    | "tva_exclue_a_trancher"
    /** Un bien reconnu sous le seuil du cabinet : à l'actif, amorti à 100 % (31 octobre 2026). */
    | "immobilisation_faible_valeur";
  statut: Statut;
  /** Le motif en français, composé des mêmes clés que `dites`. */
  motif: string;
  /** Le motif par ses clés : l'écran le dit dans la langue de la personne. */
  dites: readonly Dit[];
  preuves: Record<string, unknown>;
}

/** Un contrôle rendu, avant que son motif français soit composé (`controlerPiece`). */
type ControleRendu = Omit<ResultatControle, "motif">;

/** Ce qu'un verdict garde de chaque contrôle qui l'a décidé. */
export type MotifDuVerdict = Pick<ResultatControle, "code" | "statut" | "motif" | "dites">;

export interface PieceAControler {
  documentKind: string | null;
  /** Le haut de la page, où s'imprime le titre (« FACTURE PROFORMA »…), une ligne par ligne. */
  titre: string | null;
  /**
   * Tout le texte de la première page, où se cherchent les marques de nature à portée `page`
   * (`ref.titres_de_piece.portee`) : un avoir dont la marque n'est pas dans le haut (OCR-23).
   * Absent : seul le titre se lit.
   */
  textePage?: string | null;
  /**
   * Le type que la personne a déclaré ou confirmé (« avoir »…), quand elle l'a dit : un avoir
   * déclaré reste un avoir même si son titre ne se reconnaît pas (13 décembre 2026). Absent :
   * rien de dit.
   */
  typeDit?: string | null;
  emetteur: { nom: string | null; identifiantFiscal: string | null };
  destinataire: { nom: string | null; identifiantFiscal: string | null };
  numero: string | null;
  /** Date de la pièce, AAAA-MM-JJ, ou null si illisible. */
  date: string | null;
  montants: ResultatNormalisation;
  /**
   * La TVA imprimée sur chaque ligne par taux, telle que la pièce la porte
   * (texte cité, `null` pour une ligne dont la TVA ne se lit pas). Absente :
   * aucune ligne par taux lue. Une facture à plusieurs taux imprime souvent
   * une TVA par taux et aucun total : sa mention « Montant de la TVA » est
   * là (recette du 11 novembre 2026).
   */
  tvaImprimeeParTaux?: ReadonlyArray<string | null>;
  confianceParChamp: Record<string, number>;
  /**
   * La confiance des seuls JETONS cités de chaque champ, sans celle de la désignation que
   * `confianceParChamp` minimise avec : elle dit quel champ est réellement mal lu, et quel
   * champ n'est abaissé que par la confiance GLOBALE (`lecture-par-champ.ts`). Absente
   * (jugement d'avant) : la confiance du champ est prise pour la sienne, par prudence.
   */
  confianceDesJetons?: Record<string, number>;
  /**
   * Les champs que la personne a donnés elle-même au crayon (`issuer`, `document_date`) : ils
   * remplacent la lecture, et la confiance du jeton qu'ils remplacent ne les juge plus (décision
   * du 3 décembre 2026, `lecture-par-champ.ts`). Absent : aucun.
   */
  donnesParLaPersonne?: readonly string[];
  /** Les champs qui citent un jeton lu par un modèle de vision (`analyse.ts`, `champsLusParIa`). */
  luParIa?: readonly string[];
  /**
   * Les pages de la pièce que la lecture n'a pas lues. Au-dessus de zéro, ni le calcul ni un
   * recoupement ne prouve : une page manquante peut porter une autre ligne, ou le vrai total. Seul
   * ce que la personne a donné reste prouvé. Absent : aucune.
   */
  pagesNonLues?: number;
  /** Ce que le moteur a vu contredire les montants retenus (`reservesDesConstats`), en phrases. */
  constatsDuMoteur?: readonly Phrase[];
  reception: { doublonDe: string | null; recueLe: string };
  /**
   * La personne a confirmé le sens de la pièce (achat ou vente), le même que
   * celui de la lecture. Facultatif : absent vaut « non confirmé ».
   */
  sensConfirme?: boolean;
  /** Les articles lus : la désignation telle qu'imprimée, et ses montants. Absents : aucun. */
  articles?: readonly ArticleAControler[];
  /**
   * La pièce est lue par la grille d'un autre type que la facture, et la lecture de facture n'y a
   * rien lu : les contrôles propres à une facture n'ont pas de sens pour elle. Absent : jugée
   * comme une facture.
   */
  horsFacture?: GrilleDeLaPiece;
}

/** La grille sous laquelle la pièce a été lue : son nom, et le type de pièce qu'elle désigne. */
export interface GrilleDeLaPiece {
  nom: string;
  type: string | null;
  /** Le nom de son type, dans les trois langues ; absent, le nom de la grille se dit tel quel. */
  libelle?: ParLangue | null;
}

/** Un article lu : sa désignation et ses montants, en écriture décimale, ou nuls. */
export interface ArticleAControler {
  designation: string;
  quantite: string | null;
  prixUnitaireHt: string | null;
  totalHt: string | null;
  prixUnitaireTtc: string | null;
  /** Le taux de TVA de l'article (ratio du référentiel, « 0.19 »), quand son code est connu. */
  tauxDeTva: string | null;
}

export interface ContexteControle {
  tenant: { nom: string; identifiantFiscal: string | null };
  typesDocument: Array<{ code: string; porteEcriture: boolean; libelle?: ParLangue | null }>;
  /**
   * Ce que le titre imprimé dit de la nature de la pièce (`ref.titres_de_piece`),
   * dans l'ordre du référentiel : le motif du titre (expression régulière, lue
   * sans casse), le type de `ref.document_types` s'il existe, le statut et le
   * refus — où « {titre} » est le titre lu.
   */
  titres: Array<{
    motif: string;
    documentType: string | null;
    statut: "rejet" | "anomalie";
    refus: ParLangue;
    /** Où le motif se cherche : la bande du haut, ou toute la première page. */
    portee: "titre" | "page";
  }>;
  /**
   * Les mots qui désignent un bien SUSCEPTIBLE d'être immobilisé
   * (`ref.biens_immobilisables`, datés) : le motif (expression régulière, lue
   * sans casse et en Unicode) et la famille de biens qu'il reconnaît. Les biens d'un même
   * `ensemble` vendus avec son élément principal n'en font qu'un ; un accessoire seul n'est pas un
   * bien. `usage` : ce que le nom d'un véhicule dit déjà (`ref.usages_du_vehicule`).
   */
  biensImmobilisables: Array<{
    motif: string;
    famille: string;
    ensemble: string | null;
    role: "principal" | "element" | "accessoire" | null;
    usage: string | null;
  }>;
  /**
   * Les mots d'un service (`ref.charge_famille_rules.service`), lus depuis un début de mot :
   * « Réparation de fauteuil » n'achète pas un fauteuil. Un accessoire (livraison, montage) entre
   * dans le coût du bien de la même facture.
   */
  motsDeService: Array<{ motif: string; service: "prestation" | "accessoire" }>;
  /** Les mots d'un achat dont la TVA peut être exclue (`ref.exclusions_de_deduction`). */
  exclusionsDeDeduction: Array<{ motif: string; famille: string; base_legale: string }>;
  /**
   * Le seuil et le traitement d'un bien de faible valeur que le cabinet a
   * arrêtés (`app.reglage_comptable`) ; nul quand le pack n'en porte aucun.
   */
  immobilisation: ReglageDImmobilisation | null;
  /**
   * Le traitement d'un avoir que le cabinet a arrêté (`avoirs.traitement`) ;
   * nul quand le pack n'en porte aucun — l'avoir se refuse.
   */
  avoirs: ReglageDesAvoirs | null;
  mentionsObligatoires: Array<{ code: string; libelle: ParLangue }>;
  seuilConfianceReserve: number;
  seuilConfianceBloquant: number;
  /**
   * Au-dela de combien de jours l ecart entre la date de la piece et celle de
   * sa reception est signale. Lu au pack (R4) : soixante jours en Tunisie,
   * c est-a-dire le delai au-dela duquel une facture echappe a la declaration
   * du mois de sa date.
   */
  ecartDateJours: number;
  /**
   * Au-delà de combien de jours cet écart n'est plus un rattrapage : la date est
   * demandée, rien ne se propose (`piece.ecart_date_max_jours`, au pack, R4).
   */
  ecartDateMaxJours: number;
  /**
   * La pièce arrivée avant celle-ci qu'elle répète, selon sa clé
   * (`cleDeDoublon`) et la règle de la base (`app.doublon_probable_de`), ou
   * null.
   */
  doublonProbable: string | null;
  /** La devise des livres du dossier. */
  deviseDuDossier: string;
  /** La forme de lecture du matricule fiscal du pack (`lireLesReglesDeLecture`). */
  formatDuMatricule: FormatDuMatricule;
  /**
   * Ce que le référentiel et les cours disent du change (`lireLeChange`) ;
   * nul quand le jugement ne les a pas lus — une pièce en devise est alors
   * « non évaluable » sur ce point, jamais convertie.
   */
  change: ChangeDuJugement | null;
}

export type Verdict =
  | "à comptabiliser"
  | "à comptabiliser avec réserve"
  | "à rapprocher"
  | "à rejeter"
  | "anomalie à signaler";

const GRAVITE: Record<Statut, number> = {
  conforme: 0,
  non_applicable: 0,
  non_evaluable: 0,
  reserve: 1,
  rapprocher: 2,
  anomalie: 3,
  rejet: 4,
};

const VERDICT_DU_RANG: Record<number, Verdict> = {
  0: "à comptabiliser",
  1: "à comptabiliser avec réserve",
  2: "à rapprocher",
  3: "anomalie à signaler",
  4: "à rejeter",
};

/**
 * L'identité fiscale tunisienne tient dans ses sept chiffres et sa lettre de
 * CONTRÔLE ; le reste — code de TVA, catégorie, établissement — varie d'une
 * écriture à l'autre.
 *
 * ============================= LE BUG QUI VIVAIT ICI, ET QUI REJETAIT DES PIÈCES
 *
 * Ce fichier portait sa propre version :
 *
 *     const nu = mf.toUpperCase().replace(/[^0-9A-Z]/g, "");
 *     const m = /^(\d{7})([A-Z])/.exec(nu);
 *
 * Elle COMPACTE tout, puis prend la première lettre venue pour la lettre de
 * contrôle. Sur « 1856324/A/M/000 » — un matricule qui n'en porte PAS — elle
 * rend « 1856324A » : elle fabrique une identité à partir du code de TVA.
 *
 * Deux conséquences, et les deux sont des verdicts liants :
 *
 *   — « 1856324/A/M/000 » et « 1856324A/B/M/000 » reçoivent la même clé, donc
 *     deux entreprises différentes sont jugées identiques ;
 *   — « 1856324/A/M/000 » et « 1856324/B/M/000 » en reçoivent deux
 *     différentes, alors qu'on ne sait rien de leur lettre de contrôle.
 *
 * C'est EXACTEMENT le défaut que le normaliseur du Socle a été écrit pour
 * tuer le 5 octobre, et dont il documente la coïncidence silencieuse. Le
 * Socle a donc été corrigé, et la copie fautive est restée ici — dans le
 * contrôle qui REJETTE les pièces.
 *
 * Le normaliseur du Socle travaille sur la forme ÉCRITE, séparateurs
 * compris, et sait dire qu'un matricule est « partiel » plutôt que d'en
 * inventer la clé. Sa fonction de comparaison n'avait, jusqu'ici, aucun
 * appelant de production.
 */

// Les chiffres arabes orientaux d'abord ramenés aux latins (`enChiffresLatins`) :
// ils tombaient avec la ponctuation, et « ٢٠٢٦/٥٠٣٦ » n'avait pas de clé.
const normNumero = (n: string | null) =>
  n
    ? enChiffresLatins(n)
        .toUpperCase()
        .replace(/[^0-9A-Z]/g, "")
    : null;

/** Le numéro d'une pièce, tel que la clé de doublon le compare ; nul s'il ne reste rien. */
export const numeroDeDoublon = (n: string | null): string | null => normNumero(n) || null;

/** Un nom d'émetteur comparable : sans accents, sans ponctuation, en capitales. */
const normNom = (n: string | null) =>
  n
    ? n
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .toUpperCase()
        .replace(/[^\p{L}\p{N}]/gu, "") || null
    : null;

/** Un montant lu comparable : la valeur, pas l'écriture (« 8772.7280 » = « 8772.728 »). */
const normMontant = (m: string | null) => {
  // Une écriture décimale canonique, sans passer par un flottant : zéros de
  // tête et de fin retirés, « -0 » ramené à « 0 ».
  const lu = m === null ? null : /^(-?)0*(\d*?)(?:\.(\d*?)0*)?$/.exec(m.trim());
  if (!lu || !/\d/.test(m!)) return null;
  const entier = lu[2] || "0";
  const decimales = lu[3] ? `.${lu[3]}` : "";
  const absolu = `${entier}${decimales}`;
  return absolu === "0" ? "0" : `${lu[1]}${absolu}`;
};

/**
 * La clé de doublon d'une pièce, normalisée ICI et rangée avec son jugement
 * (`capture.analyses.doublon_*`). La règle qui compare deux clés vit en base,
 * une fois (`app.doublon_probable_de`) : la file du cabinet l'applique au
 * moment où elle est lue, et l'ordre des lectures n'y fait rien.
 *
 * Deux façons d'être la même pièce, au même numéro :
 *   — même émetteur au matricule (sept chiffres) ;
 *   — quand l'une des deux n'a pas de matricule, même nom, même date et même
 *     total.
 *
 * La seconde est née sur staging le 30 octobre 2026 : MEUBLES EL AMEN du 20
 * janvier, 8 772,728, deux fois ; INFOTECH, 13 690,165, deux fois. Aucune des
 * deux n'imprimait de matricule lisible. Sans numéro lu, la clé est vide et
 * rien n'est signalé : deux achats du même jour, au même prix, chez le même
 * fournisseur, sont deux factures plausibles.
 */
export function cleDeDoublon(
  piece: {
    emetteurIdentifiantFiscal: string | null;
    emetteurNom: string | null;
    numero: string | null;
    /** AAAA-MM-JJ, ou null. */
    date: string | null;
    /** Le total TTC lu, chaîne décimale, ou null. */
    ttc: string | null;
  },
  format: FormatDuMatricule,
): { numero: string | null; mf: string | null; lu: string | null } {
  const numero = numeroDeDoublon(piece.numero);
  if (!numero) return { numero: null, mf: null, lu: null };
  const nom = normNom(piece.emetteurNom);
  const ttc = normMontant(piece.ttc);
  return {
    numero,
    mf: normaliserMatricule(piece.emetteurIdentifiantFiscal, format).chiffres || null,
    lu: nom && piece.date && ttc ? `${nom}|${piece.date}|${ttc}` : null,
  };
}

/** Le refus d'un titre reconnu, dans chaque langue, où « {titre} » est le titre lu. */
const refusDuTitre = (refus: ParLangue, titre: string): ParLangue => ({
  fr: refus.fr.replaceAll("{titre}", () => titre),
  en: refus.en.replaceAll("{titre}", () => titre),
  ar: refus.ar.replaceAll("{titre}", () => titre),
});

/** Le type d'un avoir dans `ref.document_types` : celui que ses titres désignent. */
const TYPE_AVOIR = "avoir";

/** Un libellé du référentiel dans ses trois langues ; à défaut, le nom que l'on a. */
const libelleOu = (l: ParLangue | null | undefined, nom: string): ValeurDite =>
  l ? { libelles: [l] } : nom;

const nomDeLaGrille = (g: GrilleDeLaPiece): ValeurDite => libelleOu(g.libelle, g.nom);

/** Un contrôle de facture sur une pièce qui n'en est pas une : sans objet, et on le dit. */
const sansObjet = (
  code: "coherence_arithmetique" | "mentions_obligatoires",
  g: GrilleDeLaPiece,
): ControleRendu => ({
  code,
  statut: "non_applicable",
  dites: [phrase("jugement.c.sans_objet", { grille: nomDeLaGrille(g) })],
  preuves: { grille: g },
});

function arithmetique(p: PieceAControler): ControleRendu {
  // Un avoir a des montants à saisir : sa grille les lit, la lecture de facture non.
  if (p.horsFacture?.type === TYPE_AVOIR)
    return {
      code: "coherence_arithmetique",
      statut: "anomalie",
      dites: [phrase("jugement.c.avoir_non_ventile")],
      preuves: { grille: p.horsFacture },
    };
  if (p.horsFacture) return sansObjet("coherence_arithmetique", p.horsFacture);
  const m = p.montants;
  const preuves = { etat: m.etat, conventions: m.conventions, confiance: m.confiance };
  const raison: ValeurDite = m.dites ?? m.raison;
  switch (m.etat) {
    case "tranche": {
      /*
       * Chaque raison de réserve se DIT, et toutes se disent : une pièce
       * décidée par la convention qui laisse aussi le FODEC hors de la base
       * de la TVA porte les deux (31 octobre 2026 — la première taisait la
       * seconde).
       */
      const reserves: Array<{ dit: Phrase; preuves?: Record<string, unknown> }> = [];
      /*
       * Une valeur que la pièce n'a pas laissé lire, et que son arithmétique
       * prouve (30 octobre 2026). On comptabilise, et l'on dit laquelle, par
       * quelle formule : le cabinet voit pourquoi. Jamais en silence.
       */
      if (m.deduits.length > 0)
        reserves.push({
          dit: phrase("jugement.c.deduit", {
            valeurs: m.deduits.map((d) =>
              phrase("jugement.f.valeur", {
                champ: { champs: [d.champ] },
                valeur: d.valeur,
                formule: d.formuleDite ? [d.formuleDite] : d.formule,
              }),
            ),
          }),
          preuves: { deduits: m.deduits },
        });
      /*
       * Le total imprimé n'a pas pu être lu, et la facture tient quand même —
       * sa TVA la vérifie. On comptabilise, et on le DIT.
       *
       * « Conforme » serait un repli implicite : la pièce passerait, et
       * personne ne saurait qu'un montant imprimé a été laissé de côté. Une
       * réserve comptabilise et signale à la fois.
       */
      /*
       * Un total cité en LETTRES (aucun chiffre) : la lecture l'a recomposé parce
       * que la phrase vaut HT + TVA + droits (2 novembre 2026, `read-piece.ts`).
       * Le chiffre relevé, lui, ne fermait pas : on le dit autrement.
       */
      if (m.totalNonLu && !/\p{Nd}/u.test(m.totalNonLu))
        reserves.push({
          dit: phrase("jugement.c.total_en_lettres", { total: m.totalNonLu, raison }),
        });
      else if (m.totalNonLu)
        reserves.push({
          dit: phrase("jugement.c.total_non_lu", { total: m.totalNonLu, raison }),
        });
      /*
       * La base de la ligne ne se lisait pas ; celle du pied de facture, que
       * la facture entière vérifie, a été retenue (29 octobre 2026). Même
       * raisonnement : on comptabilise, et on le dit.
       */
      if (m.ligneNonLue)
        reserves.push({
          dit: phrase("jugement.c.base_du_pied", { ligne: m.ligneNonLue }),
          preuves: { ligneNonLue: m.ligneNonLue },
        });
      /*
       * Un droit que le référentiel dit taxable (le FODEC) et que la TVA
       * imprimée laisse hors de sa base (31 octobre 2026). La pièce tient
       * ainsi, et l'écriture suit ce qu'elle imprime ; mais la règle dit le
       * contraire : le cabinet le voit.
       */
      if (m.droitsHorsAssiette)
        reserves.push({
          dit: phrase("jugement.c.droits_hors_assiette", {
            droits: { champs: m.droitsHorsAssiette },
            raison,
          }),
          preuves: { droitsHorsAssiette: m.droitsHorsAssiette },
        });
      /*
       * La valeur n'est décidée que par le séparateur décimal de la devise :
       * lus autrement, les montants tiennent aussi (revue de la PR 144). On
       * comptabilise la lecture de la convention, et on le dit.
       */
      if (m.parConvention)
        reserves.push({
          dit: phrase("jugement.c.par_convention", { raison }),
          preuves: { parConvention: true },
        });
      if (reserves.length > 0)
        return {
          code: "coherence_arithmetique",
          statut: "reserve",
          dites: reserves.map((r) => r.dit),
          preuves: Object.assign({ ...preuves }, ...reserves.map((r) => r.preuves ?? {})),
        };
      return {
        code: "coherence_arithmetique",
        statut: "conforme",
        dites: [phrase("jugement.c.montants_ok", { raison })],
        preuves,
      };
    }
    case "non_verifie":
      return {
        code: "coherence_arithmetique",
        statut: "reserve",
        dites: [phrase("jugement.c.non_verifiables", { raison })],
        preuves,
      };
    case "incoherent":
      return {
        code: "coherence_arithmetique",
        statut: "anomalie",
        dites: [phrase("jugement.c.incoherent", { raison })],
        preuves,
      };
    /*
     * Des montants imprimés en négatif : un avoir, et non une facture qui ne
     * tient pas (revue de la PR 144). Ses écritures ne sont pas conçues : rien
     * ne se propose, et le cabinet le saisit.
     */
    case "avoir":
      return {
        code: "coherence_arithmetique",
        statut: "anomalie",
        dites: [phrase("jugement.c.avoir_negatif")],
        preuves,
      };
    default:
      return {
        code: "coherence_arithmetique",
        statut: "anomalie",
        // Court, et dit le geste : l'écran l'affiche sous « le Socle ne
        // propose aucune écriture » (29 octobre 2026).
        dites: [phrase("jugement.c.a_saisir", { raison })],
        preuves,
      };
  }
}

/**
 * Le calcul tient, mais la pièce imprime autre chose : une réserve, jamais un blocage. Une pièce qui
 * n'est pas une facture n'a pas ce contrôle : elle n'en porte pas les constats non plus.
 */
function avecLesConstats(r: ControleRendu, constats: readonly Phrase[]): ControleRendu {
  if (constats.length === 0 || r.statut === "non_applicable") return r;
  return {
    ...r,
    statut: r.statut === "conforme" ? "reserve" : r.statut,
    dites: [...constats, ...(r.statut === "conforme" ? [] : r.dites)],
    preuves: { ...r.preuves, constats: constats.map((c) => enFrancais([c])) },
  };
}

function mentions(p: PieceAControler, ctx: ContexteControle): ControleRendu {
  if (p.horsFacture) return sansObjet("mentions_obligatoires", p.horsFacture);
  // Ce que la lecture sait observer ; les autres mentions ne comptent pas contre la pièce.
  const presente: Record<string, () => boolean> = {
    IDENT_FISCAL_EMETTEUR: () => Boolean(p.emetteur.identifiantFiscal),
    IDENT_FISCAL_CLIENT: () => Boolean(p.destinataire.identifiantFiscal),
    DATE_FACTURE: () => Boolean(p.date),
    NUMERO_SEQUENTIEL: () => Boolean(p.numero),
    /*
     * Sur `imprime`, jamais sur `montants`.
     *
     * Ce contrôle répond à « la pièce porte-t-elle cette mention ? ». La
     * sortie de la normalisation répond à « quelle valeur retient-on ? », et
     * elle est légitimement vide quand la facture ne tient pas. Les confondre
     * faisait dire au produit qu'un total imprimé en gras était « absent ou
     * illisible » — un message vérifiable, et faux (5 octobre 2026).
     */
    BASE_HT: () => p.montants.imprime.bases.some((ht) => ht !== null),
    // Un total de TVA imprimé, ou une TVA imprimée pour CHAQUE taux : lue
    // sur la pièce, jamais la somme que le Socle en déduit.
    MONTANT_TVA: () =>
      p.montants.imprime.tva !== null ||
      (p.tvaImprimeeParTaux !== undefined &&
        p.tvaImprimeeParTaux.length > 0 &&
        p.tvaImprimeeParTaux.every((tva) => tva !== null && tva.trim() !== "")),
    TOTAL_TTC: () => p.montants.imprime.ttc !== null,
  };
  const manquantes: string[] = [];
  const nonObservables: string[] = [];
  for (const m of ctx.mentionsObligatoires) {
    const test = presente[m.code];
    if (!test) nonObservables.push(m.code);
    else if (!test()) manquantes.push(m.code);
  }
  const libelles = ctx.mentionsObligatoires
    .filter((m) => manquantes.includes(m.code))
    .map((m) => m.libelle);
  return manquantes.length === 0
    ? {
        code: "mentions_obligatoires",
        statut: "conforme",
        dites: [
          phrase("jugement.c.mentions_ok", {
            n: ctx.mentionsObligatoires.length - nonObservables.length,
          }),
        ],
        preuves: { manquantes, non_observables: nonObservables },
      }
    : {
        code: "mentions_obligatoires",
        statut: "reserve",
        dites: [phrase("jugement.c.mentions_absentes", { mentions: { libelles } })],
        preuves: { manquantes, non_observables: nonObservables },
      };
}

/*
 * ============================================================ LE TITRE DIT LA NATURE
 *
 * Les titres vivaient ici, écrits en TypeScript, et l'AVOIR n'y était pas :
 * une pièce titrée « AVOIR », aux montants positifs, se proposait en achat
 * (revue de la PR 144). Ils vivent désormais au référentiel
 * (`ref.titres_de_piece`) : un avoir se dit, et le cabinet le saisit — ses
 * écritures ne sont pas encore conçues, et jamais un achat ne se propose.
 */
function nature(p: PieceAControler, ctx: ContexteControle): ControleRendu {
  const titre = p.titre;
  /*
   * Le motif se cherche dans le titre (bande du haut) ou, pour une marque sans équivoque, sur
   * toute la première page : un avoir dont la marque est imprimée plus bas ne se lit pas en
   * achat (OCR-23, 1er décembre 2026). `cite` est le texte qui l'a fait reconnaître — la ligne
   * imprimée qui le porte, jamais tout le haut de la page, ou la marque trouvée —, celui que le
   * refus nomme.
   */
  const trouve = ctx.titres
    .map((t) => {
      const texte = t.portee === "page" ? (p.textePage ?? titre) : titre;
      const m = texte ? new RegExp(t.motif, "iu").exec(texte) : null;
      if (!texte || !m) return null;
      return {
        t,
        cite: t.portee === "page" ? m[0] : lignesCitees(texte, m.index, m[0].length),
      };
    })
    .find((x) => x !== null);
  /*
   * L'AVOIR DÉCLARÉ (règle du dirigeant, 13 décembre 2026) : la personne dit « avoir » et aucun
   * titre ne se reconnaît. On garde ce qu'elle a dit, avec un avertissement, plutôt que d'écrire
   * une facture au signe faux. La marque d'avoir du référentiel porte alors le traitement.
   */
  const declare =
    !trouve && p.typeDit === TYPE_AVOIR
      ? ctx.titres.find((t) => t.documentType === TYPE_AVOIR)
      : undefined;
  const reconnu = trouve?.t ?? declare;
  const cite = trouve?.cite ?? titre;
  const avoirDeclare = declare ? { avoirDeclare: true } : {};
  /*
   * ============================================ L'AVOIR LIÉ À SA FACTURE (1er novembre 2026)
   *
   * Le réglage de la comptabilité (`avoirs.traitement`, défaut du CEO : `lie_facture`)
   * : un avoir titré se comptabilise, en réserve, par la contre-passation de
   * sa facture d'origine (`proposition.ts`) ; sans elle, rien ne se propose.
   * Refusé par le réglage, il reste à saisir. Dans les deux cas le jugement
   * garde ce qu'il a lu du réglage : changé, il se périme et se rejuge.
   */
  const avoir = reconnu?.documentType === TYPE_AVOIR ? ctx.avoirs : null;
  const lu = avoir ? { reglages: avoir.lu } : {};
  if ((cite || declare) && reconnu && avoir?.traitement === "lie_facture" && p.documentKind)
    return {
      code: "nature_piece",
      statut: "reserve",
      dites: [
        declare
          ? phrase("jugement.c.avoir_declare_lie")
          : phrase("jugement.c.avoir_lie", { titre: cite ?? "" }),
      ],
      preuves: {
        titre: cite,
        documentKind: p.documentKind,
        documentType: reconnu.documentType,
        avoir: true,
        ...avoirDeclare,
        ...lu,
      },
    };
  // Un avoir déclaré dont ni la personne ni la lecture ne disent le côté : la question se pose.
  if (declare && avoir?.traitement === "lie_facture")
    return {
      code: "nature_piece",
      statut: "reserve",
      dites: [phrase("jugement.c.avoir_cote")],
      preuves: {
        titre: cite,
        documentKind: null,
        documentType: TYPE_AVOIR,
        avoir: true,
        ...avoirDeclare,
        ...lu,
      },
    };
  if ((cite || declare) && reconnu)
    return {
      code: "nature_piece",
      statut: reconnu.statut,
      dites: [
        trouve ? refusDuTitre(reconnu.refus, trouve.cite) : phrase("jugement.c.avoir_declare"),
      ],
      preuves: {
        titre: cite,
        documentKind: p.documentKind,
        documentType: reconnu.documentType,
        ...avoirDeclare,
        ...lu,
        // Un avoir reconnu hors du titre se dit : l'alerte de lecture le montre (OCR-23).
        ...(reconnu.documentType === TYPE_AVOIR && reconnu.portee === "page"
          ? { avoirHorsDuTitre: true }
          : {}),
      },
    };
  if (p.horsFacture && p.horsFacture.type !== TYPE_AVOIR)
    return {
      code: "nature_piece",
      statut: "anomalie",
      dites: [phrase("jugement.c.hors_facture", { grille: nomDeLaGrille(p.horsFacture) })],
      preuves: { titre, documentKind: p.documentKind, grille: p.horsFacture },
    };
  /*
   * ======================================= CE QU'ON N'A PAS LU NE DIT PAS « FACTURE »
   *
   * Jeu synthétique, 31 octobre 2026 (cas 047) : un avoir arabe recevait une
   * écriture d'ACHAT. Son titre « إشعار دائن » est au référentiel ; mais la
   * couche de texte l'avait perdu (glyphes sans correspondance Unicode), aucun
   * titre ne s'y reconnaissait, et ce contrôle concluait « facture » — par
   * défaut, en silence. Ne reconnaître aucun titre n'est une preuve que si le
   * titre a été LU. Un haut de page perdu bloque : facture ou avoir, la pièce
   * ne le dit pas, le cabinet tranche. Un haut de page absent se propose, mais
   * en réserve : on le dit.
   */
  if (titre && texteSansUnicode(titre))
    return {
      code: "nature_piece",
      statut: "anomalie",
      dites: [phrase("jugement.c.haut_illisible")],
      preuves: { titre, documentKind: p.documentKind },
    };
  if (!p.documentKind)
    return {
      code: "nature_piece",
      statut: "reserve",
      dites: [phrase("jugement.c.nature_inconnue")],
      preuves: { titre: p.titre },
    };
  const type = ctx.typesDocument.find((t) => t.code === p.documentKind);
  const nomDuType = libelleOu(type?.libelle, p.documentKind);
  if (!type || !type.porteEcriture)
    return {
      code: "nature_piece",
      statut: "rejet",
      dites: [phrase("jugement.c.sans_ecriture", { type: nomDuType })],
      preuves: { documentKind: p.documentKind },
    };
  if (!titre)
    return {
      code: "nature_piece",
      statut: "reserve",
      dites: [phrase("jugement.c.sans_titre", { type: nomDuType })],
      preuves: { documentKind: p.documentKind, titre: null },
    };
  return {
    code: "nature_piece",
    statut: "conforme",
    dites: [phrase("jugement.c.nature_ok", { type: nomDuType })],
    preuves: { documentKind: p.documentKind, titre: p.titre },
  };
}

function destinataire(p: PieceAControler, ctx: ContexteControle): ControleRendu {
  const tenant = ctx.tenant.identifiantFiscal;
  if (!normaliserMatricule(tenant, ctx.formatDuMatricule).cle)
    return {
      code: "destinataire",
      statut: "non_evaluable",
      dites: [phrase("jugement.c.dossier_sans_mf")],
      preuves: {},
    };
  /*
   * SANS SENS, PAS DE VERDICT.
   *
   * Ce contrôle regardait l'émetteur pour une vente et le destinataire pour
   * tout le reste — donc il traitait un sens INCONNU comme un achat, en
   * silence. Le 6 octobre, une facture d'achat de SUARL CASA-ELECT a été lue
   * « vente » par le modèle : le contrôle a vérifié que l'émetteur était
   * ALGORIA, a trouvé CASA-ELECT, et a REJETÉ une facture parfaitement normale.
   *
   * Le sens se déduit désormais des matricules (`lireLeSens`), et quand il
   * reste à confirmer, ce contrôle ne se prononce pas. Vérifier la mauvaise
   * partie est pire que ne rien vérifier : cela produit un rejet motivé, donc
   * crédible, et faux.
   */
  if (p.documentKind !== "facture_achat" && p.documentKind !== "facture_vente")
    return {
      code: "destinataire",
      statut: "non_evaluable",
      dites: [phrase("jugement.c.sens_non_confirme")],
      preuves: { documentKind: p.documentKind },
    };

  // Un achat est adressé au tenant ; une vente est émise par lui.
  const vente = p.documentKind === "facture_vente";
  const partie = vente ? p.emetteur : p.destinataire;
  const role = vente ? "l'émetteur" : "le destinataire";
  const lu = partie.identifiantFiscal;
  if (!normaliserMatricule(lu, ctx.formatDuMatricule).cle)
    return {
      code: "destinataire",
      statut: "reserve",
      dites: [
        phrase(vente ? "jugement.c.emetteur_sans_mf" : "jugement.c.destinataire_sans_mf", {
          dossier: ctx.tenant.nom,
        }),
      ],
      preuves: { role },
    };
  /*
   * Une lettre CALCULÉE (matricule imprimé sans sa lettre, décision du 5 novembre
   * 2026) qui diffère de celle du dossier, sur les mêmes chiffres, ne prouve pas
   * une autre entreprise : la règle n'est pas publiée par la DGI et quelques
   * matricules réels y échappent. On ne rejette pas sur ce qu'on n'a pas lu.
   */
  const luN = normaliserMatricule(lu, ctx.formatDuMatricule);
  const tenantN = normaliserMatricule(tenant, ctx.formatDuMatricule);
  if (
    (luN.forme === "partielle" || tenantN.forme === "partielle") &&
    luN.chiffres === tenantN.chiffres &&
    luN.cle !== tenantN.cle
  )
    return {
      code: "destinataire",
      statut: "reserve",
      dites: [
        phrase(vente ? "jugement.c.emetteur_lettre" : "jugement.c.destinataire_lettre", {
          dossier: ctx.tenant.nom,
        }),
      ],
      preuves: { role, lu: partie.identifiantFiscal, attendu: ctx.tenant.identifiantFiscal },
    };
  if (!memeMatricule(lu, tenant, ctx.formatDuMatricule))
    return {
      code: "destinataire",
      statut: "rejet",
      dites: [
        phrase("jugement.c.autre_partie", {
          partie: `${partie.identifiantFiscal}${partie.nom ? ` (${partie.nom})` : ""}`,
          dossier: ctx.tenant.nom,
          matricule: ctx.tenant.identifiantFiscal ?? "",
        }),
      ],
      preuves: { role, lu: partie.identifiantFiscal, attendu: ctx.tenant.identifiantFiscal },
    };
  return {
    code: "destinataire",
    statut: "conforme",
    dites: [
      phrase(vente ? "jugement.c.emetteur_ok" : "jugement.c.destinataire_ok", {
        dossier: ctx.tenant.nom,
        matricule: partie.identifiantFiscal ?? "",
      }),
    ],
    preuves: { role, lu: partie.identifiantFiscal },
  };
}

/**
 * Les mots d'un nom d'entreprise, sans sa forme juridique ni sa ponctuation.
 *
 * « ALGORIA FACTORY SARL » et « Algoria Factory » désignent la même entreprise.
 * Un contrôle qui exigerait l'égalité stricte crierait sur toutes les ventes, et
 * on apprendrait à l'ignorer — ce qui est pire qu'un contrôle absent.
 *
 * Les formes juridiques sont retirées ici et non dans le référentiel : ce ne
 * sont pas des valeurs réglementaires mais des mots d'une langue, au même titre
 * que les accents. R4 ne les concerne pas.
 */
const FORMES = /\b(sarl|suarl|sa|spa|snc|sas|sasu|eurl|ste|societe|société|et\s+cie)\b/g;

function motsDuNom(nom: string): Set<string> {
  return new Set(
    nom
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(FORMES, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((m) => m.length > 2),
  );
}

/**
 * Deux noms se comparent-ils ? Un nom arabe (ou perdu) n'a aucun mot latin :
 * il ne dit ni oui ni non face au nom français de la fiche.
 */
function nomsComparables(a: string | null, b: string | null): boolean {
  return !!a && !!b && motsDuNom(a).size > 0 && motsDuNom(b).size > 0;
}

/** Deux noms désignent-ils la même entreprise ? */
function memeEntreprise(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const ma = motsDuNom(a);
  const mb = motsDuNom(b);
  if (ma.size === 0 || mb.size === 0) return false;
  // Tous les mots du plus court se retrouvent dans l'autre : « Algoria Factory »
  // reconnaît « ALGORIA FACTORY SARL », et « Factory » seul ne suffit pas.
  const [court, long] = ma.size <= mb.size ? [ma, mb] : [mb, ma];
  if (court.size < 2 && long.size >= 2) return false;
  return [...court].every((m) => long.has(m) || [...long].some((l) => aUneCoquillePres(m, l)));
}

/**
 * Deux mots d'au moins cinq lettres qui ne diffèrent que d'UNE lettre (changée, ajoutée
 * ou ôtée) sont le même mot mal écrit : « ALGORYA » est « ALGORIA » (note de MAP, 21
 * novembre 2026). Une coquille ne faisait pas une autre entreprise, elle faisait une
 * « contradiction » entre le matricule et le nom. Les mots courts restent exacts : entre
 * « ALGO » et « ALTO », une lettre est déjà la moitié du mot.
 */
function aUneCoquillePres(a: string, b: string): boolean {
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  const [lng, crt] = a.length > b.length ? [a, b] : [b, a];
  return lng.slice(i + 1) === crt.slice(i);
}

/**
 * Le sens de la pièce tient-il avec ce que la pièce porte ?
 *
 * ================================================================= POURQUOI
 *
 * Posé le 5 octobre 2026, après qu'un modèle de désignation ait rendu, sur une
 * facture d'achat :
 *
 *   document_kind "facture_vente" · issuer « Mme Leila BEN SALEM »
 *   matricule_fiscal celui du DOSSIER · matricule_fiscal_client celui du bailleur
 *
 * Tout était inversé, et COHÉRENT dans son inversion. Le contrôle
 * `destinataire` ne regarde qu'UNE partie — l'émetteur, pour une vente — y
 * trouve le matricule du dossier, et conclut « conforme ». La pièce serait
 * partie en VENTE dans les comptes du client.
 *
 * Aucune arithmétique ne rattrape cela : le sens n'est pas un montant. C'est la
 * définition de l'erreur silencieuse, et elle valait une écriture fausse.
 *
 * Ce qui la trahit est à l'intérieur de la pièce : une vente émise par le
 * dossier porte le NOM du dossier comme émetteur. Ici l'émetteur s'appelle
 * autrement. La contradiction se voit sans modèle, sans référentiel et sans
 * arithmétique — donc ce contrôle est gratuit et sûr.
 *
 * Il rend `anomalie` et non `rejet` : la pièce n'est pas mauvaise, c'est sa
 * LECTURE qui se contredit. Le geste attendu est de confirmer le sens, pas de
 * jeter le document.
 */
function sensDeLaPiece(p: PieceAControler, ctx: ContexteControle): ControleRendu {
  const vente = p.documentKind === "facture_vente";
  const achat = p.documentKind === "facture_achat";
  if (!vente && !achat)
    return {
      code: "sens_de_la_piece",
      statut: "non_evaluable",
      dites: [phrase("jugement.c.sens_inconnu")],
      preuves: { documentKind: p.documentKind },
    };
  /*
   * ============================== LE MATRICULE D'ABORD (31 octobre 2026)
   *
   * Jeu synthétique, cas 046 et 052 : une vente arabe, émise par le dossier
   * à son matricule, refusée parce que son nom arabe ne se compare pas au
   * nom français de la fiche. Le matricule est l'identifiant LÉGAL : lu des
   * deux côtés, il décide. Le nom ne décide que sans lui — et, quand il se
   * compare (mêmes écritures), il peut le CONTREDIRE : l'inversion du
   * 5 octobre (le matricule du dossier, le nom d'un tiers) reste une
   * contradiction, aucun des deux ne l'emporte.
   */
  const parMatricule =
    normaliserMatricule(p.emetteur.identifiantFiscal, ctx.formatDuMatricule).cle &&
    normaliserMatricule(ctx.tenant.identifiantFiscal, ctx.formatDuMatricule).cle
      ? memeMatricule(
          p.emetteur.identifiantFiscal,
          ctx.tenant.identifiantFiscal,
          ctx.formatDuMatricule,
        )
      : null;
  const parLeNom = nomsComparables(p.emetteur.nom, ctx.tenant.nom)
    ? memeEntreprise(p.emetteur.nom, ctx.tenant.nom)
    : null;
  if (parMatricule === null && !p.emetteur.nom)
    return {
      code: "sens_de_la_piece",
      statut: "non_evaluable",
      dites: [phrase("jugement.c.emetteur_non_lu")],
      preuves: {},
    };

  // Ce que ses phrases citent : le dossier, l'émetteur lu, et son matricule.
  const noms = {
    dossier: ctx.tenant.nom,
    emetteur: p.emetteur.nom ?? p.emetteur.identifiantFiscal ?? "",
    matricule: p.emetteur.identifiantFiscal ?? "",
  };
  const emetteurEstLeDossier =
    parMatricule !== null && (parLeNom === null || parLeNom === parMatricule)
      ? parMatricule
      : parMatricule === null
        ? (parLeNom ?? false)
        : null;
  if (emetteurEstLeDossier !== null && vente === emetteurEstLeDossier)
    return {
      code: "sens_de_la_piece",
      statut: "conforme",
      dites: [
        parMatricule === null
          ? phrase(vente ? "jugement.c.vente_ok" : "jugement.c.achat_ok", noms)
          : phrase(vente ? "jugement.c.vente_ok_mf" : "jugement.c.achat_ok_mf", noms),
      ],
      preuves: {
        documentKind: p.documentKind,
        emetteur: p.emetteur.nom,
        ...(parMatricule === null ? {} : { matricule: p.emetteur.identifiantFiscal }),
      },
    };

  /*
   * Recette du 20 octobre 2026 : une vente à un payeur public, l'émetteur lu
   * « PME » au lieu du nom de la société. La contradiction est réelle — c'est
   * la lecture qui se trompe —, et rien ne permettait de la lever. La
   * personne qui CONFIRME le sens tranche : c'est une décision humaine,
   * datée et signée (`precisions`), et le contrôle la suit en le disant.
   */
  if (p.sensConfirme)
    return {
      code: "sens_de_la_piece",
      statut: "conforme",
      dites: [phrase(vente ? "jugement.c.vente_confirmee" : "jugement.c.achat_confirme", noms)],
      preuves: { documentKind: p.documentKind, emetteur: p.emetteur.nom, confirme: true },
    };

  return {
    code: "sens_de_la_piece",
    statut: "anomalie",
    dites: [
      emetteurEstLeDossier === null
        ? phrase(parMatricule ? "jugement.c.mf_contredit_nom" : "jugement.c.nom_contredit_mf", noms)
        : phrase(vente ? "jugement.c.vente_contredite" : "jugement.c.achat_contredit", noms),
    ],
    preuves: {
      documentKind: p.documentKind,
      emetteur: p.emetteur.nom,
      dossier: ctx.tenant.nom,
      ...(parMatricule === null ? {} : { matricule: p.emetteur.identifiantFiscal }),
    },
  };
}

function doublon(p: PieceAControler, ctx: ContexteControle): ControleRendu {
  if (p.reception.doublonDe)
    return {
      code: "doublon",
      statut: "rejet",
      dites: [phrase("jugement.c.doublon_strict")],
      preuves: { original: p.reception.doublonDe },
    };
  /*
   * ============== UN REJET EXIGE LA CERTITUDE, UN RAPPROCHEMENT LA VRAISEMBLANCE
   *
   * Le contrôle du destinataire REJETTE : il ne compare donc que des clés
   * complètes, lettre de contrôle comprise. Celui-ci ne fait que SIGNALER —
   * « regardez ces deux pièces » — et la bonne mesure n'y est pas la même.
   *
   * Les SEPT CHIFFRES suffisent ici : deux pièces du même numéro, du même
   * émetteur à sept chiffres près, méritent un coup d'œil même si l'une des
   * deux n'imprime pas sa lettre de contrôle. Exiger la clé complète ferait
   * passer le doublon le plus courant — la même facture photographiée deux
   * fois, lue une fois avec la lettre et une fois sans.
   *
   * C'est une distinction, pas un relâchement : la conclusion de ce contrôle
   * est « à rapprocher », et personne n'est rejeté sur sa foi.
   */
  if (ctx.doublonProbable)
    return {
      code: "doublon",
      statut: "rapprocher",
      dites: [phrase("jugement.c.doublon_probable", { numero: p.numero ?? "" })],
      preuves: { semblable: ctx.doublonProbable },
    };
  return {
    code: "doublon",
    statut: "conforme",
    dites: [phrase("jugement.c.doublon_aucun")],
    preuves: {},
  };
}

/** Les désignations telles qu'imprimées, entre guillemets. */
const citer = (articles: ReadonlyArray<{ designation: string }>): string =>
  articles.map((a) => `« ${a.designation} »`).join(", ");

/** Les jours entiers entre deux dates ISO. Ni fuseau, ni heure : des jours. */
function joursEntre(debut: string, fin: string): number {
  const d = Date.parse(`${debut.slice(0, 10)}T00:00:00Z`);
  const f = Date.parse(`${fin.slice(0, 10)}T00:00:00Z`);
  return Math.round((f - d) / 86_400_000);
}

function dates(p: PieceAControler, ctx: ContexteControle): ControleRendu {
  if (!p.date)
    return {
      code: "coherence_dates",
      statut: "reserve",
      dites: [phrase("jugement.c.date_non_lue")],
      preuves: {},
    };
  /*
   * ================================ DATÉE APRÈS SA RÉCEPTION (30 octobre 2026)
   *
   * C'était toujours une anomalie, qui privait la pièce d'écriture. Deux
   * causes la produisent : une facture émise d'avance, ou une date mal lue
   * (le jour et le mois inversés). Ce qui compte pour l'écriture, c'est la
   * PÉRIODE DE TVA où elle se range (`periodeDeTva`, la règle même du pivot) :
   *
   *   — même période que la réception : l'écriture se propose à la date
   *     imprimée, en RÉSERVE ; le cabinet voit les deux dates ;
   *   — période postérieure : l'écriture partirait dans une déclaration À
   *     VENIR (revue de la PR 142 : « 2026-11-09 » lu pour une pièce reçue le
   *     2026-09-30). Rien ne se propose ; la date est demandée.
   *
   * INCERTAIN : la règle est à confirmer par un expert-comptable.
   */
  if (p.date > p.reception.recueLe) {
    const preuves = { date: p.date, recueLe: p.reception.recueLe };
    const jours = { date: p.date, recue: p.reception.recueLe };
    return periodeDeTva(p.date) > periodeDeTva(p.reception.recueLe)
      ? {
          code: "coherence_dates",
          statut: "anomalie",
          dites: [phrase("jugement.c.date_future", jours)],
          preuves,
        }
      : {
          code: "coherence_dates",
          statut: "reserve",
          dites: [phrase("jugement.c.date_apres", jours)],
          preuves,
        };
  }
  /*
   * ======================================= UNE DATE TROP ANCIENNE SE SIGNALE
   *
   * Vérification comptable du 11 octobre 2026. L'écran propose le jour du scan
   * quand la date n'a pas été lue — visible et modifiable, donc pas le repli
   * que R4 interdit. Mais RIEN ne distinguait une date vérifiée d'une date
   * acceptée sans la lire, et une facture de janvier confirmée en mars part
   * dans la déclaration de mars.
   *
   * Signalé, jamais refusé : un dirigeant qui rattrape six mois de factures
   * saisit des dates de six mois, et c'est légitime. Ce qui ne l'est pas,
   * c'est que personne ne le remarque. Le seuil vient du pack.
   */
  const ecart = joursEntre(p.date, p.reception.recueLe);
  /*
   * ============================ DIX ANS TROP TÔT : UNE DATE MAL LUE (OCR-42)
   *
   * Recette du 27 novembre 2026 : « 19/02/2026 » lu « 19/06/2016 », la pièce
   * rangée en « Juin 2016 » avec une écriture à cette date. Un écart de quelques
   * mois est un rattrapage, la réserve ci-dessous ; au-delà du seuil du pack
   * c'est une date à demander, et l'écriture ne part pas.
   */
  if (ecart > ctx.ecartDateMaxJours)
    return {
      code: "coherence_dates",
      statut: "anomalie",
      dites: [
        phrase("jugement.c.date_aberrante", {
          date: p.date,
          ecart,
          recue: p.reception.recueLe,
          seuil: ctx.ecartDateMaxJours,
        }),
      ],
      preuves: {
        date: p.date,
        recueLe: p.reception.recueLe,
        ecartJours: ecart,
        seuilMaxJours: ctx.ecartDateMaxJours,
      },
    };
  if (ecart > ctx.ecartDateJours)
    return {
      code: "coherence_dates",
      statut: "reserve",
      dites: [
        phrase("jugement.c.date_ancienne", {
          date: p.date,
          recue: p.reception.recueLe,
          ecart,
        }),
      ],
      preuves: {
        date: p.date,
        recueLe: p.reception.recueLe,
        ecartJours: ecart,
        seuilJours: ctx.ecartDateJours,
      },
    };

  return {
    code: "coherence_dates",
    statut: "conforme",
    dites: [phrase("jugement.c.date_ok", { date: p.date, recue: p.reception.recueLe })],
    preuves: { date: p.date, recueLe: p.reception.recueLe, ecartJours: ecart },
  };
}

/**
 * Un montant peu sûr que l'arithmétique de la facture FERME n'est pas un
 * doute : la normalisation l'a fait entrer dans l'équation que toute la
 * facture vérifie (`fermes`). Un champ qui n'y est pas entré — la TVA d'une
 * ligne, un total écarté, une valeur déduite — ne ferme rien (revue de la
 * PR 142).
 */
function fermeParLArithmetique(p: PieceAControler, champ: string): boolean {
  return p.montants.etat === "tranche" && (p.montants.fermes ?? []).includes(champ);
}

const pagesNonLuesDites = (p: PieceAControler): Phrase =>
  phrase("jugement.c.pages_non_lues", { n: p.pagesNonLues ?? 0 });

function confiance(
  p: PieceAControler,
  ctx: ContexteControle,
  dates: ControleRendu,
  sens: ControleRendu,
): ControleRendu {
  const entrees = Object.entries(p.confianceParChamp);
  const tronquee = (p.pagesNonLues ?? 0) > 0;
  /*
   * L'ÉTAT DE CHAQUE CHAMP (pilote, 1er décembre 2026). Le statut ci-dessous reste celui du
   * champ le moins sûr — il protège. Mais la confiance GLOBALE de la désignation, minimisée avec
   * celle de chaque jeton, faisait marquer quinze champs justes : l'écran dit désormais, par
   * champ, prouvé ou à vérifier (et pourquoi), et la confiance globale UNE fois
   * (`lecture-par-champ.ts`, règle pure ; seuil de réserve du pack).
   */
  const lecture = etatsDeLecture({
    confiance: p.confianceParChamp,
    ...(p.confianceDesJetons ? { propres: p.confianceDesJetons } : {}),
    reserve: ctx.seuilConfianceReserve,
    fermes: p.montants.etat === "tranche" && !tronquee ? (p.montants.fermes ?? []) : [],
    arithmetique: p.montants.etat,
    date: !p.date ? null : dates.statut === "conforme" ? "dans_la_periode" : "hors_periode",
    // Une vente émise par le dossier lui-même, au même matricule : l'émetteur est recoupé. Un
    // achat dit seulement que l'émetteur est un tiers, pas que son nom est bien lu.
    emetteurRecoupe:
      !tronquee &&
      p.documentKind === "facture_vente" &&
      sens.statut === "conforme" &&
      typeof sens.preuves["matricule"] === "string",
    ...(p.donnesParLaPersonne ? { donnes: p.donnesParLaPersonne } : {}),
    // Pièce tronquée : aucun champ n'est prouvé par sa seule source, comme un champ lu par l'IA.
    ...(tronquee
      ? { luParIa: Object.keys(p.confianceParChamp) }
      : p.luParIa
        ? { luParIa: p.luParIa }
        : {}),
  });
  const etats = {
    etats: lecture.champs,
    globale: lecture.globale,
    ...(tronquee ? { pagesNonLues: p.pagesNonLues } : {}),
  };
  /*
   * 30 octobre 2026 : un seul champ sous le seuil bloquant faisait de toute
   * la pièce une anomalie, sans écriture — même un TTC que la TVA et la base
   * vérifiaient au millime. Un montant que l'arithmétique ferme ne bloque
   * plus : il reste « à relire », en réserve. Un champ qu'elle ne ferme pas
   * (l'émetteur, la date, le numéro, un montant d'une facture qui ne tient
   * pas) bloque toujours.
   */
  /*
   * 3 décembre 2026 : un champ que la personne a donné au crayon n'est plus jugé par la lecture
   * qu'il remplace. Un nom d'émetteur corrigé restait « à vérifier », et bloquait la pièce quand
   * le logo avait été très mal lu. Prouvé par la personne (10 décembre 2026 : toute case touchée
   * est validée, `lecture-par-champ.ts`) ; ce que le calcul contredit — un total qui ne ferme
   * pas, une date hors période — reste jugé par `coherence_arithmetique` et `coherence_dates`.
   */
  const prouveParLaPersonne = (k: string) => {
    const e = lecture.champs[k];
    return e?.etat === "prouve" && e.preuve === "personne";
  };
  const bloquants = entrees
    .filter(
      ([k, c]) =>
        c < ctx.seuilConfianceBloquant && !fermeParLArithmetique(p, k) && !prouveParLaPersonne(k),
    )
    .map(([k]) => k);
  const reserves = entrees
    .filter(([k, c]) => c < ctx.seuilConfianceReserve && !prouveParLaPersonne(k))
    .map(([k]) => k);
  if (bloquants.length > 0)
    return {
      code: "confiance_lecture",
      statut: "anomalie",
      dites: [
        phrase("jugement.c.lecture_bloquante", {
          champs: { champs: bloquants },
          seuil: ctx.seuilConfianceBloquant,
        }),
      ],
      // `aRelire` : TOUS les champs sous le seuil de réserve, bloquants
      // compris — le jugement les nomme ; l'écran, lui, lit `etats`.
      preuves: {
        champs: bloquants,
        seuil: ctx.seuilConfianceBloquant,
        aRelire: reserves,
        ...etats,
      },
    };
  if (reserves.length > 0) {
    const fermes = reserves.filter(
      (k) =>
        (p.confianceParChamp[k] ?? 1) < ctx.seuilConfianceBloquant && fermeParLArithmetique(p, k),
    );
    return {
      code: "confiance_lecture",
      statut: "reserve",
      dites: [
        phrase("jugement.c.lecture_incertaine", {
          champs: { champs: reserves },
          seuil: ctx.seuilConfianceReserve,
        }),
        ...(fermes.length > 0
          ? [phrase("jugement.c.lecture_fermee", { champs: { champs: fermes } })]
          : []),
        ...(tronquee ? [pagesNonLuesDites(p)] : []),
      ],
      preuves: { champs: reserves, seuil: ctx.seuilConfianceReserve, fermes, ...etats },
    };
  }
  // Tout est bien lu, mais pas toute la pièce : une réserve, jamais un blocage — et plus rien dès
  // que la personne a donné elle-même chaque champ.
  const aRevoir = entrees.map(([k]) => k).filter((k) => !prouveParLaPersonne(k));
  if (tronquee && aRevoir.length > 0)
    return {
      code: "confiance_lecture",
      statut: "reserve",
      dites: [pagesNonLuesDites(p)],
      preuves: { champs: aRevoir, ...etats },
    };
  return {
    code: "confiance_lecture",
    statut: "conforme",
    dites: [
      entrees.length > 0
        ? phrase("jugement.c.lecture_ok", { seuil: ctx.seuilConfianceReserve })
        : phrase("jugement.c.lecture_sans_objet"),
    ],
    // L'état de chaque champ se dit aussi quand tout est bien lu (8 décembre 2026) : un montant
    // que le total ne ferme pas, un montant corrigé, ne passaient pas pour « lus » sans lui.
    preuves: { champs: [], ...etats },
  };
}

/**
 * LE COURS DE CHANGE d'une pièce en devise (31 octobre 2026).
 *
 * Une pièce dans la devise du dossier n'a rien à convertir : aucun contrôle,
 * et son jugement ne change pas. Une pièce en devise :
 *
 *   — un cours applicable (`app.cours_applicable`) : RÉSERVE, « taux de
 *     change {date} {source} ». Elle se comptabilise, convertie ; le cabinet
 *     sait sur quel cours. Les preuves gardent la question et la réponse :
 *     un cours saisi ou corrigé ensuite périme le jugement
 *     (`app.cours_du_jugement_a_jour`), et l'ouverture le rejuge ;
 *   — aucun cours, pas de date pour le lire, ou pas de règle au pack : NON
 *     ÉVALUABLE. Rien ne se propose (`composerLaProposition`), et la raison
 *     nomme le cours à saisir. Ce n'est pas une faute de la pièce : la PME
 *     n'a rien à corriger, le cabinet saisit le cours.
 */
function coursDeChange(p: PieceAControler, ctx: ContexteControle): ControleRendu | null {
  const devise = p.montants.devise;
  if (!devise || devise === ctx.deviseDuDossier) return null;
  const versDevise = ctx.deviseDuDossier;
  const regle = ctx.change?.regle ?? null;
  if (!ctx.change || !regle)
    return {
      code: "cours_de_change",
      statut: "non_evaluable",
      dites: [phrase("jugement.c.change_sans_regle", { devise, vers: versDevise })],
      preuves: { devise, versDevise, jour: null, cours: null },
    };
  const jour = ctx.change.jour;
  /*
   * La question, entière : la règle telle que la base l'a résolue (pack,
   * jour du paramétrage, valeurs), la devise et le jour du cours. La
   * péremption (`app.cours_du_jugement_a_jour`) la repose telle quelle.
   */
  const question = {
    devise,
    versDevise,
    jour,
    source: regle.source,
    recul: regle.recul,
    ecart: regle.ecart,
    dateRetenue: regle.dateRetenue,
    pack: ctx.change.pack,
    jourDuParametrage: ctx.change.jourDuParametrage,
    regle: ctx.change.regleBrute,
  };
  if (!jour)
    return {
      code: "cours_de_change",
      statut: "non_evaluable",
      dites: [phrase("jugement.c.change_sans_date", { devise, vers: versDevise })],
      preuves: { ...question, cours: null },
    };
  const cours = ctx.change.cours.get(devise) ?? null;
  if (!cours)
    return {
      code: "cours_de_change",
      statut: "non_evaluable",
      dites: [phrase("jugement.c.change_a_saisir", { devise, vers: versDevise, date: jour })],
      preuves: { ...question, cours: null },
    };
  return {
    code: "cours_de_change",
    statut: "reserve",
    dites: [phrase("jugement.c.change_ok", { date: cours.date, source: cours.source })],
    preuves: { ...question, cours },
  };
}

/**
 * La TVA d'un achat que la loi peut exclure du droit à déduction (voiture de
 * tourisme, sa location, sa marche et son entretien). Le mot ne décide pas : un
 * plein peut servir un camion. La réserve nomme les articles et l'article de loi.
 */
function tvaExclueATrancher(p: PieceAControler, ctx: ContexteControle): ControleRendu[] {
  if (p.documentKind !== "facture_achat") return [];
  const motifs = ctx.exclusionsDeDeduction.map((m) => ({
    ...m,
    expression: new RegExp(m.motif, "iu"),
  }));
  const reconnus = (p.articles ?? []).flatMap((article) => {
    const trouves = motifs.filter((m) => m.expression.test(article.designation));
    return trouves.length > 0 ? [{ designation: article.designation, trouves }] : [];
  });
  if (reconnus.length === 0) return [];
  const bases = [...new Set(reconnus.flatMap((r) => r.trouves.map((m) => m.base_legale)))].sort();
  return [
    {
      code: "tva_exclue_a_trancher",
      statut: "reserve",
      dites: [
        phrase("jugement.c.tva_exclue", { bases: bases.join(", "), articles: citer(reconnus) }),
      ],
      preuves: {
        articles: reconnus.map((r) => r.designation),
        familles: [...new Set(reconnus.flatMap((r) => r.trouves.map((m) => m.famille)))].sort(),
        bases,
      },
    },
  ];
}

/** Ce que le jugement dit d'un bien reconnu ; la base en tire sa nature (`app.bien_de_l_article`). */
interface BienJuge {
  designation: string;
  /** La famille de biens (`ref.biens_immobilisables`) ; plusieurs dans un même ensemble : la première. */
  famille: string;
  nature: "immobilisation" | "charge" | "a_trancher";
  /** Sa valeur dépasse le seuil : la passer en charge demande un motif écrit. */
  auDessus: boolean;
  /** Plusieurs biens, chacun au plus le seuil, qui le dépassent ensemble : une fiche ou plusieurs. */
  lot?: true;
  /** L'ensemble vendu au complet dont il fait partie, et s'il en est l'élément principal. */
  ensemble?: string;
  principal?: true;
  /** Des frais accessoires, comptés dans le coût du bien : pas un bien à eux seuls. */
  frais?: true;
  /** L'usage d'un véhicule que son nom dit déjà. */
  usage?: string;
}

const DECIMALE = /^\d+(\.\d+)?$/;
const lisible = (v: string | null): v is string => v !== null && DECIMALE.test(v);

/** Où un motif se trouve d'abord dans une désignation ; -1 s'il n'y est pas. */
const premierDe = (motifs: readonly RegExp[], designation: string) =>
  motifs.reduce((premier, m) => {
    const ici = designation.search(m);
    return ici >= 0 && (premier < 0 || ici < premier) ? ici : premier;
  }, -1);

/**
 * Le coût d'une ligne dans la base du seuil : l'unité et la ligne entière. HT, ou TTC quand la TVA
 * ne se récupère pas : le prix TTC lu, à défaut le HT multiplié par (1 + taux). L'unité se garde en
 * fraction (`valeur / par`) : aucune division, aucun arrondi. Nul : la valeur ne se lit pas.
 */
function coutDeLaLigne(a: ArticleAControler, base: "ht" | "ttc") {
  const facteur = base === "ht" ? D(1) : lisible(a.tauxDeTva) ? D(1).plus(a.tauxDeTva) : null;
  const enBase = (ht: string | null) => (facteur && lisible(ht) ? D(ht).times(facteur) : null);
  const quantite = lisible(a.quantite) ? D(a.quantite) : D(1);
  if (quantite.isZero()) return null;
  const unitaire =
    base === "ttc" && lisible(a.prixUnitaireTtc) ? D(a.prixUnitaireTtc) : enBase(a.prixUnitaireHt);
  const total = enBase(a.totalHt) ?? unitaire?.times(quantite) ?? null;
  if (!total) return null;
  return unitaire
    ? { valeur: unitaire, par: D(1), total }
    : { valeur: total, par: quantite, total };
}

/**
 * Un achat désigne-t-il un bien, et sa valeur dit-elle quoi en faire ?
 *
 * ================================================================= POURQUOI
 *
 * L'achat d'un serveur partait en charge, en silence (31 octobre 2026) ; celui d'un fauteuil aussi,
 * parce que son nom suffisait à le dire « petit équipement ». Le nom reconnaît l'OBJET, jamais son
 * usage : gardé, revendu, ou objet d'un service. Le Socle ne juge que sa valeur ; au-delà, une
 * personne dit la nature, dans la carte « Nature de l'achat ».
 *
 * ============================================================== LA RÈGLE
 *
 * — Un mot de service AVANT le bien : un service, pas un bien. APRÈS (« Imprimante, garantie
 *   1 an »), le nom ne tranche pas : la question se pose.
 * — Le seuil (`immobilisation.seuil`, à défaut le paramètre fiscal du jour) se compare « au plus »,
 *   par unité, hors TVA récupérable : TTC pour un dossier non assujetti, ou un bien dont la TVA est
 *   exclue. Les services accessoires de la facture s'ajoutent au coût, au prorata.
 * — Un ensemble (unité centrale, écran, clavier) fait un seul bien : ses valeurs s'additionnent.
 * — Au-dessus du seuil, valeur illisible ou autre devise, ou lot de biens identiques dont le total
 *   dépasse : « à trancher », aucun compte proposé. Sous le seuil : à l'actif, ou en charge si la
 *   comptabilité l'a choisi — avec ce que l'administration en dit.
 *
 * Sans réglage au pack, aucun seuil n'est deviné : tout bien reconnu est à trancher. Rien pour une
 * vente ; rien quand aucun article ne nomme un bien : le contrôle n'apparaît alors pas.
 */
function immobilisationATrancher(p: PieceAControler, ctx: ContexteControle): ControleRendu[] {
  if (p.documentKind !== "facture_achat") return [];
  const biens = ctx.biensImmobilisables.map((b) => ({
    ...b,
    expression: new RegExp(b.motif, "iu"),
  }));
  const services = ctx.motsDeService.map((m) => ({
    ...m,
    expression: new RegExp(`(?<!\\p{L})(?:${m.motif})`, "iu"),
  }));
  const exclusions = ctx.exclusionsDeDeduction.map((m) => new RegExp(m.motif, "iu"));
  const reglage = ctx.immobilisation;
  const lus = (p.articles ?? []).map((article) => {
    const reconnus = biens.filter((b) => b.expression.test(article.designation));
    const ouLeBien = premierDe(
      reconnus.map((b) => b.expression),
      article.designation,
    );
    const mots = services.filter((m) => m.expression.test(article.designation));
    const ouLeService = premierDe(
      mots.map((m) => m.expression),
      article.designation,
    );
    const unService = ouLeService >= 0 && (ouLeBien < 0 || ouLeService < ouLeBien);
    const ttc = reglage?.base === "ttc" || exclusions.some((m) => m.test(article.designation));
    return {
      article,
      reconnus: unService ? [] : reconnus,
      accessoire: unService && mots.some((m) => m.service === "accessoire"),
      ambigu: !unService && ouLeService >= 0,
      cout: coutDeLaLigne(article, ttc ? "ttc" : "ht"),
    };
  });
  // Les ensembles que cette facture vend au complet : leur élément principal, et un autre au moins.
  const ensembles = new Set(
    lus.flatMap((l) =>
      l.reconnus.flatMap((b) => (b.ensemble && b.role === "principal" ? [b.ensemble] : [])),
    ),
  );
  const deLEnsemble = (l: (typeof lus)[number]) =>
    l.reconnus.find((b) => b.ensemble !== null && ensembles.has(b.ensemble))?.ensemble ?? null;
  const lignes = lus.filter(
    (l) => l.reconnus.some((b) => b.role !== "accessoire") || deLEnsemble(l),
  );
  /*
   * Une désignation PERDUE (glyphes sans Unicode) ne se compare à rien : elle peut nommer un
   * serveur. Jeu synthétique, 31 octobre 2026 (cas 044) : le serveur arabe partait en charge, sans
   * un mot. Un texte perdu n'est pas un texte absent — la question se pose, et se dit.
   */
  const illisibles = (p.articles ?? [])
    .map((a) => a.designation)
    .filter((d) => texteSansUnicode(d));
  if (lignes.length === 0 && illisibles.length === 0) return [];

  const dansLaDevise = p.montants.devise === ctx.deviseDuDossier;
  const frais = lignes.length > 0 ? lus.filter((l) => l.accessoire) : [];
  const sommeDes = (ls: typeof lus) =>
    ls.reduce<ReturnType<typeof D> | null>(
      (t, l) => (t && l.cout ? t.plus(l.cout.total) : null),
      D(0),
    );
  const [totalDesBiens, totalDesFrais] = [sommeDes(lignes), sommeDes(frais)];
  /** Une valeur, frais compris, est-elle au plus le seuil ? Nul : elle ne se juge pas. */
  const auPlus = (valeur: ReturnType<typeof D>, par: ReturnType<typeof D>): boolean | null => {
    if (!reglage || !dansLaDevise || !DECIMALE.test(reglage.seuil)) return null;
    if (!totalDesBiens || !totalDesFrais) return null;
    const plafond = D(reglage.seuil).times(par);
    return totalDesFrais.isZero() || totalDesBiens.isZero()
      ? valeur.lte(plafond)
      : valeur.times(totalDesBiens.plus(totalDesFrais)).lte(plafond.times(totalDesBiens));
  };
  const principalDe = (l: (typeof lus)[number], ensemble: string) =>
    l.reconnus.some((b) => b.ensemble === ensemble && b.role === "principal");
  const identiques = (l: (typeof lus)[number]) => {
    const nom = l.article.designation.trim().toLocaleLowerCase("fr");
    return lignes.filter((x) => x.article.designation.trim().toLocaleLowerCase("fr") === nom);
  };
  const juger = (
    l: (typeof lus)[number],
  ): { nature: "faible" | "lot" | "question"; auDessus: boolean } => {
    const ensemble = deLEnsemble(l);
    const elements = ensemble ? lignes.filter((x) => deLEnsemble(x) === ensemble) : [l];
    // La valeur d'un bien : la sienne, ou tout son ensemble, autant de fois que son élément
    // principal est vendu. Jamais un élément seul : fractionner passerait sous le seuil.
    const totalDeLEnsemble = ensemble ? sommeDes(elements) : null;
    const unite = !ensemble
      ? l.cout
      : totalDeLEnsemble && {
          valeur: totalDeLEnsemble,
          par: elements
            .filter((x) => principalDe(x, ensemble))
            .reduce((t, x) => t.plus(lisible(x.article.quantite) ? x.article.quantite : 1), D(0)),
        };
    const faible = unite ? auPlus(unite.valeur, unite.par) : null;
    if (faible === null || l.ambigu) return { nature: "question", auDessus: faible === false };
    if (!faible) return { nature: "question", auDessus: true };
    const lot = sommeDes(ensemble ? elements : identiques(l));
    return { nature: lot && auPlus(lot, D(1)) ? "faible" : "lot", auDessus: false };
  };
  const juges = lignes.map((l) => {
    const ensemble = deLEnsemble(l);
    return {
      designation: l.article.designation,
      familles: [...new Set(l.reconnus.map((b) => b.famille))].sort(),
      ensemble,
      principal: ensemble !== null && principalDe(l, ensemble),
      usage: l.reconnus.find((b) => b.usage)?.usage ?? null,
      ...juger(l),
    };
  });
  const aTrancher = juges.filter((x) => x.nature !== "faible");
  const lots = juges.filter((x) => x.nature === "lot");
  const faibleValeur = juges.filter((x) => x.nature === "faible");
  const traitement = reglage?.traitement === "charge" ? "charge" : "immobilisation";
  const rendus: BienJuge[] = juges.map((x) => ({
    designation: x.designation,
    famille: x.familles[0]!,
    nature: x.nature === "faible" ? traitement : "a_trancher",
    auDessus: x.auDessus,
    ...(x.nature === "lot" ? { lot: true } : {}),
    ...(x.ensemble ? { ensemble: x.ensemble } : {}),
    ...(x.principal ? { principal: true } : {}),
    ...(x.usage ? { usage: x.usage } : {}),
  }));
  // Les frais suivent le bien dont ils font le coût ; plusieurs sortes de biens : la question.
  const suivis = new Set(rendus.map((b) => `${b.nature}|${b.famille}`));
  if (rendus.some((b) => b.nature !== "charge"))
    for (const f of frais)
      rendus.push({
        designation: f.article.designation,
        famille: rendus[0]!.famille,
        nature: suivis.size === 1 ? rendus[0]!.nature : "a_trancher",
        auDessus: false,
        frais: true,
      });
  /*
   * Ce que le jugement a lu des réglages : la base, et le pack, le jour et
   * les valeurs. Si le cabinet les change, le jugement se périme
   * (`app.reglages_du_jugement_a_jour`) et se rejuge — jamais gardé en silence.
   */
  const lu = reglage ? { base: reglage.base, reglages: reglage.lu } : {};

  const controles: ControleRendu[] = [];
  if (aTrancher.length > 0 || illisibles.length > 0) {
    const autres = aTrancher.filter((x) => x.nature !== "lot");
    controles.push({
      code: "immobilisation_a_trancher",
      statut: "reserve",
      dites: [
        ...(autres.length > 0
          ? [phrase("jugement.c.immo_susceptible", { articles: citer(autres) })]
          : []),
        ...(lots.length > 0 && reglage
          ? [phrase("jugement.c.immo_lot", { articles: citer(lots), seuil: reglage.seuil })]
          : []),
        ...(illisibles.length === 1 ? [phrase("jugement.c.immo_illisible")] : []),
        ...(illisibles.length > 1
          ? [phrase("jugement.c.immo_illisibles", { n: illisibles.length })]
          : []),
        phrase("jugement.c.immo_a_trancher"),
      ],
      preuves: {
        articles: aTrancher.map((r) => r.designation),
        familles: [...new Set(aTrancher.flatMap((r) => r.familles))].sort(),
        biens: rendus.filter((b) => b.nature === "a_trancher"),
        ...lu,
        ...(illisibles.length > 0 ? { illisibles } : {}),
      },
    });
  }
  /*
   * Sous le seuil : à l'actif, au compte de sa catégorie, ou en charge avec l'avertissement. Dans
   * les deux cas le contrôle garde ce qu'il a lu, pour se périmer si le cabinet change d'avis.
   */
  if (faibleValeur.length > 0 && reglage) {
    const ttc = reglage.base === "ttc";
    const cites = { seuil: reglage.seuil, articles: citer(faibleValeur) };
    controles.push({
      code: "immobilisation_faible_valeur",
      statut: "reserve",
      dites:
        reglage.traitement === "actif_amorti"
          ? [phrase(ttc ? "jugement.c.immo_actif_ttc" : "jugement.c.immo_actif_ht", cites)]
          : [
              phrase(ttc ? "jugement.c.immo_charge_ttc" : "jugement.c.immo_charge_ht", cites),
              phrase("jugement.c.immo_charge_condition"),
            ],
      preuves: {
        articles: faibleValeur.map((r) => r.designation),
        familles: [...new Set(faibleValeur.flatMap((r) => r.familles))].sort(),
        biens: rendus.filter((b) => b.nature !== "a_trancher"),
        seuil: reglage.seuil,
        traitement: reglage.traitement,
        ...lu,
      },
    });
  }
  return controles;
}

export function controlerPiece(p: PieceAControler, ctx: ContexteControle): ResultatControle[] {
  const change = coursDeChange(p, ctx);
  const immobilisation = immobilisationATrancher(p, ctx);
  const tvaExclue = tvaExclueATrancher(p, ctx);
  const sens = sensDeLaPiece(p, ctx);
  const date = dates(p, ctx);
  const rendus: ControleRendu[] = [
    avecLesConstats(arithmetique(p), p.constatsDuMoteur ?? []),
    mentions(p, ctx),
    nature(p, ctx),
    destinataire(p, ctx),
    sens,
    doublon(p, ctx),
    date,
    confiance(p, ctx, date, sens),
    ...(change ? [change] : []),
    ...immobilisation,
    ...tvaExclue,
  ];
  return rendus.map((c) => ({ ...c, motif: enFrancais(c.dites) }));
}

export function rendreVerdict(controles: ResultatControle[]): {
  verdict: Verdict;
  motifs: MotifDuVerdict[];
} {
  const rang = Math.max(...controles.map((c) => GRAVITE[c.statut]));
  const motifs = controles
    .filter((c) => (rang === 0 ? c.statut === "conforme" : GRAVITE[c.statut] === rang))
    .map(({ code, statut, motif, dites }) => ({ code, statut, motif, dites }));
  if (motifs.length === 0) throw new Error("un verdict sans motif est un bug");
  return { verdict: VERDICT_DU_RANG[rang]!, motifs };
}
