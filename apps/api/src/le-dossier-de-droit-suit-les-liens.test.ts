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
      `insert into legal.corpus_noms (code, nom_fr, famille, porte_le_droit)
       values ('ESSAI-CODE', 'Code des boissons fermentées', 'code', true)`,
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
                left(coalesce($5, $4), 1800), least(length(coalesce($5, $4)), 1800) from v`,
        [t.corpus, t.numero, t.du, t.fr ?? null, t.ar ?? null],
      );
    await db.query(
      `insert into legal.relations
         (jurisdiction, source_corpus, source_numero, type, cible_corpus, cible_numero, effet_le, phrase, methode)
       values
         ('TN', 'ESSAI-LF-2027', '3', 'modifie', 'ESSAI-CODE', '7', '2027-01-01', 'Le taux devient 7 %.', 'essai'),
         ('TN', 'ESSAI-NC-2024', '5', 'interprete', 'ESSAI-CODE', '7', null, 'Commentaire de l''article 7.', 'essai')`,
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

  it("un texte inconnu ne s'invente pas", async () => {
    const rien = await corpus.ouvrirLeTexte(
      db as unknown as Parameters<typeof corpus.ouvrirLeTexte>[0],
      { jurisdiction: "TN", corpus: "ESSAI-CODE", numero: "404", jour: JOUR },
    );
    assert.equal(rien, null);
  });
});
