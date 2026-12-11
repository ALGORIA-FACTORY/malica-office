/**
 * Une seule image Postgres, figée par son empreinte, tirée de NOTRE registre
 * (11 décembre 2026).
 *
 * `pgvector/pgvector:pg17` est une étiquette flottante : le 8 décembre elle est
 * passée de Debian bookworm (glibc 2.36) à trixie (glibc 2.41), et la base du
 * pilote a hérité d'une version de collation périmée sans qu'aucun fichier du
 * dépôt n'ait changé. Le même soir, une panne d'authentification de Docker Hub
 * a rendu la CI rouge sans aucun changement de code.
 *
 * Depuis : l'image est recopiée à l'octet près sur GHCR (job `image-postgres`
 * de ci.yml), et la production, la CI et les bancs la nomment par version ET
 * empreinte sha256. infra/compose.yml fait foi ; chaque workflow cite la même
 * étiquette et la même empreinte, avec ses identifiants de registre.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const racine = join(dirname(fileURLToPath(import.meta.url)), "..");
const lire = (fichier) => readFileSync(join(racine, fichier), "utf8");
const POSTGRES = /^\s+image:\s*(\S*(?:pgvector|malica-postgres)\S*)$/gm;
const images = (texte) => [...texte.matchAll(POSTGRES)].map((m) => m[1]);

const compose = images(lire("infra/compose.yml"));
const reference = /^\$\{REGISTRE\}\/malica-postgres:([\w.-]+@sha256:[0-9a-f]{64})$/.exec(
  compose[0] ?? "",
)?.[1];

test("compose.yml tire Postgres du registre du dépôt, par version et empreinte", () => {
  assert.equal(compose.length, 1, "une seule image Postgres dans compose.yml");
  assert.ok(reference, `référence inattendue : ${compose[0]}`);
});

test("chaque workflow tire la même image du miroir GHCR, avec ses identifiants", () => {
  const dossier = ".github/workflows";
  const attendue = `ghcr.io/algoria-factory/malica-postgres:${reference}`;
  const ecarts = [];
  for (const f of readdirSync(join(racine, dossier)).filter((x) => /\.ya?ml$/.test(x))) {
    const texte = lire(join(dossier, f));
    for (const image of images(texte)) {
      if (image !== attendue) ecarts.push({ f, image });
    }
    const services = texte.split(`image: ${attendue}`).length - 1;
    const identifiants = (
      texte.match(/credentials:\n\s+username: \$\{\{ github\.actor \}\}/g) ?? []
    ).length;
    if (services !== identifiants) ecarts.push({ f, services, identifiants });
  }
  assert.deepEqual(ecarts, []);
});
