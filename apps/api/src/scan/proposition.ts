/**
 * 3B-6 — La proposition d'écriture, calculée côté serveur.
 *
 * Jusqu'au 18 septembre 2026, le navigateur composait l'écriture : il relisait
 * l'extraction, appliquait les taux, posait les comptes, puis envoyait les
 * lignes à l'API, qui les enregistrait telles quelles. Désormais le serveur la
 * calcule, depuis ce qu'il a lui-même jugé :
 *
 *   • pas d'écriture pour une pièce que le verdict ne déclare pas
 *     comptabilisable — le refus porte les motifs du verdict ;
 *   • les montants sont ceux IMPRIMÉS et normalisés (analyse.ts), jamais ceux
 *     que le solveur de la lecture a posés dans l'extraction ;
 *   • décimales et seuils viennent du paramétrage daté, pas d'une table de
 *     devises ni de constantes ;
 *   • le moteur est le même : `buildProposal` du socle.
 *
 * Le navigateur des versions installées calcule encore de son côté ; les
 * nouvelles demandent `office.propositionDePiece`, puis `office.proposerDepuisPiece`
 * enregistre sans qu'aucune ligne ne transite par le client.
 */

import { ExtractV1 } from "@malica/socle/contracts/extract.v1";
import { contrepartieDuDocument } from "@malica/socle/domain/contrepartie";
import type {
  AccountMapping,
  AvoirEnDevise,
  ChampCorrige,
  CoursASaisir,
  FactureDOrigine,
  FiscalCharge,
  DeviseDeLaProposition,
  OrigineDuSens,
  PropositionDePiece,
  RaisonSansEcriture,
  ReserveDeProposition,
  TvaARestituer,
  TaxRate,
} from "@malica/socle/ports/repositories";
import { ConversionRefusee, tauxUnitaire } from "@malica/socle/engines/fx/convertir-l-extrait";
import { COMPTE_A_CHOISIR } from "@malica/socle/ecriture-saisie";
import { D } from "@malica/socle/domain/decimal";
import { PackUnavailable } from "@malica/socle/juridictions/tn";
import type { MessageKey } from "@malica/socle/messages-fr";
import type { Dit, Phrase } from "@malica/socle/phrase";
import { estUneRaisonDeLecture, type RaisonDeLecture } from "@malica/socle/lecture-par-champ";
import { depuisUniteMineure, enUnitesExactes, sommeDecimale } from "@malica/socle/somme-decimale";
import {
  avoirDansLesLivres,
  type ComptesDeLAvoir,
  type CoursDUnePart,
  type FaitsDeLAvoir,
  type LigneAvecOrigine,
  lignesDansLaDevise,
} from "@malica/socle/use-cases/avoir-en-devise";
import {
  avecLeNouveauTimbre,
  contrePasser,
  type DroitDeLaFacture,
  ecritureDAvoir,
  type EcritureDAvoir,
  horsDeLaReprise,
  leTimbreConcorde,
  type LigneDeLaFacture,
} from "@malica/socle/use-cases/ecriture-d-avoir";
import { referenceDuDocument } from "@malica/socle/use-cases/libelle-de-piece";
import {
  buildProposal,
  LectureIncomplete,
  type ProposalResult,
} from "@malica/socle/use-cases/propose-ecriture";
import type { TvaAuCout } from "@malica/socle/use-cases/tva-non-deductible";
import { autoriseUneEcriture, codeDuVerdict } from "@malica/socle/verdicts";

import type { Requete } from "../db.ts";
import { dateDeLaPiece } from "../depots/dates.ts";
import { referentiel } from "../depots/referentiel.ts";
import {
  REFERENCE_DE_LA_FACTURE_D_ORIGINE,
  REFERENCES_QUI_TRANCHENT_LE_SENS,
} from "../fabrique/recette.ts";

import { lireLesReglesDeLecture } from "../malica/lecture/regles-de-lecture.ts";
import {
  avoirPourDefautDeRecouvrement,
  LiaisonObligatoire,
  refusSansLiaison,
} from "./controles-d-ecriture.ts";
import { analyserPiece, lireLesDevises, lireLeRegimeDeTva, lireParametres } from "./analyse.ts";
import {
  categorieDeLEmetteur,
  droitsAuBareme,
  lireLeBaremeDesDroits,
  optionDuTimbre,
  type TimbreDeLaPiece,
} from "./bareme-du-timbre.ts";
import { numeroDeDoublon, type ResultatControle } from "./controles.ts";
import type { CoursLu } from "./cours-de-change.ts";
import { enFrancais, phrase } from "./dire-le-jugement.ts";
import {
  lireLesNaturesDeVente,
  naturesRetenues,
  optionDesVentes,
  VENTE_SANS_COMPTE,
  ventilerLesVentes,
  type VentesDuDossier,
} from "./nature-de-vente.ts";
import { ventilerParCompte, type Ventilation } from "./ventilation.ts";
import { reserveDuMoisDeTva } from "./mois-de-tva.ts";
import type { OrigineDeLaDevise, ResultatNormalisation } from "./normaliser-montants.ts";
import { AMBIGU, compteDuRole, comptesDesRoles } from "./reglement.ts";
import { tvaParTaux } from "./tva-par-taux.ts";
import {
  droitsAuCout,
  lireLesReglagesComptables,
  reglageDesAvoirs,
} from "./reglages-comptables.ts";

/** Une raison par ses clés, et son français : l'écran la dit dans la langue de la personne. */
const ditAinsi = (dites: readonly Dit[]) => ({ raison: enFrancais(dites), dites });
/** « Aucune écriture ne se propose : … ». */
const rienNeSePropose = (pourquoi: Phrase): Phrase =>
  phrase("jugement.rien", { raison: [pourquoi] });
const refusDit = (pourquoi: Phrase) => ditAinsi([rienNeSePropose(pourquoi)]);
/** Un verdict par sa clé ; un texte que nul code ne porte se dit tel quel. */
const verdictDit = (verdict: string): readonly Dit[] => {
  const code = codeDuVerdict(verdict);
  return [code ? phrase(`jugement.v.${code}`) : verdict];
};

type SensConnu = { documentKind: "facture_achat" | "facture_vente" };
const sensConnu = (k: string): k is SensConnu["documentKind"] =>
  k === "facture_achat" || k === "facture_vente";

// La liste vivait ici, en phrases francaises. Elle vit au Socle, avec son
// epreuve, parce que les deux rives en ont besoin — celle qui inscrit et
// celle qui affiche. Un verdict inconnu n autorise rien.

// Le type de la réponse vit au Socle, avec le port qui la sert : il était
// recopié ici à l'identique, et la copie aurait dérivé au premier champ ajouté
// (ANO-025 : `champsAVerifier`).
export type { PropositionDePiece };

/*
 * `enDecimal` vivait ici en double : même signature, même sémantique, deux
 * implémentations. La première qui aurait corrigé un cas limite aurait laissé
 * l'autre en arrière — et c'est celle-ci qui écrit l'écriture comptable.
 * Le 30 octobre 2026, une troisième copie a été trouvée au Socle
 * (`depuisUniteMineure`, que les écrans appelaient déjà) : c'est elle qui
 * reste, pour l'API comme pour le web.
 */

/**
 * Le compte de la nature de chaque article d'un achat, dans l'ordre des
 * articles lus (ceux qui portent une désignation, comme `capture_articles_persist`
 * les inscrit) ; nul pour un article au repli (« non classé ») ou dont la
 * nature n'a pas de compte de la classe du paramétrage.
 *
 * Recette du 20 octobre 2026 : honoraires, loyer, électricité partaient tous
 * au 601, parce que l'imputation venait du seul SENS de la pièce. La nature se
 * lit sur le libellé de chaque article, ou se choisit (`natures_de_l_achat`), et
 * `ref.charge_familles` porte son compte depuis le 7 octobre. Le 5 novembre
 * 2026, une facture mêlée (licence, paramétrage, formation, maintenance)
 * partait encore en entier au 601, en silence : la ventilation est désormais
 * celle de la vente (`ventilerParCompte`), avec sa réserve.
 */
export async function comptesDesArticlesDAchat(
  db: Requete,
  pieces: readonly string[],
): Promise<Map<string, ArticleDAchat[]>> {
  const parPiece = new Map<string, ArticleDAchat[]>(pieces.map((id) => [id, []]));
  if (pieces.length === 0) return parPiece;
  const { rows } = await db.query<ArticleDAchat & { piece_id: string }>(
    `select p.id as piece_id, n.ordinal::int as ordinal, n.designation, n.total_ht::text as total_ht,
            case
              when not coalesce(f.is_fallback, true) and f.main_account is not null
               and (f.bien is not null or left(f.main_account, 1) = left(m.main_account, 1))
              then coalesce(actif.compte, f.main_account)
            end as compte,
            f.bien is not null as "aLActif",
            coalesce(actif.suit_la_reponse, false) as "vehicule",
            coalesce(actif.usage_a_dire, false) as "usageADire"
       from unnest($1::uuid[]) as p (id)
       cross join lateral public.natures_de_l_achat(p.id) n
       left join ref_charge_familles_v f
              on f.pack_version_id = n.pack_version_id and f.code = n.famille_code
             and f.valid_to is null
       left join lateral app.categorie_du_bien(p.id, n.pack_version_id, n.famille_code, n.bien)
              actif on true
       left join lateral (
              select mm.main_account from ref_account_mappings_v mm
               where mm.pack_version_id = n.pack_version_id and mm.document_kind = 'facture_achat'
               order by mm.main_account limit 1) m on true
      order by p.id, n.ordinal`,
    [pieces],
  );
  for (const { piece_id, ...article } of rows) parPiece.get(piece_id)!.push(article);
  return parPiece;
}

/**
 * Les comptes d'un achat inscrit à l'actif : sa TVA déductible et son fournisseur, par leurs rôles
 * au plan du dossier. Un rôle sans compte est une liaison à poser, jamais le compte d'une charge.
 */
async function lireLesComptesDeLActif(db: Requete, dossier: string, pack: string) {
  const [TVA, TIERS] = ["TVA_DEDUCTIBLE_IMMOBILISATIONS", "FOURNISSEUR_IMMOBILISATIONS"] as const;
  const comptes = await comptesDesRoles(db, dossier, [TVA, TIERS], pack);
  const compte = (role: string) => {
    const c = comptes.get(role);
    if (!c) throw new LiaisonObligatoire(role);
    return c;
  };
  return { compteTva: compte(TVA), compteTiers: compte(TIERS) };
}

/** Les articles d'un achat qui portent une désignation, et le compte qui vaut pour toute la pièce. */
function naturesInscrites(articles: ReadonlyArray<ArticleDAchat>) {
  const inscrits = articles.filter((a) => a.designation?.trim());
  return {
    inscrits,
    // Une pièce sans article lu, dont la nature est connue : elle vaut pour toutes ses lignes.
    compteDeLaPiece:
      inscrits.length === 0 ? (articles.find((a) => a.compte)?.compte ?? null) : null,
  };
}

/**
 * Parmi ces achats, ceux dont la nature reste à choisir : `valider` les refuse, la file ne les
 * range donc pas « prêts ».
 */
export async function achatsANatureInconnue(
  db: Requete,
  pieces: readonly string[],
): Promise<Set<string>> {
  const inconnus = new Set<string>();
  for (const [id, articles] of await comptesDesArticlesDAchat(db, pieces)) {
    const { inscrits, compteDeLaPiece } = naturesInscrites(articles);
    if (inscrits.length > 0 ? inscrits.some((a) => !a.compte) : !compteDeLaPiece) inconnus.add(id);
  }
  return inconnus;
}

/**
 * Un article d'achat inscrit, et le compte de sa nature (nul : personne ne la connaît). Une pièce
 * lue sans articles en porte un seul, d'ordinal 0 et sans désignation : la pièce entière.
 */
interface ArticleDAchat {
  ordinal: number;
  designation: string | null;
  total_ht: string | null;
  compte: string | null;
  /** Un bien inscrit à l'actif : son compte est une immobilisation. */
  aLActif: boolean;
  /** Un véhicule que son nom ne range pas : sa TVA suit l'usage que la comptabilité dit. */
  vehicule: boolean;
  /** Personne ne l'a encore dit : son compte et sa TVA attendent la même réponse. */
  usageADire: boolean;
}

/**
 * L'écriture d'une pièce dont la nature n'est pas connue : ses lignes de charge ou de vente
 * gardent leur montant et perdent leur compte (`COMPTE_A_CHOISIR`). Ce compte n'était pas une
 * proposition, c'était un repli ; `valider` refuse tant que la nature n'est pas choisie.
 */
