/**
 * Le Caddyfile route vers l'API exactement les chemins que le relais de
 * développement (`apps/web/relais-api.ts`) lui donne. Deux listes, un seul
 * sens : si l'une bouge sans l'autre, une route marche sur le poste et pas en
 * production — ce test le dit avant.
 *
 *   node --test infra/caddy/Caddyfile.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const RACINE = new URL("../../", import.meta.url);
const relais = readFileSync(new URL("apps/web/relais-api.ts", RACINE), "utf8");
const caddyfile = readFileSync(new URL("infra/caddy/Caddyfile", RACINE), "utf8");
const appApi = readFileSync(new URL("apps/api/src/app.ts", RACINE), "utf8");

/** Les entrées `{ base, exact }` du relais, lues telles qu'écrites. */
function cheminsDuRelais() {
  const bloc = /const CHEMINS[^=]*=\s*\[([\s\S]*?)\n\];/.exec(relais);
  assert.ok(bloc, "CHEMINS introuvable dans relais-api.ts");
  const entrees = [...bloc[1].matchAll(/base:\s*"([^"]+)",\s*exact:\s*(true|false)/g)];
  assert.ok(entrees.length > 0, "aucune entrée lue dans CHEMINS");
  return entrees.map(([, base, exact]) => ({ base, exact: exact === "true" }));
}

/** Ce que le relais envoie à l'API : les sous-chemins toujours, le chemin nu si exact. */
function attendus() {
  return new Set(
    cheminsDuRelais().flatMap(({ base, exact }) => (exact ? [base, `${base}/*`] : [`${base}/*`])),
  );
}

/** Les chemins du matcher `@api` du Caddyfile. */
function cheminsDuCaddyfile() {
  const bloc = /@api\s*\{([\s\S]*?)\}/.exec(caddyfile);
  assert.ok(bloc, "matcher @api introuvable dans le Caddyfile");
  return new Set(
    bloc[1]
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.startsWith("path "))
      .flatMap((l) => l.slice("path ".length).trim().split(/\s+/)),
  );
}

test("le Caddyfile route vers l'API les mêmes chemins que le relais de développement", () => {
  const relaisSet = attendus();
  const caddySet = cheminsDuCaddyfile();
  const manquants = [...relaisSet].filter((c) => !caddySet.has(c));
  const enTrop = [...caddySet].filter((c) => !relaisSet.has(c));
  assert.deepEqual(
    { manquants, enTrop },
    { manquants: [], enTrop: [] },
    "relais-api.ts et infra/caddy/Caddyfile divergent",
  );
});

/*
 * Audit de sécurité du 6 novembre 2026, constats S1 et S12
 * (`MEMOIRE-DU-PROJET.md`) : `/exports/:id/contenu` partait au
 * serveur web, et la CSP de Caddy, posée sur toute réponse, aurait écrasé la
 * CSP `sandbox` que l'API pose sur les octets d'une pièce ou d'un export.
 */
test("les exports gardés vont à l'API (S12)", () => {
  assert.ok(cheminsDuCaddyfile().has("/exports/*"));
});

test("la CSP du site est un défaut : elle n'écrase pas celle que l'API pose (S1)", () => {
  const bloc = /\n\theader\s*\{([\s\S]*?)\n\t\}/.exec(caddyfile);
  assert.ok(bloc, "bloc header introuvable dans le Caddyfile");
  const csp = bloc[1]
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => /^[?+]?Content-Security-Policy\b/.test(l));
  assert.equal(csp.length, 1, "une seule ligne Content-Security-Policy");
  assert.ok(
    csp[0].startsWith("?Content-Security-Policy "),
    "« ?Content-Security-Policy » : posée seulement si l'API n'en a pas posé",
  );
  // Audit du 23 novembre 2026 : un script injecté ne charge ni n'envoie rien ailleurs.
  assert.match(csp[0], /script-src 'self'/);
  assert.match(csp[0], /connect-src 'self'/);
  // Google Identity Services, et seulement lui : ni joker, ni domaine entier.
  assert.match(csp[0], /script-src [^;]*https:\/\/accounts\.google\.com\/gsi\/client/);
  assert.doesNotMatch(csp[0], /\*\.google|googleapis\.com|https:\/\/accounts\.google\.com[;\s]/);
  assert.doesNotMatch(csp[0], /unsafe-eval/);
});

