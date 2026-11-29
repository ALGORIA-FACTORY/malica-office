/**
 * Le corpus d'essai — un petit droit déterministe, semé là où le vrai corpus n'est pas chargé.
 *
 * ================================================================== POURQUOI
 *
 * Le corpus réel pèse quinze mille articles, lus dans des PDF et encodés par un modèle
 * payant : la base de test ne le porte pas, et n'a pas à le porter. Deux fichiers
 * d'épreuves (`corpus-en-vigueur.test.ts`, `le-droit-conventionnel-est-citable.test.ts`)
 * se sautaient donc ici — « aucun fragment vectorisé », « aucune convention » — et leurs
 * règles (jamais un texte abrogé ; un article qui porte le droit n'est pas « indéterminé »)
 * n'étaient éprouvées nulle part en intégration continue.
 *
 * Ce module sème de quoi les éprouver, sans modèle ni réseau : des fragments dont
 * l'empreinte est écrite à la main, et des articles de droit conventionnel de la forme
 * mesurée le 18 octobre 2026 (CONV-FRANCE : 44 articles en vigueur ; CONV-ARABIE-SAOUDITE :
 * 27 articles lus de façon incertaine). Les corpus réels y gardent leur nom, parce que les
 * épreuves les nomment ; les lignes d'essai portent toutes l'empreinte de source `SOURCE_D_ESSAI`,
 * et seules elles sont retirées à la fin.
 *
 * Là où le vrai corpus est chargé, rien n'est semé : les épreuves lisent le vrai droit.
 *
 * ================================================== CE QUE LE SEMIS PIÈGE
 *
 * Il reproduit le défaut du 4 octobre 2026 : un article dont la version française est
 * périmée et dont la version en vigueur n'existe qu'en arabe ; un article clos ; un
 * article qui n'ouvre que dans un siècle ; une note de doctrine dont l'empreinte est PLUS
 * proche de la question que celle du code — sans la règle « le code avant la doctrine »,
 * elle passerait devant.
 */
import { createHash } from "node:crypto";

import type pg from "pg";

/** L'empreinte de source de toute ligne semée : c'est ce qui permet de ne retirer qu'elles. */
const SOURCE_D_ESSAI = createHash("sha256").update("corpus-d-essai").digest("hex");

/** Les corpus d'essai de la recherche (jamais le nom d'un vrai corpus). */
export const CORPUS_CODE_D_ESSAI = "ESSAI-CODE";
const CORPUS_DOCTRINE_D_ESSAI = "NC-ESSAI";

const SOURCE_NORMATIVE = "essai-normative";
const SOURCE_INTERPRETATIVE = "essai-interpretative";

/** 1024, comme la colonne. */
const DIMENSIONS = 1024;

/** L'empreinte que les épreuves de recherche posent comme question : un vecteur constant. */
export const VECTEUR_DE_LA_QUESTION = Array.from({ length: DIMENSIONS }, () => 0.01);

/** Une empreinte différente de la question : la distance n'est pas nulle. */
const VECTEUR_DU_CODE = Array.from({ length: DIMENSIONS }, (_, i) =>
  i < DIMENSIONS / 2 ? 0.01 : 0.02,
);

const litteral = (v: number[]) => `[${v.join(",")}]`;

/** Retire les lignes d'essai (et elles seules), dans l'ordre des clés étrangères. */
export async function retirerLeCorpusDEssai(pool: pg.Pool): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const { rows } = await c.query<{ article_id: string }>(
      "select distinct article_id from legal.article_versions where source_sha256 = $1",
      [SOURCE_D_ESSAI],
    );
    const articles = rows.map((r) => r.article_id);
    await c.query(
      `delete from legal.chunks where article_version_id in
         (select id from legal.article_versions where article_id = any($1::uuid[]))`,
      [articles],
    );
    await c.query("delete from legal.article_versions where article_id = any($1::uuid[])", [
      articles,
    ]);
    await c.query("delete from legal.articles where id = any($1::uuid[])", [articles]);
    await c.query("delete from legal.corpus_noms where code in ($1, $2)", [
      CORPUS_CODE_D_ESSAI,
      CORPUS_DOCTRINE_D_ESSAI,
    ]);
    await c.query("delete from legal.sources where code in ($1, $2)", [
      SOURCE_NORMATIVE,
      SOURCE_INTERPRETATIVE,
    ]);
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

