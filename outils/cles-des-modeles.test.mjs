/**
 * L'épreuve des clés des modèles : une clé refusée se nomme, une panne du fournisseur ne l'accuse pas.
 */
import assert from "node:assert/strict";
import { it } from "node:test";

import { eprouver, fournisseurs } from "./cles-des-modeles.mjs";

const [qwen] = fournisseurs({ QWEN_BASE_URL: "https://modeles.simule.invalid/v1/" });
const rend = (status) => async () => new Response("{}", { status });

it("une clé refusée se nomme, une panne du fournisseur ne l'accuse pas", async () => {
  assert.deepEqual(await eprouver(qwen, "x", rend(401)), { etat: "refusee", code: 401 });
  assert.deepEqual(await eprouver(qwen, "x", rend(403)), { etat: "refusee", code: 403 });
  assert.deepEqual(await eprouver(qwen, "x", rend(503)), { etat: "incertaine", code: 503 });
  assert.deepEqual(await eprouver(qwen, "x", rend(200)), { etat: "acceptee" });
  assert.deepEqual(await eprouver(qwen, "x", () => Promise.reject(new Error("réseau"))), {
    etat: "incertaine",
  });
});

it("une clé ou une adresse absente n'appelle personne", async () => {
  const personne = () => assert.fail("un appel est parti");
  assert.deepEqual(await eprouver(qwen, "", personne), { etat: "absente" });
  assert.deepEqual(await eprouver(fournisseurs({})[0], "x", personne), { etat: "absente" });
});

it("la clé part à la bonne adresse, dans l'en-tête seulement", async () => {
  await eprouver(qwen, "secret", async (url, { headers }) => {
    assert.equal(url, "https://modeles.simule.invalid/compatible-mode/v1/models");
    assert.equal(headers.Authorization, "Bearer secret");
    return new Response("{}");
  });
});