test("l'écran de connexion /auth reste au site, ses sous-chemins vont à l'API", () => {
  const caddySet = cheminsDuCaddyfile();
  assert.ok(caddySet.has("/auth/*"));
  assert.ok(!caddySet.has("/auth"));
});

/**
 * Les chemins que `apps/api/src/app.ts` enregistre : `app.get/post/put/delete/
 * patch/all("/chemin", …)` et `app.use("/prefixe", …)`. Un `app.use(fonction)`
 * sans chemin n'est pas une route.
 */
function routesDeLApi() {
  const routes = [
    ...appApi.matchAll(/\bapp\.(get|post|put|delete|patch|all|use)\(\s*(["'`])(\/[^"'`]*)\2/g),
  ].map(([, methode, , chemin]) => ({ methode, chemin }));
  assert.ok(routes.length >= 15, `trop peu de routes lues dans app.ts (${routes.length})`);
  return routes;
}

/** Un chemin Express est-il atteint par un des motifs `path` de Caddy ? */
function couvert({ methode, chemin }, motifs) {
  const racine = chemin.replace(/\/$/, "");
  if (methode !== "use" && motifs.has(racine)) return true;
  return [...motifs].some((m) => {
    if (!m.endsWith("/*")) return false;
    const prefixe = m.slice(0, -2);
    return racine.startsWith(`${prefixe}/`) || (methode === "use" && racine === prefixe);
  });
}

/*
 * 13 novembre 2026, constat A1 : `POST /impressions` répondait 404 en
 * production, le matcher `@api` ne le listait pas. Le test précédent ne
 * comparait le Caddyfile qu'au relais de développement : une route ajoutée à
 * l'API et oubliée des deux listes passait. Ici la source est l'API elle-même.
 */
test("toute route de l'API est routée par le matcher @api du Caddyfile", () => {
  const motifs = cheminsDuCaddyfile();
  const orphelines = routesDeLApi()
    .filter((r) => !couvert(r, motifs))
    .map((r) => `${r.methode.toUpperCase()} ${r.chemin}`);
  assert.deepEqual(orphelines, [], "routes de app.ts que Caddy enverrait au serveur web (404)");
});

test("le relais de développement couvre toute route de l'API", () => {
  const motifs = attendus();
  const orphelines = routesDeLApi()
    .filter((r) => !couvert(r, motifs))
    .map((r) => `${r.methode.toUpperCase()} ${r.chemin}`);
  assert.deepEqual(orphelines, [], "routes de app.ts absentes de relais-api.ts");
});

/*
 * Les liens d'app et le partage des identifiants (22 décembre 2026) : Android
 * lit ce fichier pour croire que le domaine et l'app sont au même
 * propriétaire. Un paquet mal écrit, et rien ne se vérifie, sans erreur.
 */
test("assetlinks.json est servi et désigne l'app Android", () => {
  // `{{.Host}}` est rendu par Caddy (`templates`) : l'hôte de la requête.
  const gabarit = readFileSync(new URL("infra/caddy/well-known/assetlinks.json", RACINE), "utf8");
  const liens = JSON.parse(gabarit.replaceAll("{{.Host}}", "pilote.example.test"));
  const gradle = readFileSync(new URL("android/app/build.gradle", RACINE), "utf8");
  const paquet = /applicationId\s+"([^"]+)"/.exec(gradle)?.[1];
  assert.ok(paquet, "applicationId introuvable dans build.gradle");
  assert.equal(liens.length, 2);
  const [declaration, site] = liens;
  // Le site se désigne lui-même : sans cette déclaration, Google ne relie pas
  // ses identifiants à ceux de l'app (developers.google.com/identity/credential-sharing).
  assert.deepEqual(site, {
    relation: ["delegate_permission/common.get_login_creds"],
    target: { namespace: "web", site: "https://pilote.example.test" },
  });
  assert.equal(declaration.target.namespace, "android_app");
  assert.equal(declaration.target.package_name, paquet);
  assert.deepEqual([...declaration.relation].sort(), [
    "delegate_permission/common.get_login_creds",
    "delegate_permission/common.handle_all_urls",
  ]);
  for (const empreinte of declaration.target.sha256_cert_fingerprints) {
    assert.match(empreinte, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  }
  assert.match(caddyfile, /handle \/\.well-known\/assetlinks\.json \{[\s\S]*?templates \{/);
});
