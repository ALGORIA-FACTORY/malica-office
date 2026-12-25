/**
 * Charge le corpus juridique de l'archive dans une base déjà migrée.
 *
 *   - on ne charge QUE les tables du corpus (le reste du dump ferait doublon
 *     avec les migrations, qui font foi), les parents d'abord ;
 *   - une base qui porte déjà des articles est REFUSÉE : les remplacer
 *     effacerait leurs fragments et leurs empreintes, qui ont été payés.
 *     `--remplacer` le permet, à la main, et le dit ;
 *   - la file d'ingestion se complète : une ligne que les migrations ont
 *     ajoutée depuis l'archive reste ;
 *   - `legal.completer_le_corpus()` pose ensuite ce que les migrations posent
 *     sur un corpus présent (nature, adresse, statut, date d'effet, sondages) ;
 *   - tout tient dans une transaction : un échec ne laisse rien à moitié.
 *
 * Les fragments et leurs empreintes ne sont pas dans l'archive : ils se
 * produisent ensuite avec `db/corpus/vectoriser.mjs` (appel payant).
 *
 *   node db/corpus/charger-depuis-l-archive.mjs [adresse] [--remplacer]
 *
 * L'adresse passe en argument ou par DATABASE_URL_ADMIN ; elle n'est jamais
 * affichée. Sur un serveur : `infra/deployer.sh --corpus charger`.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const DEPOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ARCHIVE = join(DEPOT, "docs", "Base de connaissance", "referentielmalica20260831.tar.gz");
const TABLES = ["legal.ingestion_queue", "legal.articles", "legal.article_versions"];
/** Une ligne de la file se reconnaît au document, pas à son identifiant (ux_ingestion_queue_document). */
const CONFLIT = {
  "legal.ingestion_queue": `on conflict (coalesce(url_fiche, url_fichier, titre)) do update
     set statut = excluded.statut, sha256_source = excluded.sha256_source,
         ingere_le = excluded.ingere_le, echec_motif = excluded.echec_motif
   where ingestion_queue.statut = 'a_faire'`,
};
const LIGNES_PAR_LOT = 500;

const ECHAPPEMENTS = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };
/** Le format texte de COPY : une tabulation entre colonnes, « \N » pour nul. */
const champ = (v) => (v === "\\N" ? null : v.replace(/\\(.)/gs, (_, c) => ECHAPPEMENTS[c] ?? c));

function lireLesBlocs() {
  const temp = mkdtempSync(join(tmpdir(), "malica-corpus-"));
  try {
    execFileSync("tar", ["-xzf", ARCHIVE, "-C", temp, "paquet/dump_referentiel.sql"]);
    const blocs = new Map();
    let courant = null;
    for (const l of readFileSync(join(temp, "paquet", "dump_referentiel.sql"), "utf8").split(
      "\n",
    )) {
      if (courant) {
        if (l === "\\.") courant = null;
        else courant.lignes.push(l.split("\t").map(champ));
        continue;
      }
      const m = /^COPY (\S+) \(([^)]+)\) FROM stdin;/.exec(l);
      if (!m || !TABLES.includes(m[1])) continue;
      courant = { colonnes: m[2].split(", "), lignes: [] };
      blocs.set(m[1], courant);
    }
    return blocs;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function ecrire(client, table, { colonnes, lignes }) {
  const { rows } = await client.query(
    `select attname, format_type(atttypid, atttypmod) as type from pg_attribute
      where attrelid = $1::regclass and attnum > 0 and not attisdropped`,
    [table],
  );
  const types = new Map(rows.map((r) => [r.attname, r.type]));
  const valeurs = colonnes.map((c, i) => {
    if (!types.has(c)) throw new Error(`${table}.${c} : colonne absente de la base`);
    return `(l ->> ${i})::${types.get(c)}`;
  });
  for (let i = 0; i < lignes.length; i += LIGNES_PAR_LOT) {
    await client.query(
      `insert into ${table} (${colonnes.join(", ")})
       select ${valeurs.join(", ")} from jsonb_array_elements($1::jsonb) l
       ${CONFLIT[table] ?? ""}`,
      [JSON.stringify(lignes.slice(i, i + LIGNES_PAR_LOT))],
    );
  }
}

/** Charge le corpus par une connexion donnée, dans la transaction de celui qui appelle. */
export async function chargerLArchive(client, { remplacer = false } = {}) {
  const blocs = lireLesBlocs();
  await client.query("lock table legal.articles in share row exclusive mode");
  const { rows } = await client.query("select count(*)::int as n from legal.articles");
  if (rows[0].n > 0) {
    if (!remplacer)
      throw new Error(
        `la base porte déjà ${rows[0].n} articles : les remplacer effacerait leurs empreintes ` +
          "(--remplacer pour le faire quand même)",
      );
    await client.query("truncate legal.articles, legal.article_versions cascade");
  }
  const compte = {};
  for (const t of TABLES) {
    const bloc = blocs.get(t);
    if (!bloc) throw new Error(`bloc COPY absent du dump pour ${t}`);
    await ecrire(client, t, bloc);
    compte[t] = bloc.lignes.length;
  }
  const complete = await client.query("select quoi, combien::int from legal.completer_le_corpus()");
  for (const r of complete.rows) compte[r.quoi] = r.combien;
  return compte;
}

async function main() {
  const args = process.argv.slice(2);
  const base = args.find((a) => !a.startsWith("--")) ?? process.env["DATABASE_URL_ADMIN"];
  if (!base) throw new Error("adresse de la base absente (argument ou DATABASE_URL_ADMIN)");
  const client = new pg.Client({ connectionString: base });
  await client.connect();
  try {
    await client.query("begin");
    const compte = await chargerLArchive(client, { remplacer: args.includes("--remplacer") });
    await client.query("commit");
    for (const [quoi, n] of Object.entries(compte)) console.log(`  ${quoi} : ${n}`);
    console.log("corpus chargé.");
  } finally {
    // Sans « commit », fermer la connexion annule tout : la base reste telle qu'elle était.
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  main().catch((erreur) => {
    console.error(
      `le chargement du corpus a échoué : ${erreur instanceof Error ? erreur.message : erreur}`,
    );
    process.exitCode = 1;
  });
