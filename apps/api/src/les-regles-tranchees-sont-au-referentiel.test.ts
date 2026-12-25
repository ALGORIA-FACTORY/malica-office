/**
 * Les règles comptables et fiscales tranchées le 25 décembre 2026 tiennent au référentiel : chaque
 * valeur dit sa période et sa source, chaque modèle d'écriture repris dit la sienne, et ce qu'un
 * original n'a pas confirmé ne se présente pas comme confirmé.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-regles-tranchees-sont-au-referentiel.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import { corpus } from "./depots/corpus.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];

describe("les règles tranchées sont au référentiel", { skip: !ADMIN }, () => {
  const admin = new pg.Pool({ connectionString: ADMIN, max: 1 });
  after(() => admin.end());

  const cssAu = async (jour: string) => {
    const client = await admin.connect();
    try {
      const recus = await corpus.parametresPour(client, {
        jurisdiction: "TN",
        mots: ["css", "sociétés"],
        jour,
      });
      return recus.map((p) => p.code).filter((c) => c.startsWith("CSS_ENTREPRISES"));
    } finally {
      client.release();
    }
  };

  it("la CSS des sociétés suit sa période : deux majorations jusqu'en 2026, le point unique ensuite", async () => {
    const majorations = ["CSS_ENTREPRISES_AUTRES_TAUX", "CSS_ENTREPRISES_IS_35_40"];
    assert.deepEqual((await cssAu("2026-12-31")).sort(), majorations);
    assert.deepEqual(await cssAu("2027-01-01"), ["CSS_ENTREPRISES"]);
  });

  it("une valeur qui n'a pas été lue à l'original ne se dit pas confirmée", async () => {
    const { rows } = await admin.query<{ code: string }>(
      `select code from ref.fiscal_parameters
        where confiance = 'confirme'
          and (note like '%original à relire%' or note like '%vérifier au texte officiel%')`,
    );
    assert.deepEqual(rows, []);
  });

  it("un modèle repris dit sa source, et seule une source officielle est opposable", async () => {
    const { rows } = await admin.query<{ n: number; fausses: number }>(
      `select count(*)::int as n,
              count(*) filter (where (statut = 'texte') <> (source_lue = 'officielle'))::int as fausses
         from ref.entry_templates where source_lue is not null`,
    );
    assert.ok(rows[0]!.n > 0);
    assert.equal(rows[0]!.fausses, 0);
  });

  it("chaque modèle repris a ses deux côtés, et chaque rôle un compte au plan du pack", async () => {
    const { rows } = await admin.query<{ code: string }>(
      `select t.code from ref.entry_templates t
         left join ref.entry_template_lines l on l.template_code = t.code
        where t.source_lue is not null
        group by t.code
       having count(*) filter (where l.sens in ('debit', 'debit_ou_credit')) = 0
           or count(*) filter (where l.sens in ('credit', 'debit_ou_credit')) = 0
       union all
       select t.code || ' ' || l.role_code
         from ref.entry_templates t
         join ref.entry_template_lines l on l.template_code = t.code
         join ref.jurisdiction_packs p on p.jurisdiction = 'TN' and p.version = '2026.1'
        where t.source_lue is not null
          and not exists (
            select 1 from ref.role_bindings b
              join ref.accounts a on a.pack_version_id = b.pack_version_id
                                 and a.account_code = b.account_code
             where b.pack_version_id = p.id and b.role_code = l.role_code)`,
    );
    assert.deepEqual(rows, []);
  });
});
