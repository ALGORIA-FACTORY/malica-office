/**
 * Une base qui n'est pas en UTF-8 range mal les accents — et ne le dit pas.
 *
 *   node --test db/encodage-de-la-base.test.mjs        (dans `npm test`)
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import pg from "pg";

import { encodageDeLaBaseRefuse, verifierLEncodageDeLaBase } from "./encodage-de-la-base.mjs";

describe("la base se monte en UTF-8, ou ne se monte pas", () => {
  it("UTF8 passe, sans rien dire", () => {
    assert.equal(encodageDeLaBaseRefuse("UTF8"), null);
  });

  it("SQL_ASCII est refusé, avec la cause et le remède", () => {
    const message = encodageDeLaBaseRefuse("SQL_ASCII");
    assert.ok(message, "SQL_ASCII doit être refusé");
    assert.match(message, /SQL_ASCII/);
    assert.match(message, /UTF8/);
    assert.match(message, /template0/);
  });

  it("LATIN1 est refusé aussi : seule la base UTF-8 range les accents des règles", () => {
    assert.ok(encodageDeLaBaseRefuse("LATIN1"));
  });

  it("un encodage non lu est refusé : on ne devine pas", () => {
    assert.ok(encodageDeLaBaseRefuse(null));
    assert.ok(encodageDeLaBaseRefuse(undefined));
  });

  /*
   * Le fait qui motive la règle : `[eé]` écrit en UTF-8 est lu octet par octet dans une base
   * SQL_ASCII, et « opérateur » n'y correspond plus. Rejoué sur la base réelle quand il y en a une.
   */
  it("sur la base réelle : l'encodage lu par le garde est celui que la base annonce", async (t) => {
    const url = process.env["DATABASE_URL_ADMIN"] ?? process.env["DATABASE_URL"];
    if (!url) return t.skip("aucune base");
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      const { rows } = await client.query("show server_encoding");
      const refus = await verifierLEncodageDeLaBase(client);
      assert.equal(refus, encodageDeLaBaseRefuse(rows[0].server_encoding));
      const { rows: r } = await client.query("select 'opérateur' ~* 'op[eé]rateur' as ok");
      assert.equal(
        r[0].ok,
        refus === null,
        "l'accent se range exactement quand la base est en UTF-8",
      );
    } finally {
      await client.end();
    }
  });
});
