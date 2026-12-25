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
  composerLEcriture,
  type LigneDEcritureBancaire,
} from "@malica/socle/engines/banque/ecriture-de-ligne";
import {
  fraisDesLignes,
  GRANDEUR_TVA,
  reconnaitre,
  type FraisDeLigne,
  type LibelleDeFrais,
} from "@malica/socle/engines/banque/frais-de-ligne";
import type { FactureOuverte } from "@malica/socle/engines/banque/reglement-de-ligne";
import {
  cleDeLaLigneLue,
  releveAImporter,
  ribDuCompte,
  enTeteDuReleve,
  type ChampLuDuReleve,
  type ReleveLu,
} from "@malica/socle/engines/banque/releve-a-importer";
import { D, toFixedStr } from "@malica/socle/domain/decimal";
import type {
  BankStatementLine,
  EcritureDeLigne,
  ReleveDUnePiece,
  ReleveDuDossier,
} from "@malica/socle/ports/repositories";
import { estUnSensDeFacture } from "@malica/socle/sens-de-la-piece";

import { z } from "zod";

import type { Requete } from "../db.ts";
import { AMBIGU, compteDuRole } from "../scan/reglement.ts";
import { exposantDeLaDevise } from "../scan/analyse.ts";
import { dec } from "./decimal.ts";
import {
  correctionsDesPieces,
  grilleDeLaPieceSansLecture,
  lectureCorrigee,
  structureDuReleve,
} from "./lecture-corrigee.ts";

const FORME_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Les rôles de compte que l'écriture d'une ligne nomme (`ref.account_roles`). */
const ROLE_DE_LA_BANQUE = "BANQUE";
const ROLE_DE_LA_TVA = "TVA_DEDUCTIBLE";

/** Ce que l'écran envoie pour inscrire une ligne du relevé. */
const INSCRIRE = z.object({
  ligneId: z.string().regex(FORME_UUID),
  nature: z.string().min(1),
  lignes: z.array(
    z.object({
      ligneId: z.string().regex(FORME_UUID),
      account_code: z.string(),
      libelle: z.string(),
      debit: z.string(),
      credit: z.string(),
      tax_code: z.string().nullable(),
    }),
  ),
});

/** Un refus métier, rendu comme tel au client (22023), jamais comme une panne. */
export function refusMetier(message: string): Error {
  return Object.assign(new Error(message), { code: "22023" });
}

/**
 * Ce qu'une sortie ouverte du relevé peut recevoir comme écriture (décision du dirigeant,
 * 24 décembre 2026). Le Socle reconnaît la nature et répartit le montant ; tout le reste vient
 * d'ici, de la base : les natures et leurs modèles, les comptes de leurs rôles au paramétrage du
 * dossier (`app.comptes_du_role`), les codes de taxe du pack à la date de la ligne. Un compte qui
 * ne se résout pas, ou pas seul, reste à choisir.
 */
