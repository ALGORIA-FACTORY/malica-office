/**
 * Le lexique des mots douteux — signaler une désignation que l'OCR a pu mal lire.
 *
 * Garantit qu'un signe étranger au français sur un mot connu sans accents, ou une capitale
 * suivie d'un « s » au dessin d'un 5, rend le mot douteux, mais qu'un accent omis, un nom
 * propre étranger, une unité ou un sigle ne sont jamais accusés à tort. Un faux doute
 * ferait relire à la personne ce qui est juste ; l'absence de doute laisserait passer une
 * désignation fausse.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { jetonDouteux } from "./lexique.ts";

test("un signe étranger au français sur un mot connu sans ses accents est douteux", () => {
  // OCR PP-OCRv6 du 8 novembre 2026, algoria-044 : « Zennara Hötels SA »
  assert.equal(jetonDouteux("Hötels"), true);
  assert.equal(jetonDouteux("Opérstion"), true);
  assert.equal(jetonDouteux("Opération"), false);
  assert.equal(jetonDouteux("Hôtels"), false);
  // l'accent omis ou d'usage français n'est pas une mauvaise lecture
  assert.equal(jetonDouteux("telephone"), false);
  assert.equal(jetonDouteux("dépot"), false);
  assert.equal(jetonDouteux("Noël"), false);
  // un nom propre étranger reste un nom propre
  assert.equal(jetonDouteux("Müller"), false);
});

test("une capitale suivie d'un s au dessin d'un 5 est douteuse", () => {
  // OCR frais du staging, dirigeant 50/12 : « Flyers As recto-verso » pour « A5 »
  assert.equal(jetonDouteux("As"), true);
  assert.equal(jetonDouteux("A5"), false);
  // les unités et les sigles restent lus
  for (const t of ["Go", "To", "Mo", "AS", "Il"]) assert.equal(jetonDouteux(t), false, t);
});

test("l'API construit le lexique avant d'écouter, jamais dans la transaction d'un jugement", () => {
  // 29 novembre 2026 : construit au premier mot, il durait 13 s sur une machine chargée ; la
  // base coupait la connexion inactive en transaction (10 s) — « Connection terminated unexpectedly ».
  const demarrage = readFileSync(new URL("../../server.ts", import.meta.url), "utf8");
  const chauffe = demarrage.indexOf("faireLesPreparatifs();");
  assert.ok(chauffe > 0, "server.ts doit appeler faireLesPreparatifs()");
  assert.ok(chauffe < demarrage.indexOf("app.listen("), "avant app.listen");
});
