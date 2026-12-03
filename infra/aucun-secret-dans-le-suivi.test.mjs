// Aucun fichier suivi par git ne porte un mot de passe, une chaîne de connexion
// ou une clé avec sa vraie valeur. Un secret commité reste dans l'historique :
// la seule défense est de ne jamais le commiter (le 2 décembre 2026, deux
// fichiers suivis en portaient : outils/comptes-de-parcours.json et un prompt).
//
// Le test relit tout ce que `git ls-files` liste et refuse :
//   - une URL qui porte utilisateur et mot de passe avant l'arobase (hôtes
//     locaux et valeurs factices exceptés) ;
//   - `password`, `mdp`, `motDePasse`, `PGPASSWORD`… = une valeur littérale ;
//   - une clé privée PEM, une clé AWS, un jeton GitHub ou Slack.
// Il n'imprime JAMAIS la valeur trouvée : le fichier, la ligne et le motif.
//
// Une valeur factice évidente passe : un marqueur (CHANGE_ME, <...>, ${...},
// $VAR, ...) ou, à défaut, l'empreinte SHA-256 d'une valeur de la liste
// ci-dessous. La liste est explicite et minimale : l'allonger se décide en
// revue, avec la raison à côté. Ne jamais y mettre un vrai secret.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const RACINE = new URL("../", import.meta.url);

/** Empreintes SHA-256 des valeurs factices connues (jamais la valeur elle-même). */
const VALEURS_FACTICES = new Set([
  "3f93d2f3d45df8a23a897efed5e2cc86d6f7d459be1b7261ceb4c6512fda1d05", // identifiant fictif du prestataire de paiement, test (CLICTOPAY_MOT_DE_PASSE)
  "595c3e976fe08b24517e583c35b9faef3e8bf103c3355fba7c23f972baee47e8", // valeur de l'attribut autoComplete (pas un secret) (password)
  "6a91bd741d263ba10c879750574534b39ee36ca817de05d4321f026656134fbe", // identité d'épreuve fictive (outils/epreuves/socle.mjs) (MDP_PAR_DEFAUT)
  "6d01e7c237befe12fa2b58d859c6a73f6d8e2458a9e15c2040d45eb50c0f19ea", // mot de passe fictif partagé par une cinquantaine de tests de l'API (MDP)
  "a65af7e21f39c00869f9a2e61c5a02cb27e3eda5e47dbdc31d77ecf469fdb1fc", // second mot de passe fictif, test d'authentification (AUTRE_MOT_DE_PASSE)
  "a8a63cd0546edf7a0889ac493120585d3df1f6cafd16e1454957cf7085cc552b", // mot de passe fictif d'une épreuve sur base jetable (motDePasse)
  "ab5df625bc76dbd4e163bed2dd888df828f90159bb93556525c31821b6541d46", // points de suspension d'une commande documentée (PGPASSWORD)
  "e7cf3ef4f17c3999a94f2c6f612e8a888e5b1026878e4e19398b23bd38ec221a", // libellé d'écran, pas un secret (password)
  // Le motif d'écran « current-password » / « new-password » : un attribut HTML.
  sha256("current-password"),
  sha256("new-password"),
]);

/** Hôtes dont une URL à identifiants vise une base locale ou jetable. */
const HOTES_LOCAUX = new Set(["localhost", "127.0.0.1", "postgres", "db", "test.clictopay.com"]);

