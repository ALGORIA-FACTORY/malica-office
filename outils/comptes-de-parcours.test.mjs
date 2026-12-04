/**
 * Les comptes de parcours vivent dans UN modèle suivi
 * (outils/comptes-de-parcours.exemple.json) lu par UN lecteur
 * (outils/comptes-de-parcours.mjs). Le vrai mot de passe n'est jamais suivi.
 *
 * Jusqu'au 18 septembre 2026, le mot de passe et les deux adresses étaient
 * recopiés dans quatre fichiers — Playwright, Maestro, captures.mjs et le jeu de
 * données. Changer l'un sans les autres cassait un parcours sans rien dire
 * (dette D6). Ce test refuse toute copie dans le code suivi par git. Il tourne
 * sans le vrai mot de passe (modèle) ; avec lui (variable ou fichier local), il
 * vérifie aussi que le mot de passe n'est recopié nulle part.
 *
 *   node --test outils/comptes-de-parcours.test.mjs
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { chargerComptes } from "./comptes-de-parcours.mjs";

const RACINE = new URL("../", import.meta.url);
const reel = (() => {
  try {
    const c = chargerComptes();
    return c.motDePasse.startsWith("CHANGE_ME") ? null : c;
  } catch {
    return null; // pas de vrai mot de passe sur ce poste : on teste avec le modèle
  }
})();
const comptes = reel ?? chargerComptes({ MALICA_COMPTES_MODELE: "1" });
const SECRETS = [comptes.dirigeant.email, comptes.expert.email, ...(reel ? [reel.motDePasse] : [])];
const EXEMPTES = new Set([
  "outils/comptes-de-parcours.exemple.json",
  "outils/comptes-de-parcours.test.mjs",
]);
const CODE = /\.(ts|tsx|mjs|js|cjs|yaml|yml|json|sh|ps1)$/;

test("le vrai fichier de comptes n'est pas suivi par git", () => {
  const suivis = execFileSync("git", ["ls-files"], { cwd: RACINE, encoding: "utf8" }).split("\n");
  assert.ok(!suivis.includes("outils/comptes-de-parcours.json"));
});

test("le modèle ne porte qu'un mot de passe factice", () => {
  assert.equal(
    chargerComptes({ MALICA_COMPTES_MODELE: "1" }).motDePasse.startsWith("CHANGE_ME"),
    true,
  );
});

// Le modèle sert tel quel en CI (MALICA_COMPTES_MODELE=1) : l'inscription doit
// l'accepter, sinon le jeu de données échoue à la première connexion.
test("le mot de passe du modèle passe la règle d'inscription de l'API", () => {
  // La règle se lit à la source : un nombre écrit dans app.ts, ou la constante partagée
  // qu'il nomme (`LONGUEUR_MIN_DU_MOT_DE_PASSE`, `packages/socle/src/ports/auth.ts`).
  const app = readFileSync(new URL("apps/api/src/app.ts", RACINE), "utf8");
  const borne = /motDePasse:\s*z\s*\.string\(\)\s*\.min\(\s*([A-Za-z_]\w*|\d+)/.exec(app)?.[1];
  const auth = readFileSync(new URL("packages/socle/src/ports/auth.ts", RACINE), "utf8");
  const minimum = /^\d+$/.test(borne ?? "")
    ? Number(borne)
    : Number(new RegExp(`export const ${borne} = (\\d+)`).exec(auth)?.[1]);
  assert.ok(minimum > 0, "règle d'inscription introuvable dans apps/api/src/app.ts");
  assert.ok(chargerComptes({ MALICA_COMPTES_MODELE: "1" }).motDePasse.length >= minimum);
});

test("aucun fichier de code ne recopie un compte de parcours", () => {
  const suivis = execFileSync("git", ["ls-files"], { cwd: RACINE, encoding: "utf8" })
    .split("\n")
    .filter((f) => CODE.test(f) && !EXEMPTES.has(f));
  const copies = [];
  for (const f of suivis) {
    let texte;
    try {
      texte = readFileSync(new URL(f, RACINE), "utf8");
    } catch {
      continue; // supprimé de l'arbre de travail, encore suivi
    }
    for (const s of SECRETS) if (texte.includes(s)) copies.push(`${f} : ${s}`);
  }
  assert.deepEqual(copies, []);
});