function sansLeCompteDeRepli(p: ProposalResult, repli: string): ProposalResult {
  const vider = <L extends { account_code: string }>(l: L): L =>
    l.account_code === repli ? { ...l, account_code: COMPTE_A_CHOISIR } : l;
  return {
    ...p,
    pivot: { ...p.pivot, lines: p.pivot.lines.map(vider) },
    lignes: p.lignes.map(vider),
  };
}

/** Ce que le dernier jugement de la dernière lecture dit de la confiance, champ par champ. */
export interface LectureDesChamps {
  champsAVerifier: string[];
  raisons: Record<string, RaisonDeLecture>;
  confianceGlobale: number | null;
}

const RIEN_A_DIRE: LectureDesChamps = { champsAVerifier: [], raisons: {}, confianceGlobale: null };

/** Le contrôle `confiance_lecture` du DERNIER jugement de la DERNIÈRE lecture, s'il existe. */
async function confianceDuDernierJugement(
  db: Requete,
  pieceId: string,
): Promise<
  | {
      statut: string;
      preuves?: { champs?: unknown; aRelire?: unknown; etats?: unknown; globale?: unknown };
    }
  | undefined
> {
  const { rows } = await db.query<{ controles: unknown }>(
    `select a.controles
       from capture.analyses a
       join lateral (select id from capture.extractions x
                      where x.piece_id = a.piece_id order by created_at desc limit 1) e
         on e.id = a.extraction_id
      where a.piece_id = $1
      order by a.created_at desc limit 1`,
    [pieceId],
  );
  const controles = rows[0]?.controles;
  if (!Array.isArray(controles)) return undefined;
  return controles.find(
    (
      c,
    ): c is {
      statut: string;
      preuves?: { champs?: unknown; aRelire?: unknown; etats?: unknown; globale?: unknown };
    } =>
      typeof c === "object" && c !== null && (c as { code?: unknown }).code === "confiance_lecture",
  );
}

/**
 * L'état de chaque champ tel que le dernier jugement l'a posé (`lecture-par-champ.ts`) : `null`
 * pour un jugement d'avant les états, ou sans jugement. Rien n'est recalculé.
 */
export async function etatsDuDernierJugement(
  db: Requete,
  pieceId: string,
): Promise<Record<string, { etat?: unknown; preuve?: unknown }> | null> {
  const etats = (await confianceDuDernierJugement(db, pieceId))?.preuves?.etats;
  return typeof etats === "object" && etats !== null && !Array.isArray(etats)
    ? (etats as Record<string, { etat?: unknown; preuve?: unknown }>)
    : null;
}

/**
 * Les champs à vérifier, tels que le DERNIER jugement de la DERNIÈRE lecture les a posés (contrôle
 * `confiance_lecture`), avec leur raison, et la confiance globale quand c'est elle qui abaisse des
 * champs.
 *
 * ANO-025 : un émetteur mal lu s'affichait avec la coche « source », sans aucun signal. Le moteur
 * savait — le contrôle le nommait dans ses preuves — mais l'écran ne le recevait pas.
 *
 * Pilote, « Facture achat 2026/142 » : l'inverse. La confiance globale de la désignation (0,50, sous
 * la réserve) faisait nommer quinze champs, dont l'émetteur, la date et la TVA, qui étaient justes.
 * Le jugement dit désormais l'état de chaque champ (`etats`, `lecture-par-champ.ts`) : prouvé par le
 * calcul, recoupé, ou cité d'un jeton bien lu ; sinon à vérifier, avec sa raison. Seuls ceux-là
 * sortent ; la confiance globale sort à part.
 *
 * Rien n'est recalculé ici : on rend ce que le jugement déterministe a posé, seuils de la base
 * compris. Un jugement d'une lecture plus ancienne ne dit rien de la lecture courante : il est
 * ignoré. Un jugement posé avant `etats` garde sa liste — par prudence, rien n'est caché.
 */
export async function lectureDesChamps(db: Requete, pieceId: string): Promise<LectureDesChamps> {
  const confiance = await confianceDuDernierJugement(db, pieceId);
  if (!confiance) return RIEN_A_DIRE;
  const preuves = confiance.preuves;
  const confianceGlobale = typeof preuves?.globale === "number" ? preuves.globale : null;
  const etats = preuves?.etats;
  // Un jugement conforme dit aussi ses états depuis le 8 décembre 2026 : un montant que le total ne
  // ferme pas y est « à vérifier », même bien lu. Sans eux (jugement plus ancien), rien à dire.
  if (typeof etats === "object" && etats !== null && !Array.isArray(etats)) {
    const aVerifier = Object.entries(etats as Record<string, unknown>).filter(
      ([, e]) =>
        typeof e === "object" && e !== null && (e as { etat?: unknown }).etat === "a_verifier",
    );
    return {
      champsAVerifier: aVerifier.map(([champ]) => champ),
      raisons: Object.fromEntries(
        aVerifier.flatMap(([champ, e]) => {
          const raison = (e as { raison?: unknown }).raison;
          return estUneRaisonDeLecture(raison) ? [[champ, raison]] : [];
        }),
      ),
      confianceGlobale,
    };
  }
  if (confiance.statut === "conforme") return RIEN_A_DIRE;
  // Une anomalie nomme ses champs bloquants dans `champs`, et TOUS les champs
  // sous la réserve dans `aRelire` (jugements posés depuis le 22 octobre 2026).
  const champs = preuves?.aRelire ?? preuves?.champs;
  return {
    champsAVerifier: Array.isArray(champs)
      ? champs.filter((x): x is string => typeof x === "string")
      : [],
    raisons: {},
    confianceGlobale,
  };
}

/** Les champs à vérifier du dernier jugement (voir `lectureDesChamps`). */
export async function champsAVerifier(db: Requete, pieceId: string): Promise<string[]> {
  return (await lectureDesChamps(db, pieceId)).champsAVerifier;
}

/** Ce que la proposition rend de la confiance de lecture : seulement ce qui se dit. */
function lecturePourLEcran(l: LectureDesChamps, corriges: ChampCorrige[]) {
  return {
    champsAVerifier: l.champsAVerifier,
    raisonsDeLecture: l.raisons,
    confianceGlobale: l.confianceGlobale,
    champsCorriges: corriges,
  };
}

/**
 * Les précisions qui CORRIGENT la lecture, hors montants : le nom de l'émetteur ou du client, la date d'une
 * pièce qui n'en portait pas, son type et son côté. Des noms de schéma, pas des valeurs métier.
 */
const CHAMPS_CORRIGEABLES = ["issuer", "client", "document_date", "document_kind", "sens"] as const;

/**
 * LES CHAMPS QUE LA PERSONNE A CORRIGÉS (8 décembre 2026).
 *
 * La lecture de l'écran ne disait « corrigé » que pour l'émetteur : une TVA corrigée s'affichait
 * « source » ou restait « à vérifier », et la vue détail parlait une autre langue (« Saisi par i »).
 * Un seul état, dit par le serveur à partir des précisions (R7 : la lecture reste intacte) : quel
 * champ, et qui — « vous », ou le nom de l'autre personne, tel que la base le rend à qui lit la
 * pièce (`app.auteur_d_une_precision`). Le verdict reste celui du jugement (`champsAVerifier`).
 */
async function champsCorriges(db: Requete, pieceId: string): Promise<ChampCorrige[]> {
  const { rows } = await db.query<{
    champ: string;
    par: string | null;
    de_vous: boolean | null;
    confirme: boolean | null;
  }>(
    `select distinct on (champ) champ, app.auteur_d_une_precision(id) as par,
            decided_by = auth.uid() as de_vous,
            -- Le client n'est pas dans l'extraction : son nom lu est un champ de la grille.
            case when champ = 'client'
                 then valeur = (select l.valeur from capture.champs_lus l
                                 where l.id = app.champ_client_lu($1))
                 else app.precision_confirme_la_lecture(id)
            end as confirme
       from precisions_v
      where piece_id = $1 and (app.est_un_champ_de_lecture(champ) or champ = any($2::text[]))
      order by champ, decided_at desc`,
    [pieceId, CHAMPS_CORRIGEABLES],
  );
  return rows.map((r) => ({
    champ: r.champ,
    par: r.par,
    parVous: r.de_vous === true,
    confirme: r.confirme === true,
  }));
}

export async function propositionDePiece(
  db: Requete,
  pieceId: string,
  dateSaisie: string | null = null,
): Promise<PropositionDePiece> {
  let resultat: PropositionDePiece;
  try {
    const r = await proposerDepuisLeJugement(db, pieceId, dateSaisie);
    resultat = {
      ...r,
      ...lecturePourLEcran(await lectureDesChamps(db, pieceId), await champsCorriges(db, pieceId)),
    };
  } catch (e) {
    if (e instanceof PackUnavailable) resultat = await propositionHorsDuReferentiel(db, pieceId, e);
    else if (e instanceof LiaisonObligatoire) resultat = await refusSansLiaison(db, e.role);
    else throw e;
  }
  const sensOrigine = await origineDuSens(db, pieceId);
  // Une pièce sans sens (un relevé, un procès-verbal) n'a pas de devise à choisir.
  const devise = sensOrigine === null ? null : await deviseARevoir(db, pieceId);
  const solde = devise ? await soldeEnDevise(db, pieceId) : null;
  return {
    ...resultat,
    sensOrigine,
    ...(devise ? { devise } : {}),
    ...(solde ? { soldeEnDevise: solde } : {}),
  };
}

/**
 * La facture en devise (celle-ci, ou celle que cet avoir annule) que ses règlements et ses avoirs
 * inscrits soldent dans sa devise, sans solder le compte du tiers. `null` : rien à dire.
 */
async function soldeEnDevise(
  db: Requete,
  pieceId: string,
): Promise<NonNullable<PropositionDePiece["soldeEnDevise"]> | null> {
  const { rows } = await db.query<NonNullable<PropositionDePiece["soldeEnDevise"]>>(
    `select d.compte_tiers as compte,
            round(abs(d.valeur_ouverte - d.valeur_avoirs), d.decimales)::text as montant,
            d.devise, d.vers_devise as "versDevise"
       from (select app.version_courante($1) as id) p
      cross join lateral app.dette_en_devise(coalesce(app.facture_de_l_avoir(p.id), p.id)) d
      where d.origine_ouverte = d.avoirs and d.valeur_ouverte <> d.valeur_avoirs`,
    [pieceId],
  );
  return rows[0] ?? null;
}

/**
 * La devise que le dernier jugement de la dernière lecture a retenue, et les devises que la
 * personne peut dire à la place. `null` : ce jugement ne dit pas d'où elle vient.
 */
async function deviseARevoir(db: Requete, pieceId: string): Promise<DeviseDeLaProposition | null> {
  const { rows } = await db.query<{
    devise: string | null;
    origine: OrigineDeLaDevise | null;
    dossier: string;
    choix: string[];
  }>(
    `select a.normalisation ->> 'devise' as devise,
            a.normalisation -> 'origineDeLaDevise' as origine,
            o.currency as dossier,
            (select array_agg(d.code order by d.code <> o.currency, d.code collate "C")
               from ref.devises d) as choix
       from capture.pieces p
       join identity.organizations o on o.id = p.tenant_id
       join lateral (select id from capture.extractions x
                      where x.piece_id = p.id order by x.created_at desc limit 1) e on true
       join lateral (select y.normalisation from capture.analyses y
                      where y.piece_id = p.id and y.extraction_id = e.id
                      order by y.created_at desc limit 1) a on true
      where p.id = $1`,
    [pieceId],
  );
  const r = rows[0];
  if (!r?.origine) return null;
  const { source, aConfirmer, imprimees } = r.origine;
  return {
    code: aConfirmer ? null : r.devise,
    origine: aConfirmer ? null : source === "imprimee" ? "lue" : source,
    dossier: r.dossier,
    imprimees,
    choix: r.choix,
  };
}

/**
 * D'où vient le sens (achat ou vente) que la proposition retient (recette du 14 novembre 2026,
 * décision du dirigeant) :
 *   - `declare` : la PME l'a déclaré à l'import, rien ne l'a confirmé ni lu ;
 *   - `lu`      : la lecture a trouvé ce sens sur la pièce, rien ne l'a confirmé ;
 *   - `confirme`: une personne l'a tranché (PME, ou comptabilité), par une précision.
 * `null` : aucun sens n'est retenu, ou le type n'en a pas (un relevé, un procès-verbal : la revue
 * leur demandait « Achat ou Vente ? », 24 décembre 2026). Une seule lecture, qui ne rend que
 * l'origine.
 */