async function ecritureDUneLigne(
  db: Requete,
  ligneId: string,
  locale: string,
): Promise<(EcritureDeLigne & { at: string; montant: string }) | null> {
  const { rows: ouvertes } = await db.query<{
    id: string;
    tenant_id: string;
    at: string;
    label: string;
    montant: string;
    reference: string | null;
    account_code: string;
    devise: string;
    pack: string | null;
  }>(
    // La ligne et les autres sorties ouvertes de son jour : une TVA s'y marie à ses frais.
    `select l.id, l.tenant_id, l.at::text as at, l.label, l.montant::text as montant, l.reference,
            c.account_code, c.devise, app.pack_du_dossier(l.tenant_id, l.at) as pack
       from banque_lignes_v ouverte
       join banque_lignes_v l on l.compte_id = ouverte.compte_id and l.at = ouverte.at
       join banque_comptes_v c on c.id = l.compte_id
      where ouverte.id = $1 and l.status = 'ouverte' and l.montant < 0
        -- Ce que la porte admet : la comptabilité qui tient le dossier, ou la société sans elle.
        and (l.tenant_id in (select app.engaged_orgs_as_expert())
             or l.tenant_id in (select app.mes_dossiers_sans_cabinet()))
        and not exists (select 1 from banque_lettrage_etat_v t where t.ligne_id = l.id and t.active)
      order by l.id`,
    [ligneId],
  );
  const demandee = ouvertes.find((l) => l.id === ligneId);
  if (!demandee?.pack) return null;
  const { tenant_id: tenantId, pack, at } = demandee;

  const { rows: libelles } = await db.query<
    LibelleDeFrais & {
      template_code: string;
      role_code: string | null;
      role_libelle: string | null;
    }
  >(
    `select l.code, l.motif, l.grandeur, l.regime, l.template_code, l.role_code,
            r.libelle as role_libelle
       from ref.libelles_de_frais_bancaires l
       left join ref.account_roles r on r.code = l.role_code
      order by l.rang`,
  );
  const { rows: natures } = await db.query<{
    code: string;
    libelle: string;
    motif: string | null;
    template_code: string | null;
    codes_de_taxe: string[];
    lignes: Array<{ role: string; libelle: string; grandeur: string }>;
  }>(
    `select n.code, coalesce(d.value, f.value, n.code) as libelle, n.motif, n.template_code,
            coalesce((select string_to_array(p.value_text, ',')
                        from ref_socle_params_v p
                       where p.pack_version_id = $3 and p.code = n.taxe_param
                         and p.valid_from <= $4::date
                         and (p.valid_to is null or p.valid_to >= $4::date)
                       order by p.valid_from desc limit 1), '{}') as codes_de_taxe,
            coalesce((select jsonb_agg(jsonb_build_object('role', m.role_code,
                               'libelle', r.libelle, 'grandeur', m.grandeur) order by m.ordre)
                        from ref.entry_template_lines m
                        join ref.account_roles r on r.code = m.role_code
                       where m.template_code = n.template_code and m.role_code <> $2
                         and m.sens in ('debit', 'debit_ou_credit')), '[]'::jsonb) as lignes
       from ref.natures_d_ecriture_bancaire n
       left join ref_labels_v d on d.ns = 'nature_d_ecriture_bancaire' and d.key = n.code
                               and d.locale = $1
       left join ref_labels_v f on f.ns = 'nature_d_ecriture_bancaire' and f.key = n.code
                               and f.locale = 'fr'
      order by n.rang`,
    [locale, ROLE_DE_LA_BANQUE, pack, at],
  );
  const { rows: roles } = await db.query<{ libelle: string }>(
    `select libelle from ref.account_roles where code = $1`,
    [ROLE_DE_LA_BANQUE],
  );
  const { rows: taux } = await db.query<{ code: string; taux: string }>(
    `select code, rate::text as taux from ref_tva_rates_v
      where pack_version_id = $1 and valid_from <= $2::date
        and (valid_to is null or valid_to >= $2::date)`,
    [pack, at],
  );
  const decimales = await exposantDeLaDevise(db, demandee.devise);

  const aUneTva = (n: (typeof natures)[number] | undefined) =>
    n?.lignes.some((m) => m.grandeur === GRANDEUR_TVA) ?? false;
  /** La nature du modèle que le libellé des frais désigne. */
  const natureDesFrais = (f: FraisDeLigne | undefined) => {
    const modele = libelles.find((l) => l.code === f?.libelle)?.template_code;
    return modele ? natures.find((n) => n.template_code === modele) : undefined;
  };
  const frais = fraisDesLignes(ouvertes, libelles, taux, decimales);
  const fraisDe = (id: string | null | undefined) => frais.find((f) => f.ligneId === id);

  // Une TVA mariée s'ouvre sur ses frais, si leur modèle sait la porter.
  const lue = fraisDe(ligneId);
  const portee = lue?.estUneTva ? fraisDe(lue.mariee) : undefined;
  const porteuse = portee && aUneTva(natureDesFrais(portee)) ? portee : lue;
  const ligne = ouvertes.find((l) => l.id === (porteuse?.ligneId ?? ligneId))!;
  const reconnue = natureDesFrais(porteuse) ?? reconnaitre(ligne, natures);
  const tva =
    porteuse && !porteuse.estUneTva && aUneTva(reconnue) ? fraisDe(porteuse.mariee) : undefined;
  const mariee = tva && {
    ligneId: tva.ligneId,
    montant: toFixedStr(D(tva.montant), decimales),
    taxCode: tva.taxCode!,
  };

  // Le libellé du frais peut dire son compte mieux que le modèle : effets, coffres, titres…
  const libelleLu = libelles.find((l) => l.code === porteuse?.libelle);
  const precis = libelleLu?.role_code
    ? {
        role: libelleLu.role_code,
        libelle: libelleLu.role_libelle ?? libelleLu.role_code,
        grandeur: libelleLu.grandeur,
      }
    : null;
  const lignesDuModele = (n: (typeof natures)[number]) =>
    n.lignes.map((m) => (precis && n === reconnue && m.grandeur === precis.grandeur ? precis : m));

  const comptes = new Map<string, string>();
  for (const role of new Set([
    ROLE_DE_LA_TVA,
    ...natures.flatMap((n) => n.lignes.map((m) => m.role)),
    ...(precis ? [precis.role] : []),
  ])) {
    const compte = await compteDuRole(db, tenantId, role, pack, null);
    comptes.set(role, compte === AMBIGU || !compte ? "" : compte);
  }
  const montant = D(ligne.montant).abs().toString();
  return {
    ligneId: ligne.id,
    at,
    montant,
    mariee: mariee ? { ligneId: mariee.ligneId, montant: mariee.montant } : null,
    packVersionId: pack,
    decimales,
    banque: { compte: ligne.account_code, libelle: roles[0]?.libelle ?? ligne.account_code },
    compteDeTva: comptes.get(ROLE_DE_LA_TVA) || null,
    reconnue: reconnue?.code ?? null,
    natures: natures.map((n) => ({
      code: n.code,
      libelle: n.libelle,
      taxe: n === reconnue && !mariee ? (porteuse?.taxCode ?? null) : null,
      ...composerLEcriture({
        ligneId: ligne.id,
        montant,
        // Une nature sans modèle : une ligne, dont le comptable choisit le compte.
        modele:
          n.lignes.length > 0
            ? lignesDuModele(n).map((m) => ({
                compte: comptes.get(m.role)!,
                libelle: m.libelle,
                grandeur: m.grandeur,
              }))
            : [{ compte: "", libelle: "", grandeur: "montant" }],
        mariee: (n === reconnue && mariee) || null,
        estUneTva: porteuse?.estUneTva ?? false,
        taux: n.codes_de_taxe.flatMap((c) => taux.filter((t) => t.code === c)),
        decimales,
      }),
    })),
  };
}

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

