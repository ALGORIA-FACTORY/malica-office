/**
 * Une seule image Postgres, figée par son empreinte (11 décembre 2026).
 *
 * `pgvector/pgvector:pg17` est une étiquette flottante : le 8 décembre elle est
 * passée de Debian bookworm (glibc 2.36) à trixie (glibc 2.41), et la base du
 * pilote a hérité d'une version de collation périmée sans qu'aucun fichier du
 * dépôt n'ait changé. La production, la CI et les bancs tournent désormais sur
 * la même image, nommée par sa version ET son empreinte sha256 : une montée
 * d'image devient un changement relu, jamais une surprise au déploiement.
 *
 * infra/compose.yml fait foi ; chaque workflow doit citer la même référence.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const racine = join(dirname(fileURLToPath(import.meta.url)), "..");
const IMAGE = /image:\s*(pgvector\/pgvector\S*)/g;
const images = (fichier) =>
  [...readFileSync(join(racine, fichier), "utf8").matchAll(IMAGE)].map((m) => m[1]);

const [reference, ...autres] = images("infra/compose.yml");

test("compose.yml nomme Postgres par version et empreinte", () => {
  assert.equal(autres.length, 0, "une seule image pgvector dans compose.yml");
  assert.match(reference ?? "", /^pgvector\/pgvector:[\w.-]+@sha256:[0-9a-f]{64}$/);
});

test("chaque workflow utilise l'image de compose.yml", () => {
  const dossier = ".github/workflows";
  const ecarts = readdirSync(join(racine, dossier))
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => images(join(dossier, f)).map((image) => ({ f, image })))
    .filter(({ image }) => image !== reference);
  assert.deepEqual(ecarts, []);
});