async function origineDuSens(db: Requete, pieceId: string): Promise<OrigineDuSens | null> {
  const { rows } = await db.query<{
    document_kind: string | null;
    statut: string | null;
    lu: string | null;
    selon_le_cote: boolean;
    porte_ecriture: boolean;
    cote_dit: string | null;
    cote_propose: string | null;
    cote_declare: string | null;
  }>(
    `select p.document_kind, p.document_kind_statut as statut, x.payload ->> 'document_kind' as lu,
            coalesce(t.dossier_si_vente is not null, false) as selon_le_cote,
            coalesce(t.porte_ecriture, false) as porte_ecriture,
            (select q.valeur from capture.precisions q where q.piece_id = p.id and q.champ = 'sens'
              order by q.decided_at desc limit 1) as cote_dit,
            (select q.valeur from capture.precisions q
              where q.piece_id = p.id and q.champ = 'sens_propose'
              order by q.decided_at desc limit 1) as cote_propose,
            p.cote_declare
       from capture.pieces p
       left join ref.document_types t on t.code = p.document_kind
       left join lateral (select payload from capture.extractions e
                           where e.piece_id = p.id order by e.created_at desc limit 1) x on true
      where p.id = $1`,
    [pieceId],
  );
  const r = rows[0];
  if (!r || r.document_kind === null) return null;
  /*
   * Un avoir : son type confirmé ne dit pas son côté (22 novembre 2026). Le côté dit par
   * une personne est confirmé ; proposé par la PME, il est déclaré ; sinon, lu.
   */
  if (r.selon_le_cote) {
    if (r.cote_dit) return "confirme";
    if (r.cote_propose) return "declare";
    if (r.lu === "facture_achat" || r.lu === "facture_vente") return "lu";
    return r.cote_declare ? "declare" : null;
  }
  if (!r.porte_ecriture) return null;
  if (r.statut === "confirme") return "confirme";
  if (r.statut === "a_confirmer") return r.lu === r.document_kind ? "lu" : "declare";
  return null;
}

/**
 * Une pièce datée hors de tout pack ne se juge pas : le plus souvent, sa date
 * est mal lue (recette, pièce 042 : une 400 et la phrase française du refus).
 * Ce n'est ni une panne ni un refus du geste : la proposition le dit par son
 * code, et la date en cause, que l'écran du cabinet traduit.
 */
export async function propositionHorsDuReferentiel(
  db: Requete,
  pieceId: string,
  e: PackUnavailable,
): Promise<PropositionDePiece> {
  return {
    ok: false,
    ...refusDit(phrase("jugement.r.hors_pack", { date: e.at })),
    raisonCode: "date_hors_referentiel",
    dateHorsReferentiel: e.at,
    ...lecturePourLEcran(await lectureDesChamps(db, pieceId), await champsCorriges(db, pieceId)),
  };
}

/** Ce que le jugement a posé, et ce que la personne a dit, pour proposer. */
export interface JugementAProposer {
  pieceId: string;
  payload: Record<string, unknown>;
  verdict: string;
  motifs: Array<{ motif: string; code?: string; dites?: readonly Dit[] }> | null;
  normalisation: ResultatNormalisation;
  /** Le sens confirmé par une personne, s'il l'a été. */
  sensDit: string | null;
  /** La date retenue : lue, à défaut enregistrée ou saisie. */
  date: string | null;
  /**
   * Les contrôles du jugement : celui du cours de change dit, pour une pièce
   * en devise, le cours qui la convertit — ou celui qui manque. Nuls pour un
   * jugement qui ne les porte pas.
   */
  controles: ReadonlyArray<
    Pick<ResultatControle, "code" | "statut" | "motif" | "preuves"> &
      // Absentes d'un jugement d'avant les clés.
      Partial<Pick<ResultatControle, "dites">>
  > | null;
  /**
   * Ce que le cabinet a dit du timbre imprimé sur un avoir (`ref.qualifications_du_timbre_d_avoir`,
   * 13 décembre 2026) ; nul ou absent : rien n'est dit, le timbre n'est pas extourné.
   */
  timbreDeLAvoir?: { signe: -1 | 0 | 1; imposeExtourne: boolean } | null;
  /** L'usage du véhicule dit par la comptabilité (`ref.usages_du_vehicule`) ; nul : rien n'est dit. */
  usageDuVehicule?: string | null;
}

/** Le référentiel daté de la proposition : le pack, à la date de la pièce. */
export interface ReferentielDeLaProposition {
  packVersionId: string;
  /** La devise du dossier : celle de ses livres. */
  deviseDuDossier: string;
  /** L'exposant de la devise de la pièce (`ref.devises`). */
  decimales: number;
  /** L'exposant de la devise du dossier (`ref.devises`) : celui d'une pièce convertie. */
  decimalesDuDossier: number;
  confianceReserve: number;
  confianceBloquante: number;
  taxRates: TaxRate[];
  mappings: Array<AccountMapping & SensConnu>;
  fiscalCharges: Array<FiscalCharge & SensConnu>;
  /**
   * Le compte de la nature de chaque article d'un achat (`comptesDesArticlesDAchat`),
   * dans l'ordre des articles lus ; nul quand la nature ne se reconnaît pas. La liste
   * elle-même est nulle quand l'appelant ne juge pas les natures (la mesure de la fabrique,
   * sans base) : le compte du paramétrage reste alors, sans réserve.
   */
  comptesDesAchats: ReadonlyArray<ArticleDAchat> | null;
  /** Les rôles d'un achat à l'actif ; nul quand aucun article ne l'est, ou sans liaison au plan. */
  comptesDeLActif: { compteTva: string; compteTiers: string } | null;
  tvaNonDeductible: boolean;
  /**
   * Ce que le référentiel dit d'une TVA payée et non déduite : son code, le libellé de sa ligne,
   * les usages d'un véhicule, et la part que ce dossier déduit s'il n'est assujetti qu'en partie.
   * Nul : le pack n'en dit rien, la TVA se déduit et le contrôle garde sa réserve.
   */
  tvaAuCout: ReglesDeTvaAuCout | null;
  /**
   * Les droits hors TVA qu'un achat incorpore au coût, selon le réglage du
   * cabinet (`fodec.traitement`, `droitsAuCout`). Vide : le compte du pack.
   */
  droitsAuCout: readonly string[];
  /**
   * Les comptes de vente par nature d'article (`ventes.compte`, 1er novembre
   * 2026) ; nul quand le pack ne porte pas le réglage : le compte unique du
   * paramétrage, comme avant.
   */
  ventes: VentesDuDossier | null;
  /**
   * Le barème daté du timbre et la catégorie de l'émetteur (`timbre.bareme`
   * = `bareme_date`, 1er novembre 2026) ; nul : le droit standard seul
   * (`fixe_1d`, ou un pack qui ne porte pas le réglage).
   */
  timbre: TimbreDeLaPiece | null;
  /**
   * Un avoir lié : sa facture d'origine, l'écriture de celle-ci et le
   * traitement du cabinet ; nul pour une pièce qui n'est pas un avoir.
   */
  avoir: AvoirAProposer | null;
}

/** Les règles d'une TVA non déductible, telles que le référentiel et la fiche fiscale les disent. */
interface ReglesDeTvaAuCout {
  code: string;
  libelle: string;
  usagesDuVehicule: ReadonlyArray<{ code: string; motif: string | null; parDefaut: boolean }>;
  prorata: { deductible: string; motif: string } | null;
}

/** Ce que la proposition d'un avoir lit en base : la facture d'origine, et comment l'écrire. */
interface AvoirAProposer {
  /** La facture, son lien, ou ce qui manque. */
  origine: FactureDOrigine;
  /**
   * L'écriture prise en charge de la facture : son journal, sa devise, ses
   * lignes rangées, et les droits que la lecture de la facture porte (un droit
   * porté au coût s'y retrouve, `ecritureDAvoir`).
   */
  ecriture: {
    journal: string;
    devise: string;
    lignes: LigneDeLaFacture[];
    droits: DroitDeLaFacture[];
    /** Les lignes rangées des autres avoirs vivants déjà comptabilisés sur elle (MAL-05). */
    dejaRepris: LigneDeLaFacture[];
    /**
     * Une facture en devise : ses lignes sont dans SA devise, et voici ce qui porte l'avoir dans
     * les livres (`avoirDansLesLivres`). Nul dans la devise du dossier.
     */
    change: {
      faits: FaitsDeLAvoir;
      facture: CoursDUnePart & { date: string | null };
      comptes: ComptesDeLAvoir;
      comptesDeTva: ReadonlySet<string>;
      /** Nul : aucune TVA retenue au paiement. */
      tvaRetenue: TvaARestituer[] | null;
    } | null;
  } | null;
  /** L'extourne, le rabais, ou selon l'avoir (`avoirs.ecriture`). */
  traitement: EcritureDAvoir;
  /** Le compte des RRR par préfixe du compte d'origine (`ref.comptes_de_rabais`), résolu. */
  comptesDeRabais: ReadonlyArray<{ prefixe: string; compte: string }>;
}

/**
 * Le jugement refuse-t-il, avant tout référentiel ? Le verdict d'abord, puis
 * des montants que la normalisation n'a pas retenus. Pure.
 */
function refusDuJugement(j: JugementAProposer): PropositionDePiece | null {
  const { verdict, normalisation: n } = j;
  // Les taux que la personne choisit (`ResultatNormalisation.tauxAChoisir`) : l'écran les offre.
  const aChoisir = n.tauxAChoisir?.length ? { tauxAChoisir: n.tauxAChoisir } : {};
  if (!autoriseUneEcriture(verdict))
    return {
      ok: false,
      verdict,
      verdictCode: codeDuVerdict(verdict),
      ...ditAinsi([
        rienNeSePropose(phrase("jugement.r.verdict", { verdict: verdictDit(verdict) })),
        ...(j.motifs ?? []).flatMap((m): readonly Dit[] => m.dites ?? [m.motif]),
      ]),
      // Les CODES des contrôles en défaut : l'écran branche dessus (le geste
      // « confirmer le sens », 20 octobre 2026), jamais sur la phrase.
      controlesEnDefaut: (j.motifs ?? [])
        .map((m) => m.code)
        .filter((c): c is string => typeof c === "string"),
      ...aChoisir,
    };
  // Des montants justes dans une devise que rien ne prouve : l'écriture attend une personne.
  if (n.origineDeLaDevise?.aConfirmer)
    return {
      ok: false,
      verdict,
      verdictCode: codeDuVerdict(verdict),
      ...refusDit(phrase("jugement.r.devise_a_confirmer")),
      raisonCode: "devise_a_confirmer",
    };
  if (n.etat !== "tranche" && n.etat !== "non_verifie")
    return {
      ok: false,
      verdict,
      verdictCode: codeDuVerdict(verdict),
      ...ditAinsi([phrase("jugement.rien", { raison: n.dites ?? n.raison })]),
      raisonCode: "montants",
      ...aChoisir,
    };
  return null;
}

/**
 * La devise de la pièce, telle que le JUGEMENT l'a décidée (`deviseDeLaPiece`,
 * `analyse.ts`), et nulle autre : relire `payload.currency ?? dossier` ici
 * rendait « 100,00 € » en dinars (revue de la PR 144).
 *
 * Un jugement posé avant le 30 octobre 2026 ne la porte pas : il garde la
 * règle sous laquelle il a été rendu, et `REGLES_DU_JUGEMENT` le date — le
 * rejeu aux règles du jour (`rejugerLaPiece`) le refait. Le refaire ICI, à
 * l'ouverture, toucherait une pièce dont l'écriture est déjà au journal.
 */
function deviseDuJugement(
  n: ResultatNormalisation,
  payload: unknown,
  deviseDuDossier: string,
): string | null {
  if (n.devise !== undefined) return n.devise;
  return (payload as { currency?: string | null }).currency ?? deviseDuDossier;
}

/** Les preuves du contrôle `cours_de_change` (`controles.ts`), telles qu'il les pose. */
interface PreuvesDuCours {
  devise: string;
  versDevise: string;
  jour: string | null;
  source?: string;
  ecart?: string;
  cours: CoursLu | null;
}

/**
 * Le cours qu'a lu le jugement d'une pièce en devise, prêt pour la
 * conversion — ou le refus qui nomme ce qui manque. Pure.
 *
 * Un jugement d'avant le 31 octobre 2026 ne porte pas le contrôle : il se
 * refuse comme alors (« montant converti à saisir »), et le rejeu aux règles
 * du jour (`REGLES_DU_JUGEMENT`) le refait.
 */
