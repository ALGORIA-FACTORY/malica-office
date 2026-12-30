/**
 * La banque — comptes, relevés, rapprochement, lettrage.
 *
 * Les gestes qui engagent — comptabiliser, lettrer, délettrer — sont des
 * fonctions de la base. Elles portent l'écart, le score et le motif ; les
 * refaire ici les sortirait de la transaction qui les rend atomiques.
 *
 * Signatures relues avant écriture : `banque_book_lignes` rend une TABLE,
 * `banque_lettrer` et `banque_delettrer` rendent du `jsonb`. On extrait, on
 * ne suppose pas.
 */

import { createHash } from "node:crypto";

import {
  controlerLaSaisie,
  ligneNormalisee,
  type LigneSaisie,
} from "@malica/socle/ecriture-saisie";
import {
  comptesATaxer,
  coteDeLaLigne,
  ligneDeLaBanque,
} from "@malica/socle/engines/banque/ecriture-de-ligne";
import {
  facturesDuCompte,
  facturesQueLaLigneRegle,
  type FactureOuverte,
} from "@malica/socle/engines/banque/reglement-de-ligne";
import {
  operationsDejaAuCompte,
  rangsDesNouvelles,
} from "@malica/socle/engines/banque/operations-du-releve";
import {
  cleDeLaLigneLue,
  releveAImporter,
  ribDuCompte,
  enTeteDuReleve,
  type ChampLuDuReleve,
  type LigneAImporter,
  type ReleveLu,
} from "@malica/socle/engines/banque/releve-a-importer";
import { paireDe } from "@malica/socle/engines/banque/rapprochement";
import { D, toFixedStr } from "@malica/socle/domain/decimal";
import type { BankLine, RapprochementPaire } from "@malica/socle/contracts/rapprochement.v1";
import type {
  BankStatementLine,
  EcritureAInscrire,
  EcritureDeLigne,
  FamilleBancaire,
  LigneInscrite,
  PropositionDeReglement,
  ReglementsDUneLigne,
  ReleveDUnePiece,
  ReleveDuDossier,
} from "@malica/socle/ports/repositories";
import { refusAvecValeurs } from "@malica/socle/refus-a-dire";
import { estUnSensDeFacture } from "@malica/socle/sens-de-la-piece";

import { z } from "zod";

import type { Requete } from "../db.ts";
import { AMBIGU, compteDuRole } from "../scan/reglement.ts";
import {
  consignerLaTvaNonDeductible,
  controlerLesCodesDeTaxe,
  LIGNE_SAISIE,
  lignesMotivees,
} from "./codes-de-taxe.ts";
import { dec } from "./decimal.ts";
import {
  ecritureDUneLigne,
  ecrituresProposees,
  ROLE_DE_LA_BANQUE,
  type EcritureProposee,
} from "./ecritures-de-ligne.ts";
import {
  correctionsDesPieces,
  grilleDeLaPieceSansLecture,
  lectureCorrigee,
  structureDuReleve,
} from "./lecture-corrigee.ts";
import { referentiel } from "./referentiel.ts";
import { lireLaSaisie, refusMetier } from "./refus-metier.ts";
import { apercuDesReglements, reglerLesFactures, reprendreLaLigne } from "./reglements-de-ligne.ts";

const FORME_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ce que l'écran envoie pour inscrire une ligne du relevé. */
const INSCRIRE = z.object({
  ligneId: z.string().regex(FORME_UUID),
  nature: z.string().min(1),
  operation: z.string().nullable(),
  retenir: z.boolean(),
  sansFacture: z.boolean().optional(),
  lignes: z.array(
    LIGNE_SAISIE.extend({
      ligneId: z.string().regex(FORME_UUID),
      tax_code: z.string().nullable(),
    }),
  ),
});

/** Ce que l'écran lit d'une écriture proposée. */
const sansContexte = ({ at: _at, montant: _montant, ...e }: EcritureProposee): EcritureDeLigne => e;

/**
 * Le lot d'import est un identifiant unique en base. Un appelant qui nomme
 * son lot autrement (« relevé-2026-09 ») obtient le même identifiant à
 * chaque fois : le nom reste idempotent, et la base n'a pas à refuser.
 */