const MARQUEUR =
  /change_?me|\.\.\.|…|<[^>]+>|\$\{|\{\{|\$[A-Za-z_(]|%[A-Za-z_]+%|\{\d+\}|^x{3,}$|^\*+$/i;
const CLE = "(?:password|passwd|pwd|mot_?de_?passe|motdepasse|mdp)";
const URL_A_IDENTIFIANTS =
  /\b[a-z][a-z0-9+.-]*:\/\/([^\s:/@'"`<>]+):([^\s@'"`<>/]+)@([^\s:/'"`<>]*)/gi;
const VALEUR_LITTERALE = new RegExp(
  "\\b[A-Za-z0-9_]*" + CLE + "[A-Za-z0-9_]*[\"']?\\s*[:=]\\s*[\"'`]([^\"'`\\s]{3,})[\"'`]",
  "gi",
);
const VARIABLE_D_ENVIRONNEMENT = new RegExp(
  "^\\s*(?:export\\s+|set\\s+)?[A-Z0-9_]*(?:PASSWORD|MOT_DE_PASSE|MDP)[A-Z0-9_]*=([^\\s'\"`#]{3,})\\s*$",
  "gm",
);
const CLES_TYPEES = [
  ["cle-privee", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----/g],
  ["cle-aws", /\bAKIA[0-9A-Z]{16}\b/g],
  ["jeton-github", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g],
  ["jeton-slack", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
];

function sha256(valeur) {
  return createHash("sha256").update(valeur).digest("hex");
}

function factice(valeur) {
  return MARQUEUR.test(valeur) || VALEURS_FACTICES.has(sha256(valeur));
}

/**
 * Les motifs de secret d'un texte, sans jamais rendre une valeur.
 * @returns {{ ligne: number, motif: string }[]}
 */
export function chercherLesSecrets(texte, chemin = "") {
  const trouves = [];
  const ligneDe = (index) => texte.slice(0, index).split("\n").length;
  for (const m of texte.matchAll(URL_A_IDENTIFIANTS)) {
    if (HOTES_LOCAUX.has(m[3].toLowerCase()) || factice(m[2])) continue;
    trouves.push({ ligne: ligneDe(m.index), motif: "url-a-identifiants" });
  }
  for (const m of texte.matchAll(VALEUR_LITTERALE)) {
    if (factice(m[1])) continue;
    trouves.push({ ligne: ligneDe(m.index), motif: "mot-de-passe-litteral" });
  }
  if (!/\.(?:ts|tsx|mjs|js|cjs)$/.test(chemin)) {
    for (const m of texte.matchAll(VARIABLE_D_ENVIRONNEMENT)) {
      if (factice(m[1])) continue;
      trouves.push({ ligne: ligneDe(m.index), motif: "variable-d-environnement" });
    }
  }
  for (const [motif, re] of CLES_TYPEES) {
    for (const m of texte.matchAll(re)) trouves.push({ ligne: ligneDe(m.index), motif });
  }
  return trouves;
}

const BINAIRE =
  /\.(?:png|jpe?g|webp|ico|woff2?|pdf|zip|gz|jks|apk|aab|mp4|ttf|otf)$|(?:^|\/)package-lock\.json$/;

test("aucun fichier suivi par git ne porte un secret avec sa valeur", () => {
  const suivis = execFileSync("git", ["ls-files", "-z"], { cwd: RACINE, encoding: "utf8" })
    .split("\0")
    .filter((f) => f && !BINAIRE.test(f));
  const fautes = [];
  for (const f of suivis) {
    let texte;
    try {
      texte = readFileSync(new URL(f, RACINE), "utf8");
    } catch {
      continue; // supprimé de l'arbre de travail, encore suivi
    }
    for (const { ligne, motif } of chercherLesSecrets(texte, f))
      fautes.push(`${f}:${ligne} ${motif}`);
  }
  assert.deepEqual(
    fautes,
    [],
    "un secret suivi par git : le sortir du suivi, le tourner, le lire d'une variable ou d'un fichier ignoré",
  );
});

// Les valeurs ci-dessous sont assemblées à l'exécution : ce fichier est lui-même scanné.
const faux = (...morceaux) => morceaux.join("");

test("la garde attrape un faux secret, sans jamais le rendre", () => {
  const url = faux(
    "postgres",
    "://",
    "alice",
    ":",
    "Zx9kLm2Qw8",
    "@",
    "db.prod.example.net",
    "/app",
  );
  const litteral = faux("motDe", "Passe", ' = "', "Zx9kLm2Qw8Rt", '"');
  const env = faux("DB_", "PASSWORD", "=", "Zx9kLm2Qw8Rt");
  const cle = faux("-----BEGIN ", "RSA PRIVATE ", "KEY-----");
  for (const [texte, chemin, motif] of [
    [url, "a.ts", "url-a-identifiants"],
    [litteral, "a.ts", "mot-de-passe-litteral"],
    [env, "a.sh", "variable-d-environnement"],
    [cle, "a.pem", "cle-privee"],
  ]) {
    const trouves = chercherLesSecrets(`ligne vide\n${texte}\n`, chemin);
    assert.deepEqual(trouves, [{ ligne: 2, motif }]);
    assert.ok(!JSON.stringify(trouves).includes("Zx9kLm2Qw8"));
  }
});

test("la garde laisse passer les valeurs factices évidentes", () => {
  const ok = [
    faux("postgres", "://", "malica_api", ":", "${DB_MOT_DE_PASSE}", "@", "db.prod.example.net"),
    faux("postgres", "://", "u", ":", "p", "@", "localhost", "/malica"),
    faux("motDe", "Passe", ': "', "CHANGE", "_ME", '"'),
    faux("$env:", "PGPASSWORD", " = '<MOT_DE_PASSE_LOCAL>'"),
    faux("DB_", "PASSWORD", "=", "$DB_PASSWORD"),
    faux("password", ": z.string().min(8)"),
    faux("passage", ' = "en cours"'),
  ];
  for (const texte of ok)
    assert.deepEqual(chercherLesSecrets(texte, "a.sh"), [], texte.length + " car.");
});
