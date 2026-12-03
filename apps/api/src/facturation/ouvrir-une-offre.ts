/**
 * Les épreuves ouvrent une offre comme le paiement l'ouvre : par l'acte interne
 * `public.forfait_changer`, que plus aucun client n'exécute (20261231390000).
 *
 * Un client change d'offre par `public.forfait_demander` : une montée s'ouvre au paiement, une
 * descente attend la fin de la période payée. Une épreuve qui a besoin d'une offre ouverte pour
 * ce qu'elle juge (les sièges de Team, le prix de Premium, le complément d'une montée datée) la
 * pose ici, sous l'identité du titulaire, avec les droits du moteur — ceux que le paiement
 * exerce quand il ouvre la montée. Rien de cela n'est une porte de l'application.
 *
 * Deux gestes, selon que l'épreuve tourne dans une transaction qu'elle annule (`aBlanc`) ou sur
 * la base que d'autres lisent (`sousIdentite`, `admin`).
 */
import pg from "pg";

/**
 * Dans la transaction de l'épreuve : ouvre `offre` pour le titulaire `qui`, à la date `le` (le
 * jour de la plateforme sans elle), puis rend le rôle et l'identité qu'elle avait. La connexion
 * est celle de l'administrateur (`aBlanc`) ; un refus de l'offre remonte tel que la base le dit.
 */
export async function ouvrirLOffre(
  db: pg.PoolClient,
  qui: string,
  tenant: string | null,
  offre: string,
  le?: string,
): Promise<void> {
  const { rows } = await db.query<{ role: string; sub: string }>(
    `select current_user::text as role,
            coalesce(current_setting('request.jwt.claim.sub', true), '') as sub`,
  );
  const avant = rows[0]!;
  // Un refus de l'offre (l'année, la comptabilité, les places) laisse la transaction de l'épreuve
  // intacte, rôle et identité compris : elle peut le juger puis continuer.
  await db.query("savepoint ouvrir_l_offre");
  try {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [qui]);
    if (le) {
      await db.query("select public.forfait_changer($1, $2, $3::date)", [offre, tenant, le]);
    } else {
      await db.query("select public.forfait_changer($1, $2)", [offre, tenant]);
    }
  } catch (erreur) {
    await db.query("rollback to savepoint ouvrir_l_offre");
    throw erreur;
  }
  await db.query("release savepoint ouvrir_l_offre");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [avant.sub]);
  const session = await db.query<{ role: string }>("select session_user::text as role");
  if (avant.role !== session.rows[0]!.role) {
    await db.query(`set local role ${pg.escapeIdentifier(avant.role)}`);
  }
}

/**
 * Sur la base elle-même : ouvre `offre` pour le titulaire `qui`, dans sa propre transaction,
 * validée. Pour les épreuves qui passent par `sousIdentite` (connexion de l'API, qui n'exécute
 * pas l'acte) et lisent ensuite ce que d'autres connexions ont posé.
 */
export async function ouvrirLOffreEnBase(
  qui: string,
  tenant: string | null,
  offre: string,
): Promise<void> {
  const client = new pg.Client({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  await client.connect();
  try {
    await client.query("begin");
    // Une attente de verrou est une erreur, jamais un blocage : l'appelant tient sa transaction.
    await client.query("set local lock_timeout = '10s'");
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [qui]);
    await client.query("select public.forfait_changer($1, $2)", [offre, tenant]);
    await client.query("commit");
  } catch (erreur) {
    await client.query("rollback").catch(() => undefined);
    throw erreur;
  } finally {
    await client.end();
  }
}
