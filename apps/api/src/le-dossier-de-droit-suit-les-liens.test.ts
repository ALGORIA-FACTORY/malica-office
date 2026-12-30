/**
 * Le dossier de droit suit les liens, dit l'état de chaque texte, et n'oublie pas l'arabe.
 *
 * Un petit droit semé dans une transaction annulée : un article de code, la note qui le commente,
 * la loi qui le changera l'an prochain, un article abrogé, un article arabe au lam-alef inversé.
 * La recherche se fait SANS empreinte : c'est aussi l'épreuve de l'encodeur qui ne répond pas.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { corpus, type PassageTrouve } from "./depots/corpus.ts";
import { motsDeRecherche } from "./malica/conseil/cite.ts";
import { reperesDe } from "./malica/conseil/reperes.ts";

const ADRESSE = process.env["DATABASE_URL_ADMIN"];
const JOUR = "2026-06-15";
const LONG = "Alinéa de remplissage sur la zythomachie. ".repeat(900);

interface Semis {
  corpus: string;
  numero: string;
  du: string;
  fr?: string;
  ar?: string;
}
const TEXTES: Semis[] = [
  { corpus: "ESSAI-CODE", numero: "7", du: "2026-01-01", fr: "La zythomachie est taxée à 19 %." },
  {
    corpus: "ESSAI-LF-2027",
    numero: "3",
    du: "2027-01-01",
    fr: "Le taux de l'article 7 devient 7 %.",
  },
  {
    corpus: "ESSAI-NC-2024",
    numero: "5",
    du: "2024-01-01",
    fr: "Commentaire du brassage artisanal.",
  },
  { corpus: "ESSAI-LF-1980", numero: "62", du: "1980-01-01", fr: "La zythomachie est exonérée." },
  { corpus: "ESSAI-CODE", numero: "9", du: "2026-01-01", ar: "يخضع األداء على الزيتوماخيا" },
  {
    corpus: "ESSAI-CODE",
    numero: "12",
    du: "2026-01-01",
    fr: "La retenue à la source sur la cervoise. (Abrogé en partie)",
  },
  { corpus: "ESSAI-CODE", numero: "13 bis", du: "2026-01-01", fr: "Rien qui nomme le sujet." },
  { corpus: "ESSAI-LF-AUTOMNE", numero: "1", du: "2026-08-01", fr: "Le houblonnage est exonéré." },
  { corpus: "ESSAI-CODE", numero: "88", du: "2026-01-01", fr: `Champ fermenté. ${LONG}` },
  // Une loi ajoute un tiret à l'article 21 ; une autre le retire, avant l'édition du code.
  { corpus: "ESSAI-CODE", numero: "21", du: "2026-01-01", fr: "Les taux réduits. (tiret abrogé)" },
  { corpus: "ESSAI-LF-2018", numero: "44", du: "2018-01-01", fr: "La gruiterie est à 13 %." },
  { corpus: "ESSAI-LF-2020", numero: "2", du: "2020-01-01", fr: "Un autre tiret est modifié." },
  {
    corpus: "ESSAI-LF-2025",
    numero: "64",
    du: "2025-01-01",
    fr: "Le tiret est retiré : gruiterie.",
  },
  // Une règle nationale qui porte toute la question ; un code dont chaque article n'en porte que la moitié ; et des
  // conventions écrites sur un même modèle, qui la portent toutes.
  {
    corpus: "ESSAI-LF-2026",
    numero: "8",
    du: "2026-01-01",
    fr: "Il est dû un droit de maltage sur la touraille.",
  },
  ...["31", "32", "33", "34", "35", "36", "37", "38", "39", "40"].map((numero) => ({
    corpus: "ESSAI-CODE",
    numero,
    du: "2026-01-01",
    fr: Number(numero) % 2 ? "La touraille se déclare." : "Le maltage se déclare.",
  })),
  ...["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"].map((pays) => ({
    corpus: `ESSAI-CONV-${pays}`,
    numero: "2",
    du: "2000-01-01",
    fr: "La convention s'applique au droit de cuvage.",
  })),
  {
    corpus: "ESSAI-LF-2026",
    numero: "9",
    du: "2026-01-01",
    fr: "Le droit de cuvage est dû chaque année par les personnes qui y sont tenues.",
  },
  // Une édition du code qui porte encore ce que la loi du même jour abroge.
  { corpus: "ESSAI-CODE", numero: "50", du: "2026-01-01", fr: "Le brochage est exclu." },
  { corpus: "ESSAI-LF-2026", numero: "10", du: "2026-01-01", fr: "Est abrogée une exclusion." },
  // La loi arabe dit « impôt sur les biens des personnes » ; la question dit « impôt sur la fortune ».
  {
    corpus: "ESSAI-LF-2026",
    numero: "11",
    du: "2026-01-01",
    ar: "تستوجب في 1 جانفي ضريبة على مكاسب الأشخاص الطبيعيين",
  },
  // Un article désigné et sa note, qui ne redit pas ses mots ; des notes voisines visent d'autres articles.
  { corpus: "ESSAI-LF-2022", numero: "14", du: "2022-01-01", fr: "Le soutirage est allégé." },
  { corpus: "ESSAI-NC-2022", numero: "1", du: "2022-01-01", fr: "Commentaire de la mesure." },
  ...["1", "2", "3"].map((numero) => ({
    corpus: "ESSAI-NC-2021",
    numero,
    du: "2021-01-01",
    fr: "Commentaire du soutirage.",
  })),
  // Des articles longs, qui remplissent le dossier à eux seuls, et l'article qu'ils visent.
  ...["1", "2", "3", "4", "5", "6", "7", "8"].map((numero) => ({
    corpus: "ESSAI-NC-2023",
    numero,
    du: "2023-01-01",
    fr: `Hydromellerie. ${LONG.slice(0, 7_000)}`,
  })),
  {
    corpus: "ESSAI-CODE",
    numero: "30",
    du: "2026-01-01",
    fr: `Règle du fond. ${LONG.slice(0, 1_500)}`,
  },
];

/** Plus longue que les phrases que les repères abrègent : sa fin dit quoi lire d'autre. */
const RESERVE = `édition absente, ${"texte prolongé, ".repeat(25)}lire aussi l'édition suivante`;

