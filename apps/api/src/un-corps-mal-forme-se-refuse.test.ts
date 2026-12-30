/**
 * Un corps d'une forme qu'aucun écran n'envoie est refusé à la porte, comme toute saisie mal formée,
 * et le pilote de la base sert la requête suivante après une valeur qu'il ne sait pas écrire.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { tropProfond } from "./profondeur-du-corps.ts";

const imbriquer = (n: number) => JSON.parse("[".repeat(n) + "]".repeat(n)) as unknown[];
const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

describe("la profondeur d'un corps", () => {
  it("admet une saisie ordinaire, refuse l'excès, tableaux comme objets", () => {
    assert.equal(tropProfond({ args: [{ lignes: [{ montant: "1.000", axes: ["a"] }] }] }), false);
    assert.equal(tropProfond(undefined), false);
    assert.equal(tropProfond(imbriquer(64)), false);
    assert.equal(tropProfond(imbriquer(65)), true);
    assert.equal(tropProfond(imbriquer(100_000)), true);
    assert.equal(tropProfond(JSON.parse(`${'{"a":'.repeat(70)}1${"}".repeat(70)}`)), true);
  });
});

describe("un corps mal formé se refuse", { skip: !BASE_CONFIGUREE }, () => {
  let base = "";
  let arret: () => Promise<void>;
  before(async () => {
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((ok) => serveur.once("listening", ok));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((ok) => serveur.close(() => ok()));
  });
  after(async () => {
    await arret();
    const { fermerLePool } = await import("./db.ts");
    await fermerLePool();
  });

  it("la porte le refuse, comme une saisie mal formée", async () => {
    const r = await fetch(`${base}/auth/connexion`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: `{"email":${"[".repeat(16_000)}${"]".repeat(16_000)}}`,
    });
    assert.equal(r.status, 400);
    assert.deepEqual(await r.json(), { erreur: "refus.saisie.mal_formee" });
  });

  it("une valeur que le pilote ne sait pas écrire échoue, la suivante passe", async () => {
    const client = new pg.Client({ connectionString: process.env["DATABASE_URL"] });
    client.on("error", () => undefined);
    await client.connect();
    const trop = {
      toPostgres() {
        throw new RangeError("trop profond");
      },
    };
    try {
      await assert.rejects(client.query("select $1::text, $2::text", ["un", trop]), RangeError);
      const suite = await Promise.race([
        client.query<{ v: string }>("select $1::text as v", ["la suite"]).then((r) => r.rows[0]?.v),
        new Promise((ok) => setTimeout(ok, 3_000, "sans réponse")),
      ]);
      assert.equal(suite, "la suite");
    } finally {
      // Fermer sans attendre, quelle que soit l'issue.
      (
        client as unknown as { connection: { stream: { destroy(): void } } }
      ).connection.stream.destroy();
    }
  });
});
