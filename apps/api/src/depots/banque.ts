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

import { fraisDesLignes, type LibelleDeFrais } from "@malica/socle/engines/banque/frais-de-ligne";
import type { FactureOuverte } from "@malica/socle/engines/banque/reglement-de-ligne";
import {
  cleDeLaLigneLue,
  releveAImporter,
  ribDuCompte,
  type ChampLuDuReleve,
  type ReleveAImporter,
  type StructureDuReleve,
} from "@malica/socle/engines/banque/releve-a-importer";
import { D, toFixedStr } from "@malica/socle/domain/decimal";
import type { FraisProposes } from "@malica/socle/ports/repositories";
import { estUnSensDeFacture } from "@malica/socle/sens-de-la-piece";

import type { Requete } from "../db.ts";
import { AMBIGU, compteDuRole } from "../scan/reglement.ts";
import { exposantDeLaDevise } from "../scan/analyse.ts";
import { dec } from "./decimal.ts";

const FORME_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Un refus métier, rendu comme tel au client (22023), jamais comme une panne. */
function refusMetier(message: string): Error {
  return Object.assign(new Error(message), { code: "22023" });
}

/**
 * Les frais bancaires des lignes ouvertes d'un compte (décision du dirigeant, 14 décembre 2026).
 * Le moteur du Socle (`fraisDesLignes`) dit quelles lignes sont des frais et à quel code de
 * taxe ; les comptes viennent ici, de la base : le rôle que la ligne du modèle d'écriture
 * débite, résolu au paramétrage du dossier (`app.comptes_du_role`), et le compte de la banque.
 * Une ligne dont un compte ne se résout pas, ou pas seul, ne se propose pas.
 */
async function fraisDuCompte(
  db: Requete,
  tenantId: string,
  compteId: string,
): Promise<FraisProposes[]> {
  const { rows: comptes } = await db.query<{ account_code: string; devise: string }>(
    `select account_code, devise from banque_comptes_v where id = $1 and tenant_id = $2`,
    [compteId, tenantId],
  );
  const compte = comptes[0];
  if (!compte) return [];
  const { rows: lignes } = await db.query<{
    id: string;
    at: string;
    label: string;
    montant: string;
    reference: string | null;
  }>(
    `select l.id, l.at::text as at, l.label, l.montant::text as montant, l.reference
       from banque_lignes_v l
      where l.tenant_id = $1 and l.compte_id = $2 and l.status = 'ouverte' and l.montant < 0
        -- Ce que la porte admet : la comptabilité qui tient le dossier, ou la société sans elle.
        and (l.tenant_id in (select app.engaged_orgs_as_expert())
             or l.tenant_id in (select app.mes_dossiers_sans_cabinet()))
        and not exists (select 1 from banque_lettrage_etat_v t where t.ligne_id = l.id and t.active)
      order by l.at, l.id`,
    [tenantId, compteId],
  );
  if (lignes.length === 0) return [];
  const { rows: libs } = await db.query<
    LibelleDeFrais & { template_code: string; role: string | null }
  >(
    `select f.code, f.motif, f.grandeur, f.regime, f.template_code,
            (select l.role_code from ref.entry_template_lines l
              where l.template_code = f.template_code and l.grandeur = f.grandeur
                and l.sens = 'debit' order by l.ordre limit 1) as role
       from ref.libelles_de_frais_bancaires f order by f.rang`,
  );
  const decimales = await exposantDeLaDevise(db, compte.devise);
  const parJour = new Map<string, typeof lignes>();
  for (const l of lignes) parJour.set(l.at, [...(parJour.get(l.at) ?? []), l]);
  const propositions: FraisProposes[] = [];
  for (const [jour, duJour] of parJour) {
    const { rows: pack } = await db.query<{ pack: string | null }>(
      `select app.pack_du_dossier($1, $2::date) as pack`,
      [tenantId, jour],
    );
    const packId = pack[0]?.pack;
    if (!packId) continue;
    const { rows: taux } = await db.query<{ code: string; taux: string }>(
      `select code, rate::text as taux from ref_tva_rates_v
        where pack_version_id = $1 and valid_from <= $2::date
          and (valid_to is null or valid_to >= $2::date)`,
      [packId, jour],
    );
    for (const f of fraisDesLignes(duJour, libs, taux, decimales)) {
      const lib = libs.find((x) => x.code === f.libelle)!;
      if (!lib.role) continue;
      const debite = await compteDuRole(db, tenantId, lib.role, packId, null);
      if (debite === AMBIGU || !debite) continue;
      // Le montant à l'unité de la devise, comme la ligne l'imprime.
      const montant = toFixedStr(D(f.montant), decimales);
      propositions.push({
        ligneId: f.ligneId,
        libelle: f.libelle,
        mariee: f.mariee,
        porteLeGeste: !f.estUneTva,
        packVersionId: packId,
        lignes: [
          { account_code: debite, debit: montant, credit: "0", tax_code: f.taxCode },
          { account_code: compte.account_code, debit: "0", credit: montant, tax_code: null },
        ],
      });
    }
  }
  // Une TVA ne s'inscrit qu'avec ses frais : si l'un ne se propose pas, l'autre non plus.
  const proposees = new Set(propositions.map((p) => p.ligneId));
  return propositions.filter((p) => p.mariee === null || proposees.has(p.mariee));
}

/**
 * Le lot d'import est un identifiant unique en base. Un appelant qui nomme
 * son lot autrement (« relevé-2026-09 ») obtient le même identifiant à
 * chaque fois : le nom reste idempotent, et la base n'a pas à refuser.
 */
