/**
 * La signature des mises à jour en vol : un canal signé ne part jamais sans
 * elle, une clé qui n'est pas la bonne arrête l'envoi, et rien n'affiche la clé.
 *
 * Les paires d'essai naissent et meurent en mémoire : aucune clé, même
 * d'essai, ne s'écrit sur un disque.
 */
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import {
  canalDeLaCible,
  CIBLES,
  clePublique,
  defautDeCoherence,
  defautDeLaCle,
} from "./signature-en-vol.mjs";

const lire = (chemin) => readFileSync(new URL(`../${chemin}`, import.meta.url), "utf8");
const paire = (bits = 2048, type = "pkcs1") => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: bits });
  return {
    publique: publicKey.export({ type: type === "pkcs1" ? "pkcs1" : "spki", format: "pem" }),
    privee: privateKey.export({ type, format: "pem" }),
  };
};
const A = paire();
const B = paire();

test("la clé du secret et celle de l'application vont ensemble", () => {
  assert.equal(defautDeLaCle(A.privee, A.publique), null);
  // Collée depuis Windows : fins de ligne et ligne vide ne changent pas la clé.
  assert.equal(defautDeLaCle(`${A.privee.replaceAll("\n", "\r\n")}\r\n`, A.publique), null);
});

test("chaque défaut de la clé a sa phrase, et aucune ne montre la clé", () => {
  const cas = [
    [undefined, A.publique, /CAPGO_CLE_SIGNATURE est absent/],
    ["  ", A.publique, /CAPGO_CLE_SIGNATURE est absent/],
    [A.privee, undefined, /publicKey est absente/],
    [B.privee, A.publique, /ne vont pas ensemble/],
    ["n'importe quoi", A.publique, /n'est pas une clé privée/],
    [A.publique, A.publique, /n'est pas une clé privée/],
    [A.privee, "n'importe quoi", /publicKey n'est pas une clé publique/],
    [paire(2048, "pkcs8").privee, A.publique, /n'est pas une clé privée/],
    [paire(3072).privee, A.publique, /2048/],
  ];
  for (const [privee, publique, attendu] of cas) {
    const dit = defautDeLaCle(privee, publique);
    assert.match(dit ?? "", attendu);
    assert.doesNotMatch(dit, /BEGIN|MII/);
  }
});

test("canal signé et clé publique arrivent ensemble, jamais l'un sans l'autre", () => {
  assert.equal(defautDeCoherence(["pilote", "production"], undefined), null);
  assert.equal(defautDeCoherence(["pilote-signe", "production-signe"], A.publique), null);
  // Un canal signé sans clé dans l'application : elle ne vérifierait rien.
  assert.match(defautDeCoherence(["pilote-signe", "production-signe"], undefined), /sans clé/);
  // Une clé sans canal signé : la nouvelle application refuserait les envois en clair.
  assert.match(defautDeCoherence(["pilote", "production"], A.publique), /ancien canal/);
  assert.match(defautDeCoherence(["pilote-signe", "production"], A.publique), /ancien canal/);
});

test("le dépôt est cohérent : canaux des cibles et clé publique de l'application", async () => {
  const canaux = Object.keys(CIBLES).map(canalDeLaCible);
  assert.equal(new Set(canaux).size, canaux.length, "un canal par cible");
  assert.equal(defautDeCoherence(canaux, await clePublique()), null);
});

test("les cibles de l'envoi sont celles que la publication propose", () => {
  const ota = lire(".github/workflows/ota.yml");
  const options = /options: \[([^\]]+)\]/
    .exec(ota)[1]
    .split(",")
    .map((o) => o.trim());
  assert.deepEqual(options.sort(), Object.keys(CIBLES).sort());
});

test("aucun flux ne prend un outil à sa dernière version", () => {
  const dossier = new URL("../.github/workflows/", import.meta.url);
  const fautifs = readdirSync(dossier)
    .filter((f) => /\.ya?ml$/.test(f))
    .filter((f) => readFileSync(new URL(f, dossier), "utf8").includes("@latest"));
  assert.deepEqual(fautifs, []);
});

test("l'outil d'envoi et le greffon sont figés, et l'envoi prend ceux du dépôt", () => {
  const web = JSON.parse(lire("apps/web/package.json"));
  const exacte = /^\d+\.\d+\.\d+$/;
  assert.match(web.dependencies["@capgo/capacitor-updater"], exacte);
  assert.match(web.devDependencies["@capgo/cli"], exacte);
  // La plus ancienne version admise : celle à partir de laquelle la signature est obligatoire.
  const [majeure, mineure, correctif] = web.dependencies["@capgo/capacitor-updater"]
    .split(".")
    .map(Number);
  assert.ok(
    majeure === 8 && (mineure > 51 || (mineure === 51 && correctif >= 23)),
    "greffon trop ancien pour un canal signé",
  );
  const ota = lire(".github/workflows/ota.yml");
  assert.match(ota, /npx --no-install capgo bundle upload/);
});

test("la publication pose la clé en droits fermés, l'emploie et l'efface toujours", () => {
  const ota = lire(".github/workflows/ota.yml");
  const commandes = ota.replace(/^\s*#.*$/gm, "");
  assert.doesNotMatch(commandes, /--no-key|--key-data-v2|--key-vault/);
  assert.match(commandes, /umask 077/);
  assert.match(commandes, /--key-v2 "\$RUNNER_TEMP\/cle-de-signature\.pem"/);
  assert.match(commandes, /if: always\(\)\s+run: rm -f "\$RUNNER_TEMP\/cle-de-signature\.pem"/);
  assert.match(lire(".gitignore"), /^\.capgo_key\*$/m);
});