function coursDuJugement(
  j: JugementAProposer,
  devise: string | null,
  r: ReferentielDeLaProposition,
):
  | { ok: true; conversion: NonNullable<Parameters<typeof buildProposal>[0]["conversion"]> }
  | {
      ok: false;
      raison: string;
      dites: readonly Dit[];
      raisonCode: "devise" | "taux_de_change";
      coursASaisir?: CoursASaisir;
    } {
  const controle = (j.controles ?? []).find((c) => c.code === "cours_de_change");
  if (!controle)
    return {
      ok: false,
      ...refusDit(
        phrase("jugement.r.conversion_a_saisir", {
          devise: devise ?? "",
          vers: r.deviseDuDossier,
        }),
      ),
      raisonCode: "devise",
    };
  const p = controle.preuves as unknown as PreuvesDuCours;
  if (controle.statut !== "reserve" || !p.cours || !p.ecart)
    return {
      ok: false,
      ...ditAinsi([phrase("jugement.rien", { raison: controle.dites ?? controle.motif })]),
      raisonCode: "taux_de_change",
      ...(p.jour && p.source
        ? {
            coursASaisir: {
              devise: p.devise,
              versDevise: p.versDevise,
              jour: p.jour,
              source: p.source,
            },
          }
        : {}),
    };
  return {
    ok: true,
    conversion: {
      vers: { code: r.deviseDuDossier, decimals: r.decimalesDuDossier },
      cours: {
        id: p.cours.id,
        date: p.cours.date,
        source: p.cours.source,
        taux: p.cours.taux,
        unite: p.cours.unite,
      },
      ecart: p.ecart,
    },
  };
}

/**
 * Composer l'écriture d'un jugement qui l'autorise : montants IMPRIMÉS et
 * normalisés, référentiel daté, moteur du Socle. Pure — c'est la chaîne même
 * que `propositionDePiece` sert, et que la mesure des propositions joue.
 */
