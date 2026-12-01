// @vitest-environment node
/**
 * Aucune panne inscrite quand rien n'a raté — TOU-22, recette du 27 novembre 2026.
 *
 * `texteDeLErreur` tient tout ce qu'on lui donne pour une panne : une référence neuve et une ligne au
 * journal des pannes de la tour, `null` compris. Un écran qui l'appelle sur `mutation.error` à CHAQUE
 * rendu, sans avoir lu `isError`, inscrit donc une fausse panne par rendu (le bouton « Télécharger le
 * dossier » de chaque carte de la bibliothèque : « Panne d'écran · bibliothèque · object : null »).
 *
 * Cette épreuve lit le code des écrans, sans ses commentaires : chaque `texteDeLErreur(x.error, …)` doit
 * être gardé, dans les huit lignes qui le précèdent, par `x.isError` ou par un test de `x.error`
 * (`x.error ?`, `x.error &&`, `x.error !== null`).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const RACINE = join(__dirname, "..");
const COUCHES = ["components", "routes", "hooks"];

function fichiers(dossier: string): string[] {
  return readdirSync(dossier).flatMap((nom) => {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return nom === "__tests__" ? [] : fichiers(chemin);
    return /\.(ts|tsx)$/.test(nom) && !/\.test\.tsx?$/.test(nom) ? [chemin] : [];
  });
}

/** Le code sans ses commentaires, ligne pour ligne (les numéros restent ceux du fichier). */
function sansCommentaires(source: string): string[] {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
    .split("\n")
    .map((l) => l.replace(/\/\/.*$/, ""));
}

/** Les appels non gardés : `fichier:ligne` de chaque `texteDeLErreur(x.error …)` sans garde. */
export function appelsNonGardes(chemin: string, source: string): string[] {
  const lignes = sansCommentaires(source);
  const sortie: string[] = [];
  lignes.forEach((ligne, i) => {
    const appel = /texteDeLErreur\(([^,]*)/.exec(ligne);
    if (!appel) return;
    const idents = [...(appel[1] ?? "").matchAll(/([A-Za-z_$][\w$]*)\.error\b/g)].map((m) => m[1]!);
    for (const id of idents) {
      const fenetre = lignes.slice(Math.max(0, i - 8), i + 1).join("\n");
      const garde = new RegExp(
        `\\b${id}\\.isError\\b|\\b${id}\\.error\\s*(\\?\\?|\\?|&&|!==|!=)(?!\\s*\\.)`,
      );
      if (!garde.test(fenetre)) sortie.push(`${chemin}:${i + 1} (${id}.error)`);
    }
  });
  return sortie;
}

describe("une panne se dit quand il y en a une", () => {
  it("chaque texteDeLErreur(x.error) est gardé par x.isError ou par un test de x.error", () => {
    const fautes = COUCHES.flatMap((c) =>
      fichiers(join(RACINE, c)).flatMap((f) =>
        appelsNonGardes(relative(RACINE, f), readFileSync(f, "utf8")),
      ),
    );
    expect(fautes).toEqual([]);
  });

  it("reconnaît l'appel non gardé qui a produit les fausses pannes de la bibliothèque", () => {
    const avant = [
      "const message =",
      '  telecharger.error instanceof Error && telecharger.error.message.startsWith("cab.biblio.")',
      "    ? t(telecharger.error.message)",
      '    : texteDeLErreur(telecharger.error, "bibliothèque", t("cab.biblio.error"));',
    ].join("\n");
    expect(appelsNonGardes("telecharger.tsx", avant)).toEqual([
      "telecharger.tsx:4 (telecharger.error)",
    ]);
    const apres = 'const m = x.isError ? texteDeLErreur(x.error, "ou", "defaut") : null;';
    expect(appelsNonGardes("ok.tsx", apres)).toEqual([]);
  });
});
