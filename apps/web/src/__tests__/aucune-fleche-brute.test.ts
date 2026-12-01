/**
 * Recette du 27 novembre 2026 (UX-21) : en arabe, trois flèches « → » des liens de l'accueil du cabinet restaient
 * tournées vers la droite. Un glyphe `→` ne se retourne pas tout seul : tout affichage passe par `<Fleche />`, qui
 * porte la variante `rtl:`. Un `→` dans un texte rendu (hors commentaire) échoue ici.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

function fichiers(dossier: string): string[] {
  return readdirSync(dossier).flatMap((nom) => {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return nom === "__tests__" ? [] : fichiers(chemin);
    return /\.tsx$/.test(nom) && !/\.test\.tsx$/.test(nom) ? [chemin] : [];
  });
}

/** Le code d'un fichier, sans ses commentaires de bloc ni de ligne. */
const sansCommentaires = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");

describe("une flèche affichée se retourne en arabe (UX-21)", () => {
  it("aucun « → » dans un texte rendu : on emploie <Fleche />", () => {
    const fautes: string[] = [];
    for (const f of fichiers(SRC)) {
      if (f.endsWith(`${join("components", "malica", "fleche.tsx")}`)) continue;
      sansCommentaires(readFileSync(f, "utf8"))
        .split("\n")
        .forEach((ligne, i) => {
          if (ligne.includes("→")) fautes.push(`${f.slice(SRC.length + 1)}:${i + 1}`);
        });
    }
    expect(fautes).toEqual([]);
  });

  it("<Fleche /> se retourne par la variante `rtl:` de la feuille", () => {
    expect(readFileSync(join(SRC, "components/malica/fleche.tsx"), "utf8")).toContain(
      "rtl:-scale-x-100",
    );
  });
});