interface VersionSemee {
  readonly numero: string;
  readonly corpus: string;
  readonly source: string | null;
  readonly statut?: string;
  readonly abrogePar?: string;
  readonly versionNum: number;
  readonly langue: "fr" | "ar";
  readonly validFrom: string;
  readonly validTo: string | null;
  readonly empreinte: number[];
}

/**
 * Sème le droit d'essai de la RECHERCHE si aucun fragment réel n'est encodé.
 * Rend `true` quand il a semé (les épreuves peuvent alors exiger ce qu'il pose).
 */
export async function semerLaRechercheDEssai(pool: pg.Pool): Promise<boolean> {
  await retirerLeCorpusDEssai(pool);
  const { rows } = await pool.query<{ n: string }>(
    "select count(*)::text as n from legal.chunks where embedding is not null",
  );
  if (Number(rows[0]!.n) > 0) return false;

  const { rows: tarif } = await pool.query<{ id: string }>(
    `select id from agents.model_pricing where role = 'embedding'
      order by effective_from desc limit 1`,
  );
  if (!tarif[0])
    throw new Error("le corpus d'essai : aucun tarif d'empreinte dans agents.model_pricing");

  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(
      `insert into legal.sources (code, libelle, autorite, opposable_a) values
         ($1, 'Code d''essai', 'normative', '{administration,contribuable,juge}'),
         ($2, 'Note commune d''essai', 'interpretative', '{administration}')`,
      [SOURCE_NORMATIVE, SOURCE_INTERPRETATIVE],
    );
    await c.query(
      `insert into legal.corpus_noms (code, nom_fr, famille, porte_le_droit) values
         ($1, 'Code d''essai', 'code', true), ($2, 'Notes communes d''essai', 'doctrine', false)`,
      [CORPUS_CODE_D_ESSAI, CORPUS_DOCTRINE_D_ESSAI],
    );
    const versions: VersionSemee[] = [
      // Article 7 : le défaut du 4 octobre 2026 — le français s'arrête en 2024, le droit en
      // vigueur depuis 2026 n'existe qu'en arabe.
      ...[
        ["fr", "2020-01-01", "2024-01-01"],
        ["fr", "2024-01-01", "2025-01-01"],
        ["ar", "2025-01-01", "2026-01-01"],
        ["ar", "2026-01-01", null],
      ].map(([langue, validFrom, validTo], i): VersionSemee => ({
        numero: "7",
        corpus: CORPUS_CODE_D_ESSAI,
        source: SOURCE_NORMATIVE,
        versionNum: i + 1,
        langue: langue as "fr" | "ar",
        validFrom: validFrom as string,
        validTo: validTo as string | null,
        empreinte: VECTEUR_DU_CODE,
      })),
      // Article 9 : clos — aucune version ne couvre aujourd'hui.
      {
        numero: "9",
        corpus: CORPUS_CODE_D_ESSAI,
        source: SOURCE_NORMATIVE,
        statut: "abroge",
        abrogePar: "Loi d'essai",
        versionNum: 1,
        langue: "fr",
        validFrom: "2020-01-01",
        validTo: "2024-12-31",
        empreinte: VECTEUR_DU_CODE,
      },
      // Article 11 : n'ouvre que dans un siècle.
      {
        numero: "11",
        corpus: CORPUS_CODE_D_ESSAI,
        source: SOURCE_NORMATIVE,
        versionNum: 1,
        langue: "fr",
        validFrom: "2099-01-01",
        validTo: null,
        empreinte: VECTEUR_DU_CODE,
      },
      // Une note de doctrine, PLUS proche de la question que le code.
      {
        numero: "1",
        corpus: CORPUS_DOCTRINE_D_ESSAI,
        source: SOURCE_INTERPRETATIVE,
        versionNum: 1,
        langue: "fr",
        validFrom: "2025-01-01",
        validTo: null,
        empreinte: VECTEUR_DE_LA_QUESTION,
      },
    ];
    for (const v of versions) {
      const { rows: art } = await c.query<{ id: string }>(
        `insert into legal.articles (jurisdiction, corpus, numero, source_code, statut, abroge_par)
         values ('TN', $1, $2, $3, $4, $5)
         on conflict (jurisdiction, corpus, numero) do update set corpus = excluded.corpus
         returning id`,
        [v.corpus, v.numero, v.source, v.statut ?? "en_vigueur", v.abrogePar ?? null],
      );
      const { rows: ver } = await c.query<{ id: string }>(
        `insert into legal.article_versions
           (article_id, version_num, texte_fr, texte_ar, langue_faisant_foi, source_sha256,
            valid_from, valid_to, extraction_confiance)
         values ($1, $2, $3, $4, 'ar', $5, $6, $7, 'verbatim') returning id`,
        [
          art[0]!.id,
          v.versionNum,
          v.langue === "fr" ? `Article ${v.numero} d'essai.` : null,
          v.langue === "ar" ? `المادة ${v.numero} للاختبار` : null,
          SOURCE_D_ESSAI,
          v.validFrom,
          v.validTo,
        ],
      );
      const texte = v.langue === "fr" ? `Article ${v.numero} d'essai.` : `المادة ${v.numero}`;
      await c.query(
        `insert into legal.chunks
           (article_version_id, ordinal, langue, texte, caracteres, embedding, pricing_id, encode_le)
         values ($1, 1, $2, $3, $4, $5::extensions.vector, $6, now())`,
        [ver[0]!.id, v.langue, texte, texte.length, litteral(v.empreinte), tarif[0].id],
      );
    }
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
  return true;
}

