/**
 * La marge brute qui exonère de la retenue de TVA les produits à prix homologués est « à confirmer »
 * (décision du dirigeant, 2 décembre 2026).
 *
 * ================================================================== POURQUOI
 *
 * `rs_tva_exclusion_marge` (art. 19 bis du Code de la TVA) valait 6 % et se disait `confirme`. Les
 * sources se contredisent : 6 % dans les éditions 2018, 2022 et 2023 du texte, 7 % dans l'édition 2024
 * de l'Imprimerie Officielle, qui cite l'art. 43 de la loi 2017-66. Tant que personne n'a tranché au
 * Journal officiel, le référentiel ne peut pas dire « confirmé » : le statut passe à `a_confirmer`.
 *
 * Ce qui NE change PAS : la valeur servie (0,06) et chaque résultat de retenue. Le statut ne pilote que
 * l'affichage du catalogue de la tour, la réserve que le conseil cite avec la valeur, et le filtre de
 * `ref.retenues_au_reglement` ; or ce paramètre n'est pas dans le catalogue de cette fonction (aucun
 * code ne le lit), et le conseil reçoit le paramètre quel que soit son statut. Le deuxième test le prouve en
 * jouant les deux statuts dans une transaction annulée.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-marge-de-la-retenue-de-tva-est-a-confirmer.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import { ClientEnFile } from "./client-en-file.ts";
import { corpus } from "./depots/corpus.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL_ADMIN"]);
const CODE = "rs_tva_exclusion_marge";
/** Des dates avant, dans et après la période de validité des lignes du référentiel. */
const DATES = ["2025-12-31", "2026-01-01", "2026-07-15", "2027-03-01"];

describe("la marge de la retenue de TVA est à confirmer", { skip: !BASE_CONFIGUREE }, () => {
  const admin = new pg.Pool({
    Client: ClientEnFile,
    connectionString: process.env["DATABASE_URL_ADMIN"],
  });
  after(() => admin.end());

  it("son statut est a_confirmer ; sa valeur, son article et sa citation restent", async () => {
    const { rows } = await admin.query<{
      confiance: string;
      valeur_num: string;
      article: string | null;
      citation: string | null;
      note: string | null;
    }>(
      `select confiance, valeur_num::text, article, citation, note
         from ref.fiscal_parameters where jurisdiction = 'TN' and code = $1`,
      [CODE],
    );
    assert.equal(rows.length, 1, "une seule ligne");
    assert.equal(rows[0]!.confiance, "a_confirmer");
    assert.equal(Number(rows[0]!.valeur_num), 0.06, "la valeur servie ne change pas");
    assert.ok(rows[0]!.article && rows[0]!.citation, "la source reste citée");
    assert.ok(rows[0]!.note, "la contradiction des sources est dite dans la note");
  });

  it("le statut ne change ni la valeur servie ni les retenues du référentiel", async () => {
    const client = await admin.connect();
    // Ce que les consommateurs lisent : la table (valeur canonique et graphie), la liste des
    // retenues d'un règlement, à plusieurs dates, et le paramètre tel que le conseil le reçoit.
    const lire = async () => ({
      valeur: (
        await client.query(
          `select valeur_num::text, valeur_brute from ref.fiscal_parameters
            where jurisdiction = 'TN' and code = $1`,
          [CODE],
        )
      ).rows,
      retenues: await Promise.all(
        DATES.map(async (d) => ({
          d,
          rows: (
            await client.query(
              `select code, taux::text, libelle, seuil::text, base, famille, sens, rang
                 from ref.retenues_au_reglement('TN', $1::date) order by rang, code`,
              [d],
            )
          ).rows,
        })),
      ),
      conseil: (
        await corpus.parametresPour(client, {
          jurisdiction: "TN",
          articles: [{ corpus: "CTVA", numero: "19 bis" }],
          jour: "2026-07-15",
        })
      )
        .filter((p) => p.code === CODE)
        .map(({ confiance: _statut, ...reste }) => reste),
    });
    try {
      await client.query("begin");
      const poser = (s: string) =>
        client.query(`update ref.fiscal_parameters set confiance = $2 where code = $1`, [CODE, s]);
      await poser("confirme");
      const confirme = await lire();
      await poser("a_confirmer");
      const aConfirmer = await lire();
      assert.deepEqual(aConfirmer, confirme);
      assert.equal(Number(aConfirmer.valeur[0]!.valeur_num), 0.06);
      assert.equal(aConfirmer.conseil.length, 1, "le conseil reçoit toujours le paramètre");
      assert.ok(
        aConfirmer.retenues.some((r) => r.rows.length > 0),
        "le jeu de comparaison n'est pas vide",
      );
      assert.ok(
        aConfirmer.retenues.every((r) => r.rows.every((x) => x.code !== CODE)),
        "aucune retenue ne lit ce paramètre",
      );
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});
