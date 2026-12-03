/**
 * Désigner l'émetteur d'une base d'essai neuve — le geste qu'un opérateur a fait
 * une fois pour toutes sur le pilote, et qu'aucune base jetable (le poste, la CI)
 * n'a encore vu.
 *
 *   node outils/emetteur-d-essai.mjs <organisation_id> <email de l'opérateur>
 *
 * Le jour de la plateforme se lit au fuseau de l'émetteur en vigueur : sans
 * émetteur, la base refuse de dater une note d'honoraires
 * (`refus.referentiel.manquant`), et la tour ne peut pas désigner le premier,
 * puisque la désignation lit elle-même ce jour. Le script n'agit que si aucun
 * émetteur n'existe, et ne se lance que depuis les épreuves, contre une instance
 * locale (`estUneInstanceLocale`) — jamais contre un hôte joignable d'Internet.
 */
import pg from "pg";

import { urlDAdministration } from "./base-d-administration.mjs";

const [organisation, email] = process.argv.slice(2).map((a) => a?.trim());
if (!organisation || !email) {
  console.error("usage : node outils/emetteur-d-essai.mjs <organisation_id> <email>");
  process.exit(1);
}
const url = urlDAdministration();
if (!url) {
  console.error("aucune base : DATABASE_URL_ADMIN, ou apps/api/.env");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const { rows } = await client.query("select id from auth.users where email = lower($1)", [email]);
  if (!rows[0]) throw new Error(`opérateur introuvable : ${email}`);
  const r = await client.query(
    `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
     select $1::uuid, date_trunc('year', now())::date, $2::uuid
      where not exists (select 1 from facturation.emetteurs)`,
    [organisation, rows[0].id],
  );
  console.log(
    r.rowCount ? "  émetteur d'essai désigné" : "  un émetteur existe déjà : rien n'est changé",
  );
} finally {
  await client.end();
}