/**
 * Sème le droit CONVENTIONNEL d'essai si aucune convention n'est chargée : la forme mesurée le
 * 18 octobre 2026, avec le statut que `legal.corpus_vigueur` donne (« en vigueur »), sans
 * empreinte — ces épreuves lisent les articles, pas la recherche.
 */
export async function semerLeDroitConventionnelDEssai(pool: pg.Pool): Promise<boolean> {
  await retirerLeCorpusDEssai(pool);
  const { rows } = await pool.query<{ n: string }>(
    "select count(*)::text as n from legal.articles where corpus like 'CONV-%'",
  );
  if (Number(rows[0]!.n) > 0) return false;

  const c = await pool.connect();
  try {
    await c.query("begin");
    // [corpus, nombre d'articles, confiance de la lecture] — `legal.corpus_vigueur` les date.
    for (const [corpus, nombre, confiance] of [
      ["CONV-FRANCE", 44, "verbatim"],
      ["CONV-ARABIE-SAOUDITE", 27, "incertain"],
    ] as const) {
      await c.query(
        `with a as (
           insert into legal.articles (jurisdiction, corpus, numero, statut)
           select 'TN', $1, g::text, 'en_vigueur' from generate_series(1, $2::int) g
           returning id
         )
         insert into legal.article_versions
           (article_id, version_num, texte_fr, langue_faisant_foi, source_sha256, valid_from,
            extraction_confiance)
         select a.id, 1, 'Article d''essai.', 'fr', $3,
                (select en_vigueur_le from legal.corpus_vigueur where corpus = $1), $4
           from a`,
        [corpus, nombre, SOURCE_D_ESSAI, confiance],
      );
    }
    await c.query("commit");
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
  return true;
}
