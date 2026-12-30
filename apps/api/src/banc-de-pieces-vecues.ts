/**
 * Le banc des lectures de liste : beaucoup de pièces qui ont vécu, et le TRAVAIL d'un appel.
 *
 * Partagé par les épreuves de budget (`la-bibliotheque-de-cent-societes-s-ouvre-vite`,
 * `la-file-de-la-comptabilite-tient-la-charge`) : le travail se compte en requêtes et en pages lues,
 * jamais en millisecondes, qui suivent la charge de la machine.
 */
import type { Personne, SocieteDEssai } from "./circuit-d-essai.ts";
import { sousIdentite, type Requete } from "./db.ts";
import { executerRpc } from "./rpc.ts";

/** Le travail d'un appel, tel que la base et le fil de requêtes le comptent — pas son temps. */
interface Travail {
  /** Les requêtes envoyées à la base pendant l'appel. */
  requetes: number;
  /** Les pages de tables et d'index que la transaction a demandées (en cache ou non). */
  pages: number;
}

/** Les pages demandées par la transaction en cours, hors catalogues (le compteur lui-même). */
const PAGES_DEMANDEES = `
  select coalesce(sum(pg_stat_get_xact_blocks_fetched(c.oid)), 0)::text as n
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')`;

/**
 * Un appel RPC sous l'identité de `qui`, avec le travail qu'il a coûté : le nombre de requêtes
 * envoyées et de pages demandées. Même porte que `s.fait`, même identité, même RLS.
 */
export async function mesure(s: SocieteDEssai, qui: Personne, methode: string, ...args: unknown[]) {
  const [depot, nom] = methode.split(".") as [string, string];
  return sousIdentite(s.gens[qui].id, async (db: Requete) => {
    const lire = async () => Number((await db.query<{ n: string }>(PAGES_DEMANDEES)).rows[0]!.n);
    let requetes = 0;
    const compte = new Proxy(db, {
      get(cible, cle) {
        if (cle !== "query") return Reflect.get(cible, cle) as unknown;
        return (...a: Parameters<Requete["query"]>) => {
          requetes += 1;
          return (cible.query as (...x: unknown[]) => unknown)(...a);
        };
      },
    });
    const avant = await lire();
    const rendu = await executerRpc(compte, { depot, methode: nom, args });
    const travail: Travail = { requetes, pages: (await lire()) - avant };
    return { rendu, travail };
  });
}

/**
 * Les identifiants recopiés portent la marque de l'exécution : sans elle, un second passage sur la
 * même base (le poste, une base de test qui dure) butait sur les identifiants du premier.
 *
 * Recopie `vecue` et ses lignes (lecture, vues, circuit, précisions, écriture,
 * prise en charge) sur `nombre` pièces. Déclencheurs coupés pour cette
 * seule connexion : ce banc pose des faits déjà passés par la vraie porte.
 */
export async function recopierLaPieceVecue(
  s: SocieteDEssai,
  vecue: string,
  societes: string[],
  marque: string,
  nombre: number,
) {
  const c = await s.admin.connect();
  const cible = `($2::uuid[])[1 + (g % array_length($2::uuid[], 1))]`;
  const piece = `md5($4::text || 'banc-histoire-' || g)::uuid`;
  const ecriture = `md5($4::text || 'banc-ecriture-' || g)::uuid`;
  const recopier = async (table: string, ou: string, champs: string) => {
    const avecId = await c.query(
      `select 1 from information_schema.columns
        where table_schema || '.' || table_name = $1 and column_name = 'id'`,
      [table],
    );
    const id = avecId.rowCount ? `'id', md5($4::text || x.id || g)::uuid,` : "";
    await c.query(
      `insert into ${table}
       select (jsonb_populate_record(null::${table},
                 to_jsonb(x) || jsonb_build_object(${id} ${champs}))).*
         from ${table} x, generate_series(1, $3::int) g
        where ${ou}`,
      [vecue, societes, nombre, marque],
    );
  };
  try {
    await c.query("set session_replication_role = replica");
    await c.query(
      `insert into capture.pieces
       select (jsonb_populate_record(null::capture.pieces,
                 to_jsonb(p) || jsonb_build_object(
                   'id', ${piece}, 'tenant_id', ${cible},
                   'idempotency_key', $4::text || '-histoire-' || g,
                   'storage_path', $4::text || '-histoire/' || g, 'sha256', null,
                   'created_at', now() - make_interval(hours => g)))).*
         from capture.pieces p, generate_series(1, $3::int) g
        where p.id = $1`,
      [vecue, societes, nombre, marque],
    );
    const parPiece = `'piece_id', ${piece}, 'tenant_id', ${cible}`;
    for (const t of [
      "capture.extractions",
      "capture.circuit",
      "capture.precisions",
      "capture.piece_articles",
      "capture.familles_choisies",
    ]) {
      await recopier(t, "x.piece_id = $1", parPiece);
    }
    // Le jugement suit SA lecture : le même identifiant recopié des deux côtés.
    await recopier(
      "capture.analyses",
      "x.piece_id = $1",
      `${parPiece}, 'extraction_id', md5($4::text || x.extraction_id || g)::uuid`,
    );
    await recopier(
      "capture.vues",
      "x.piece_id = $1",
      `${parPiece}, 'cabinet_org_id',
       case when x.cabinet_org_id = x.tenant_id then ${cible} else x.cabinet_org_id end`,
    );
    await c.query(
      `insert into socle.ecritures
       select (jsonb_populate_record(null::socle.ecritures,
                 to_jsonb(x) || jsonb_build_object(
                   'id', ${ecriture}, 'piece_id', ${piece}, 'tenant_id', ${cible},
                   'numero', x.numero + g))).*
         from socle.ecritures x, generate_series(1, $3::int) g
        where x.piece_id = $1`,
      [vecue, societes, nombre, marque],
    );
    await c.query(
      `insert into socle.prises_en_charge
       select (jsonb_populate_record(null::socle.prises_en_charge,
                 to_jsonb(x) || jsonb_build_object(
                   'ecriture_id', ${ecriture}, 'client_tenant_id', ${cible}))).*
         from socle.prises_en_charge x
         join socle.ecritures e on e.id = x.ecriture_id,
              generate_series(1, $3::int) g
        where e.piece_id = $1`,
      [vecue, societes, nombre, marque],
    );
  } finally {
    await c.query("set session_replication_role = origin").catch(() => undefined);
    c.release();
  }
}
