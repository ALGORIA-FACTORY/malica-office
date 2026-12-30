/**
 * Une pièce déposée par la comptabilité, classée sans écriture, classée sur papier ou cochée pour
 * la TVA se supprime ; ce qui a servi à une déclaration reste.
 *
 * Quatre registres citaient la pièce sans la suivre : la porte acceptait la suppression, puis la
 * clé étrangère la refusait à la validation. Chaque geste est donc VALIDÉ ici : la clé du dépôt
 * est différée, et une transaction annulée ne la vérifie jamais.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import type { Echeance, TvaADeclarer } from "@malica/socle/ports/repositories";

import type { Utilisateur } from "./auth.ts";
import { sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { supervision } from "./depots/supervision.ts";
import { AVANT, BASE_CONFIGUREE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";
import { sceller } from "./notes-d-honoraires-d-essai.ts";
import { JOUR_D_ESSAI } from "./scan/lecture-d-essai.ts";

const MOIS = AVANT.du.slice(0, 7);

/** Les registres qui citent une pièce, par la pièce ou par son dépôt. */
const REGISTRES = {
  depot: "select 1 from collab.documents_deposes where piece_id = $1",
  classement: "select 1 from capture.classements where piece_id = $1",
  papier: "select 1 from collab.classements_papier where piece_id = $1",
  choix: "select 1 from schedule.tva_choix where piece_id = $1",
} as const;