export function composerLaProposition(
  j: JugementAProposer,
  r: ReferentielDeLaProposition,
): PropositionDePiece {
  const refus = refusDuJugement(j);
  if (refus) return refus;
  const { verdict, normalisation: n } = j;
  const dec = r.decimales;
  const m = n.montants;
  const payload = j.payload as {
    lines?: Array<Record<string, unknown>>;
    other_charges?: Array<Record<string, unknown>>;
  };
  /*
   * UNE PIÈCE EN DEVISE NE S'INSCRIT PAS TELLE QUELLE (30 octobre 2026).
   *
   * Une facture en euros d'un dossier tenu en dinars partait au journal avec
   * ses montants en euros, dans des livres en dinars : équilibrée, plausible,
   * fausse. La conversion demande le cours que la règle de change désigne ;
   * on ne le devine pas. Le jugement l'a lu (contrôle `cours_de_change`) :
   * avec lui, l'écriture se compose convertie (31 octobre 2026) ; sans lui,
   * rien ne se propose, et la raison nomme le cours à saisir.
   */
  const devise = deviseDuJugement(n, j.payload, r.deviseDuDossier);
  if (devise === null)
    return {
      ok: false,
      verdict,
      verdictCode: codeDuVerdict(verdict),
      ...refusDit(phrase("jugement.r.devise_non_decidee")),
      raisonCode: "devise",
    };
  const change = devise === r.deviseDuDossier ? null : coursDuJugement(j, devise, r);
  const estUnAvoir = (j.controles ?? []).some(
    (c) => c.code === "nature_piece" && c.preuves["avoir"] === true,
  );
  // Un avoir prend le cours de sa facture : le sien ne lui manque que pour une part à rendre.
  if (change && !change.ok && !estUnAvoir)
    return { verdict, verdictCode: codeDuVerdict(verdict), ...change };
  /*
   * Le taux que la facture prouve (`analyse.ts`) : la ligne qui le porte est
   * posée, ou son code corrigé — jamais en silence, la déduction est au
   * jugement et sa réserve au verdict.
   */
  const tauxDeduit = (i: number) =>
    (n.deduits ?? []).find((d) => d.champ === `lines[${i}].tax_code`);
  /*
   * Une ligne seule dont le taux se déduit est POSÉE même si la lecture n'en a
   * aucune ; plusieurs lignes sans code reçoivent chacune le leur
   * (`taux-par-ligne.ts`, OCR-44). Les lignes lues gardent tout le reste.
   */
  const lignesBrutes = payload.lines ?? [];
  const lignesLues = (lignesBrutes.length === 0 && tauxDeduit(0) ? [{}] : lignesBrutes).map(
    (l, i) => {
      const d = tauxDeduit(i);
      if (!d) return l;
      const libelleDuTaux = r.taxRates.find((t) => t.code === d.valeur)?.label;
      return { ...l, label: l["label"] || libelleDuTaux || d.valeur, tax_code: d.valeur };
    },
  );
  const droits = payload.other_charges ?? [];
  if (m.bases.length !== lignesLues.length || m.bases.some((b) => b.ht === null))
    return {
      ok: false,
      verdict,
      verdictCode: codeDuVerdict(verdict),
      ...refusDit(phrase("jugement.r.base_non_lue")),
      raisonCode: "base_non_lue",
    };
  if (m.autres.length !== droits.length || m.autres.some((a) => a === null))
    return {
      ok: false,
      verdict,
      verdictCode: codeDuVerdict(verdict),
      ...refusDit(phrase("jugement.r.droit_non_lu")),
      raisonCode: "droit_non_lu",
    };

  // La TVA de chaque taux et leur total : le calcul que la fiche montre aussi (`tva-par-taux.ts`).
  const tvaDesTaux = tvaParTaux(m)!;
  const tvas = tvaDesTaux.parTaux.map((t) => t.tva);
  const somme = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
  const totalHt = somme(m.bases.map((b) => b.ht!));
  const totalTva = tvaDesTaux.total;
  const autres = m.autres as number[];

  const normalise = {
    ...j.payload,
    // Le sens dit par la personne l'emporte sur le sens lu (ANO-LIVE-002/004),
    // comme dans l'analyse : le dirigeant sait s'il a payé ou encaissé.
    ...(j.sensDit ? { document_kind: j.sensDit } : {}),
    currency: devise,
    document_date: j.date,
    lines: lignesLues.map((l, i) => ({
      ...l,
      base_ht: depuisUniteMineure(m.bases[i]!.ht!, dec),
      vat_amount: depuisUniteMineure(tvas[i]!, dec),
      ttc: depuisUniteMineure(m.bases[i]!.ht! + tvas[i]!, dec),
    })),
    other_charges: droits.map((c, i) => ({ ...c, amount: depuisUniteMineure(autres[i]!, dec) })),
    totals: {
      base_ht: depuisUniteMineure(totalHt, dec),
      vat: depuisUniteMineure(totalTva, dec),
      ttc: depuisUniteMineure(m.ttc ?? totalHt + totalTva + somme(autres), dec),
    },
  };

  /*
   * ======================================== UN AVOIR LIÉ À SA FACTURE (1er novembre 2026)
   *
   * Le jugement l'a reconnu (`nature_piece`, preuve `avoir`) : il s'écrit en
   * contre-passation de l'écriture prise en charge de sa facture d'origine,
   * aux montants qu'IL imprime (`ecritureDAvoir`). Sans facture rattachée ou
   * comptabilisée, rien ne se propose, et la raison le dit.
   */
  /*
   * L'AVOIR SANS FACTURE D'ORIGINE (règle du dirigeant, 13 décembre 2026) : il ne bloque pas.
   * Sans facture rattachée ou comptabilisée, il s'écrit comme l'inverse d'une facture de son
   * côté, à ses propres montants, en réserve « facture d'origine non rattachée » : un solde
   * provisoire négatif est normal. Rattachée, la facture fait passer à la contre-passation liée.
   */
  let avoirSansFacture: FactureDOrigine | null = null;
  /*
   * LE TIMBRE D'UN AVOIR (décision du dirigeant, 13 décembre 2026 ; CDET art. 117 et 119) :
   * exigible à l'émission de la facture, il ne s'extourne jamais par défaut, lié ou non. Le droit
   * PAR PIÈCE du pack (`fixedAmount`, `basis = 'per_document'`) imprimé sur l'avoir reste hors de
   * l'écriture tant que le cabinet ne l'a pas qualifié ; la réserve le dit, sans bloquer « Valider ».
   */
  const parPiece = new Set(
    r.fiscalCharges.filter((c) => c.fixedAmount !== null).map((c) => c.code),
  );
  const imprimes = droits.map((c, i) => ({
    code: String(c["code"]),
    montant: depuisUniteMineure(autres[i]!, dec),
  }));
  const timbreDeLAvoir = estUnAvoir
    ? horsDeLaReprise({ droits: imprimes, ttc: normalise.totals.ttc }, parPiece, dec)
    : null;
  const imprimeUnTimbre = timbreDeLAvoir !== null && timbreDeLAvoir.retires.length > 0;
  const qualifie = imprimeUnTimbre ? (j.timbreDeLAvoir ?? null) : null;
  /*
   * La qualification ne s'applique que si elle CONCORDE avec le net que l'avoir imprime (décision
   * du dirigeant, 13 décembre 2026, 14 h 37) ; sinon, ou si le sens est ambigu, l'écriture reste
   * hors timbre et la réserve « timbre discordant » le dit. Rien ne bloque, rien ne s'ajuste.
   */
  const concorde =
    qualifie !== null && leTimbreConcorde(timbreDeLAvoir!.retires, qualifie.signe, dec);
  const signe = concorde ? qualifie!.signe : 0;
  const reprendLeTimbre = signe === 1;
  const reservesDuTimbre: ReserveDeProposition[] = !imprimeUnTimbre
    ? []
    : qualifie === null
      ? [{ code: "timbre_a_qualifier" }]
      : concorde
        ? []
        : [{ code: "timbre_discordant" }];
  /*
   * Le nouveau timbre, à la charge de l'acheteur : le droit du côté du tiers (6654 au débit à
   * l'achat), le tiers réduit d'autant ; le timbre de la facture d'origine reste.
   */
  const nouveauTimbre = (p: PropositionDePiece): PropositionDePiece => {
    if (!p.ok || signe !== -1 || !p.proposition) return p;
    // Dans une autre devise, le timbre du dossier ne se retranche pas d'un net imprimé en devise.
    if (change)
      return { ...p, reserves: [...(p.reserves ?? []), { code: "timbre_discordant" as const }] };
    const sensDeLAvoir = String(normalise.document_kind);
    const tiers = r.mappings.find((x) => x.documentKind === sensDeLAvoir)?.counterpartyAccount;
    const droitsDuPack = timbreDeLAvoir!.retires.map((d) =>
      r.fiscalCharges.find((c) => c.code === d.code && c.documentKind === sensDeLAvoir),
    );
    const ecriture =
      tiers && droitsDuPack.every(Boolean)
        ? avecLeNouveauTimbre(p.proposition, {
            tiers,
            droits: timbreDeLAvoir!.retires.map((d, i) => ({
              compte: droitsDuPack[i]!.accountCode,
              libelle: droitsDuPack[i]!.label,
              montant: d.montant,
            })),
            decimales: dec,
          })
        : null;
    return ecriture
      ? { ...p, proposition: ecriture }
      : { ...p, reserves: [...(p.reserves ?? []), { code: "timbre_discordant" as const }] };
  };
  const avecLesReservesDuTimbre = (p: PropositionDePiece): PropositionDePiece => {
    const q = nouveauTimbre(p);
    return q.ok && reservesDuTimbre.length > 0
      ? { ...q, reserves: [...(q.reserves ?? []), ...reservesDuTimbre] }
      : q;
  };
  if (estUnAvoir) {
    const credite = reprendLeTimbre
      ? { droits: imprimes, ttc: normalise.totals.ttc }
      : timbreDeLAvoir!;
    const lie = avecLesReservesDuTimbre(
      proposerLAvoir(j, r, {
        verdict,
        devise,
        jour: change,
        normalise,
        bases: m.bases.map((b, i) => ({
          code: String(lignesLues[i]!["tax_code"]),
          ht: depuisUniteMineure(b.ht!, dec),
          tva: depuisUniteMineure(tvas[i]!, dec),
        })),
        droits: credite.droits,
        ttc: credite.ttc,
        horsReprise: reprendLeTimbre ? new Set<string>() : parPiece,
        imposeExtourne: concorde && qualifie!.imposeExtourne,
      }),
    );
    if (lie.ok || lie.raisonCode !== "facture_d_origine") return lie;
    avoirSansFacture = lie.avoir ?? {
      facture: null,
      origine: null,
      lie: false,
      manque: "introuvable",
    };
  }
  // Ce qui s'écrit : l'avoir sans facture, sans son timbre tant qu'il n'est pas repris ; le
  // total crédité est celui que l'avoir imprime, moins ce timbre (jamais un ajustement).
  const horsDeLEcriture =
    avoirSansFacture && !reprendLeTimbre && timbreDeLAvoir && timbreDeLAvoir.retires.length > 0
      ? timbreDeLAvoir
      : null;
  // Les droits imprimés qui s'écrivent, par leur rang dans la lecture.
  const gardes = droits
    .map((c, i) => ({ code: String(c["code"]), i }))
    .filter((d) => !horsDeLEcriture?.retires.some((x) => x.code === d.code));
  const aEcrire = horsDeLEcriture
    ? {
        ...normalise,
        other_charges: gardes.map((d) => normalise.other_charges[d.i]!),
        totals: { ...normalise.totals, ttc: horsDeLEcriture.ttc },
      }
    : normalise;

  /*
   * Une vente : le compte de chaque ligne, par la nature de ce qu'elle vend
   * (`ventes.compte`). Ce qui ne se prouve pas laisse le compte à choisir, avec sa réserve.
   */
  const sens = normalise.document_kind;
  const ventes =
    sens === "facture_vente" && r.ventes
      ? ventilerLesVentes({
          lignes: lignesLues.map((l, i) => ({ code: String(l["tax_code"]), ht: m.bases[i]!.ht! })),
          articles:
            (j.payload as { articles?: Parameters<typeof ventilerLesVentes>[0]["articles"] })
              .articles ?? [],
          exposant: dec,
          enDevise: change !== null,
          ventes: r.ventes,
        })
      : null;

  /*
   * Un achat : le compte de chaque ligne, par la nature de ce qu'il achète
   * (familles de charges). Ce qui ne se prouve pas laisse le compte à choisir, avec sa
   * réserve : il partait au 601, achats de matières premières, pour une domiciliation.
   */
  // Les articles inscrits (`natures_de_l_achat`) portent leur nature ; le code de
  // taxe de chacun vient de la lecture, quand les deux listes se répondent.
  const articlesLus = (
    (j.payload as { articles?: Parameters<typeof ventilerLesVentes>[0]["articles"] }).articles ?? []
  ).filter((a) => a.designation?.trim());
  const { inscrits, compteDeLaPiece } = naturesInscrites(r.comptesDesAchats ?? []);
  const memesArticles =
    articlesLus.length === inscrits.length &&
    articlesLus.every((a, i) => a.designation!.trim() === inscrits[i]!.designation!.trim());
  const repliDesAchats = r.mappings
    .filter((x) => x.documentKind === "facture_achat")
    .map((x) => x.mainAccount)
    .sort()[0];
  const achats =
    sens !== "facture_achat" || !repliDesAchats
      ? null
      : compteDeLaPiece
        ? {
            ventilation: lignesLues.map(() => [{ account_code: compteDeLaPiece, montant: null }]),
            reserve: null,
          }
        : ventilerParCompte({
            code: "nature_de_charge",
            lignes: lignesLues.map((l, i) => ({
              code: String(l["tax_code"]),
              ht: m.bases[i]!.ht!,
            })),
            articles: inscrits.map((a, i) => ({
              ...a,
              tax_code: memesArticles ? (articlesLus[i]!.tax_code ?? null) : null,
            })),
            exposant: dec,
            enDevise: change !== null,
            repli: repliDesAchats,
            // Jamais le compte du paramétrage en silence (24 décembre 2026).
            reserverSansArticle: r.comptesDesAchats !== null,
          });
  const compteUnique = (v: Ventilation | undefined) =>
    v &&
    v.every((parts) => parts.length === 1 && parts[0]!.account_code === v[0]?.[0]?.account_code)
      ? v[0]![0]!.account_code
      : null;
  const compteDesAchats = compteUnique(achats?.ventilation);

  /*
   * Le timbre au barème daté, selon la catégorie de l'émetteur
   * (`bareme-du-timbre.ts`). Une pièce en devise garde le droit standard : le
   * barème est tarifé dans la devise du dossier, son TTC ne s'y compare pas.
   */
  const timbre =
    r.timbre && change === null
      ? droitsAuBareme({
          droits: r.fiscalCharges,
          imprimes: gardes.map((d) => ({
            code: d.code,
            amount: normalise.other_charges[d.i]!.amount,
          })),
          sens: String(sens),
          ttc: aEcrire.totals.ttc,
          timbre: r.timbre,
        })
      : null;
  /*
   * La TVA qui ne se déduit pas (CTVA art. 9 et 10) : un achat qui touche un véhicule la garde au
   * coût tant que la comptabilité n'a pas dit à quoi il sert, et un assujetti partiel n'en déduit
   * que sa part. Chaque base garde alors sa ligne et son code de taxe.
   */
  const ventilationDesAchats =
    achats?.ventilation ??
    lignesLues.map(() => [{ account_code: repliDesAchats ?? "", montant: null }]);
  const vehicules = inscrits.flatMap((a) => (a.vehicule ? [a.designation!] : []));
  const auCout =
    sens === "facture_achat" && repliDesAchats && !r.tvaNonDeductible && r.tvaAuCout
      ? laTvaAuCout({
          regles: r.tvaAuCout,
          usageDit: j.usageDuVehicule ?? null,
          vises: [
            ...enListe(
              (j.controles ?? []).find((c) => c.code === "tva_exclue_a_trancher")?.preuves[
                "articles"
              ],
            ),
            ...vehicules,
          ],
          lignes: lignesLues.map((l, i) => ({
            code: String(l["tax_code"]),
            ht: m.bases[i]!.ht!,
            tva: tvas[i]!,
            comptes: ventilationDesAchats[i]!.map((x) => x.account_code),
          })),
          articles: articlesLus.map((a, i) => ({
            designation: a.designation!,
            tax_code: a.tax_code ?? null,
            total_ht: a.total_ht ?? null,
            compte: memesArticles ? inscrits[i]!.compte : null,
          })),
          exposant: dec,
        })
      : null;
  const vehicule =
    auCout?.reserve?.code !== "vehicule_a_dire" &&
    (r.comptesDesAchats ?? []).some((a) => a.usageADire);
  const reserves: ReserveDeProposition[] = [
    ...(auCout?.reserve ? [auCout.reserve] : []),
    ...(vehicule ? [{ code: "vehicule_a_dire" as const }] : []),
    ...(ventes?.reserve ? [ventes.reserve] : []),
    ...(achats?.reserve ? [achats.reserve] : []),
    ...(timbre?.reserves ?? []),
  ];

  try {
    const proposition = buildProposal({
      pieceId: j.pieceId,
      payload: aEcrire,
      taxRates: r.taxRates,
      mappings: r.mappings,
      fiscalCharges: timbre?.droits ?? r.fiscalCharges,
      compteDeNature: compteDesAchats,
      tvaNonDeductible: r.tvaNonDeductible,
      droitsAuCout: r.droitsAuCout,
      immobilisation: r.comptesDeLActif && {
        ...r.comptesDeLActif,
        comptes: (r.comptesDesAchats ?? []).flatMap((a) =>
          a.aLActif && a.compte ? [a.compte] : [],
        ),
      },
      currency: devise,
      ...(change?.ok ? { conversion: change.conversion } : {}),
      ...(ventes ? { ventilationDesBases: ventes.ventilation } : {}),
      ...(auCout?.regle
        ? { ventilationDesBases: ventilationDesAchats, tvaAuCout: auCout.regle }
        : achats && !compteDesAchats
          ? { ventilationDesBases: achats.ventilation }
          : {}),
      parametres: {
        decimals: dec,
        confianceReserve: r.confianceReserve,
        confianceBloquante: r.confianceBloquante,
      },
    });
    if (!proposition.pivot.approvable)
      return {
        ok: false,
        verdict,
        verdictCode: codeDuVerdict(verdict),
        ...ditAinsi([
          phrase("jugement.r.desequilibre", {
            motifs: proposition.pivot.motifs.map((x) =>
              phrase(
                `jugement.pivot.${x.code}`,
                Object.fromEntries(Object.entries(x.detail ?? {}).map(([k, v]) => [k, String(v)])),
              ),
            ),
          }),
        ]),
        /*
         * Une pièce en devise qui imprime un droit que le pack FIXE dans la
         * devise du dossier (le timbre) : ce n'est pas ce droit-là. La raison
         * se dit en propre, pas comme un déséquilibre quelconque.
         */
        raisonCode:
          change?.ok && proposition.pivot.motifs.some((x) => x.code === "FISCAL_CHARGE_MISMATCH")
            ? "droit_fixe_en_devise"
            : "desequilibre",
      };
    const aProposer = achats?.reserve
      ? sansLeCompteDeRepli(proposition, repliDesAchats!)
      : ventes?.reserve
        ? sansLeCompteDeRepli(proposition, VENTE_SANS_COMPTE)
        : proposition;
    if (avoirSansFacture)
      return avecLesReservesDuTimbre({
        ok: true,
        verdict,
        verdictCode: codeDuVerdict(verdict),
        packVersionId: r.packVersionId,
        proposition: contrePasser(aProposer),
        reserves: [...reserves, { code: "facture_d_origine_non_rattachee" }],
        avoir: { ...avoirSansFacture, traitement: "extourne" },
      });
    return {
      ok: true,
      verdict,
      verdictCode: codeDuVerdict(verdict),
      packVersionId: r.packVersionId,
      proposition: aProposer,
      ...(reserves.length > 0 ? { reserves } : {}),
    };
  } catch (e) {
    // Une conversion que le Socle refuse (facture déséquilibrée dans sa
    // devise, écart hors borne, ou qui changerait le signe d'une base).
    if (e instanceof ConversionRefusee)
      return {
        ok: false,
        verdict,
        verdictCode: codeDuVerdict(verdict),
        ...refusDit(phrase(`jugement.conversion.${e.raison}`, e.valeurs)),
        raisonCode: "conversion_refusee",
      };
    if (e instanceof LectureIncomplete)
      return {
        ok: false,
        verdict,
        verdictCode: codeDuVerdict(verdict),
        ...refusDit(phrase("jugement.r.a_completer", { champs: { champs: e.champs } })),
        raisonCode: "a_completer",
        aCompleter: [...e.champs],
      };
    if (e instanceof Error && e.message === "MISSING_ACCOUNT_MAPPING")
      return {
        ok: false,
        verdict,
        verdictCode: codeDuVerdict(verdict),
        ...refusDit(phrase("jugement.r.compte_manquant")),
        raisonCode: "compte_manquant",
      };
    throw e;
  }
}

export const enListe = (x: unknown): string[] => (Array.isArray(x) ? x.map(String) : []);

/**
 * La part d'un achat dont la TVA reste au coût, et ce que la comptabilité a encore à dire. Pure.
 *
 * Un article visé exclut sa base. Quand un taux mêle des articles visés et d'autres, leurs montants
 * doivent faire la base lue à l'unité près : sinon rien n'est réparti, et la réserve le dit.
 */