const versLigne = (r: Record<string, unknown>): BankStatementLine => ({
  id: r["id"] as string,
  compteId: r["compte_id"] as string,
  at: r["at"] as string,
  label: r["label"] as string,
  montant: dec(r["montant"]),
  reference: (r["reference"] as string | null) ?? null,
  status: r["status"] as BankStatementLine["status"],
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

  async lines(db: Requete, tenantId: string, compteId: string) {
    const { rows } = await db.query(
      `select id, compte_id, at, label, montant, reference, status
         from banque_lignes_v where tenant_id = $1 and compte_id = $2 order by at`,
      [tenantId, compteId],
    );
    return (rows as Record<string, unknown>[]).map(versLigne);
  },

  async importLines(
    db: Requete,
    input: {
      tenantId: string;
      compteId: string;
      batchId: string;
      lines: Array<{
        at: string;
        label: string;
        montant: string;
        reference: string | null;
        idempotencyKey: string;
      }>;
    },
  ): Promise<number> {
    if (input.lines.length === 0) return 0;

    // La porte insère le lot en une seule instruction, et la clé
    // d'idempotence écarte les lignes déjà importées : réimporter le même
    // relevé n'en duplique aucune. `montant` reste une chaîne décimale jusqu'au
    // type `numeric` — aucun flottant sur le chemin (R1).
    const { rows } = await db.query<{ n: number }>(
      `select public.banque_lignes_importer($1, $2, $3, $4::date[], $5::text[], $6::numeric[],
                                            $7::text[], $8::text[]) as n`,
      [
        input.tenantId,
        input.compteId,
        lotEnUuid(input.batchId),
        input.lines.map((l) => l.at),
        input.lines.map((l) => l.label),
        input.lines.map((l) => l.montant),
        input.lines.map((l) => l.reference),
        input.lines.map((l) => l.idempotencyKey),
      ],
    );
    return Number(rows[0]!.n);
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
          importees: aLaBanque.get(r.id) ?? [],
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
    return {
      ...releve,
      compteId: designes.length === 1 ? designes[0]!.id : null,
      importees: (await lignesDesReleves(db, [pieceId])).get(pieceId) ?? [],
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
    const added = await banque.importLines(db, {
      tenantId: input.tenantId,
      compteId: compte.id,
      batchId: lotDuReleveLu(input.pieceId),
      lines: releve.lignes.map((l) => ({
        at: l.at,
        label: l.label,
        montant: l.montant,
        reference: l.reference,
        idempotencyKey: createHash("sha256").update(cleDeLaLigneLue(titulaire, l)).digest("hex"),
      })),
    });
    return { added, skipped: releve.lignes.length - added };
  },

  async bookLines(
    db: Requete,
    input: { tenantId: string; accountCode: string; from: string; to: string },
  ) {
    const { rows } = await db.query(`select * from public.banque_book_lignes($1, $2, $3, $4)`, [
      input.tenantId,
      input.accountCode,
      input.from,
      input.to,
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

  async lettrer(
    db: Requete,
    input: {
      ligneId: string;
      ecritureId: string;
      score: number;
      ecartMontant: string;
      ecartJours: number;
      referenceExacte: boolean;
      packVersionId: string;
    },
  ): Promise<string> {
    const { rows } = await db.query<{ id: string | null }>(
      `select public.banque_lettrer($1, $2, $3::smallint, $4::numeric, $5::smallint, $6, $7)
                ->> 'lettrage_id' as id`,
      [
        input.ligneId,
        input.ecritureId,
        input.score,
        input.ecartMontant,
        input.ecartJours,
        input.referenceExacte,
        input.packVersionId,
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
   * Les factures inscrites du dossier dont le règlement n'est pas entièrement
   * inscrit — ce qu'une ligne de relevé peut éteindre (recette du 11 novembre
   * 2026). Le reste dû est le total de l'écriture de la facture moins ce que
   * ses règlements vivants éteignent (`app.reglements_vivants`, la règle des
   * échéances). Lu sous l'identité de la personne : ses droits, rien de plus.
   */
  async facturesOuvertes(db: Requete, tenantId: string): Promise<FactureOuverte[]> {
    const { rows } = await db.query(
      `select p.id as piece_id, p.document_kind, e.date_ecriture::text as date,
              (t.total - coalesce(r.eteint, 0))::text as reste,
              -- Le compte du tiers que l'écriture de la facture a crédité (achat)
              -- ou débité (vente) : celui que son règlement solde. Vide s'il
              -- n'est pas univoque — alors rien ne se propose.
              nullif(app.compte_du_tiers_inscrit(p.id, p.document_kind, t.total), '') as compte_tiers,
              coalesce(app.emetteur_dit(p.id), x.payload ->> 'issuer') as tiers,
              (select v.valeur
                 from jsonb_each_text(coalesce(x.payload -> 'references', '{}'::jsonb)) as v(cle, valeur)
                where length(btrim(v.valeur)) > 0
                order by (v.cle ~* 'invoice|facture|numero|number') desc, v.cle
                limit 1) as reference
         from ecritures_v e
         join pieces_v p on p.id = app.version_courante(e.piece_id)
         cross join lateral (
           select sum(l.debit) as total from ecriture_lignes_v l where l.ecriture_id = e.id
         ) t
         left join lateral (
           -- Les règlements et les avoirs rattachés ; une facture en devise dit ce que sa dette
           -- vaut encore dans les livres, réévaluée si une clôture est passée.
           select coalesce(
                    (select t.total - (v.valeur_ouverte - v.valeur_avoirs)
                       from app.dette_en_devise(p.id) v where s.devise <> e.devise),
                    app.arrondi_au_pair(
                      (s.eteint_mineur + s.avoirs_mineur)
                      * case when s.devise = e.devise then 1 / power(10::numeric, d.exposant)
                             else t.total / nullif(s.total_mineur, 0) end, d.exposant)) as eteint
             from app.solde_de_la_piece(p.id) s
             join ref.devises d on d.code = e.devise
         ) r on true
         left join lateral (
           select payload from extractions_v x2 where x2.piece_id = p.id
            order by x2.created_at desc limit 1
         ) x on true
        where e.tenant_id = $1 and e.nature = 'piece' and e.status = 'booked'
          and e.reverses_id is null and app.ecriture_vivante(e.id)
          and t.total - coalesce(r.eteint, 0) > 0
        order by e.date_ecriture, p.id`,
      [tenantId],
    );
    return (rows as Record<string, unknown>[]).flatMap((r) => {
      const sens = r["document_kind"] as string | null;
      if (!estUnSensDeFacture(sens)) return [];
      return [
        {
          pieceId: r["piece_id"] as string,
          sens,
          reste: dec(r["reste"]),
          compteTiers: (r["compte_tiers"] as string | null) ?? null,
          reference: (r["reference"] as string | null) ?? null,
          tiers: (r["tiers"] as string | null) ?? null,
          date: r["date"] as string,
        },
      ];
    });
  },

  /** Ce qu'une sortie ouverte peut recevoir comme écriture, nature par nature. */
  async ecritureDeLigne(
    db: Requete,
    ligneId: string,
    locale = "fr",
  ): Promise<EcritureDeLigne | null> {
    const lue = await ecritureDUneLigne(db, ligneId, locale);
    if (!lue) return null;
    const { at: _at, montant: _montant, ...ecriture } = lue;
    return ecriture;
  },

  /**
   * Inscrire l'écriture d'une ligne, et celle de la TVA qui lui est mariée, en un geste : une
   * écriture par ligne du relevé, chacune lettrée à la sienne. Le comptable a pu changer les
   * comptes et les montants : tout est contrôlé ici, comme une écriture forcée, et la ligne de
   * la banque vient du relevé, jamais de l'écran. La porte recontrôle l'argent.
   */
  async inscrireLaLigne(
    db: Requete,
    brut: { ligneId: string; nature: string; lignes: LigneDEcritureBancaire[] },
  ): Promise<string[]> {
    const lu = INSCRIRE.safeParse(brut);
    if (!lu.success) throw refusMetier("refus.ecriture.saisie");
    const { ligneId, nature, lignes } = lu.data;
    const e = await ecritureDUneLigne(db, ligneId, "fr");
    if (!e || e.ligneId !== ligneId) throw refusMetier("refus.banque.ecriture_impossible");
    const choisie = e.natures.find((n) => n.code === nature);
    if (!choisie) throw refusMetier("refus.banque.ecriture_nature");

    // La TVA mariée s'inscrit avec sa nature ; avec une autre, la ligne s'inscrit seule.
    const mariee = choisie.lignes.some((l) => l.ligneId === e.mariee?.ligneId) ? e.mariee : null;
    const sorties = [{ ligneId, montant: toFixedStr(D(e.montant), e.decimales) }];
    if (mariee) sorties.push(mariee);
    if (lignes.some((l) => !sorties.some((s) => s.ligneId === l.ligneId)))
      throw refusMetier("refus.ecriture.saisie");

    // Une TVA dit toujours son code ; une commission aussi, dès que son modèle porte une TVA.
    const taxables = comptesATaxer(e.compteDeTva, choisie);
    if (lignes.some((l) => !l.tax_code && taxables.has(l.account_code.trim())))
      throw refusMetier("refus.ecriture.taxe_tva");
    const codes = [...new Set(lignes.flatMap((l) => l.tax_code ?? []))];
    if (codes.length > 0) {
      const { rows } = await db.query<{ code: string }>(
        `select distinct code from ref_tva_rates_v
          where pack_version_id = $1 and code = any($2::text[])
            and valid_from <= $3::date and (valid_to is null or valid_to >= $3::date)`,
        [e.packVersionId, codes, e.at],
      );
      if (rows.length !== codes.length) throw refusMetier("refus.ecriture.taxe");
    }

    const ids: string[] = [];
    for (const s of sorties) {
      const complete: LigneSaisie[] = [
        ...lignes
          .filter((l) => l.ligneId === s.ligneId)
          .map(({ ligneId: _ligne, ...l }) => ({ ...l, tax_code: l.tax_code ?? null })),
        {
          account_code: e.banque.compte,
          libelle: e.banque.libelle,
          debit: "",
          credit: s.montant,
          tax_code: null,
        },
      ];
      const { defaut } = controlerLaSaisie(complete, e.decimales);
      if (defaut) throw refusMetier(`refus.ecriture.${defaut}`);
      const { rows } = await db.query<{ id: string }>(
        `select public.banque_ecriture_inscrire($1, $2, $3::jsonb, $4) ->> 'ecriture_id' as id`,
        [s.ligneId, nature, JSON.stringify(complete.map(ligneNormalisee)), e.packVersionId],
      );
      ids.push(rows[0]!.id);
    }
    return ids;
  },

  async setLineStatus(db: Requete, ligneId: string, status: string): Promise<void> {
    await db.query(`select public.banque_ligne_classer($1, $2)`, [ligneId, status]);
  },
};
