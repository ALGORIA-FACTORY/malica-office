/**
 * Ouvrir une pièce ne coûte pas plus dans un dossier de milliers d'écritures.
 *
 * Le périmètre d'une pièce demande si une version d'elle porte déjà une écriture. Écrite en
 * « piece_id in (versions de la pièce) » dans un « not exists », la question relisait toutes les
 * écritures du cabinet, une par une, avec leurs règles d'accès. Le travail se mesure en pages
 * demandées par la transaction, jamais en millisecondes : le temps dépend de la machine.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentite } from "./db.ts";
import { executerRpc } from "./rpc.ts";

const ECRITURES = 2_000;
/** Ce que des milliers d'écritures ont le droit d'ajouter : des index plus profonds, rien d'autre. */
const PAGES_EN_PLUS = ECRITURES / 4;

const PAGES_DEMANDEES = `
  select coalesce(sum(pg_stat_get_xact_blocks_fetched(c.oid)), 0)::text as n
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')`;

describe("une pièce dans un gros dossier", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let ouverte: string;
  let inscrite: string;

  before(async () => {
    s = await monterUneSociete(`gros-${Date.now()}`);
    ouverte = await s.deposer("amel", "entite");
    await s.lire("amel", ouverte);
    await s.fait("amel", "collab.envoyer", ouverte);
    inscrite = await s.deposer("amel", "entite");
    await s.lire("amel", inscrite);
    await s.fait("amel", "collab.envoyer", inscrite);
    await s.priseEnCharge(inscrite);
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  const pages = (depot: string, methode: string, ...args: unknown[]) =>
    sousIdentite(s.gens.expert.id, async (db) => {
      const lire = async () => Number((await db.query<{ n: string }>(PAGES_DEMANDEES)).rows[0]!.n);
      const avant = await lire();
      await executerRpc(db, { depot, methode, args });
      return (await lire()) - avant;
    });

  /** Des écritures déjà inscrites, recopiées de celle du circuit, chacune avec sa pièce. */
  const grossir = async () => {
    const c = await s.admin.connect();
    const id = (nom: string) => `md5($1::text || '${nom}' || g)::uuid`;
    try {
      await c.query("set session_replication_role = replica");
      await c.query(
        `insert into capture.pieces
         select (jsonb_populate_record(null::capture.pieces, to_jsonb(p) || jsonb_build_object(
                   'id', ${id("piece")}, 'idempotency_key', $1::text || g,
                   'storage_path', $1::text || '/' || g, 'sha256', null))).*
           from capture.pieces p, generate_series(1, $2::int) g where p.id = $1::uuid`,
        [inscrite, ECRITURES],
      );
      await c.query(
        `insert into socle.ecritures
         select (jsonb_populate_record(null::socle.ecritures, to_jsonb(e) || jsonb_build_object(
                   'id', ${id("ecriture")}, 'piece_id', ${id("piece")},
                   'numero', e.numero + g))).*
           from socle.ecritures e, generate_series(1, $2::int) g where e.piece_id = $1::uuid`,
        [inscrite, ECRITURES],
      );
    } finally {
      await c.query("set session_replication_role = origin");
      c.release();
    }
    await s.admin.query("analyze capture.pieces");
    await s.admin.query("analyze socle.ecritures");
  };

  it("s'ouvre avec le même travail, que le dossier porte une écriture ou des milliers", async () => {
    await pages("office", "propositionDePiece", ouverte);
    const petit = await pages("office", "propositionDePiece", ouverte);
    await grossir();
    const gros = await pages("office", "propositionDePiece", ouverte);
    assert.ok(
      gros - petit < PAGES_EN_PLUS,
      `${petit} pages dans un petit dossier, ${gros} avec ${ECRITURES} écritures de plus`,
    );
  });
});