export function laTvaAuCout(p: {
  regles: ReglesDeTvaAuCout;
  usageDit: string | null;
  /** Les désignations que le jugement a reconnues (`tva_exclue_a_trancher`). */
  vises: readonly string[];
  lignes: ReadonlyArray<{ code: string; ht: number; tva: number; comptes: string[] }>;
  articles: ReadonlyArray<{
    designation: string;
    tax_code: string | null;
    total_ht: string | null;
    compte: string | null;
  }>;
  exposant: number;
}): { regle: TvaAuCout | null; reserve: ReserveDeProposition | null } {
  const vises = new Set(p.vises);
  const usages = p.regles.usagesDuVehicule;
  const usage =
    usages.find((u) => u.code === p.usageDit) ?? usages.find((u) => u.parDefaut) ?? null;
  const exclusions = new Map<
    string,
    { account_code: string; tax_code: string; e: bigint; b: bigint }
  >();
  const ajouter = (account_code: string, tax_code: string, base: bigint, exclu: boolean) => {
    const cle = `${account_code}|${tax_code}`;
    const x = exclusions.get(cle) ?? { account_code, tax_code, e: 0n, b: 0n };
    exclusions.set(cle, { ...x, b: x.b + base, e: exclu ? x.e + base : x.e });
  };
  let aRepartir = false;
  if (vises.size > 0 && usage?.motif) {
    const codeUnique = new Set(p.lignes.map((l) => l.code)).size === 1 ? p.lignes[0]!.code : null;
    for (const ligne of p.lignes) {
      if (ligne.tva === 0) continue;
      const siens = p.articles.filter((a) => (a.tax_code ?? codeUnique) === ligne.code);
      const touches = siens.filter((a) => vises.has(a.designation));
      const sansCode = p.articles.some(
        (a) => !(a.tax_code ?? codeUnique) && vises.has(a.designation),
      );
      if (touches.length === 0 && !sansCode) continue;
      if (touches.length === siens.length && !sansCode) {
        for (const compte of new Set(ligne.comptes)) ajouter(compte, ligne.code, 1n, true);
        continue;
      }
      const montants = siens.map((a) => {
        try {
          return enUnitesExactes(a.total_ht ?? "", p.exposant);
        } catch {
          return null;
        }
      });
      const unSeulCompte = ligne.comptes.length === 1 ? ligne.comptes[0]! : null;
      if (
        sansCode ||
        montants.some((x) => x === null || x < 0n) ||
        montants.reduce<bigint>((s, x) => s + x!, 0n) !== BigInt(ligne.ht) ||
        siens.some((a) => !(unSeulCompte ?? a.compte))
      ) {
        aRepartir = true;
        continue;
      }
      siens.forEach((a, i) =>
        ajouter(unSeulCompte ?? a.compte!, ligne.code, montants[i]!, vises.has(a.designation)),
      );
    }
  }
  const parts = [...exclusions.values()].filter((x) => x.e > 0n);
  const reserve: ReserveDeProposition | null = aRepartir
    ? { code: "tva_exclue_a_repartir" }
    : vises.size > 0 && p.usageDit === null && p.lignes.some((l) => l.tva !== 0)
      ? { code: "vehicule_a_dire" }
      : null;
  if (parts.length === 0 && !p.regles.prorata) return { regle: null, reserve };
  return {
    regle: {
      code: p.regles.code,
      libelle: p.regles.libelle,
      motif: usage?.motif ?? "",
      exclusions: parts.map((x) => ({
        account_code: x.account_code,
        tax_code: x.tax_code,
        exclu: String(x.e),
        base: String(x.b),
      })),
      prorata: p.regles.prorata,
    },
    reserve,
  };
}

/** L'écriture d'un avoir lié, ou le refus qui nomme ce qui manque. Pure. */
function proposerLAvoir(
  j: JugementAProposer,
  r: ReferentielDeLaProposition,
  x: {
    verdict: string;
    devise: string;
    /** Le cours du jour de l'avoir, ou ce qui manque ; nul dans la devise du dossier. */
    jour: ReturnType<typeof coursDuJugement> | null;
    normalise: Record<string, unknown>;
    bases: Array<{ code: string; ht: string; tva: string }>;
    droits: Array<{ code: string; montant: string }>;
    ttc: string;
    /** Les droits par pièce que l'avoir ne reprend pas (le timbre, 13 décembre 2026). */
    horsReprise: ReadonlySet<string>;
    /** La qualification du timbre impose l'extourne (contre-passation technique). */
    imposeExtourne: boolean;
  },
): PropositionDePiece {
  const a = r.avoir;
  const refus = (raisonCode: RaisonSansEcriture, cle: MessageKey): PropositionDePiece => ({
    ok: false,
    verdict: x.verdict,
    verdictCode: codeDuVerdict(x.verdict),
    ...refusDit(phrase(cle)),
    raisonCode,
    ...(a ? { avoir: a.origine } : {}),
  });
  const enDevise = x.devise !== r.deviseDuDossier;
  // Un avoir en devise prend le cours de sa facture : sans elle, ou dans une autre devise, rien.
  if (enDevise ? !a?.ecriture?.change : a?.ecriture && a.ecriture.devise !== x.devise)
    return refus("devise", "jugement.r.avoir_en_devise");
  // Ce qui manque se dit par le code et `avoir.manque`, que l'écran traduit.
  if (!a?.ecriture || !a.origine.facture)
    return refus("facture_d_origine", "jugement.r.avoir_sans_facture");
  const lu = ExtractV1.safeParse(x.normalise);
  if (!lu.success) return refus("a_completer", "jugement.r.avoir_incomplet");
  const e = lu.data;
  const rabais = [...a.comptesDeRabais].sort((p, q) => q.prefixe.length - p.prefixe.length);
  const ecriture = ecritureDAvoir({
    pieceId: j.pieceId,
    sens: e.document_kind,
    date: e.document_date,
    devise: x.devise,
    decimales: r.decimales,
    facture: { journal: a.ecriture.journal, lignes: a.ecriture.lignes },
    avoir: { bases: x.bases, droits: x.droits, ttc: x.ttc },
    ecriture: x.imposeExtourne ? "extourne" : a.traitement,
    compteDeRabais: (compte) => rabais.find((c) => compte.startsWith(c.prefixe))?.compte ?? null,
    contrepartie: contrepartieDuDocument(e),
    reference: referenceDuDocument(e.references),
    droitsDeLaFacture: a.ecriture.droits,
    dejaRepris: a.ecriture.dejaRepris,
    horsReprise: x.horsReprise,
  });
  if (!ecriture.ok) return refus(ecriture.refus, `jugement.r.${ecriture.refus}`);
  const change = a.ecriture.change;
  const livres = change
    ? avoirDansLesLivres({
        lignes: ecriture.lignes,
        sens: e.document_kind,
        comptesDeTva: change.comptesDeTva,
        faits: change.faits,
        facture: change.facture,
        jour: x.jour?.ok
          ? { taux: tauxUnitaire(x.jour.conversion.cours), id: x.jour.conversion.cours.id }
          : null,
        comptes: change.comptes,
        decimalesDOrigine: r.decimales,
        decimales: r.decimalesDuDossier,
      })
    : null;
  if (livres && !livres.ok)
    return livres.manque === "cours_du_jour" && x.jour && !x.jour.ok
      ? {
          verdict: x.verdict,
          verdictCode: codeDuVerdict(x.verdict),
          ...x.jour,
          avoir: a.origine,
        }
      : refus("facture_illisible", "jugement.r.facture_illisible");
  const lignes = livres?.lignes ?? ecriture.lignes;
  const reserves: ReserveDeProposition[] = [
    ...ecriture.reserves,
    ...(change?.tvaRetenue && D(change.faits.partRendue).gt(0)
      ? [{ code: "tva_retenue_a_regulariser" as const, restitution: change.tvaRetenue }]
      : []),
  ];
  return {
    ok: true,
    verdict: x.verdict,
    verdictCode: codeDuVerdict(x.verdict),
    packVersionId: r.packVersionId,
    proposition: {
      pivot: livres
        ? pivotDesLivres(ecriture.pivot, livres.lignes, r.deviseDuDossier, r.decimalesDuDossier)
        : ecriture.pivot,
      extract: e,
      journal: ecriture.journal,
      libelle: ecriture.libelle,
      lignes,
    },
    ...(reserves.length > 0 ? { reserves } : {}),
    avoir: {
      ...a.origine,
      traitement: ecriture.traitement,
      ...(change
        ? { enDevise: ceQueLAvoirAnnule(change, e.document_kind, lignes, r.deviseDuDossier) }
        : {}),
    },
  };
}

/** Le pivot d'un avoir en devise : le même, à ses lignes et ses totaux dans les livres. */
function pivotDesLivres(
  pivot: ProposalResult["pivot"],
  lignes: ProposalResult["lignes"],
  devise: string,
  decimales: number,
): ProposalResult["pivot"] {
  const total = (cote: "debit" | "credit") =>
    sommeDecimale(
      lignes.map((l) => l[cote]),
      decimales,
    );
  return {
    ...pivot,
    currency: devise,
    lines: lignes.map((l) => ({
      account_code: l.account_code,
      label: l.libelle,
      debit: l.debit,
      credit: l.credit,
      ...(l.tax_code ? { tax_code: l.tax_code } : {}),
    })),
    totals: { debit: total("debit"), credit: total("credit") },
  };
}

/** Ce que l'écran dit d'un avoir en devise, et ce que son écriture doit solder. */
function ceQueLAvoirAnnule(
  { faits, facture, comptes }: NonNullable<NonNullable<AvoirAProposer["ecriture"]>["change"]>,
  sens: AvoirEnDevise["sens"],
  lignes: ProposalResult["lignes"],
  versDevise: string,
): AvoirEnDevise {
  const tiers = lignes.find((l) => l.account_code === faits.compteTiers);
  return {
    sens,
    devise: faits.devise,
    versDevise,
    coursDeLaFacture: { taux: facture.taux, date: facture.date },
    partDue: faits.partDue,
    partRendue: faits.partRendue,
    attendu:
      tiers && D(faits.partDue).gt(0)
        ? {
            compte: faits.compteTiers,
            montant: D(tiers.debit).isZero() ? tiers.credit : tiers.debit,
            origine: faits.partDue,
            perte: comptes.perte,
            gain: comptes.gain,
          }
        : null,
  };
}

/**
 * Ce qu'un avoir lié demande à la base : sa facture d'origine — le lien posé
 * le plus récent, sinon la SEULE facture du dossier, du même sens (et, pour
 * un achat, du même fournisseur), que le numéro imprimé sur l'avoir désigne —,
 * l'écriture prise en charge de cette facture, rangée par nature, et les
 * comptes des RRR du dossier. Aucune facture n'est devinée : deux candidates,
 * ou aucune, et le cabinet la rattache.
 */