describe("le dossier de droit", { skip: !ADRESSE }, () => {
  let db: pg.Client;

  before(async () => {
    db = new pg.Client({ connectionString: ADRESSE });
    await db.connect();
    await db.query("begin");
    await db.query(
      `insert into legal.corpus_noms (code, nom_fr, famille, porte_le_droit, ordre_de_lecture)
       values ('ESSAI-CODE', 'Code des boissons fermentées', 'code', true, 1)`,
    );
    await db.query(
      `insert into legal.corpus_noms (code, nom_fr, famille, porte_le_droit, ordre_de_lecture)
       values ('ESSAI-LF-2022', 'loi du houblon', 'loi', false, 2)`,
    );
    for (const c of new Set(TEXTES.map((t) => t.corpus).filter((c) => c.includes("-CONV-"))))
      await db.query(
        `insert into legal.corpus_noms (code, nom_fr, famille, porte_le_droit, ordre_de_lecture)
         values ($1, 'convention d''essai avec le pays ' || $1, 'convention', true, 1)`,
        [c],
      );
    for (const t of TEXTES)
      await db.query(
        `with a as (
           insert into legal.articles (jurisdiction, corpus, numero, statut)
           values ('TN', $1, $2, 'indetermine') returning id),
         v as (
           insert into legal.article_versions
             (article_id, version_num, valid_from, edition_min, texte_fr, texte_ar, langue_faisant_foi, extraction_confiance, source_sha256)
           select id, 1, $3::date, extract(year from $3::date)::int, $4, $5, 'ar', 'verbatim', repeat('0', 64) from a returning id)
         insert into legal.chunks (article_version_id, ordinal, langue, texte, caracteres)
         select id, 1, case when $5::text is null then 'fr' else 'ar' end,
                left(coalesce($5, $4), 1800), least(length(coalesce($5, $4)), 1800) from v
         union all
         select id, n, 'fr', substr($4, (n - 1) * 1800 + 1, 1800), length(substr($4, (n - 1) * 1800 + 1, 1800))
           from v, generate_series(2, 4) as n where $1 = 'ESSAI-NC-2023'`,
        [t.corpus, t.numero, t.du, t.fr ?? null, t.ar ?? null],
      );
    await db.query(
      `insert into legal.relations
         (jurisdiction, source_corpus, source_numero, type, cible_corpus, cible_numero, effet_le, phrase, methode)
       values
         ('TN', 'ESSAI-LF-2027', '3', 'modifie', 'ESSAI-CODE', '7', '2027-01-01', 'Le taux devient 7 %.', 'essai'),
         ('TN', 'ESSAI-NC-2024', '5', 'interprete', 'ESSAI-CODE', '7', null, 'Commentaire de l''article 7.', 'essai'),
         ('TN', 'ESSAI-LF-2026', '10', 'abroge', 'ESSAI-CODE', '50', '2026-01-01', 'Est abrogée une exclusion.', 'essai'),
         ('TN', 'ESSAI-NC-2022', '1', 'interprete', 'ESSAI-LF-2022', '14', null, 'Commentaire de l''article 14.', 'essai'),
         ('TN', 'ESSAI-NC-2021', '1', 'interprete', 'ESSAI-CODE', '9', null, 'Commentaire.', 'essai'),
         ('TN', 'ESSAI-NC-2021', '2', 'interprete', 'ESSAI-CODE', '13 bis', null, 'Commentaire.', 'essai'),
         ('TN', 'ESSAI-NC-2021', '3', 'interprete', 'ESSAI-CODE', '88', null, 'Commentaire.', 'essai'),
         ('TN', 'ESSAI-LF-2018', '44', 'complete', 'ESSAI-CODE', '21', '2018-01-01', 'Est ajouté un tiret.', 'essai'),
         ('TN', 'ESSAI-LF-2020', '2', 'modifie', 'ESSAI-CODE', '21', '2020-01-01', 'Est modifié un tiret.', 'essai'),
         ('TN', 'ESSAI-LF-2025', '64', 'abroge', 'ESSAI-CODE', '21', '2025-01-01', 'Est abrogé le tiret.', 'essai')`,
    );
    await db.query(
      `insert into legal.relations
         (jurisdiction, source_corpus, source_numero, type, cible_corpus, cible_numero, phrase, methode)
       select 'TN', 'ESSAI-NC-2023', n::text, 'interprete', 'ESSAI-CODE', '30', 'Commentaire.', 'essai'
         from generate_series(1, 8) as n`,
    );
    await db.query(
      `insert into legal.glossaire (jurisdiction, terme_fr, termes_fr, termes_ar)
       values ('TN', 'zymurgie', array['fabrication de la bière', 'art du brasseur'], '{}')`,
    );
    await db.query(
      `insert into legal.etats
         (jurisdiction, corpus, numero, etat, effet_le, preuve_corpus, preuve_numero, preuve, methode)
       values
         ('TN', 'ESSAI-CODE', '7', 'en_vigueur', null, null, null, 'édition 2026', 'essai'),
         ('TN', 'ESSAI-CODE', '12', 'en_vigueur_partiel', null, null, null, 'un alinéa', 'essai'),
         ('TN', 'ESSAI-LF-1980', '62', 'abroge', '1985-01-01', 'ESSAI-LF-1985', '84', 'est abrogé', 'essai')`,
    );
    // L'ingestion l'avait noté abrogé pour un seul alinéa.
    await db.query(
      `update legal.articles set statut = 'abroge', abroge_par = 'loi d''essai'
        where corpus = 'ESSAI-CODE' and numero = '12'`,
    );
    await db.query(
      `update legal.article_versions set open_issues = $1::jsonb
        where article_id = (select id from legal.articles where corpus = 'ESSAI-CODE' and numero = '7')`,
      [JSON.stringify([RESERVE])],
    );
    // La lecture se fait sous le rôle de l'application, sous ses droits.
    await db.query("set local role authenticated");
  });

  after(async () => {
    await db.query("rollback");
    await db.end();
  });

  const chercher = (
    mots: string[],
    options: Partial<Parameters<typeof corpus.rechercherHybride>[1]> = {},
  ) =>
    corpus.rechercherHybride(db as unknown as Parameters<typeof corpus.rechercherHybride>[0], {
      vecteur: null,
      mots,
      jour: JOUR,
      nb: 8,
      distanceMax: 0.37,
      distanceMaxMots: 0.45,
      jurisdiction: "TN",
      liensMax: 8,
      caracteresMax: 90_000,
      ...options,
    });
  const trouver = (ps: PassageTrouve[], c: string, n: string) =>
    ps.find((p) => p.corpus === c && p.numero === n);

  it("sans empreinte, les mots trouvent l'article, avec son état et sa preuve", async () => {
    const sept = trouver(await chercher(["zythomachie"]), "ESSAI-CODE", "7");
    assert.equal(sept?.distance, null);
    assert.equal(sept?.lecture?.etat, "en_vigueur");
    assert.equal(sept?.lecture?.preuve, "édition 2026");
  });

  it("la réserve que porte une version arrive entière au modèle, et à elle seule", async () => {
    const dossier = await chercher(["zythomachie"]);
    const sept = trouver(dossier, "ESSAI-CODE", "7")!;
    assert.deepEqual(sept.reserves, [RESERVE]);
    assert.ok(reperesDe(sept).some((l) => l.includes(RESERVE)));
    assert.deepEqual(trouver(dossier, "ESSAI-LF-2027", "3")!.reserves, []);
  });

  it("la loi à venir entre dans le dossier, annoncée comme à venir", async () => {
    const loi = trouver(await chercher(["zythomachie"]), "ESSAI-LF-2027", "3");
    assert.deepEqual(loi?.lien, {
      corpus: "ESSAI-CODE",
      numero: "7",
      sens: "change",
      effetLe: "2027-01-01",
      aVenir: true,
    });
  });

  it("de la note, on remonte à l'article, puis à la loi qui le change", async () => {
    const dossier = await chercher(["brassage"]);
    assert.equal(dossier[0]?.corpus, "ESSAI-NC-2024");
    assert.equal(trouver(dossier, "ESSAI-CODE", "7")?.lien?.sens, "fonde");
    assert.equal(trouver(dossier, "ESSAI-LF-2027", "3")?.lien?.sens, "change");
  });

  it("une loi trouvée amène celle qui a changé depuis le même article, et le dit", async () => {
    // La loi de 2018 porte les mots de la question, et sa règle n'existe plus : l'édition 2026 du
    // code l'a déjà retirée, donc rien, sur l'article, ne renvoyait à la loi de 2025.
    const dossier = await chercher(["gruiterie", "13"], { nb: 1 });
    const trouvee = dossier[0]!;
    assert.equal(trouvee.corpus, "ESSAI-LF-2018");
    const depuis = trouver(dossier, "ESSAI-LF-2025", "64");
    assert.deepEqual(depuis?.lien, {
      corpus: "ESSAI-CODE",
      numero: "21",
      sens: "change",
      effetLe: "2025-01-01",
      aVenir: false,
    });
    const repere = reperesDe(trouvee).find((l) => l.includes("ESSAI-LF-2025 art. 64"));
    assert.match(repere ?? "", /ESSAI-CODE art\. 21/);
    // La loi de 2025, elle, n'a rien qui la suive.
    assert.ok(!reperesDe(depuis!).some((l) => l.includes("ESSAI-LF-2018")));
  });

  it("au jour où la règle valait encore, la loi qui la retire ne la contredit pas", async () => {
    const dossier = await chercher(["gruiterie", "13"], { nb: 1, jour: "2019-06-01" });
    assert.equal(dossier[0]?.corpus, "ESSAI-LF-2018");
    const reperes = reperesDe(dossier[0]!).filter((l) => l.includes("ESSAI-LF-2025 art. 64"));
    assert.ok(reperes.every((l) => l.includes("À VENIR")));
  });

  it("un seul lien permis : la loi qui parle du sujet passe avant celle qui n'en parle pas", async () => {
    const dossier = await chercher(["gruiterie", "13"], { nb: 1, liensMax: 2 });
    assert.ok(trouver(dossier, "ESSAI-LF-2025", "64"));
    assert.equal(trouver(dossier, "ESSAI-LF-2020", "2"), undefined);
  });

  it("des passages longs laissent aux textes liés de quoi être lus", async () => {
    const dossier = await chercher(["hydromellerie"], { caracteresMax: 30_000 });
    assert.equal(dossier.filter((p) => p.corpus === "ESSAI-NC-2023").length, 8);
    const regle = trouver(dossier, "ESSAI-CODE", "30");
    assert.equal(regle?.entier, true);
  });

  it("un texte qui n'existe qu'en arabe se trouve par son nom français", async () => {
    await db.query("reset role");
    await db.query("savepoint entete");
    await db.query(
      `update legal.chunks c set entete = 'Convention des malteries, article 9'
         from legal.article_versions v join legal.articles a on a.id = v.article_id
        where v.id = c.article_version_id and a.corpus = 'ESSAI-CODE' and a.numero = '9'`,
    );
    await db.query("set local role authenticated");
    const dossier = await chercher(["malterie"], { liensMax: 0 });
    assert.ok(trouver(dossier, "ESSAI-CODE", "9"));
    await db.query("rollback to savepoint entete");
  });

  const BASE = () => db as unknown as Parameters<typeof corpus.rechercherHybride>[0];

  it("la question nomme son sujet : les textes entiers qui en traitent sont dits", async () => {
    await db.query("reset role");
    await db.query("savepoint sujet");
    await db.query(
      `insert into legal.corpus_noms (code, nom_fr, famille, porte_le_droit, ordre_de_lecture)
       values ('ESSAI-NC-2023', 'note sur l''art du brasseur', 'doctrine', false, 5)`,
    );
    await db.query(
      `update legal.corpus_noms set nom_fr = 'loi sur la fabrication de la bière' where code = 'ESSAI-LF-2022'`,
    );
    await db.query("set local role authenticated");
    const textes = await corpus.textesDuSujet(BASE(), {
      jurisdiction: "TN",
      question: "Que dit la loi de la zymurgie ?",
      mots: [],
    });
    assert.deepEqual(
      textes.map((t) => [t.code, t.articles]),
      [["ESSAI-LF-2022", 1]],
    );
    // Un mot rare d'un nom désigne son texte ; un mot que beaucoup de noms portent n'en désigne aucun.
    const parLesMots = async (question: string, mots: string[]) =>
      (await corpus.textesDuSujet(BASE(), { jurisdiction: "TN", question, mots })).map(
        (t) => t.code,
      );
    assert.deepEqual(await parLesMots("Une bière ?", ["bière"]), ["ESSAI-LF-2022"]);
    assert.deepEqual(await parLesMots("Le pays", ["pays"]), []);
    await db.query("rollback to savepoint sujet");
    assert.deepEqual(
      await corpus.textesDuSujet(BASE(), { jurisdiction: "TN", question: "Bonjour", mots: [] }),
      [],
    );
  });

  it("le sommaire rend chaque article une fois, dans l'ordre des numéros, avec ses premiers mots", async () => {
    const s = await corpus.sommaireDuTexte(BASE(), {
      jurisdiction: "TN",
      corpus: "essai-code",
      jour: JOUR,
    });
    const numeros = s.articles.map((a) => a.numero);
    assert.equal(
      s.total,
      new Set(TEXTES.filter((t) => t.corpus === "ESSAI-CODE").map((t) => t.numero)).size,
    );
    assert.deepEqual(numeros.slice(0, 5), ["7", "9", "12", "13 bis", "21"]);
    assert.equal(s.articles[0]!.debut, "La zythomachie est taxée à 19 %.");
    assert.equal(s.articles.find((a) => a.numero === "88")!.debut.length, 90);
    const absent = await corpus.sommaireDuTexte(BASE(), {
      jurisdiction: "TN",
      corpus: "ABSENT",
      jour: JOUR,
    });
    assert.deepEqual(absent, { total: 0, articles: [], partie: 1, parties: 1 });
  });

  it("un code entier, ses espaces rendus propres, se lit dans l'ordre malgré plus de neuf articles", async () => {
    await db.query("reset role");
    await db.query("savepoint sommaire");
    await db.query(
      `with a as (insert into legal.articles (jurisdiction, corpus, numero, statut)
                  select 'TN', 'ESSAI-LONG', n::text, 'indetermine' from generate_series(1, 151) n returning id, numero)
       insert into legal.article_versions
         (article_id, version_num, valid_from, edition_min, texte_fr, langue_faisant_foi, extraction_confiance, source_sha256)
       select id, 1, '2026-01-01', 2026, E'Les  assesseurs\n siègent.', 'ar', 'verbatim', repeat('0', 64) from a`,
    );
    await db.query("set local role authenticated");
    const lire = (partie: number) =>
      corpus.sommaireDuTexte(BASE(), {
        jurisdiction: "TN",
        corpus: "ESSAI-LONG",
        jour: JOUR,
        partie,
      });
    const une = await lire(1);
    assert.deepEqual([une.total, une.parties, une.articles.length], [151, 2, 150]);
    assert.equal(une.articles[9]!.numero, "10");
    assert.equal(une.articles[0]!.debut, "Les assesseurs siègent.");
    assert.deepEqual(
      (await lire(2)).articles.map((a) => a.numero),
      ["151"],
    );
    await db.query("rollback to savepoint sommaire");
  });

  it("le mot de tous les jours trouve le texte qui emploie le mot de la loi, et l'inverse", async () => {
    await db.query("reset role");
    await db.query("savepoint glossaire");
    const semer = (numero: string, texte: string) =>
      db.query(
        `with a as (insert into legal.articles (jurisdiction, corpus, numero, statut)
                    values ('TN', 'ESSAI-CODE', $1, 'indetermine') returning id),
              v as (insert into legal.article_versions
                      (article_id, version_num, valid_from, edition_min, texte_fr, langue_faisant_foi, extraction_confiance, source_sha256)
                    select id, 1, '2026-01-01', 2026, $2, 'ar', 'verbatim', repeat('0', 64) from a returning id)
         insert into legal.chunks (article_version_id, ordinal, langue, texte, caracteres)
         select id, 1, 'fr', $2, length($2) from v`,
        [numero, texte],
      );
    await semer("41", "La zymurgie est soumise à déclaration.");
    await semer("42", "La fabrication de la bière est soumise à licence.");
    await db.query("set local role authenticated");
    for (const question of ["art du brasseur", "zymurgie", "fabrication de la bière"]) {
      const dossier = await chercher(question.split(" "), { question, liensMax: 0 });
      assert.ok(trouver(dossier, "ESSAI-CODE", "41"), `${question} : le mot de la loi`);
      assert.ok(trouver(dossier, "ESSAI-CODE", "42"), `${question} : l'autre façon de le dire`);
    }
    await db.query("rollback to savepoint glossaire");
    await db.query("set local role authenticated");
  });

  it("la loi qui porte toute la question passe devant les codes qui n'en portent qu'une part", async () => {
    const dossier = await chercher(["maltage", "touraille"], { liensMax: 0 });
    assert.deepEqual([dossier[0]!.corpus, dossier[0]!.numero], ["ESSAI-LF-2026", "8"]);
  });

  it("des conventions d'un même modèle laissent entrer la loi nationale", async () => {
    const dossier = await chercher(["droit", "cuvage"], { liensMax: 0 });
    assert.ok(trouver(dossier, "ESSAI-LF-2026", "9"), dossier.map((p) => p.corpus).join(" "));
    const conventions = dossier.filter((p) => p.corpus.includes("-CONV-"));
    assert.ok(conventions.length > 0 && conventions.length <= 3, String(conventions.length));
  });

  it("la convention que la personne nomme entre, même si d'autres sont mieux placées", async () => {
    const question = "la convention d'essai avec le pays ESSAI-CONV-L et le droit de cuvage";
    const dossier = await chercher(["droit", "cuvage"], { question, liensMax: 0 });
    assert.ok(trouver(dossier, "ESSAI-CONV-L", "2"));
  });

  it("l'édition qui a manqué la loi de son année le dit, sans donner sa place à cette loi", async () => {
    const dossier = await chercher(["brochage"]);
    const article = trouver(dossier, "ESSAI-CODE", "50");
    const reperes = reperesDe(article!).join("\n");
    assert.match(reperes, /Abrogé l'année même de cette édition par ESSAI-LF-2026 art. 10/);
    assert.match(reperes, /L'édition peut avoir manqué ce changement/);
    assert.equal(trouver(dossier, "ESSAI-LF-2026", "10"), undefined);
  });

  it("un alinéa abrogé n'abroge pas l'article : l'état prouvé l'emporte", async () => {
    const douze = trouver(await chercher(["cervoise"]), "ESSAI-CODE", "12");
    assert.equal(douze?.statut, "en_vigueur");
    assert.equal(douze?.abrogePar, null);
  });

  it("une question en arabe trouve le texte français du même sujet", async () => {
    const question = "الخصم من المورد cervoise";
    const dossier = await chercher(["الخصم", "المورد", "cervoise"], { question });
    assert.equal(dossier[0]?.numero, "12");
  });

  it("l'article nommé avec son code entre d'abord, même si aucun mot n'y figure", async () => {
    const question = "Que dit l'article 13 bis du code des boissons fermentées ?";
    const dossier = await chercher(["article", "13", "bis", "code", "boissons", "fermentées"], {
      question,
      numeros: ["13 bis"],
    });
    assert.equal(dossier[0]?.numero, "13 bis");
  });

  it("un texte publié se trouve avant son entrée en vigueur, pas des années avant", async () => {
    const dans = (jour: string) =>
      chercher(["houblonnage"], { jour }).then((d) => trouver(d, "ESSAI-LF-AUTOMNE", "1"));
    const annonce = await dans(JOUR);
    assert.equal(annonce?.validFrom, "2026-08-01");
    assert.equal(annonce?.aVenir, true);
    assert.equal(await dans("2024-06-15"), undefined);
  });

  it("un article abrogé n'entre pas, sauf demandé par son numéro : il dit alors qui l'a abrogé", async () => {
    assert.equal(trouver(await chercher(["zythomachie"]), "ESSAI-LF-1980", "62"), undefined);
    const demande = trouver(
      await chercher(["zythomachie"], { numeros: ["62"] }),
      "ESSAI-LF-1980",
      "62",
    );
    assert.equal(demande?.lecture?.etat, "abroge");
    assert.match(demande?.lecture?.preuve ?? "", /ESSAI-LF-1985 84/);
    // Avant l'abrogation, il valait.
    const avant = await chercher(["zythomachie"], { jour: "1982-06-01" });
    assert.ok(trouver(avant, "ESSAI-LF-1980", "62"));
  });

  it("l'arabe au lam-alef inversé se retrouve par sa graphie juste", async () => {
    assert.ok(trouver(await chercher(["الأداء", "الزيتوماخيا"]), "ESSAI-CODE", "9"));
  });

  it("l'article entre en entier quand il tient, sinon il dit qu'il est partiel", async () => {
    const seul = trouver(await chercher(["fermenté"]), "ESSAI-CODE", "88");
    assert.equal(seul?.entier, true);
    assert.ok((seul?.texte.length ?? 0) > 30_000);
    const serre = trouver(
      await chercher(["fermenté"], { caracteresMax: 5_000 }),
      "ESSAI-CODE",
      "88",
    );
    assert.equal(serre?.entier, false);
  });

  it("les extraits aussi tiennent dans la longueur réglée ; le meilleur entre toujours", async () => {
    const longueur = (ps: Awaited<ReturnType<typeof chercher>>) =>
      ps.reduce((n, p) => n + p.texte.length, 0);
    const mots = ["zythomachie"];
    const large = await chercher(mots, { liensMax: 0 });
    assert.ok(large.length > 1);
    const serre = await chercher(mots, { liensMax: 0, caracteresMax: 1 });
    assert.equal(serre.length, 1);
    assert.equal(serre[0]!.numero, large[0]!.numero);
    // Un article entre en entier ou en extrait selon la place : la règle tient à toute longueur.
    for (const max of [100, 1_000, 5_000, longueur(large)]) {
      const retenus = await chercher(mots, { liensMax: 0, caracteresMax: max });
      assert.ok(
        retenus.length === 1 || (retenus.length > 1 && longueur(retenus) <= max),
        `${String(retenus.length)} textes, ${String(longueur(retenus))} caractères pour ${String(max)}`,
      );
    }
  });

  it("un texte s'ouvre en entier, partie par partie, sans rien perdre", async () => {
    const lire = (partie: number) =>
      corpus.ouvrirLeTexte(db as unknown as Parameters<typeof corpus.ouvrirLeTexte>[0], {
        jurisdiction: "TN",
        corpus: "ESSAI-CODE",
        numero: "88",
        jour: JOUR,
        partie,
      });
    const un = await lire(1);
    const deux = await lire(2);
    assert.equal(un?.parties, 2);
    assert.equal(`${un?.passage.texte}${deux?.passage.texte}`, `Champ fermenté. ${LONG}`);
  });

  it("un texte long se cherche : le passage qui porte le mot sort, sans tout le reste", async () => {
    const chercherDans = async (cherche: string) =>
      (await corpus.ouvrirLeTexte(db as unknown as Parameters<typeof corpus.ouvrirLeTexte>[0], {
        jurisdiction: "TN",
        corpus: "ESSAI-CODE",
        numero: "88",
        jour: JOUR,
        cherche,
      }))!;
    const trouve = await chercherDans("un champ de houblon");
    assert.equal(trouve.choisis, true);
    assert.match(trouve.passage.texte, /^Champ fermenté\./);
    assert.ok(trouve.passage.texte.length < LONG.length / 4);
    const rien = await chercherDans("brasserie");
    assert.equal(rien.choisis, undefined);
    assert.equal(rien.partie, 1);
  });

  it("le décret-loi de novembre 2022 et le recueil portent leur nom, sous le code de leurs articles", async () => {
    const { rows } = await db.query<{ code: string; nom_fr: string | null }>(
      `select code, nom_fr from legal.corpus_noms
        where code in ('DECRET_LOI_FINANCES_NOV', 'DECRET_LOI_FINANCES_NOV-2022', 'RECUEIL') order by code`,
    );
    assert.deepEqual(rows, [
      { code: "DECRET_LOI_FINANCES_NOV-2022", nom_fr: "décret-loi n° 2022-69 du 22 novembre 2022" },
      {
        code: "RECUEIL",
        nom_fr:
          "recueil des textes relatifs aux droits et taxes non incorporés dans les codes fiscaux",
      },
    ]);
  });

  it("la note de l'article désigné passe devant les liens de ses voisins", async () => {
    const dossier = await chercher(["soutirage"], {
      question: "Que change l'article 14 de la loi du houblon pour le soutirage ?",
      numeros: ["14"],
      liensMax: 1,
    });
    assert.equal(dossier[0]?.corpus, "ESSAI-LF-2022");
    assert.ok(trouver(dossier, "ESSAI-NC-2021", "3"), "les notes voisines sont bien trouvées");
    assert.deepEqual(
      dossier.filter((p) => p.lien).map((p) => `${p.corpus} ${p.numero}`),
      ["ESSAI-NC-2022 1"],
    );
  });

  it("l'impôt sur la fortune se trouve en arabe sous le mot de la loi", async () => {
    const question = "هل توجد ضريبة على الثروة في تونس؟";
    const dossier = await chercher(motsDeRecherche(question), { question });
    assert.equal(dossier[0]?.corpus, "ESSAI-LF-2026");
    assert.equal(dossier[0]?.numero, "11");
  });

  it("un texte inconnu ne s'invente pas", async () => {
    const rien = await corpus.ouvrirLeTexte(
      db as unknown as Parameters<typeof corpus.ouvrirLeTexte>[0],
      { jurisdiction: "TN", corpus: "ESSAI-CODE", numero: "404", jour: JOUR },
    );
    assert.equal(rien, null);
  });
});
