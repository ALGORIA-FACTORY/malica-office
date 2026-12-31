/**
 * Zéro verdict écrit par l'IA : tout verdict vient du moteur déterministe.
 *
 * ================================================================= POURQUOI
 *
 * La règle de la maison : l'IA ne rend jamais de verdict comptable ou
 * réglementaire ; un moteur déterministe valide. Jusqu'ici la règle tenait par
 * construction (`rendreVerdict` est une fonction pure des contrôles) mais
 * aucune épreuve ne la gardait : le jour où quelqu'un ferait lire un modèle
 * dans le moteur, ou ajouterait un champ « conforme » à la sortie du lecteur,
 * rien ne rougirait. Cette épreuve cherche, dans le code, les quatre chemins
 * par lesquels un verdict d'IA pourrait entrer, et en attend zéro.
 *
 *   1. Le moteur du verdict n'atteint aucun modèle : la fermeture des
 *      imports de `scan/controles.ts` et de `socle/verdicts.ts` ne contient
 *      ni client de modèle ni appel réseau.
 *   2. Aucun client de modèle ne dit, ne calcule ni ne pose un verdict : ni
 *      `rendreVerdict`, ni `analyse_poser`, ni la phrase d'un verdict.
 *   3. Le contrat que le modèle remplit (`extract.v1`) n'a aucun champ qui
 *      ressemble à un verdict : il livre des FAITS lus, jamais un jugement.
 *   4. Le seul chemin vers `capture.analyses.verdict` est `poserLeJugement`,
 *      qui reçoit la valeur de `jugerLaLecture` (donc de `rendreVerdict`) ;
 *      et le vocabulaire est fermé, côté code comme côté base.
 *
 * Statique, sans base : elle tourne partout.
 *
 *   node --experimental-strip-types --test src/l-ia-ne-rend-pas-de-verdict.test.ts
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { ExtractV1 } from "@malica/socle/contracts/extract.v1";
import { codeDuVerdict } from "@malica/socle/verdicts";

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = resolve(ICI, "../../..");
const SOCLE = join(RACINE, "packages/socle/src");

const lire = (f: string) => readFileSync(f, "utf8");

/** Les sources, sans épreuves ni fichiers de données. */
function sources(dossier: string): string[] {
  const sortie: string[] = [];
  for (const nom of readdirSync(dossier)) {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) {
      if (nom === "node_modules") continue;
      sortie.push(...sources(chemin));
    } else if (nom.endsWith(".ts") && !nom.endsWith(".test.ts")) {
      sortie.push(chemin);
    }
  }
  return sortie;
}

/** Le fichier qu'un import désigne, ou null (paquet externe, type seul). */
function cible(depuis: string, spec: string): string | null {
  let f: string | null = null;
  if (spec.startsWith("./") || spec.startsWith("../")) f = resolve(dirname(depuis), spec);
  else if (spec.startsWith("@malica/socle/")) {
    f = join(SOCLE, `${spec.slice("@malica/socle/".length)}.ts`);
  } else if (spec === "@malica/socle") f = join(SOCLE, "index.ts");
  if (f === null) return null;
  return existsSync(f) ? f : null;
}

/** Les imports d'un fichier, types compris : un import de type est déjà un lien. */
function imports(f: string): string[] {
  const src = lire(f);
  const specs = [...src.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]!);
  return specs.flatMap((s) => {
    const c = cible(f, s);
    return c ? [c] : [];
  });
}

/** Tout ce qu'un fichier atteint par ses imports, lui compris. */
function fermeture(depart: string): Set<string> {
  const vus = new Set<string>();
  const pile = [depart];
  while (pile.length > 0) {
    const f = pile.pop()!;
    if (vus.has(f)) continue;
    vus.add(f);
    pile.push(...imports(f));
  }
  return vus;
}

/**
 * Un client de modèle : un fichier qui parle à un fournisseur. Reconnu à son
 * contenu (hôte ou chemin d'API), jamais à son nom — un fichier renommé reste
 * un client. Un `fetch` injecté compte aussi : `(deps.fetch ?? fetch)(url)`.
 */
const MARQUES_DE_CLIENT =
  /api\.anthropic\.com|api\.deepseek\.com|\/v1\/messages|\/chat\/completions|\/v1\/completions|\bfetch\s*[()]/;

const api = (...p: string[]) => join(ICI, ...p);