export function lotEnUuid(batchId: string): string {
  const lot = batchId.trim();
  if (FORME_UUID.test(lot)) return lot.toLowerCase();
  const h = createHash("sha256").update(`malica.banque.lot:${lot}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Le lot d'import des lignes d'un relevé lu : un par pièce. */
export function lotDuReleveLu(pieceId: string): string {
  return `releve_lu:${pieceId}`;
}

/** Les relevés lus que l'écran d'import propose, au plus : les plus récents d'un dossier. */
const RELEVES_LUS_MAX = 50;

/** Les factures ouvertes que l'écriture d'une ligne, portée à ces comptes, inscrirait à nouveau. */
async function facturesQueLEcritureDouble(
  db: Requete,
  ligneId: string,
  comptes: readonly string[],
): Promise<FactureOuverte[]> {
  const { rows } = await db.query<{
    tenant_id: string;
    label: string;
    montant: string;
    reference: string | null;
    devise: string;
    livres: string;
  }>(
    `select l.tenant_id, l.label, l.montant::text as montant, l.reference, c.devise,
            o.currency as livres
       from banque_lignes_v l
       join banque_comptes_v c on c.id = l.compte_id
       join organizations_v o on o.id = l.tenant_id
      where l.id = $1`,
    [ligneId],
  );
  const ligne = rows[0];
  if (!ligne) return [];
  const ouvertes = await banque.facturesOuvertes(db, ligne.tenant_id);
  return facturesQueLaLigneRegle(
    ligne,
    comptes,
    facturesDuCompte(ouvertes, ligne.devise, ligne.livres),
  );
}

/**
 * Le relevé que la dernière lecture d'une pièce a lu, et s'il se propose à l'import
 * (arbitrage du 19 décembre 2026 : relevé fermé et prouvé seulement). La lecture passe
 * sous l'identité de l'appelant : qui ne lit pas la pièce n'en voit rien. Les codes des
 * champs viennent de la preuve « un seul sens » de la grille lue (`ref.grille_preuves`),
 * les décimales de la devise du dossier (`ref.devises`), comme à « Vérifier la lecture ».
 * `null` : la pièce n'a pas de lecture typée de relevé.
 */
async function releveDeLaPiece(
  db: Requete,
  tenantId: string,
  pieceId: string,
): Promise<ReleveLu | null> {
  if (!FORME_UUID.test(pieceId)) return null;
  return (await relevesDesPieces(db, [{ id: pieceId, tenantId }])).get(pieceId) ?? null;
}

/** Les relevés de plusieurs pièces, en une seule lecture de la base (la file du cabinet). */
export async function relevesDesPieces(
  db: Requete,
  pieces: ReadonlyArray<{ id: string; tenantId: string }>,
): Promise<Map<string, ReleveLu>> {
  const releves = new Map<string, ReleveLu>();
  if (pieces.length === 0) return releves;
  const ids = pieces.map((p) => p.id);
  const { rows: lus } = await db.query<{
    piece_id: string;
    grille_id: string | null;
    champ_code: string;
    rang: number | null;
    valeur: string | null;
    statut: string | null;
  }>(
    `with derniere as (
       select distinct on (l.piece_id) l.piece_id, l.lecture_id
         from capture.champs_lus l
         join unnest($1::uuid[], $2::uuid[]) as d(piece_id, tenant_id)
           on d.piece_id = l.piece_id and d.tenant_id = l.tenant_id
        order by l.piece_id, l.created_at desc, l.lecture_id)
     select l.piece_id, l.grille_id, l.champ_code, l.rang, l.valeur, l.statut
       from capture.champs_lus l
       join derniere d on d.piece_id = l.piece_id and d.lecture_id = l.lecture_id
      where l.champ_code is not null`,
    [ids, pieces.map((p) => p.tenantId)],
  );
  const lusDe = new Map<string, typeof lus>();
  for (const l of lus) lusDe.set(l.piece_id, [...(lusDe.get(l.piece_id) ?? []), l]);
  const corrections = await correctionsDesPieces(db, ids);
  const { rows: devises } = await db.query<{ id: string; exposant: number }>(
    `select o.id, d.exposant from organizations_v o join ref.devises d on d.code = o.currency
      where o.id = any($1::uuid[])`,
    [[...new Set(pieces.map((p) => p.tenantId))]],
  );
  const exposants = new Map(devises.map((d) => [d.id, Number(d.exposant)]));
  const structures = new Map<string, Awaited<ReturnType<typeof structureDuReleve>>>();
  for (const { id, tenantId } of pieces) {
    const champsLus = lusDe.get(id) ?? [];
    const dites = corrections.get(id) ?? [];
    // Un relevé où rien n'a été lu et que la comptabilité a rempli au crayon : la grille du type.
    const grille =
      champsLus.find((l) => l.grille_id !== null)?.grille_id ??
      (dites.length > 0 ? await grilleDeLaPieceSansLecture(db, id) : null);
    if (!grille) continue;
    if (!structures.has(grille)) structures.set(grille, await structureDuReleve(db, grille));
    const structure = structures.get(grille);
    const exposant = exposants.get(tenantId);
    // Une devise absente du référentiel ne se devine pas (R4).
    if (!structure || exposant === undefined) continue;
    // Le relevé tel que la personne l'a corrigé au crayon, rejugé par le Socle.
    const { champs, corrige } = lectureCorrigee<ChampLuDuReleve>(
      champsLus.map((l) => ({
        champ: l.champ_code,
        rang: l.rang === null ? null : Number(l.rang),
        valeur: l.valeur,
        statut: l.statut,
      })),
      dites,
      structure,
      (c) => ({ champ: c.champ, rang: c.rang, valeur: c.valeur, statut: "conforme" }),
    );
    releves.set(id, {
      ...releveAImporter(champs, structure, exposant, corrige),
      entete: enTeteDuReleve(champs, structure, exposant),
    });
  }
  return releves;
}

/** Les lignes que les relevés de ces pièces ont déposées à la banque, par pièce. */
export async function lignesDesReleves(
  db: Requete,
  pieceIds: readonly string[],
): Promise<Map<string, BankStatementLine[]>> {
  const pieceDuLot = new Map(pieceIds.map((id) => [lotEnUuid(lotDuReleveLu(id)), id]));
  const parPiece = new Map<string, BankStatementLine[]>();
  if (pieceDuLot.size === 0) return parPiece;
  const { rows } = await db.query<Record<string, unknown> & { import_batch: string }>(
    `select id, compte_id, at::text as at, label, montant, reference, status, import_batch
       from banque_lignes_v where import_batch = any($1::uuid[]) order by at, id`,
    [[...pieceDuLot.keys()]],
  );
  for (const r of rows) {
    const piece = pieceDuLot.get(r.import_batch)!;
    parPiece.set(piece, [...(parPiece.get(piece) ?? []), versLigne(r)]);
  }
  return parPiece;
}

/**
 * Les lignes du compte qu'un relevé lu porte déjà, quand elles y sont venues autrement : le fichier
 * de la banque, ou une autre photo du même relevé. Toutes ses opérations y sont, ou rien n'est dit.
 */
export async function lignesDejaAuCompte(
  db: Requete,
  pieces: ReadonlyArray<{ id: string; tenantId: string }>,
  lus: ReadonlyMap<string, ReleveLu>,
): Promise<Map<string, BankStatementLine[]>> {
  const parPiece = new Map<string, BankStatementLine[]>();
  const fermes = pieces.flatMap(({ id, tenantId }) => {
    const releve = lus.get(id);
    return releve?.importable ? [{ id, tenantId, lignes: releve.lignes }] : [];
  });
  if (fermes.length === 0) return parPiece;
  const { rows } = await db.query<Record<string, unknown> & { tenant_id: string }>(
    `select tenant_id, id, compte_id, at::text as at, label, montant, reference, status
       from banque_lignes_v where tenant_id = any($1::uuid[]) and at = any($2::date[])
      order by at, id`,
    [
      [...new Set(fermes.map((f) => f.tenantId))],
      [...new Set(fermes.flatMap((f) => f.lignes.map((l) => l.at)))],
    ],
  );
  for (const { id, tenantId, lignes } of fermes) {
    const parCompte = new Map<string, BankStatementLine[]>();
    for (const r of rows.filter((x) => x.tenant_id === tenantId)) {
      const l = versLigne(r);
      parCompte.set(l.compteId, [...(parCompte.get(l.compteId) ?? []), l]);
    }
    for (const auCompte of parCompte.values()) {
      const deja = operationsDejaAuCompte(lignes, auCompte).filter((l) => l !== null);
      if (deja.length === lignes.length) parPiece.set(id, deja);
    }
  }
  return parPiece;
}

const versLigne = (r: Record<string, unknown>): BankStatementLine => ({
  id: r["id"] as string,
  compteId: r["compte_id"] as string,
  at: r["at"] as string,
  label: r["label"] as string,
  montant: dec(r["montant"]),
  reference: (r["reference"] as string | null) ?? null,
  status: r["status"] as BankStatementLine["status"],
  ...(r["motif_id"]
    ? { motifId: r["motif_id"] as string, note: (r["note"] as string | null) ?? null }
    : {}),
});

/** Le compte que le dossier donne à la banque : ce qu'un compte à ouvrir propose. */
async function compteDeLaBanque(
  db: Requete,
  tenantId: string,
): Promise<{ code: string; libelle: string } | null> {
  const { rows } = await db.query<{ pack: string | null; libelle: string }>(
    `select app.pack_du_dossier($1::uuid, current_date) as pack, r.libelle
       from ref.account_roles r where r.code = $2`,
    [tenantId, ROLE_DE_LA_BANQUE],
  );
  if (!rows[0]?.pack) return null;
  const code = await compteDuRole(db, tenantId, ROLE_DE_LA_BANQUE, rows[0].pack, null);
  return !code || code === AMBIGU ? null : { code, libelle: rows[0].libelle };
}

type LigneADeposer = Pick<LigneAImporter, "at" | "label" | "montant" | "reference">;

/** Les lignes d'un fichier de banque, telles que l'écran les envoie. */
const LIGNES_A_IMPORTER = z.object({
  tenantId: z.string().guid(),
  compteId: z.string().guid(),
  batchId: z.string(),
  lines: z.array(
    z.object({
      at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      label: z.string(),
      montant: z.string().regex(/^-?\d+(\.\d+)?$/),
      reference: z.string().nullable(),
    }),
  ),
});

/**
 * Déposer les lignes d'un relevé au compte. Les deux chemins — le relevé lu et le fichier — passent
 * ici : une opération déjà au compte n'y revient pas, deux opérations identiques y restent deux. La
 * clé, unique dans le dossier, ferme la course entre deux envois. `montant` reste une chaîne
 * décimale jusqu'au type `numeric` (R1).
 */
async function deposerLesLignes<L extends LigneADeposer>(
  db: Requete,
  input: { tenantId: string; compteId: string; batchId: string; lines: readonly L[] },
  cleDe: (ligne: L, rang: number) => string,
): Promise<number> {
  if (input.lines.length === 0) return 0;
  // Un import à la fois par compte : le second compare aux lignes du premier.
  await db.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [input.compteId]);
  const { rows: auCompte } = await db.query<LigneADeposer>(
    `select at::text as at, label, montant::text as montant, reference
       from banque_lignes_v where tenant_id = $1 and compte_id = $2 and at = any($3::date[])
      order by at, id`,
    [input.tenantId, input.compteId, [...new Set(input.lines.map((l) => l.at))]],
  );
  const deja = operationsDejaAuCompte(input.lines, auCompte);
  const nouvelles = input.lines.filter((_l, i) => deja[i] === null);
  if (nouvelles.length === 0) return 0;
  const rangs = rangsDesNouvelles(nouvelles, auCompte);
  const { rows } = await db.query<{ n: number }>(
    `select public.banque_lignes_importer($1, $2, $3, $4::date[], $5::text[], $6::numeric[],
                                          $7::text[], $8::text[]) as n`,
    [
      input.tenantId,
      input.compteId,
      lotEnUuid(input.batchId),
      nouvelles.map((l) => l.at),
      nouvelles.map((l) => l.label),
      nouvelles.map((l) => l.montant),
      nouvelles.map((l) => l.reference),
      nouvelles.map((l, i) => createHash("sha256").update(cleDe(l, rangs[i]!)).digest("hex")),
    ],
  );
  return Number(rows[0]!.n);
}

export const banque = {
  async listAccounts(db: Requete, tenantId: string) {
    const { rows } = await db.query(
      `select id, tenant_id, label, iban, devise, account_code, active
         from banque_comptes_v where tenant_id = $1 order by label`,
      [tenantId],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      tenantId: r["tenant_id"] as string,
      label: r["label"] as string,
      iban: (r["iban"] as string | null) ?? null,
      devise: r["devise"] as string,
      accountCode: r["account_code"] as string,
      active: Boolean(r["active"]),
    }));
  },

  async createAccount(
    db: Requete,
    input: {
      tenantId: string;
      entityId: string | null;
      label: string;
      iban?: string | null;
      devise: string;
      accountCode: string;
    },
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `select public.banque_compte_ouvrir($1, $2, $3, $4, $5, $6) as id`,
      [
        input.tenantId,
        input.entityId,
        input.label,
        input.iban ?? null,
        input.devise,
        input.accountCode,
      ],
    );
    return rows[0]!.id;
  },

  /** Changer le compte comptable d'un compte bancaire dont rien n'a encore été inscrit. */
  async corrigerLeCompte(
    db: Requete,
    input: { compteId: string; accountCode: string },
  ): Promise<void> {
    await db.query(`select public.banque_compte_corriger($1, $2)`, [
      input.compteId,
      input.accountCode,
    ]);
  },

  async lines(db: Requete, tenantId: string, compteId: string) {
    const { rows } = await db.query(
      `select id, compte_id, at, label, montant, reference, status, motif_id, note
         from banque_lignes_v where tenant_id = $1 and compte_id = $2 order by at`,
      [tenantId, compteId],
    );
    return (rows as Record<string, unknown>[]).map(versLigne);
  },

  /** Les lignes du fichier de la banque. */
  async importLines(
    db: Requete,
    input: {
      tenantId: string;
      compteId: string;
      batchId: string;
      lines: Array<{ at: string; label: string; montant: string; reference: string | null }>;
    },
  ): Promise<number> {
    const lu = lireLaSaisie(LIGNES_A_IMPORTER, input);
    return deposerLesLignes(db, lu, (l, rang) => cleDeLaLigneLue(lu.compteId, { ...l, rang }));
  },

  /**
   * Ce qu'un relevé lu propose à l'import, AVANT toute écriture : ses lignes, ou le motif qui
   * l'empêche, et le compte que son RIB désigne (un seul compte du dossier, sinon aucun : la
   * personne choisit). Rien n'est écrit.
   */
  /**
   * Les relevés lus d'un dossier (maquette « Importer un relevé lu », 23 décembre 2026) : les
   * pièces dont la dernière lecture tient sous une grille de relevé, ou dont le type est celui d'une
   * telle grille — la preuve « releve » de `ref.grille_preuves` les désigne, aucun type n'est écrit
   * ici (R4). Chacune est jugée par le Socle comme à l'import ; ses lignes déjà à la banque, et le
   * compte que son RIB désigne, viennent avec. Les pièces archivées ou remplacées n'y sont pas.
   * Sous l'identité de l'appelant : qui ne lit pas le dossier n'en voit rien.
   */
  async relevesLus(db: Requete, tenantId: string): Promise<ReleveDuDossier[]> {
    const { rows } = await db.query<{
      id: string;
      recue_le: string;
      source: string;
      page_count: number | null;
    }>(
      `with grilles_de_releve as (
         select p.grille_id from ref.grille_preuves p where p.expression->>'op' = 'releve')
       select pv.id, pv.recue_le::text as recue_le, pv.source, pv.page_count
         from pieces_v pv
        where pv.tenant_id = $1
          and pv.archivee_le is null and pv.remplacee_par is null
          and (exists (select 1 from capture.champs_lus l
                        where l.piece_id = pv.id
                          and l.grille_id in (select grille_id from grilles_de_releve))
               or exists (select 1 from ref.grilles g
                           where g.document_type = pv.document_kind
                             and g.id in (select grille_id from grilles_de_releve)))
        order by pv.created_at desc, pv.id
        limit $2`,
      [tenantId, RELEVES_LUS_MAX],
    );
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const lus = await relevesDesPieces(
      db,
      ids.map((id) => ({ id, tenantId })),
    );
    const aLaBanque = await lignesDesReleves(db, ids);
    const venuesAutrement = await lignesDejaAuCompte(
      db,
      ids.filter((id) => !aLaBanque.has(id)).map((id) => ({ id, tenantId })),
      lus,
    );
    const comptes = (await banque.listAccounts(db, tenantId)).filter((c) => c.active);
    const compteAOuvrir = await compteDeLaBanque(db, tenantId);
    return rows.flatMap((r) => {
      const releve = lus.get(r.id);
      if (!releve) return [];
      const designes = comptes.filter((c) => ribDuCompte(releve.rib, c.iban) === true);
      return [
        {
          ...releve,
          pieceId: r.id,
          recueLe: r.recue_le,
          source: r.source,
          pages: r.page_count === null ? null : Number(r.page_count),
          compteId: designes.length === 1 ? designes[0]!.id : null,
          importees: aLaBanque.get(r.id) ?? venuesAutrement.get(r.id) ?? [],
          compteAOuvrir,
        },
      ];
    });
  },

  async releveLu(db: Requete, tenantId: string, pieceId: string): Promise<ReleveDUnePiece | null> {
    const releve = await releveDeLaPiece(db, tenantId, pieceId);
    if (!releve) return null;
    const comptes = (await banque.listAccounts(db, tenantId)).filter((c) => c.active);
    const designes = comptes.filter((c) => ribDuCompte(releve.rib, c.iban) === true);
    const importees =
      (await lignesDesReleves(db, [pieceId])).get(pieceId) ??
      (await lignesDejaAuCompte(db, [{ id: pieceId, tenantId }], new Map([[pieceId, releve]]))).get(
        pieceId,
      ) ??
      [];
    return {
      ...releve,
      compteId: designes.length === 1 ? designes[0]!.id : null,
      importees,
      compteAOuvrir: await compteDeLaBanque(db, tenantId),
    };
  },

  /**
   * Importer les lignes d'un relevé lu, après la confirmation de la personne, sur le compte
   * qu'elle a choisi. Le serveur relit la pièce : il n'importe que ce qu'il a lui-même jugé
   * fermé et prouvé, jamais des lignes envoyées par l'écran. Un RIB lu qui n'est pas celui du
   * compte est refusé. La clé d'idempotence (compte, date, montant signé, rang) et le lot nommé
   * par la pièce font qu'un second import n'ajoute rien.
   */
  async importerLeReleveLu(
    db: Requete,
    input: { tenantId: string; pieceId: string; compteId: string },
  ): Promise<{ added: number; skipped: number }> {
    // Le verrou de la correction au crayon : le relevé jugé ici est celui qui s'importe.
    await db.query(`select app.verrouiller_le_releve_lu($1)`, [input.pieceId]);
    const releve = await releveDeLaPiece(db, input.tenantId, input.pieceId);
    if (!releve || !releve.importable) throw refusMetier("refus.banque.releve_non_ferme");
    const compte = (await banque.listAccounts(db, input.tenantId)).find(
      (c) => c.id === input.compteId,
    );
    if (!compte) throw refusMetier("refus.introuvable.compte_bancaire");
    if (ribDuCompte(releve.rib, compte.iban) === false) {
      throw refusMetier("refus.banque.releve_autre_compte");
    }
    // Le RIB lu, sinon la pièce elle-même : un même relevé ne s'importe qu'une fois, quel que soit
    // le compte choisi ensuite.
    const titulaire = releve.rib ?? `piece:${input.pieceId}`;
    const added = await deposerLesLignes(
      db,
      {
        tenantId: input.tenantId,
        compteId: compte.id,
        batchId: lotDuReleveLu(input.pieceId),
        lines: releve.lignes,
      },
      (l) => cleDeLaLigneLue(titulaire, l),
    );
    return { added, skipped: releve.lignes.length - added };
  },

  async bookLines(
    db: Requete,
    input: {
      tenantId: string;
      accountCode: string;
      from: string | null;
      to: string | null;
      aLettrer?: boolean;
    },
  ) {
    const { rows } = await db.query(`select * from public.banque_book_lignes($1, $2, $3, $4, $5)`, [
      input.tenantId,
      input.accountCode,
      input.from,
      input.to,
      input.aLettrer === true,
    ]);
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["ecriture_id"] as string,
      pieceId: (r["piece_id"] as string | null) ?? null,
      at: r["date_ecriture"] as string,
      journal: (r["journal"] as string | null) ?? "",
      label: (r["libelle"] as string | null) ?? "",
      // Débit d'un compte de trésorerie = encaissement ; crédit = décaissement.
      montant: dec(r["montant"]),
      reference: (r["reference"] as string | null) ?? null,
      lettree: Boolean(r["lettree"]),
    }));
  },

  async etat(db: Requete, tenantId: string) {
    const { rows } = await db.query(
      `select ligne_id, ecriture_id, active, score, ecart_montant, ecart_jours,
              reference_exacte, updated_at
         from banque_lettrage_etat_v where tenant_id = $1`,
      [tenantId],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      ligneId: r["ligne_id"] as string,
      ecritureId: r["ecriture_id"] as string,
      active: Boolean(r["active"]),
      score: Number(r["score"]),
      ecartMontant: dec(r["ecart_montant"]),
      ecartJours: Number(r["ecart_jours"]),
      referenceExacte: Boolean(r["reference_exacte"]),
      updatedAt: r["updated_at"] as string,
    }));
  },

  async lettrages(db: Requete, tenantId: string) {
    const { rows } = await db.query(
      `select id, ligne_id, ecriture_id, action, seq, score, ecart_montant,
              ecart_jours, reference_exacte, motif_id, note, created_at
         from banque_lettrages_v where tenant_id = $1
        order by created_at desc limit 200`,
      [tenantId],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      ligneId: r["ligne_id"] as string,
      ecritureId: r["ecriture_id"] as string,
      action: r["action"] as string,
      seq: Number(r["seq"]),
      score: Number(r["score"]),
      ecartMontant: dec(r["ecart_montant"]),
      ecartJours: Number(r["ecart_jours"]),
      referenceExacte: Boolean(r["reference_exacte"]),
      motifId: (r["motif_id"] as string | null) ?? null,
      note: (r["note"] as string | null) ?? null,
      createdAt: r["created_at"] as string,
    }));
  },

  /** L'écart et le score se calculent ici, sur ce que la base porte : l'écran ne les envoie pas. */
  async lettrer(
    db: Requete,
    input: { ligneId: string; ecritureId: string; note?: string | null },
  ): Promise<string> {
    const { rows: faces } = await db.query<{
      pack: string | null;
      ligne: BankLine;
      ecriture: BankLine | null;
    }>(
      `select app.pack_du_dossier(l.tenant_id, l.at) as pack,
              jsonb_build_object('id', l.id, 'at', l.at, 'label', l.label,
                                 'montant', l.montant::text, 'reference', l.reference) as ligne,
              (select jsonb_build_object('id', b.ecriture_id, 'at', b.date_ecriture,
                        'label', b.libelle, 'montant', b.montant::text, 'reference', b.reference)
                 from public.banque_book_lignes(l.tenant_id, c.account_code, null, null) b
                where b.ecriture_id = $2) as ecriture
         from banque_lignes_v l join banque_comptes_v c on c.id = l.compte_id
        where l.id = $1`,
      [input.ligneId, input.ecritureId],
    );
    const { pack, ligne, ecriture } = faces[0] ?? {};
    // Sans paire possible, la porte dit pourquoi : autre banque, autre sens, écart trop grand.
    let paire: RapprochementPaire | null = null;
    if (pack && ligne && ecriture) {
      const reglages = await referentiel.socleParams(db, pack);
      paire = paireDe(
        {
          decimals: reglages.moneyDecimals,
          toleranceJours: reglages.rapprochementToleranceJours,
          toleranceMontant: reglages.rapprochementToleranceMontant,
        },
        ligne,
        ecriture,
      );
    }
    const { rows } = await db.query<{ id: string | null }>(
      `select public.banque_lettrer($1, $2, $3::smallint, $4, $5) ->> 'lettrage_id' as id`,
      [
        input.ligneId,
        input.ecritureId,
        paire?.score ?? 0,
        paire?.reference_exacte ?? false,
        input.note ?? null,
      ],
    );
    return rows[0]?.id ?? "";
  },

  async delettrer(
    db: Requete,
    input: { ligneId: string; motifId: string; note?: string | null },
  ): Promise<string> {
    const { rows } = await db.query<{ id: string | null }>(
      `select public.banque_delettrer($1, $2, $3) ->> 'lettrage_id' as id`,
      [input.ligneId, input.motifId, input.note ?? null],
    );
    return rows[0]?.id ?? "";
  },

  async audit(db: Requete, tenantId: string) {
    const { rows } = await db.query(
      `select id, action, actor, at, motif_id, payload
         from event_log_v where tenant_id = $1 and object_schema = 'banque'
        order by at desc limit 100`,
      [tenantId],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      action: r["action"] as string,
      actor: (r["actor"] as string | null) ?? null,
      at: r["at"] as string,
      motifId: (r["motif_id"] as string | null) ?? null,
      payload: r["payload"],
    }));
  },

  /**
   * Ce qu'une ligne de relevé peut éteindre (recette du 11 novembre 2026) : les factures inscrites
   * du dossier, pour ce qu'aucun règlement ne couvre encore, et les règlements que la société a
   * déclarés sur sa banque et que personne n'a inscrits (28 décembre 2026). Le reste dû est le total
   * de l'écriture de la facture moins ce que ses règlements vivants éteignent
   * (`app.reglements_vivants`, la règle des échéances). Lu sous l'identité de la personne : ses
   * droits, rien de plus.
   */
  async facturesOuvertes(db: Requete, tenantId: string): Promise<FactureOuverte[]> {
    const { rows } = await db.query(
      `with factures as (
         select p.id as piece_id, c.sens, c.avoir, e.date_ecriture, e.devise as devise_des_livres,
                case when c.avoir then coalesce(a.reste, 0) else t.total - coalesce(r.eteint, 0) end
                  as reste,
                coalesce(r.devise, e.devise) as devise,
                case when c.avoir then a.reste_en_devise else r.reste_en_devise end as reste_en_devise,
                -- Le compte du tiers que l'écriture de la facture a crédité (achat)
                -- ou débité (vente) : celui que son règlement solde. Vide s'il
                -- n'est pas univoque — alors rien ne se propose.
                case when c.avoir then a.compte_tiers
                     else nullif(app.compte_du_tiers_inscrit(p.id, c.cote, t.total), '') end
                  as compte_tiers,
                -- L'autre partie : le client d'une vente, le fournisseur d'un achat. La société
                -- ne se nomme jamais elle-même : un client inconnu reste vide.
                case when c.cote = 'facture_vente'
                     then coalesce(app.client_dit(p.id),
                                   (select l.valeur from capture.champs_lus l
                                     where l.id = app.champ_client_lu(p.id)))
                     else coalesce(app.emetteur_dit(p.id), x.payload ->> 'issuer') end as tiers,
                -- Les comptes de l'opération : ceux que l'écriture porte en face du tiers.
                array(select distinct l.account_code from ecriture_lignes_v l
                       where l.ecriture_id = e.id
                         and case when c.sens = 'facture_vente' then l.credit else l.debit end > 0
                       order by 1) as comptes,
                app.numero_de_la_piece(p.id) as reference,
                -- La même question que le constat de la retenue posera au règlement.
                exists (select 1
                          from identity.organizations o
                         cross join lateral ref.retenues_d_un_reglement(o.jurisdiction, current_date) s
                         where o.id = e.tenant_id and s.seuil <= t.total
                           -- La TVA due à l'État se retient sur ce qu'on paie, jamais sur ce qu'on rend.
                           and not (c.avoir and s.base = 'tva_due')
                           and s.sens in ('tous', case when c.cote = 'facture_vente'
                                                       then 'vente' else 'achat' end))
                  as retenue_a_confirmer
           from ecritures_v e
           join pieces_v p on p.id = app.version_courante(e.piece_id)
           -- Le côté dit le tiers ; le sens dit où va l'argent, à l'inverse pour un avoir.
           cross join lateral (
             select app.cote_de_la_piece(p.id) as cote, app.sens_du_reglement(p.id) as sens,
                    app.est_un_avoir(p.id) as avoir
           ) c
           cross join lateral (
             select sum(l.debit) as total from ecriture_lignes_v l where l.ecriture_id = e.id
           ) t
           left join lateral (
             -- Les règlements et les avoirs rattachés ; une facture en devise dit ce que sa dette
             -- vaut encore dans les livres, réévaluée si une clôture est passée.
             select s.devise,
                    case when s.devise <> e.devise
                         then trim_scale((s.total_mineur - s.eteint_mineur - s.avoirs_mineur)
                                / power(10::numeric, ds.exposant)) end as reste_en_devise,
                    coalesce(
                      (select t.total - (v.valeur_ouverte - v.valeur_avoirs)
                         from app.dette_en_devise(p.id) v where s.devise <> e.devise),
                      app.arrondi_au_pair(
                        (s.eteint_mineur + s.avoirs_mineur)
                        * case when s.devise = e.devise then 1 / power(10::numeric, d.exposant)
                               else t.total / nullif(s.total_mineur, 0) end, d.exposant)) as eteint
               from app.solde_de_la_piece(p.id) s
               join ref.devises d on d.code = e.devise
               join ref.devises ds on ds.code = s.devise
           ) r on true
           left join lateral app.reste_a_rendre(p.id) a on c.avoir
           left join lateral (
             select payload from extractions_v x2 where x2.piece_id = p.id
              order by x2.created_at desc limit 1
           ) x on true
          where e.tenant_id = $1 and e.nature = 'piece' and e.status = 'booked'
            and e.reverses_id is null and app.ecriture_vivante(e.id))
       select piece_id, null::uuid as paiement_id, sens, avoir, date_ecriture::text as date,
              reste::text as reste, reste_en_devise::text, devise, compte_tiers, tiers, reference,
              retenue_a_confirmer, comptes
         from factures where reste > 0
       union all
       select f.piece_id, pa.id, f.sens, f.avoir, pa.paye_le::text,
              (pa.montant_mineur / power(10::numeric, d.exposant))::text, null, pa.devise,
              f.compte_tiers, f.tiers, f.reference, f.retenue_a_confirmer, f.comptes
         from factures f
        cross join lateral app.versions_de_la_piece(f.piece_id) v (id)
         join paiements_v pa on pa.piece_id = v.id and pa.devise = f.devise_des_livres
         join ref.devises d on d.code = pa.devise
         join ref_payment_means_v m
           on m.pack_version_id = pa.pack_version_id and m.code = pa.moyen_code
          and m.valid_from <= pa.paye_le and (m.valid_to is null or m.valid_to >= pa.paye_le)
          and case when f.sens = 'facture_vente' then m.role_vente else m.role_achat end = $2
        where not pa.eteint and pa.montant_mineur > 0
          and not exists (select 1 from ecritures_v r
                           where r.paiement_id = pa.id and app.ecriture_vivante(r.id))
        order by date, piece_id, paiement_id nulls first`,
      [tenantId, ROLE_DE_LA_BANQUE],
    );
    return (rows as Record<string, unknown>[]).flatMap((r) => {
      const sens = r["sens"] as string | null;
      if (!estUnSensDeFacture(sens)) return [];
      return [
        {
          pieceId: r["piece_id"] as string,
          paiementId: (r["paiement_id"] as string | null) ?? null,
          sens,
          avoir: r["avoir"] === true,
          reste: dec(r["reste"]),
          ...(r["reste_en_devise"] ? { resteEnDevise: dec(r["reste_en_devise"]) } : {}),
          devise: r["devise"] as string,
          compteTiers: (r["compte_tiers"] as string | null) ?? null,
          reference: (r["reference"] as string | null) ?? null,
          tiers: (r["tiers"] as string | null) ?? null,
          date: r["date"] as string,
          retenueAConfirmer: r["retenue_a_confirmer"] === true,
          comptes: r["comptes"] as string[],
        },
      ];
    });
  },

  /** Les familles, leurs sous-familles et les opérations, dans la langue de l'écran. */
  async familles(db: Requete, locale: string): Promise<FamilleBancaire[]> {
    const { rows } = await db.query<FamilleBancaire>(
      `with libelles as (
         select ns, key, coalesce(max(value) filter (where locale = $1),
                                  max(value) filter (where locale = 'fr')) as libelle
           from ref_labels_v
          group by ns, key),
       choix as (
         select n.famille_code, l.libelle, n.rang, n.code, n.sens, n.mots, n.frequente_pour,
                n.regle_factures or n.rembourse_avoirs as regle_factures
           from ref.natures_d_ecriture_bancaire n
           left join libelles l on l.ns = 'nature_d_ecriture_bancaire' and l.key = n.code
         union all
         select o.famille_code, l.libelle, o.rang, o.code, o.sens, null, null, false
           from ref.operations_bancaires o
           left join libelles l on l.ns = 'operation_bancaire' and l.key = o.code)
       select f.code, f.axe, coalesce(l.libelle, f.code) as libelle, f.icone, f.mots,
              jsonb_agg(jsonb_build_object(
                'code', c.code, 'libelle', coalesce(c.libelle, c.code), 'sens', c.sens,
                'mots', c.mots, 'frequentePour', c.frequente_pour,
                'regleFactures', c.regle_factures) order by c.rang) as choix
         from ref.familles_bancaires f
         join choix c on c.famille_code = f.code
         left join libelles l on l.ns = 'famille_bancaire' and l.key = f.code
        group by f.code, f.axe, l.libelle, f.icone, f.mots, f.rang
        order by f.axe, f.rang`,
      [locale],
    );
    return rows;
  },

  /** Ce que Malica propose pour chaque ligne ouverte d'une période, en une lecture. */
  async propositions(
    db: Requete,
    input: { compteId: string; from: string; to: string },
  ): Promise<EcritureDeLigne[]> {
    return (await ecrituresProposees(db, input)).map(sansContexte);
  },

  /** Les écritures inscrites depuis les lignes d'un compte, contre-passées comprises. */
  async inscrites(db: Requete, compteId: string): Promise<LigneInscrite[]> {
    const { rows } = await db.query<LigneInscrite>(
      `select e.ligne_id as "ligneId", e.ecriture_id as "ecritureId", e.nature_code as nature,
              e.operation_code as operation, app.ecriture_vivante(e.ecriture_id) as vivante
         from banque.ecritures_de_ligne e
         join banque_lignes_v l on l.id = e.ligne_id
        where l.compte_id = $1
        order by e.created_at, e.ecriture_id`,
      [compteId],
    );
    return rows;
  },

  /** L'écriture d'une ligne sous une sous-famille, ou sous la sienne. */
  async ecritureDeLigne(
    db: Requete,
    ligneId: string,
    nature: string | null = null,
  ): Promise<EcritureDeLigne | null> {
    const e = await ecritureDUneLigne(db, ligneId, nature);
    return e && sansContexte(e);
  },

  /**
   * Inscrire l'écriture d'une ligne, et celle de la TVA qui lui est mariée, en un geste : une
   * écriture par ligne du relevé, chacune lettrée à la sienne. Le comptable a pu changer les
   * comptes et les montants : tout est contrôlé ici, comme une écriture forcée, et la ligne de
   * la banque vient du relevé, jamais de l'écran. La porte recontrôle l'argent.
   */
  async inscrireLaLigne(db: Requete, brut: EcritureAInscrire): Promise<string[]> {
    const lu = INSCRIRE.safeParse(brut);
    if (!lu.success) throw refusMetier("refus.ecriture.saisie");
    const { ligneId, nature, operation, lignes, retenir, sansFacture } = lu.data;
    const e = await ecritureDUneLigne(db, ligneId, nature);
    if (!e || e.ligneId !== ligneId) throw refusMetier("refus.banque.ecriture_impossible");
    if (!e.nature) throw refusMetier("refus.banque.ecriture_nature");

    // La TVA mariée s'inscrit avec sa nature ; avec une autre, la ligne s'inscrit seule.
    const duReleve = [{ ligneId, montant: toFixedStr(D(e.montant), e.decimales) }];
    if (e.mariee) duReleve.push(e.mariee);
    if (lignes.some((l) => !duReleve.some((s) => s.ligneId === l.ligneId)))
      throw refusMetier("refus.ecriture.saisie");

    // Une TVA dit toujours son code ; une commission aussi, dès que son modèle porte une TVA.
    const taxables = comptesATaxer(e.compteDeTva, e.nature);
    if (lignes.some((l) => !l.tax_code && taxables.has(l.account_code.trim())))
      throw refusMetier("refus.ecriture.taxe_tva");
    const codesConnus = await controlerLesCodesDeTaxe(db, lignes, {
      pack: e.packVersionId,
      date: e.at,
      cote: coteDeLaLigne(e.sens),
    });
    // La TVA au compte de la TVA se déduit : le code d'un achat qui ne la déduit pas n'y va pas.
    if (
      lignes.some(
        (l) =>
          l.account_code.trim() === e.compteDeTva &&
          codesConnus.get(l.tax_code ?? "")?.sens === "achat",
      )
    )
      throw refusMetier("refus.ecriture.taxe_tva");

    // Une charge que porte une facture ouverte ne s'inscrit pas une seconde fois, à moins que la
    // personne ait dit que cette ligne ne la règle pas.
    if (!sansFacture) {
      const comptes = lignes
        .filter((l) => l.ligneId === ligneId)
        .map((l) => l.account_code.trim())
        .filter((c) => c !== e.compteDeTva);
      const [facture] = await facturesQueLEcritureDouble(db, ligneId, comptes);
      if (facture)
        throw refusMetier(
          refusAvecValeurs("refus.banque.facture_ouverte", {
            facture: [facture.reference, facture.tiers].filter(Boolean).join(" · ") || facture.date,
          }),
        );
    }

    const ids: string[] = [];
    for (const s of duReleve) {
      const complete: LigneSaisie[] = [
        ...lignes
          .filter((l) => l.ligneId === s.ligneId)
          .map(({ ligneId: _ligne, ...l }) => ({ ...l, tax_code: l.tax_code ?? null })),
        ligneDeLaBanque(e, s.montant),
      ];
      const { defaut } = controlerLaSaisie(complete, e.decimales);
      if (defaut) throw refusMetier(`refus.ecriture.${defaut}`);
      const { rows } = await db.query<{ id: string }>(
        `select public.banque_ecriture_inscrire($1, $2, $3::jsonb, $4, $5, $6) ->> 'ecriture_id' as id`,
        [
          s.ligneId,
          nature,
          JSON.stringify(complete.map(ligneNormalisee)),
          e.packVersionId,
          operation,
          s.ligneId === ligneId ? null : ligneId,
        ],
      );
      const ecritureId = rows[0]!.id;
      const motivees = lignesMotivees(complete);
      if (motivees)
        await consignerLaTvaNonDeductible(db, ecritureId, motivees, {
          pack: e.packVersionId,
          date: e.at,
          decimales: e.decimales,
        });
      ids.push(ecritureId);
    }
    if (retenir) {
      const taxe = lignes[0]?.tax_code ?? null;
      const composees = e.nature.variantes.find((v) => v.code === taxe)?.lignes ?? e.nature.lignes;
      await db.query(`select public.banque_choix_retenir($1, $2, $3, $4, $5::text[], $6)`, [
        ligneId,
        e.cle,
        nature,
        operation,
        // Les comptes se retiennent à leur place ; des lignes en plus n'en ont pas.
        lignes.length === composees.length ? lignes.map((l) => l.account_code.trim()) : [],
        // Un motif vaut pour un achat : la prochaine ligne redemande la taxe avec le sien.
        codesConnus.get(taxe ?? "")?.motif_requis ? null : taxe,
      ]);
    }
    return ids;
  },

  /**
   * Corriger une ligne déjà inscrite : l'ancienne écriture, et celle de sa TVA, sont délettrées et
   * contre-passées (R7), la nouvelle s'inscrit et se lettre, dans la même transaction. Une TVA que
   * la nouvelle sous-famille ne porte pas redevient une question.
   */
  async corrigerLaLigne(db: Requete, input: EcritureAInscrire): Promise<string[]> {
    await reprendreLaLigne(db, input.ligneId);
    return banque.inscrireLaLigne(db, input);
  },

  /** Régler des factures depuis une ligne, et l'y lettrer. */
  async reglerLesFactures(db: Requete, input: ReglementsDUneLigne): Promise<void> {
    await reglerLesFactures(db, input);
  },

  /** Les écritures que ces règlements inscriraient ; rien n'est écrit. */
  async apercuDesReglements(
    db: Requete,
    input: ReglementsDUneLigne,
  ): Promise<PropositionDeReglement[]> {
    return apercuDesReglements(db, input);
  },

  /** Oublier le choix retenu pour un libellé. */
  async oublierLeChoix(
    db: Requete,
    input: { tenantId: string; sens: string; cle: string },
  ): Promise<void> {
    await db.query(`select public.banque_choix_oublier($1, $2, $3)`, [
      input.tenantId,
      input.sens,
      input.cle,
    ]);
  },

  /** Ignorer une ligne, avec son motif, ou la remettre à traiter. */
  async setLineStatus(
    db: Requete,
    ligneId: string,
    status: string,
    motif?: { motifId: string; note?: string | null },
  ): Promise<void> {
    await db.query(`select public.banque_ligne_classer($1, $2, $3, $4)`, [
      ligneId,
      status,
      motif?.motifId ?? null,
      motif?.note ?? null,
    ]);
  },
};