describe("une pièce déposée ou classée se supprime", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  let s: Awaited<ReturnType<typeof essais.monter>>;
  let sansEcriture: string;
  let motif: string;
  let obligation: string;

  before(async () => {
    essais = await ouvrirLesDossiersATva("depot-supprime");
    s = await essais.monter();
    sansEcriture = (
      await essais.admin.query<{ code: string }>(
        `select d.code from ref.document_types d join ref.dossiers x on x.code = d.dossier
          where not d.porte_ecriture and x.recoit_les_depots
            and (d.propose_a_la_capture or d.propose_en_correction)
          order by d.code limit 1`,
      )
    ).rows[0]!.code;
    obligation = (
      await essais.admin.query<{ code: string }>(
        `select code from ref.fiscal_obligations
          where jurisdiction = 'TN' and exige_assujettissement_tva and document_type is not null
          order by code limit 1`,
      )
    ).rows[0]!.code;
    motif = (await sousIdentite(s.expert.id, (db) => supervision.motifs(db, "fr")))[0]!.id;
  });
  after(() => essais.fermer());

  const compte = async (sql: string, ...args: unknown[]) =>
    (await essais.admin.query(sql, args)).rows.length;
  const existe = async (id: string) =>
    (await compte("select 1 from capture.pieces where id = $1", id)) === 1;
  const supprimer = (id: string, qui: Utilisateur = s.dirigeant) =>
    essais.rpc(qui, "capture.supprimer", id);
  const retourner = (id: string) =>
    essais.rpc(s.expert, "supervision.retourner", { pieceId: id, motifId: motif, note: "Essai" });
  const refuse = async (id: string, cle: string, qui?: Utilisateur) => {
    await assert.rejects(
      supprimer(id, qui),
      (e: Error) => e.message.includes(cle) || assert.fail(e.message),
    );
    assert.equal(await existe(id), true, "la pièce refusée reste");
  };
  /** Partie, avec toutes ses lignes ; le journal garde la suppression. */
  const partie = async (id: string) => {
    assert.equal(await existe(id), false, "la pièce est partie");
    for (const [nom, sql] of Object.entries(REGISTRES))
      assert.equal(await compte(sql, id), 0, `${nom} : aucune ligne orpheline`);
    assert.equal(
      await compte(
        "select 1 from audit.event_log where object_id = $1 and action = 'piece.supprimee'",
        id,
      ),
      1,
      "la suppression est au journal",
    );
  };
  const deposer = async (reste: Record<string, unknown> = {}, avecFichier = true) => {
    const { pieceId } = (await essais.rpc(s.expert, "collab.deposerDocument", {
      clientId: s.pme,
      type: sansEcriture,
      visible: true,
      idempotencyKey: randomUUID(),
      echeanceId: null,
      ...reste,
    })) as { pieceId: string };
    if (avecFichier) await sousIdentiteDuServeur(s.expert.id, (db) => sceller(db, pieceId));
    return pieceId;
  };
  /** L'échéance de TVA d'un mois, et le dépôt de sa déclaration. */
  const echeanceDe = async (mois: string) => {
    await essais.admin.query(
      `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id)
       values ($1, $2, 'TVA', $3,
               (to_date($3 || '-20', 'YYYY-MM-DD') + interval '1 month')::date, $4)
       on conflict do nothing`,
      [s.pme, obligation, mois, essais.packId],
    );
    return ((await essais.rpc(s.expert, "collab.echeances", [s.pme])) as Echeance[]).find(
      (e) => e.estTva && e.period === mois,
    )!;
  };
  const declarer = async (mois: string, avecFichier: boolean) => {
    const c = (await essais.rpc(s.expert, "office.tvaADeclarer", s.pme, mois)) as TvaADeclarer;
    return deposer(
      {
        type: "declaration_impot",
        echeanceId: (await echeanceDe(mois)).id,
        tva: {
          collectee: c.collectee,
          deductible: c.deductible,
          credit: c.credit ?? "0",
          deposeeLe: JOUR_D_ESSAI,
        },
      },
      avecFichier,
    );
  };

  it("déposée par la comptabilité puis retournée : la société la supprime", async () => {
    const id = await deposer();
    await refuse(id, "refus.piece.transmise_au_cabinet");
    await retourner(id);
    await supprimer(id);
    await partie(id);
  });

  it("déposée sans que son fichier arrive, déjà partagée et retournée : elle part aussi", async () => {
    const id = await deposer({}, false);
    // L'état des dépôts coupés d'avant : partagés dès leur naissance.
    await essais.admin.query(
      "update capture.pieces set vis = 'partage', status = 'retournee' where id = $1",
      [id],
    );
    await supprimer(id);
    await partie(id);
  });

  it("classée sans écriture, classée sur papier : elles suivent la pièce", async () => {
    const id = await s.piece("facture_achat", "Classée");
    await essais.rpc(s.expert, "supervision.classerSansEcriture", id, sansEcriture);
    await essais.admin.query(
      `insert into collab.classements_papier (tenant_id, piece_id, etat, par)
       values ($1, $2, 'classee', $3)`,
      [s.pme, id, s.dirigeant.id],
    );
    await retourner(id);
    await supprimer(id);
    await partie(id);
  });

  it("cochée pour la TVA, jamais déclarée : le choix part avec elle", async () => {
    const id = await s.piece("facture_achat", "Cochée", AVANT.le);
    await echeanceDe(MOIS);
    await essais.rpc(s.expert, "office.prendreDansLaDeclaration", id, MOIS);
    assert.equal(await compte(REGISTRES.choix, id), 1);
    await retourner(id);
    await supprimer(id);
    await partie(id);
  });

  it("inscrite en comptabilité : refusée, retournée ou non", async () => {
    const id = await s.piece("facture_achat", "Ramettes de papier", AVANT.le);
    await s.valider(id);
    await refuse(id, "refus.piece.transmise_au_cabinet");
    await essais.admin.query("update capture.pieces set status = 'retournee' where id = $1", [id]);
    await refuse(id, "refus.suppression.engagee");
  });

  it("un compte étranger ne supprime rien, et n'apprend rien", async () => {
    const autre = await essais.monter();
    const id = await deposer();
    await retourner(id);
    await refuse(id, "refus.introuvable.piece", autre.dirigeant);
    await refuse(id, "refus.introuvable.piece", autre.expert);
  });

  it("mois déclaré : la pièce comptée et la déclaration reçue restent ; un dépôt coupé part", async () => {
    const comptee = await s.piece("facture_achat", "Ramettes de papier", AVANT.le);
    await s.valider(comptee);
    await essais.rpc(s.expert, "office.prendreDansLaDeclaration", comptee, MOIS);

    // Le fichier n'arrive jamais : le dépôt n'a rien déclaré, il part et libère ce qu'il comptait.
    const coupee = await declarer(MOIS, false);
    await essais.admin.query(
      "update capture.pieces set vis = 'partage', status = 'retournee' where id = $1",
      [coupee],
    );
    await supprimer(coupee);
    await partie(coupee);
    assert.equal(
      await compte("select 1 from schedule.declarations_tva where tenant_id = $1", s.pme),
      0,
    );

    const declaration = await declarer(MOIS, true);
    const listees = await compte(
      "select 1 from schedule.declarations_tva_pieces where tenant_id = $1",
      s.pme,
    );
    assert.ok(listees > 0, "la déclaration liste ses pièces");
    await essais.admin.query(
      "update capture.pieces set status = 'retournee' where id = any($1::uuid[])",
      [[comptee, declaration]],
    );
    // Une pièce comptée porte son écriture : la porte s'arrête là d'abord, la déclaration la tient aussi.
    await refuse(comptee, "refus.suppression.engagee");
    const { rows } = await essais.admin.query<{ tenue: boolean }>(
      "select app.piece_tenue_par_une_declaration($1) as tenue",
      [comptee],
    );
    assert.equal(rows[0]!.tenue, true);
    await refuse(declaration, "refus.suppression.justificatif");
    assert.equal(
      await compte("select 1 from schedule.declarations_tva_pieces where tenant_id = $1", s.pme),
      listees,
      "la liste déclarée n'a pas bougé",
    );
  });

  it("hors suppression d'une pièce, aucun de ces registres ne s'efface", async () => {
    const id = await deposer();
    await essais.rpc(s.expert, "supervision.classerSansEcriture", id, sansEcriture).catch(() => {});
    for (const table of [
      "collab.documents_deposes",
      "collab.depots_recus",
      "capture.classements",
      "schedule.declarations_tva",
      "schedule.declarations_tva_pieces",
      "schedule.tva_choix",
    ]) {
      assert.ok(
        (await compte(`select 1 from ${table} where tenant_id = $1`, s.pme)) > 0,
        `${table} : l'épreuve porte sur de vraies lignes`,
      );
      await assert.rejects(
        essais.admin.query(`delete from ${table} where tenant_id = $1`, [s.pme]),
        /R7/,
        table,
      );
    }
  });

  /*
   * Troisième fois le même défaut, sur des tables nées après la porte. La structure le dit pour
   * toutes : une clé vers une pièce ou un dépôt la suit, ou la porte la refuse en clair.
   */
  it("aucun registre ne cite une pièce sans la suivre, sauf ce que la porte refuse", async () => {
    const { rows } = await essais.admin.query<{ t: string }>(
      `select distinct conrelid::regclass::text as t from pg_constraint
        where contype = 'f' and confrelid = 'capture.pieces'::regclass
          and confdeltype not in ('c', 'n') order by 1`,
    );
    // `app.piece_tenue_par_une_declaration`.
    assert.deepEqual(
      rows.map((r) => r.t),
      ["schedule.declarations_tva_pieces"],
    );
    const { rows: duDepot } = await essais.admin.query<{ t: string }>(
      `select conrelid::regclass::text as t from pg_constraint
        where contype = 'f' and confrelid = 'collab.documents_deposes'::regclass order by 1`,
    );
    // `app.effacer_la_piece` les retire avant le dépôt.
    assert.deepEqual(
      duDepot.map((r) => r.t),
      ["collab.depots_autres_echeances", "collab.depots_recus", "schedule.declarations_tva"],
    );
  });
});