async function lireLAvoirAProposer(
  db: Requete,
  p: {
    pieceId: string;
    dossier: string;
    pack: string;
    jour: string;
    sens: string;
    references: Record<string, string>;
    traitement: EcritureDAvoir;
    /** La pièce est dans une autre devise que celle du dossier. */
    enDevise: boolean;
    /** Le libellé du pack d'un droit, que l'écriture donne à un droit lu sans libellé. */
    libelleDuDroit: (code: string) => string | null;
    decimales: number;
  },
): Promise<AvoirAProposer> {
  const sans = (origine: FactureDOrigine): AvoirAProposer => ({
    origine,
    ecriture: null,
    traitement: p.traitement,
    comptesDeRabais: [],
  });
  const { rows: liens } = await db.query<{ facture: string; origine: "numero" | "cabinet" }>(
    `select facture_piece_id as facture, origine from capture.avoirs_rattaches
      where piece_id in (select app.versions_de_la_piece($1))
      order by decide_le desc limit 1`,
    [p.pieceId],
  );
  let origine: FactureDOrigine;
  if (liens[0]) origine = { facture: liens[0].facture, origine: liens[0].origine, lie: true };
  else {
    // Le numéro de la facture, normalisé comme la clé de doublon d'une pièce.
    const numero = numeroDeDoublon(p.references[REFERENCE_DE_LA_FACTURE_D_ORIGINE] ?? null);
    const { rows } = numero
      ? await db.query<{ id: string }>(
          `with avoir as (
             select a.doublon_mf from capture.analyses a
              where a.piece_id = app.version_courante($1) order by a.created_at desc limit 1)
           select f.id
             from capture.pieces f
             join lateral (select a.doublon_numero, a.doublon_mf from capture.analyses a
                            where a.piece_id = f.id order by a.created_at desc limit 1) a on true
            where f.tenant_id = $2 and f.document_kind = $3
              and f.id = app.version_courante(f.id)
              and f.id not in (select app.versions_de_la_piece($1))
              and a.doublon_numero = $4
              and ($3 = 'facture_vente' or a.doublon_mf = (select doublon_mf from avoir))
            limit 2`,
          [p.pieceId, p.dossier, p.sens, numero],
        )
      : { rows: [] };
    origine =
      rows.length === 1
        ? { facture: rows[0]!.id, origine: "numero", lie: false }
        : { facture: null, origine: null, lie: false, manque: "introuvable" };
  }
  if (!origine.facture) return sans(origine);

  const { rows: ecritures } = await db.query<{
    id: string;
    journal: string;
    devise: string;
    pack: string;
    jour: string;
  }>(
    `select e.id, e.journal, e.devise, e.pack_version_id as pack,
            to_char(e.date_ecriture, 'YYYY-MM-DD') as jour
       from ecritures_v e where e.id = app.ecriture_prise_en_charge_de($1)`,
    [origine.facture],
  );
  const e = ecritures[0];
  if (!e) return sans({ ...origine, manque: "non_comptabilisee" });
  /*
   * Les lignes d'écritures, rangées par nature au pack et au jour de la
   * facture : la sienne, et celles des autres avoirs VIVANTS déjà
   * comptabilisés sur elle (MAL-05).
   */
  const rangees = async (ecritures: readonly string[]) =>
    (
      await db.query<LigneAvecOrigine>(
        `with l as (select account_code, libelle, debit::text as debit, credit::text as credit,
                           tax_code, ecriture_id, ordinal, montant_origine::text as montant_origine
                      from ecriture_lignes_v where ecriture_id = any ($1::uuid[]))
         select l.account_code, l.libelle, l.debit, l.credit, l.tax_code, l.montant_origine,
                n.nature, n.droit_code,
                (select jsonb_build_object('motif', c.motif, 'taxe', c.taxe, 'codeLu', c.code_lu)
                   from app.tva_au_cout_des_ecritures($1::uuid[]) c
                  where c.ecriture_id = l.ecriture_id and c.ordinal = l.ordinal) as "auCout"
           from l
           join app.nature_des_comptes(
                  (select g.cabinet_org_id from engagements_v g
                    where g.pme_org_id = $2 and g.status = 'actif' limit 1),
                  $2, $3::uuid, $4, $5::date,
                  array(select distinct account_code from l)) n on n.account_code = l.account_code
          order by l.ecriture_id, l.ordinal`,
        [ecritures, p.dossier, e.pack, p.sens, e.jour],
      )
    ).rows;
  const change = p.enDevise ? await lireLeChangeDeLAvoir(db, p, origine.facture) : null;
  const inscrites = await rangees([e.id]);
  const lignes = change
    ? lignesDansLaDevise(inscrites, change.faits.total, p.decimales)
    : inscrites;
  // Les autres avoirs dont le DERNIER lien désigne cette facture, et leur
  // écriture prise en charge vivante.
  const { rows: autres } = await db.query<{ id: string; total: string | null }>(
    `select app.ecriture_prise_en_charge_de(r.avoir) as id,
            abs(capture.ttc_mineur(r.avoir))::text as total
       from (select distinct on (app.version_courante(x.piece_id))
                    app.version_courante(x.piece_id) as avoir, x.facture_piece_id
               from capture.avoirs_rattaches x
              where x.tenant_id = $1
              order by app.version_courante(x.piece_id), x.decide_le desc) r
      where r.facture_piece_id in (select app.versions_de_la_piece($2))
        and r.avoir not in (select app.versions_de_la_piece($3))
        and app.ecriture_prise_en_charge_de(r.avoir) is not null`,
    [p.dossier, origine.facture, p.pieceId],
  );
  const dejaRepris = change
    ? (
        await Promise.all(
          autres.map(async (x) =>
            lignesDansLaDevise(
              await rangees([x.id]),
              depuisUniteMineure(Number(x.total ?? 0), p.decimales),
              p.decimales,
            ),
          ),
        )
      ).flat()
    : autres.length > 0
      ? await rangees(autres.map((x) => x.id))
      : [];
  /*
   * Les droits que la LECTURE de la facture porte, aux montants que son
   * jugement a retenus, et le libellé que son écriture leur a donné
   * (`computePivot` : l'imprimé, sinon celui du pack). Un droit porté au coût
   * n'a pas d'autre trace : son compte est celui de la charge.
   */
  const { rows: lus } = await db.query<{
    code: string;
    libelle: string | null;
    montant: string | null;
    retenu: string | null;
  }>(
    `select c.value->>'code' as code, c.value->>'label' as libelle,
            c.value->>'amount' as montant,
            a.normalisation->'montants'->'autres'->>(c.ordinality::int - 1) as retenu
       from (select x.id, x.payload from capture.extractions x
              where x.piece_id = app.version_courante($1)
              order by x.created_at desc limit 1) x
       cross join lateral jsonb_array_elements(coalesce(x.payload->'other_charges', '[]'::jsonb))
             with ordinality c
       left join lateral (select y.normalisation from capture.analyses y
                           where y.extraction_id = x.id order by y.created_at desc limit 1) a
              on true
      order by c.ordinality`,
    [origine.facture],
  );
  const droits: DroitDeLaFacture[] = lus.flatMap((d) => {
    const libelle = d.libelle || p.libelleDuDroit(d.code);
    const montant =
      d.retenu !== null ? depuisUniteMineure(Number(d.retenu), p.decimales) : d.montant;
    return libelle && montant ? [{ code: d.code, libelle, montant }] : [];
  });
  const { rows: rabais } = await db.query<{ prefixe: string; role_code: string }>(
    `select prefixe, role_code from ref.comptes_de_rabais
      where pack_version_id = $1 and document_kind = $2 and valid_from <= $3::date
        and (valid_to is null or valid_to >= $3::date)`,
    [p.pack, p.sens, p.jour],
  );
  const comptesDeRabais: Array<{ prefixe: string; compte: string }> = [];
  for (const x of rabais) {
    const compte = await compteDuRole(db, p.dossier, x.role_code, p.pack, null);
    if (compte === AMBIGU) throw new Error("reglage.avoirs.compte_ambigu");
    if (!compte) throw new LiaisonObligatoire(x.role_code);
    comptesDeRabais.push({ prefixe: x.prefixe, compte });
  }
  return {
    origine,
    ecriture: {
      journal: e.journal,
      devise: e.devise,
      lignes,
      droits,
      dejaRepris,
      change: change && {
        ...change,
        comptesDeTva: new Set(
          inscrites.filter((l) => l.nature === "tva").map((l) => l.account_code),
        ),
      },
    },
    traitement: p.traitement,
    comptesDeRabais,
  };
}

/** Le code d'une TVA non déductible et ses règles, au pack et au jour de la pièce ; nul sans code. */
export async function lireLaTvaAuCout(
  db: Requete,
  pack: string,
  jour: string,
  prorata: string | null,
): Promise<ReglesDeTvaAuCout | null> {
  const { rows: codes } = await db.query<{ code: string; libelle: string }>(
    `select t.code, coalesce(l.value, t.label) as libelle
       from ref_tva_rates_v t
       left join ref_labels_v l on l.ns = 'tva_rate' and l.key = t.code and l.locale = 'fr'
      where t.pack_version_id = $1 and t.motif_requis
        and t.valid_from <= $2::date and (t.valid_to is null or t.valid_to >= $2::date)`,
    [pack, jour],
  );
  if (codes.length !== 1) return null;
  const { rows: usages } = await db.query<{
    code: string;
    motif: string | null;
    par_defaut: boolean;
  }>("select code, motif, par_defaut from ref.usages_du_vehicule order by ordre");
  const { rows: duProrata } = await db.query<{ code: string }>(
    "select code from ref.motifs_de_tva_non_deductible where part_du_prorata",
  );
  return {
    ...codes[0]!,
    usagesDuVehicule: usages.map((u) => ({
      code: u.code,
      motif: u.motif,
      parDefaut: u.par_defaut,
    })),
    prorata:
      prorata !== null && duProrata[0] ? { deductible: prorata, motif: duProrata[0].code } : null,
  };
}

/**
 * Ce que la facture en devise d'un avoir doit encore (`app.avoir_en_devise`), son cours, et les
 * comptes que l'écriture peut demander. `null` : la facture n'est pas dans la devise de l'avoir, ou
 * son écriture ne dit pas sa dette.
 */
async function lireLeChangeDeLAvoir(
  db: Requete,
  p: { pieceId: string; dossier: string; pack: string; sens: string },
  factureId: string,
) {
  const { rows } = await db.query<
    FaitsDeLAvoir & { taux: string; cours: string | null; date: string | null; retenue: boolean }
  >(
    `select a.devise, a.compte_tiers as "compteTiers", round(a.total, d.exposant)::text as total,
            a.valeur::text as valeur, round(a.reste, d.exposant)::text as reste,
            a.valeur_du_reste::text as "valeurDuReste",
            round(a.part_due, d.exposant)::text as "partDue",
            round(a.part_rendue, d.exposant)::text as "partRendue", a.reevaluee,
            trim_scale(a.cours_facture)::text as taux, a.cours_facture_id as cours,
            a.cours_facture_date::text as date, a.tva_retenue as retenue
       from app.avoir_en_devise($1, $2) a join ref.devises d on d.code = a.devise`,
    [p.pieceId, factureId],
  );
  if (!rows[0]) return null;
  const { taux, cours, date, retenue, ...faits } = rows[0];
  const restitution = retenue
    ? (
        await db.query<TvaARestituer>(
          `select r.paye_le::text as "payeLe", r.montant::text as montant, r.devise,
                  r.a_retirer::text as "aRetirer",
                  r.deposee_le::text as "deposeeLe", r.limite::text as limite, r.annees
             from app.tva_retenue_a_restituer($1, $2) r`,
          [p.pieceId, factureId],
        )
      ).rows
    : null;
  const ROLES = ["PERTE_CHANGE", "GAIN_CHANGE", "FOURNISSEUR_IMMOBILISATIONS"] as const;
  const AUTRES = {
    vente: "CLIENT_AUTRES_AVOIRS",
    achat: "FOURNISSEUR_AUTRES_AVOIRS",
    immobilisation: "FOURNISSEUR_IMMOBILISATIONS_AUTRES_AVOIRS",
  } as const;
  const [comptes, { rows: noms }] = await Promise.all([
    comptesDesRoles(db, p.dossier, [...ROLES, ...Object.values(AUTRES)], p.pack),
    db.query<{ code: string; libelle: string; perimetre: string | null }>(
      `select r.code, r.libelle, b.perimetre
         from ref.account_roles r
         left join ref.role_bindings b on b.role_code = r.code and b.pack_version_id = $2
        where r.code = any ($1)`,
      [ROLES, p.pack],
    ),
  ]);
  const compte = (role: string) => {
    const c = comptes.get(role);
    if (!c) throw new LiaisonObligatoire(role);
    return c;
  };
  const change = (role: (typeof ROLES)[number]) => ({
    compte: compte(role),
    libelle: noms.find((n) => n.code === role)?.libelle ?? role,
  });
  // Le compte du plan, ou tout sous-compte du même fournisseur d'immobilisations.
  const immobilisation = [
    compte("FOURNISSEUR_IMMOBILISATIONS"),
    noms.find((n) => n.code === "FOURNISSEUR_IMMOBILISATIONS")?.perimetre,
  ].some((prefixe) => prefixe && faits.compteTiers.startsWith(prefixe));
  return {
    faits,
    facture: { taux, id: cours, date },
    comptes: {
      autresAvoirs: compte(
        AUTRES[p.sens === "facture_vente" ? "vente" : immobilisation ? "immobilisation" : "achat"],
      ),
      perte: change("PERTE_CHANGE"),
      gain: change("GAIN_CHANGE"),
    },
    tvaRetenue: restitution,
  };
}