describe("l'IA ne rend pas de verdict", () => {
  const moteur = [api("scan/controles.ts"), join(SOCLE, "verdicts.ts")];

  it("les fichiers du moteur existent (l'épreuve ne garde pas du vide)", () => {
    for (const f of moteur) assert.ok(existsSync(f), `${relative(RACINE, f)} introuvable`);
  });

  it("le moteur du verdict n'atteint ni modèle ni réseau", () => {
    for (const depart of moteur) {
      for (const f of fermeture(depart)) {
        const marque = lire(f).match(MARQUES_DE_CLIENT);
        assert.equal(
          marque,
          null,
          `${relative(RACINE, depart)} atteint ${relative(RACINE, f)}, qui parle à un modèle ou au réseau (${marque?.[0]})`,
        );
      }
    }
  });

  const clients = sources(api("malica")).filter((f) => MARQUES_DE_CLIENT.test(lire(f)));

  it("l'épreuve voit bien les clients de modèle (elle ne cherche pas dans le vide)", () => {
    const noms = clients.map((f) => relative(api(), f));
    for (const attendu of ["malica/lecture/claude.ts", "malica/lecture/google-docai.ts"]) {
      assert.ok(
        noms.includes(attendu),
        `${attendu} devrait être reconnu comme client : ${noms.join(", ")}`,
      );
    }
  });

  it("aucun client de modèle ne dit, ne calcule ni ne pose un verdict", () => {
    const INTERDIT =
      /rendreVerdict|analyse_poser|poserLeJugement|jugerLaLecture|à comptabiliser|à rejeter|anomalie à signaler|à rapprocher/;
    for (const f of clients) {
      const m = lire(f).match(INTERDIT);
      assert.equal(m, null, `${relative(RACINE, f)} écrit un verdict (${m?.[0]})`);
    }
  });

  it("le contrat que le modèle remplit ne porte aucun champ de verdict", () => {
    const VERDICT =
      /verdict|conform|valid|accept|rejet|comptabilis|autoris|anomal|approuv|decision/i;
    const trouves: string[] = [];
    const parcourir = (z: unknown, chemin: string): void => {
      const d = (z as { _def?: Record<string, unknown> })._def;
      if (!d) return;
      const shape =
        typeof d["shape"] === "function" ? (d["shape"] as () => Record<string, unknown>)() : null;
      if (shape) {
        for (const [cle, v] of Object.entries(shape)) {
          if (VERDICT.test(cle)) trouves.push(`${chemin}.${cle}`);
          parcourir(v, `${chemin}.${cle}`);
        }
      }
      for (const suite of ["innerType", "type", "schema"] as const) {
        if (d[suite]) parcourir(d[suite], chemin);
      }
    };
    parcourir(ExtractV1, "extract.v1");
    assert.deepEqual(trouves, [], "des champs de jugement dans la sortie du lecteur");
  });

  it("le contrat est bien parcouru (il porte des champs lus)", () => {
    const cles = Object.keys(ExtractV1.shape);
    assert.ok(cles.includes("issuer") && cles.includes("document_date"), cles.join(","));
  });

  it("le verdict ne se pose que par poserLeJugement, avec la valeur du moteur", () => {
    const appels = sources(ICI).filter((f) => lire(f).includes("analyse_poser"));
    assert.deepEqual(
      appels.map((f) => relative(ICI, f)),
      ["scan/analyse.ts"],
      "un autre chemin pose un verdict en base",
    );
    const analyse = lire(api("scan/analyse.ts"));
    // Le $6 de `analyse_poser` reçoit `j.verdict`, et `j.verdict` vient du juge.
    assert.match(analyse, /JSON\.stringify\(j\.controles\),\s*j\.verdict,/);
    assert.match(analyse, /const sansChange = jugerLaLecture\(/);
    assert.match(
      analyse,
      /const \{ normalisation, controles, verdict, motifs \} =\s*!devise \|\| devise === org\.currency\s*\? sansChange\s*: jugerLaLecture\(/,
    );
    assert.match(analyse, /const \{ verdict, motifs \} = rendreVerdict\(controles\);/);
  });

  it("le vocabulaire du verdict est fermé : les cinq phrases, rien d'autre, côté code et côté base", () => {
    const controles = lire(api("scan/controles.ts"));
    const phrases = [
      ...controles.matchAll(
        /"(à comptabiliser(?: avec réserve)?|à rapprocher|à rejeter|anomalie à signaler)"/g,
      ),
    ].map((m) => m[1]!);
    const attendu = [
      "anomalie à signaler",
      "à comptabiliser",
      "à comptabiliser avec réserve",
      "à rapprocher",
      "à rejeter",
    ];
    assert.deepEqual([...new Set(phrases)].sort(), attendu);
    for (const p of attendu) assert.notEqual(codeDuVerdict(p), null, `${p} sans code`);
    assert.equal(codeDuVerdict("conforme à la loi"), null);
    assert.equal(codeDuVerdict("validé par l'IA"), null);

    // La base refuse toute autre phrase (contrainte nommée, jamais retirée).
    const dossier = join(RACINE, "db/migrations");
    const migrations = readdirSync(dossier).filter((n) => n.endsWith(".sql"));
    const portant = migrations.find((n) =>
      lire(join(dossier, n)).includes("analyses_verdict_connu"),
    );
    assert.ok(portant, "la contrainte analyses_verdict_connu a disparu des migrations");
    const sql = lire(join(dossier, portant));
    for (const p of attendu) assert.ok(sql.includes(`'${p}'`), `la base ne connaît pas « ${p} »`);
  });
});
