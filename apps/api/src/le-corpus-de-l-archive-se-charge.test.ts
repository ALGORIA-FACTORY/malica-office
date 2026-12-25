/**
 * Un serveur neuf a un corpus légal vide : l'archive du dépôt le remplit, et chaque article chargé
 * dit d'où il vient.
 *
 * Sans `legal.completer_le_corpus()`, les 4 902 versions de l'archive arrivaient sans adresse et sans
 * nature : le conseil aurait cité un texte sans pouvoir dire qui il oblige. Et un second chargement
 * aurait effacé, en silence, des empreintes payées.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

const CHARGEUR = new URL("../../../db/corpus/charger-depuis-l-archive.mjs", import.meta.url).href;

describe("le corpus de l'archive", () => {
  const admin = new pg.Client({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  let charger: (c: pg.Client, o?: { remplacer?: boolean }) => Promise<Record<string, number>>;
  let compte: Record<string, number>;

  before(async () => {
    ({ chargerLArchive: charger } = await import(CHARGEUR));
    await admin.connect();
    // Rien ne reste : d'autres épreuves sèment leur propre corpus dans la même base.
    await admin.query("begin");
    await admin.query(
      `insert into legal.ingestion_queue (priorite, type_document, corpus, titre, langue)
       values (9, 'DECRET', 'ESSAI', 'Un texte ajouté depuis l''archive', 'fr')`,
    );
    compte = await charger(admin, { remplacer: true });
  });
  after(async () => {
    await admin.query("rollback").catch(() => undefined);
    await admin.end();
  });
  const un = async (sql: string) => (await admin.query<{ n: number }>(sql)).rows[0]!.n;

  it("arrive entier, empreintes de source comprises", async () => {
    assert.equal(
      await un("select count(*)::int as n from legal.articles"),
      compte["legal.articles"],
    );
    assert.equal(
      await un(
        "select count(*)::int as n from legal.article_versions where length(btrim(source_sha256)) = 64",
      ),
      compte["legal.article_versions"],
    );
  });

  it("chaque version dit son adresse, chaque article sa nature, sauf un recueil de textes mêlés", async () => {
    assert.equal(
      await un("select count(*)::int as n from legal.article_versions where source_url is null"),
      0,
    );
    const { rows } = await admin.query(
      "select distinct corpus from legal.articles where source_code is null",
    );
    assert.deepEqual(rows, [{ corpus: "RECUEIL" }]);
  });

  it("la recherche peut se mesurer : les sondages existent", () => {
    assert.ok(compte["sondages"]! > 0);
  });

  it("la file garde ce que les migrations y ont ajouté, et ne dit pas lue une note sans texte", async () => {
    assert.equal(
      await un("select count(*)::int as n from legal.ingestion_queue where corpus = 'ESSAI'"),
      1,
    );
    assert.equal(
      await un(
        `select count(*)::int as n from legal.ingestion_queue
          where type_document = 'NOTE_COMMUNE' and statut = 'ingere'`,
      ),
      0,
    );
  });

  it("les dates d'effet arrêtées s'appliquent à un texte chargé après elles", async () => {
    await admin.query("savepoint s");
    await admin.query(
      `with a as (insert into legal.articles (jurisdiction, corpus, numero)
                  values ('TN', 'CONV-FRANCE', '9999') returning id)
       insert into legal.article_versions
         (article_id, version_num, texte_fr, langue_faisant_foi, source_sha256, valid_from,
          extraction_confiance)
       select id, 1, 'texte d''essai', 'fr', repeat('0', 64), '1900-01-01', 'verbatim' from a`,
    );
    await admin.query("select * from legal.completer_le_corpus()");
    const { rows } = await admin.query(
      `select a.statut, a.source_code, v.valid_from = r.en_vigueur_le as datee
         from legal.articles a join legal.article_versions v on v.article_id = a.id
         join legal.corpus_vigueur r on r.corpus = a.corpus where a.numero = '9999'`,
    );
    assert.deepEqual(rows, [{ statut: "en_vigueur", source_code: "CONVENTION", datee: true }]);
    await admin.query("rollback to savepoint s");
  });

  it("un second chargement est refusé : il effacerait des empreintes payées", async () => {
    await admin.query("savepoint s");
    await assert.rejects(charger(admin), /porte déjà 3110 articles/);
    await admin.query("rollback to savepoint s");
  });
});
