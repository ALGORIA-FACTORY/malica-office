/**
 * Une sauvegarde se restaure en une base qui SERT, le contrôle ne ment pas,
 * et une sauvegarde qui manque se fait entendre.
 *
 * ================================================================= POURQUOI
 *
 * 9 décembre 2026, audit de lancement (MAL-02, P0) : `restaurer.sh repeter`
 * annonçait « 336 tables, restaurée » sur une base où l'API ne pouvait plus
 * rien lire (pg_restore --no-privileges : 409 droits perdus) et où les portes
 * `security definer` du rôle portier appartenaient au superutilisateur
 * (--no-owner). Rien ne lançait ces scripts : le défaut a vécu sans bruit.
 * Le même audit (INF-03) : aucune alerte, ni sur une sauvegarde manquée, ni
 * sur un disque qui se remplit.
 *
 * Cette épreuve lance l'IMAGE de sauvegarde, construite depuis ce dossier,
 * contre la base de la CI (peuplée par le jeu de données), avec un dépôt
 * restic local à la place de la Storage Box :
 *
 *   1. sauvegarder.sh écrit un dump et sa signature ;
 *   2. restaurer.sh repeter charge le dump, le dit VÉRIFIÉ, et le rôle de
 *      l'API lit, dans la base restaurée, tout ce qu'il lit dans la vivante ;
 *   3. une signature qui ne correspond plus fait échouer repeter (le contrôle
 *      compare vraiment) ;
 *   4. remplacer refuse sans REMPLACER=oui, puis échange une base cible ;
 *   5. une sauvegarde réussie appelle son signal ; un disque au-delà du seuil,
 *      ou un seuil illisible, le taisent — la sauvegarde étant faite ;
 *   6. le dump d'avant une migration se garde par état du schéma, se restaure
 *      par son nom sans le dépôt hors site, et son échec arrête tout.
 *
 * Elle exige Docker et les URL de la base (DATABASE_URL, DATABASE_URL_ADMIN) :
 * elle tourne dans le job « epreuves » de la CI, pas dans `npm test`. Sans
 * elles, elle échoue — une épreuve de restauration sautée en silence est
 * exactement ce qui a laissé passer MAL-02.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, appendFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";

import pg from "pg";

const DOSSIER = fileURLToPath(new URL(".", import.meta.url));
const IMAGE = "malica-sauvegarde:epreuve";
// Le dépôt restic de l'épreuve vit le temps de l'épreuve : sa clé aussi.
const CLE_RESTIC = randomBytes(24).toString("hex");

const exiger = (nom) => {
  const valeur = process.env[nom];
  assert.ok(valeur, `${nom} absente : l'épreuve de restauration ne se saute pas`);
  return new URL(valeur);
};
const admin = exiger("DATABASE_URL_ADMIN");
const api = exiger("DATABASE_URL");
const BASE = admin.pathname.slice(1);
const RESTAUREE = `${BASE}_restauree`;
const CIBLE = `${BASE}_cible_de_l_epreuve`;

// Les volumes du conteneur, chacun dans un dossier jetable.
const volumes = () => ({
  sauvegardes: mkdtempSync(join(tmpdir(), "sauvegardes-")),
  pieces: mkdtempSync(join(tmpdir(), "pieces-")),
  restauration: mkdtempSync(join(tmpdir(), "restauration-")),
  depot: mkdtempSync(join(tmpdir(), "depot-restic-")),
});
const dossiers = volumes();

const lancer = (commande, args = [], env = {}, montes = dossiers) => {
  const variables = {
    PGHOST: admin.hostname,
    PGPORT: admin.port || "5432",
    PGUSER: decodeURIComponent(admin.username),
    PGPASSWORD: decodeURIComponent(admin.password),
    PGDATABASE: BASE,
    RESTIC_REPOSITORY: "/depot",
    RESTIC_PASSWORD: CLE_RESTIC,
    RESTIC_CACHE_DIR: "/restauration/.cache",
    ...env,
  };
  // Asynchrone, et pas spawnSync : le moniteur du signal est un serveur de CE
  // processus, et une boucle d'événements bloquée ne lui répondrait jamais.
  const docker = spawn("docker", [
    "run",
    "--rm",
    "--network=host",
    `--user=${process.getuid()}:${process.getgid()}`,
    ...Object.entries(variables).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
    ...Object.entries(montes).flatMap(([nom, chemin]) => ["-v", `${chemin}:/${nom}`]),
    IMAGE,
    commande,
    ...args,
  ]);
  let sortie = "";
  docker.stdout.on("data", (morceau) => (sortie += morceau));
  docker.stderr.on("data", (morceau) => (sortie += morceau));
  return new Promise((fini) => docker.on("close", (code) => fini({ code, sortie })));
};

const avec = async (url, base, travail) => {
  const u = new URL(url);
  u.pathname = `/${base}`;
  const client = new pg.Client({ connectionString: u.toString() });
  await client.connect();
  try {
    return await travail(client);
  } finally {
    await client.end();
  }
};

// Tout ce que le rôle de l'API peut lire dans une base, tel que le catalogue
// le dit (droit sur le schéma ET sur la relation).
const lisiblesParLApi = (base) =>
  avec(api, base, async (c) =>
    (
      await c.query(`
        select format('%I.%I', n.nspname, c.relname) as nom
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p', 'v', 'm')
          and n.nspname not in ('pg_catalog', 'information_schema')
          and has_schema_privilege(n.oid, 'USAGE')
          and has_table_privilege(c.oid, 'SELECT')
        order by 1`)
    ).rows.map((l) => l.nom),
  );

const portesDuPortier = (base) =>
  avec(admin, base, async (c) =>
    Number(
      (
        await c.query(
          "select count(*) from pg_proc where prosecdef and proowner = (select oid from pg_roles where rolname = 'portier')",
        )
      ).rows[0].count,
    ),
  );

const supprimer = (base) =>
  avec(admin, "postgres", (c) => c.query(`drop database if exists ${base} with (force)`));

before(() => {
  const construction = spawnSync("docker", ["build", "-q", "-t", IMAGE, DOSSIER], {
    encoding: "utf8",
  });
  assert.equal(construction.status, 0, construction.stderr);
});

describe("la sauvegarde se restaure en une base qui sert", () => {
  before(async () => {
    const s = await lancer("sauvegarder.sh");
    assert.equal(s.code, 0, s.sortie);
  });

  after(async () => {
    for (const base of [RESTAUREE, CIBLE, `${CIBLE}_restauree`]) await supprimer(base);
    const restes = await avec(admin, "postgres", async (c) =>
      (
        await c.query("select datname from pg_database where datname like $1", [`${CIBLE}_avant_%`])
      ).rows.map((l) => l.datname),
    );
    for (const base of restes) await supprimer(base);
  });

  it("le dump part avec sa signature", () => {
    const fichiers = readdirSync(dossiers.sauvegardes).sort();
    assert.equal(fichiers.filter((f) => f.endsWith(".dump")).length, 1, fichiers.join(", "));
    assert.equal(fichiers.filter((f) => f.endsWith(".signature")).length, 1, fichiers.join(", "));
  });

  it("repeter dit VÉRIFIÉE, et le rôle de l'API lit tout ce qu'il lit dans la base vivante", async () => {
    const r = await lancer("restaurer.sh", ["repeter"]);
    assert.equal(r.code, 0, r.sortie);
    assert.match(r.sortie, /VÉRIFIÉE : \d+ objets identiques à la signature de malica-/);

    const vivante = await lisiblesParLApi(BASE);
    assert.ok(vivante.length > 0, "le rôle de l'API ne lit rien dans la base vivante");
    assert.deepEqual(await lisiblesParLApi(RESTAUREE), vivante);

    // Le catalogue ne suffit pas : chaque lecture est jouée, sous le rôle de l'API.
    const refusees = await avec(api, RESTAUREE, async (c) => {
      const refus = [];
      for (const nom of vivante) {
        try {
          await c.query(`select from ${nom} limit 0`);
        } catch (e) {
          refus.push(`${nom} : ${e.message}`);
        }
      }
      return refus;
    });
    assert.deepEqual(refusees, []);

    // Les portes restent au portier : au superutilisateur, elles ignoreraient la RLS.
    const portes = await portesDuPortier(BASE);
    assert.ok(portes > 0, "aucune porte du portier dans la base vivante");
    assert.equal(await portesDuPortier(RESTAUREE), portes);
  });

  it("une base qui ne correspond pas à sa signature est refusée", async () => {
    const [signature] = readdirSync(dossiers.sauvegardes).filter((f) => f.endsWith(".signature"));
    appendFileSync(
      join(dossiers.sauvegardes, signature),
      "relation\tapp.droit_perdu_a_la_restauration\tgenre=r\n",
    );
    const instantane = await lancer("restic", [
      "backup",
      "--quiet",
      "--tag",
      "base",
      "/sauvegardes",
    ]);
    assert.equal(instantane.code, 0, instantane.sortie);

    const r = await lancer("restaurer.sh", ["repeter"]);
    assert.notEqual(r.code, 0, r.sortie);
    assert.match(r.sortie, /NON CONFORME/);
    assert.match(r.sortie, /app\.droit_perdu_a_la_restauration/);
    assert.doesNotMatch(r.sortie, /VÉRIFIÉE/);
  });

  it("remplacer exige REMPLACER=oui, puis échange la base cible", async () => {
    await supprimer(CIBLE);
    await avec(admin, "postgres", (c) => c.query(`create database ${CIBLE} template template0`));
    // L'instantané d'avant celui dont la signature a été altérée : le premier.
    const premier = await lancer("restic", ["snapshots", "--tag", "base", "--json"]);
    assert.equal(premier.code, 0, premier.sortie);
    const [{ short_id: instantane }] = JSON.parse(premier.sortie);

    const refus = await lancer("restaurer.sh", ["remplacer", instantane], { PGDATABASE: CIBLE });
    assert.equal(refus.code, 2, refus.sortie);

    const r = await lancer("restaurer.sh", ["remplacer", instantane], {
      PGDATABASE: CIBLE,
      REMPLACER: "oui",
    });
    assert.equal(r.code, 0, r.sortie);
    assert.match(r.sortie, /VÉRIFIÉE/);
    assert.match(r.sortie, new RegExp(`l'ancienne est ${CIBLE}_avant_`));
    assert.deepEqual(await lisiblesParLApi(CIBLE), await lisiblesParLApi(BASE));
  });
});

describe("la base d'avant une migration se garde et revient", () => {
  const montes = volumes();
  const gardes = () =>
    readdirSync(montes.sauvegardes)
      .filter((f) => f.endsWith(".dump"))
      .sort();
  const NEUVE = `${BASE}_neuve_de_l_epreuve`;

  after(async () => {
    for (const base of [RESTAUREE, NEUVE]) await supprimer(base);
  });

  it("un dump par état du schéma : relancer la même version remplace le sien", async () => {
    const premier = await lancer("sauvegarder.sh", ["avant-migration"], {}, montes);
    assert.equal(premier.code, 0, premier.sortie);
    const [avant] = gardes();
    assert.match(avant, /^avant-migration-\d{8}-\d{6}-\d+\.dump$/);

    // Trois états plus anciens : seuls les deux plus récents restent à côté de celui du jour.
    for (const etat of [1, 2, 3])
      writeFileSync(
        join(montes.sauvegardes, `avant-migration-2026010${etat}-000000-${etat}.dump`),
        "",
      );
    const second = await lancer("sauvegarder.sh", ["avant-migration"], {}, montes);
    assert.equal(second.code, 0, second.sortie);
    const restants = gardes();
    assert.deepEqual(restants.slice(0, 2), [
      "avant-migration-20260102-000000-2.dump",
      "avant-migration-20260103-000000-3.dump",
    ]);
    assert.equal(restants.length, 3, restants.join(", "));
    assert.ok(!restants.includes(avant), "le dump du même état devait être remplacé");
  });

  it("il se restaure par son nom, sans dépôt hors site, et sert", async () => {
    const dump = gardes().at(-1);
    const r = await lancer(
      "restaurer.sh",
      ["repeter", dump],
      { RESTIC_REPOSITORY: "/absent" },
      montes,
    );
    assert.equal(r.code, 0, r.sortie);
    assert.match(r.sortie, /VÉRIFIÉE : \d+ objets identiques à la signature de avant-migration-/);
    assert.deepEqual(await lisiblesParLApi(RESTAUREE), await lisiblesParLApi(BASE));

    const absent = await lancer(
      "restaurer.sh",
      ["repeter", "avant-migration-20200101-000000-1.dump"],
      {},
      montes,
    );
    assert.notEqual(absent.code, 0, absent.sortie);
  });

  it("une base neuve n'a rien à garder ; une base qu'on ne sait pas lire arrête tout", async () => {
    const avant = gardes();
    await supprimer(NEUVE);
    await avec(admin, "postgres", (c) => c.query(`create database ${NEUVE} template template0`));
    const neuve = await lancer(
      "sauvegarder.sh",
      ["avant-migration"],
      { PGDATABASE: NEUVE },
      montes,
    );
    assert.equal(neuve.code, 0, neuve.sortie);
    assert.match(neuve.sortie, /base neuve : rien à garder/);

    const absente = await lancer(
      "sauvegarder.sh",
      ["avant-migration"],
      { PGDATABASE: `${NEUVE}_absente` },
      montes,
    );
    assert.notEqual(absente.code, 0, absente.sortie);
    assert.deepEqual(gardes(), avant);
  });
});

describe("la sauvegarde prévient par son signal et par la base", () => {
  // Le moniteur « push » : il compte les appels qu'il reçoit.
  let appels = 0;
  let url = "";
  const moniteur = createServer((_requete, reponse) => {
    appels += 1;
    reponse.end("ok");
  });
  const montes = volumes();
  const dumps = () => readdirSync(montes.sauvegardes).filter((f) => f.endsWith(".dump")).length;
  // Ce que /sante/sauvegarde lit : les réussites inscrites dans la base.
  const inscrites = () =>
    avec(admin, BASE, async (c) =>
      Number((await c.query("select count(*) from observabilite.sauvegardes")).rows[0].count),
    );

  before(async () => {
    await new Promise((pret) => moniteur.listen(0, "127.0.0.1", pret));
    url = `http://127.0.0.1:${moniteur.address().port}/signal`;
  });
  after(() => new Promise((fin) => moniteur.close(fin)));

  it("une sauvegarde réussie appelle le signal et s'inscrit dans la base", async () => {
    const avant = await inscrites();
    const r = await lancer("sauvegarder.sh", [], { SAUVEGARDE_SIGNAL_URL: url }, montes);
    assert.equal(r.code, 0, r.sortie);
    assert.equal(appels, 1, r.sortie);
    assert.equal(await inscrites(), avant + 1, r.sortie);
  });

  it("un disque au-delà du seuil tait le signal, la sauvegarde étant faite", async () => {
    const avant = dumps();
    const inscritesAvant = await inscrites();
    const r = await lancer(
      "sauvegarder.sh",
      [],
      { SAUVEGARDE_SIGNAL_URL: url, SAUVEGARDE_DISQUE_MAX: "1" },
      montes,
    );
    assert.notEqual(r.code, 0, r.sortie);
    assert.match(r.sortie, /occupé à \d+ % \(seuil 1 %\) : le signal ne part pas/);
    assert.equal(appels, 1, r.sortie);
    assert.equal(dumps(), Math.min(avant + 1, 2), "la sauvegarde n'a pas été faite");
    assert.equal(
      await inscrites(),
      inscritesAvant,
      "un disque plein ne s'inscrit pas comme réussi",
    );
  });

  it("un seuil illisible tait le signal", async () => {
    const r = await lancer(
      "sauvegarder.sh",
      [],
      { SAUVEGARDE_SIGNAL_URL: url, SAUVEGARDE_DISQUE_MAX: "quatre-vingt" },
      montes,
    );
    assert.notEqual(r.code, 0, r.sortie);
    assert.match(r.sortie, /SAUVEGARDE_DISQUE_MAX illisible/);
    assert.equal(appels, 1, r.sortie);
  });
});