async function proposerDepuisLeJugement(
  db: Requete,
  pieceId: string,
  dateSaisie: string | null,
): Promise<PropositionDePiece> {
  // Le jugement de la DERNIÈRE lecture ; s'il manque, on juge maintenant.
  const { rows: derniers } = await db.query<{
    extraction: string;
    payload: Record<string, unknown>;
    analyse_extraction: string | null;
    verdict: string | null;
    motifs: Array<{ motif: string }> | null;
    controles: JugementAProposer["controles"];
    normalisation: ResultatNormalisation | null;
    pack_version_id: string | null;
    tenant_id: string;
    jurisdiction: string;
    devise_du_dossier: string;
    cours_a_jour: boolean;
    reglages_a_jour: boolean;
    sens_dit: string | null;
    timbre_signe: number | null;
    timbre_impose_l_extourne: boolean | null;
    date_dite: string | null;
    emetteur_dit: string | null;
    usage_du_vehicule: string | null;
    recue_le: string;
  }>(
    `select e.id as extraction, e.payload,
            (select to_char(v.recue_le, 'YYYY-MM-DD') from pieces_v v where v.id = p.id) as recue_le,
            a.extraction_id as analyse_extraction, a.verdict, a.motifs, a.controles,
            a.normalisation,
            a.pack_version_id, p.tenant_id, o.jurisdiction, o.currency as devise_du_dossier,
            app.cours_du_jugement_a_jour(p.tenant_id, a.controles) as cours_a_jour,
            app.reglages_du_jugement_a_jour(p.tenant_id, a.controles) as reglages_a_jour,
            -- Le type que la personne a DÉCLARÉ à l'import (« a_confirmer ») ou CONFIRMÉ
            -- (« confirme ») : c'est le sens de la pièce. Un type seulement lu n'a pas de
            -- statut sur la table, et la lecture le porte déjà dans le payload.
            -- Un type qui ne dit pas son côté (un avoir, 13 décembre 2026) n'est pas un sens :
            -- le côté dit, sinon proposé par la personne, l'est ; sans lui, le côté lu, sinon le
            -- côté déclaré à l'import (24 décembre 2026).
            case when t.dossier_si_vente is not null
                 then coalesce(app.cote_dit(p.id),
                               case when e.payload ->> 'document_kind'
                                         in ('facture_achat', 'facture_vente')
                                    then null else p.cote_declare end)
                 when p.document_kind_statut in ('a_confirmer', 'confirme') then p.document_kind
            end as sens_dit,
            -- Ce que le cabinet a dit du timbre d'un avoir (13 décembre 2026) ; nul : rien.
            qt.signe_du_timbre as timbre_signe,
            qt.impose_l_extourne as timbre_impose_l_extourne,
            (select q.valeur from capture.precisions q
              where q.piece_id = p.id and q.champ = 'document_date'
              order by q.decided_at desc limit 1) as date_dite,
            app.emetteur_dit(p.id) as emetteur_dit,
            app.precision_dite(p.id, 'usage_du_vehicule') as usage_du_vehicule
       from capture.pieces p
       left join ref.document_types t on t.code = p.document_kind
       left join ref.qualifications_du_timbre_d_avoir qt
         on qt.code = app.timbre_d_avoir_qualifie(p.id)
       join identity.organizations o on o.id = p.tenant_id
       join lateral (select id, payload from capture.extractions x
                      where x.piece_id = p.id order by created_at desc limit 1) e on true
       left join lateral (select * from capture.analyses y
                           where y.piece_id = p.id order by created_at desc limit 1) a on true
      where p.id = $1`,
    [pieceId],
  );
  let ligne = derniers[0];
  if (!ligne)
    return { ok: false, ...ditAinsi([phrase("jugement.r.non_lue")]), raisonCode: "non_lue" };
  // Le nom de l'émetteur corrigé par une personne (R7) remplace le nom lu :
  // le libellé de l'écriture et le tiers le portent (3 novembre 2026).
  if (ligne.emetteur_dit)
    ligne = { ...ligne, payload: { ...ligne.payload, issuer: ligne.emetteur_dit } };
  if (ligne.analyse_extraction !== ligne.extraction) {
    const a = await analyserPiece(db, pieceId);
    const { rows } = await db.query<{ pack_version_id: string }>(
      `select pack_version_id from capture.analyses where id = $1`,
      [a.id],
    );
    ligne = {
      ...ligne,
      verdict: a.verdict,
      motifs: a.motifs,
      controles: a.controles,
      normalisation: a.normalisation,
      pack_version_id: rows[0]!.pack_version_id,
      // Jugée à l'instant : son cours et ses réglages sont ceux du jour.
      cours_a_jour: true,
      reglages_a_jour: true,
    };
  }
  /*
   * Un jugement qui a lu un cours que la base ne rendrait plus (un cours
   * importé, saisi ou corrigé depuis, une règle arrêtée autrement) ne propose
   * rien : la pièce attend d'être rejugée — l'ouverture et VALIDER le font
   * (`rejugerALOuverture`). Revue de #148 : un cours périmé s'inscrivait.
   */
  if (!ligne.cours_a_jour)
    return {
      ok: false,
      ...(ligne.verdict ? { verdict: ligne.verdict } : {}),
      verdictCode: codeDuVerdict(ligne.verdict),
      ...refusDit(phrase("jugement.r.cours_change")),
      raisonCode: "taux_de_change",
    };
  // De même pour un réglage comptable que le jugement a lu (le seuil
  // d'immobilisation) et que le cabinet a changé depuis : il se rejuge.
  if (!ligne.reglages_a_jour)
    return {
      ok: false,
      ...(ligne.verdict ? { verdict: ligne.verdict } : {}),
      verdictCode: codeDuVerdict(ligne.verdict),
      ...refusDit(phrase("jugement.r.reglage_change")),
      raisonCode: "reglages_perimes",
    };
  const pack = ligne.pack_version_id!;
  const payload = ligne.payload as { document_date?: string | null };
  // La date que la personne a ENREGISTRÉE l'emporte sur la date lue (10 décembre 2026) ; celle
  // que l'écran propose sans l'avoir écrite ne vient qu'en dernier, faute de toute autre.
  const date =
    dateDeLaPiece(payload.document_date, ligne.date_dite ?? null) ??
    dateDeLaPiece(null, dateSaisie);
  const jugement: JugementAProposer = {
    pieceId,
    payload: ligne.payload,
    verdict: ligne.verdict!,
    motifs: ligne.motifs,
    normalisation: ligne.normalisation!,
    sensDit: ligne.sens_dit,
    controles: ligne.controles,
    usageDuVehicule: ligne.usage_du_vehicule,
    date,
    timbreDeLAvoir:
      ligne.timbre_signe === null
        ? null
        : {
            signe: Math.sign(ligne.timbre_signe) as -1 | 0 | 1,
            imposeExtourne: ligne.timbre_impose_l_extourne === true,
          },
  };
  const refus = refusDuJugement(jugement);
  if (refus) return refus;

  // Le paramétrage et le barème se lisent à la date de la pièce, par la même
  // règle que l'analyse : la date de la facture, à défaut celle de sa
  // réception (« la pièce vit à la date de sa facture », note du 10 octobre
  // 2026). Le jour de la LECTURE n'en est pas une : au lendemain d'un
  // changement du timbre, il bloquait toute facture antérieure.
  const jour = date ?? ligne.recue_le;
  const p = await lireParametres(db, pack, jour);
  // L'exposant de la devise que le jugement a décidée (`analyse.ts`).
  const devise = deviseDuJugement(ligne.normalisation!, ligne.payload, ligne.devise_du_dossier);
  // Et celui de la devise du dossier : une pièce convertie s'y écrit.
  const devises = await lireLesDevises(db);
  const exposant = (code: string | null) => devises.find((d) => d.code === code)?.decimales ?? null;
  const decimales = exposant(devise);
  const decimalesDuDossier = exposant(ligne.devise_du_dossier);
  if (decimales === null || decimalesDuDossier === null)
    return {
      ok: false,
      ...refusDit(
        phrase("jugement.r.devise_inconnue", {
          devise: (decimales === null ? devise : ligne.devise_du_dossier) ?? "",
        }),
      ),
      raisonCode: "devise",
    };

  // Le sous-compte du plan pour la TVA d'un achat : le rôle, que le cabinet peut surcharger.
  const compteDeTvaDesAchats = await compteDuRole(
    db,
    ligne.tenant_id,
    "TVA_DEDUCTIBLE_AUTRES_BIENS",
    pack,
    null,
  );
  if (compteDeTvaDesAchats === AMBIGU)
    return {
      ok: false,
      ...ditAinsi([phrase("jugement.r.comptes_tva")]),
      raisonCode: "compte_manquant",
    };
  const [taxRates, tousLesComptes, tousLesDroits] = await Promise.all([
    referentiel.taxRates(db, pack, ligne.jurisdiction),
    referentiel.accountMappings(db, pack),
    referentiel.fiscalCharges(db, pack, "fr", jour),
  ]);

  // Les réglages du cabinet pour ce dossier, au jour de la pièce (R10).
  const reglages = await lireLesReglagesComptables(db, ligne.tenant_id, pack, jour);
  const sens = jugement.sensDit ?? (ligne.payload["document_kind"] as string | null) ?? null;
  const option = sens === "facture_vente" ? optionDesVentes(reglages) : null;
  const natures = option ? await lireLesNaturesDeVente(db, pack, jour, ligne.tenant_id) : [];
  if (option && natures.length === 0) throw new Error("reglage.ventes.natures_absentes");
  const estUnAvoir = (ligne.controles ?? []).some(
    (c) => c.code === "nature_piece" && c.preuves["avoir"] === true,
  );
  const reglageDAvoir = estUnAvoir ? reglageDesAvoirs(reglages, { pack, jour }) : null;
  if (estUnAvoir && !reglageDAvoir) throw new Error("reglage.avoirs.absent");
  // Le barème daté du timbre : l'émetteur d'un achat est un tiers du dossier,
  // que le cabinet classe ; celui d'une vente est le dossier, que rien ne classe.
  const references = (ligne.payload["references"] as Record<string, string> | undefined) ?? {};
  const timbre: TimbreDeLaPiece | null =
    optionDuTimbre(reglages) === "bareme_date"
      ? {
          bareme: await lireLeBaremeDesDroits(db, pack, jour),
          categorie:
            sens === "facture_achat"
              ? await categorieDeLEmetteur(
                  db,
                  ligne.tenant_id,
                  references[REFERENCES_QUI_TRANCHENT_LE_SENS[0]],
                  (await lireLesReglesDeLecture(db, pack, jour)).matricule,
                )
              : null,
        }
      : null;

  const regimeDeTva = await lireLeRegimeDeTva(db, ligne.tenant_id);
  const comptesDesAchats = (await comptesDesArticlesDAchat(db, [pieceId])).get(pieceId)!;
  const comptesDeLActif = comptesDesAchats.some((a) => a.aLActif)
    ? await lireLesComptesDeLActif(db, ligne.tenant_id, pack)
    : null;

  const proposee = composerLaProposition(jugement, {
    packVersionId: pack,
    deviseDuDossier: ligne.devise_du_dossier,
    decimales,
    decimalesDuDossier,
    confianceReserve: p["lecture.confiance_reserve"],
    confianceBloquante: p["lecture.confiance_bloquante"],
    taxRates,
    // Le moteur ne connaît que l'achat et la vente : le reste n'y entre pas.
    mappings: tousLesComptes
      .filter((c): c is typeof c & SensConnu => sensConnu(c.documentKind))
      .map((c) =>
        c.documentKind === "facture_achat" && compteDeTvaDesAchats
          ? { ...c, vatAccount: compteDeTvaDesAchats }
          : c,
      ),
    fiscalCharges: tousLesDroits.filter((c): c is typeof c & SensConnu =>
      sensConnu(c.documentKind),
    ),
    comptesDesAchats,
    comptesDeLActif,
    // Le régime de TVA du dossier, tel que sa fiche fiscale en vigueur le dit :
    // un non-assujetti ne déduit pas la TVA qu'il paie (ANO-LIVE-001).
    tvaNonDeductible: regimeDeTva.nonAssujetti,
    tvaAuCout: await lireLaTvaAuCout(db, pack, jour, regimeDeTva.prorata),
    // Le FODEC d'un achat, au coût ou au compte du pack : le réglage du
    // cabinet pour ce dossier, au jour de la pièce (R10).
    droitsAuCout: await droitsAuCout(db, reglages),
    ventes: option
      ? { option, natures, retenues: (await naturesRetenues(db, [pieceId])).get(pieceId)! }
      : null,
    timbre,
    avoir:
      reglageDAvoir && sens
        ? await lireLAvoirAProposer(db, {
            pieceId,
            dossier: ligne.tenant_id,
            pack,
            jour,
            sens,
            references,
            traitement: reglageDAvoir.ecriture,
            enDevise: devise !== ligne.devise_du_dossier,
            libelleDuDroit: (code) =>
              tousLesDroits.find((c) => c.code === code && c.documentKind === sens)?.label ?? null,
            decimales,
          })
        : null,
  });
  if (!proposee.ok) return proposee;
  // Le mois de TVA à vérifier (`mois_tva.date`, 11 novembre 2026) : la même
  // fonction que la TVA du mois en décide, sous la même mécanique de réserve.
  const mois = await reserveDuMoisDeTva(db, {
    dossier: ligne.tenant_id,
    pieceId,
    pack,
    jour,
    reglages,
    payload: ligne.payload,
  });
  const nonAnnulable =
    estUnAvoir &&
    sens === "facture_vente" &&
    (await avoirPourDefautDeRecouvrement(db, {
      pieceId,
      pack,
      jour,
      articles: (
        (ligne.payload["articles"] as Array<{ designation?: string | null }> | undefined) ?? []
      ).map((a) => a.designation ?? null),
    }));
  const enPlus = [
    ...(mois ? [mois] : []),
    ...(nonAnnulable ? [{ code: "revenu_non_annulable" as const }] : []),
  ];
  return enPlus.length > 0
    ? { ...proposee, reserves: [...(proposee.reserves ?? []), ...enPlus] }
    : proposee;
}
