/**
 * L'épreuve des clés des modèles : une clé refusée se nomme, une panne du fournisseur ne l'accuse pas.
 */
import assert from "node:assert/strict";
import { it } from "node:test";

import { eprouver, fournisseurs } from "./cles-des-modeles.mjs";

const [deepseek] = fournisseurs();
const rend = (status) => async () => new Response("{}", { status });

it("une clé refusée se nomme, une panne du fournisseur ne l'accuse pas", async () => {
  assert.deepEqual(await eprouver(deepseek, "x", rend(401)), { etat: "refusee", code: 401 });
  assert.deepEqual(await eprouver(deepseek, "x", rend(403)), { etat: "refusee", code: 403 });
  assert.deepEqual(await eprouver(deepseek, "x", rend(503)), { etat: "incertaine", code: 503 });
  assert.deepEqual(await eprouver(deepseek, "x", rend(200)), { etat: "acceptee" });
  assert.deepEqual(await eprouver(deepseek, "x", () => Promise.reject(new Error("réseau"))), {
    etat: "incertaine",
  });
});

it("une clé absente n'appelle personne", async () => {
  const personne = () => assert.fail("un appel est parti");
  assert.deepEqual(await eprouver(deepseek, "", personne), { etat: "absente" });
});

it("la clé part à la bonne adresse, dans l'en-tête seulement", async () => {
  await eprouver(deepseek, "secret", async (url, { headers }) => {
    assert.equal(url, "https://api.deepseek.com/models");
    assert.equal(headers.Authorization, "Bearer secret");
    return new Response("{}");
  });
});