function lotEnUuid(batchId: string): string {
  const lot = batchId.trim();
  if (FORME_UUID.test(lot)) return lot.toLowerCase();
  const h = createHash("sha256").update(`malica.banque.lot:${lot}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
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
): Promise<ReleveAImporter | null> {
  if (!FORME_UUID.test(pieceId)) return null;
  const { rows: lus } = await db.query<{
    grille_id: string | null;
    champ_code: string;
    rang: number | null;
    valeur: string | null;
    statut: string | null;
  }>(
    `with derniere as (
       select l.lecture_id from capture.champs_lus l
        where l.piece_id = $1 and l.tenant_id = $2
        order by l.created_at desc, l.lecture_id limit 1)
     select l.grille_id, l.champ_code, l.rang, l.valeur, l.statut
       from capture.champs_lus l join derniere d on d.lecture_id = l.lecture_id
      where l.champ_code is not null`,
    [pieceId, tenantId],
  );
  const grille = lus.find((l) => l.grille_id !== null)?.grille_id;
  if (!grille) return null;
  const { rows: preuves } = await db.query<{ s: StructureDuReleve }>(
    `select p.expression as s from ref.grille_preuves p
      where p.grille_id = $1 and p.expression->>'op' = 'releve'
        and p.expression ? 'lignes' and p.expression ? 'soldes'
      order by p.code limit 1`,
    [grille],
  );
  const structure = preuves[0]?.s;
  if (!structure) return null;
  const { rows: devises } = await db.query<{ exposant: number }>(
    `select d.exposant from organizations_v o join ref.devises d on d.code = o.currency
      where o.id = $1`,
    [tenantId],
  );
  // Une devise absente du référentiel ne se devine pas (R4).
  if (!devises[0]) return null;
  const champs: ChampLuDuReleve[] = lus.map((l) => ({
    champ: l.champ_code,
    rang: l.rang === null ? null : Number(l.rang),
    valeur: l.valeur,
    statut: l.statut,
  }));
  return releveAImporter(
    champs,
    {
      lignes: structure.lignes ?? {},
      soldes: structure.soldes ?? {},
      en_tete: structure.en_tete ?? {},
    },
    Number(devises[0].exposant),
  );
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
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      compteId: r["compte_id"] as string,
      at: r["at"] as string,
      label: r["label"] as string,
      montant: dec(r["montant"]),
      reference: (r["reference"] as string | null) ?? null,
      status: r["status"] as string,
    }));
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
  async releveLu(
    db: Requete,
    tenantId: string,
    pieceId: string,
  ): Promise<(ReleveAImporter & { compteId: string | null }) | null> {
    const releve = await releveDeLaPiece(db, tenantId, pieceId);
    if (!releve) return null;
    const comptes = (await banque.listAccounts(db, tenantId)).filter((c) => c.active);
    const designes = comptes.filter((c) => ribDuCompte(releve.rib, c.iban) === true);
    return { ...releve, compteId: designes.length === 1 ? designes[0]!.id : null };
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
    const releve = await releveDeLaPiece(db, input.tenantId, input.pieceId);
    if (!releve || !releve.importable) throw refusMetier("refus.banque.releve_non_ferme");
    const compte = (await banque.listAccounts(db, input.tenantId)).find(
      (c) => c.id === input.compteId,
    );
    if (!compte) throw refusMetier("refus.introuvable.compte_bancaire");
    if (ribDuCompte(releve.rib, compte.iban) === false) {
      throw refusMetier("refus.banque.releve_autre_compte");
    }
    const titulaire = releve.rib ?? compte.id;
    const added = await banque.importLines(db, {
      tenantId: input.tenantId,
      compteId: compte.id,
      batchId: `releve_lu:${input.pieceId}`,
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
           select sum(v.eteint_mineur / power(10, d.exposant)) as eteint
             from app.reglements_vivants(array(select app.versions_de_la_piece(p.id))) v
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

  /** Les frais bancaires que les lignes ouvertes du compte portent, avec leur écriture. */
  async fraisProposes(db: Requete, tenantId: string, compteId: string): Promise<FraisProposes[]> {
    return fraisDuCompte(db, tenantId, compteId);
  },

  /**
   * Inscrire les frais d'une ligne, et la TVA qui lui est mariée, en un geste : une écriture par
   * ligne, chacune lettrée à la sienne. Les écritures sont RECALCULÉES ici, depuis la base, jamais
   * reçues de l'écran ; la porte contrôle l'argent, inscrit et lettre.
   */
  async inscrireLesFrais(db: Requete, ligneId: string): Promise<string[]> {
    const { rows } = await db.query<{ tenant_id: string; compte_id: string }>(
      `select tenant_id, compte_id from banque_lignes_v where id = $1`,
      [ligneId],
    );
    const l = rows[0];
    if (!l) throw refusMetier("refus.introuvable.ligne_de_releve");
    const proposes = await fraisDuCompte(db, l.tenant_id, l.compte_id);
    const p = proposes.find((x) => x.ligneId === ligneId && x.porteLeGeste);
    if (!p) throw refusMetier("refus.banque.frais_non_proposes");
    const ensemble = [p, ...proposes.filter((x) => x.ligneId === p.mariee)];
    const ids: string[] = [];
    for (const x of ensemble) {
      const { rows: r } = await db.query<{ id: string }>(
        `select public.banque_frais_inscrire($1, $2, $3::jsonb, $4) ->> 'ecriture_id' as id`,
        [x.ligneId, x.libelle, JSON.stringify(x.lignes), x.packVersionId],
      );
      ids.push(r[0]!.id);
    }
    return ids;
  },

  async setLineStatus(db: Requete, ligneId: string, status: string): Promise<void> {
    await db.query(`select public.banque_ligne_classer($1, $2)`, [ligneId, status]);
  },
};
