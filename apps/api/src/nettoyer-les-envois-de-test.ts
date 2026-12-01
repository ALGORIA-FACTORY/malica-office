/**
 * Les envois d'une société d'essai ne lui survivent pas (chargé par la garde de la base de test).
 *
 * Les épreuves créent des sociétés, y déposent des pièces, des mandats, des demandes : chaque geste écrit un
 * envoi de la cloche (`notif.envois`, append-only). Les épreuves archivent leur société à la fin, mais les envois
 * restaient : ~10 450 lignes après une suite complète, de quoi fausser toute mesure qui lit la cloche d'une base
 * « qui a servi ». À la sortie du processus d'essai, les envois (et ce qui s'y rattache : remises, suites,
 * réservations) des sociétés ARCHIVÉES sont retirés. Une société encore active n'est jamais touchée.
 *
 * Sans `DATABASE_URL_ADMIN` (le rôle qui peut passer outre l'append-only), ou sans base joignable, rien n'est fait.
 */
import pg from "pg";

const SUPPRIMER = [
  "delete from notif.remises where envoi_id in (select id from a_retirer)",
  "delete from notif.suites where envoi_id in (select id from a_retirer)",
  "delete from notif.reservations where envoi_id in (select id from a_retirer)",
  "delete from notif.envois where id in (select id from a_retirer)",
];

export async function nettoyerLesEnvoisDesSocietesArchivees(url: string): Promise<number> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("begin");
    await client.query("set local session_replication_role = replica");
    await client.query(
      `create temp table a_retirer on commit drop as
         select e.id from notif.envois e
           join identity.organizations o on o.id = e.tenant_id
          where o.archived_at is not null`,
    );
    let envois = 0;
    for (const sql of SUPPRIMER) {
      const { rowCount } = await client.query(sql);
      envois = rowCount ?? 0;
    }
    await client.query("commit");
    return envois;
  } catch {
    await client.query("rollback").catch(() => undefined);
    return 0;
  } finally {
    await client.end().catch(() => undefined);
  }
}

const url = process.env["DATABASE_URL_ADMIN"];
if (url && process.env["NETTOYER_LES_ENVOIS_DE_TEST"] !== "0") {
  let fait = false;
  process.on("beforeExit", () => {
    if (fait) return;
    fait = true;
    void nettoyerLesEnvoisDesSocietesArchivees(url);
  });
}
