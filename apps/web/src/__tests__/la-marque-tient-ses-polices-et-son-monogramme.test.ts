// @vitest-environment node
/**
 * La marque : Inter et IBM Plex Mono, le monogramme rG (UX-13, recette v29).
 *
 * Ce qu'une épreuve sans navigateur peut tenir : les piles de polices annoncent Inter puis IBM Plex Mono ;
 * chaque police déclarée par `polices.css` pointe un fichier qui EXISTE (une police absente retombe en silence
 * sur celle du système, et la marque disparaît sans qu'aucune erreur ne se voie) ; le monogramme rG est un
 * dessin à une couleur, `currentColor`, donc de l'encre sur le papier et du papier sur l'encre selon le thème,
 * jamais d'une couleur décorative écrite en dur. Ce qui reste à un humain : voir le rendu.
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const RACINE = join(SRC, "..");
/** Un chemin « @paquet/nom/fichier » résolu comme le fait le bundler : par le paquet installé, où qu'il soit. */
const chemin = (specifieur: string): string => {
  const [portee, nom, ...reste] = specifieur.split("/");
  const paquet = createRequire(join(RACINE, "package.json")).resolve(
    `${portee}/${nom}/package.json`,
  );
  return join(dirname(paquet), ...reste);
};
const lire = (f: string) => readFileSync(join(SRC, f), "utf8");

describe("la marque tient ses polices et son monogramme (UX-13)", () => {
  it("la pile du texte commence par Inter, celle des chiffres et des comptes par IBM Plex Mono", () => {
    const css = lire("styles.css");
    expect(css).toMatch(/--font-sans:\s*"Inter"/);
    expect(css).toMatch(/--font-mono:\s*"IBM Plex Mono"/);
  });

  it("chaque face déclarée existe sur le disque, et Inter comme IBM Plex Mono en ont au moins une", () => {
    const css = lire("polices.css");
    const faces = [
      ...css.matchAll(
        /font-family:\s*"([^"]+)";[^}]*?url\("(@fontsource(?:-variable)?\/[^"]+)"\)/g,
      ),
    ];
    const familles = new Set(faces.map((m) => m[1]));
    expect(familles.has("Inter")).toBe(true);
    expect(familles.has("IBM Plex Mono")).toBe(true);
    const absentes = faces
      .map((m) => m[2]!)
      .filter((specifieur) => !existsSync(chemin(specifieur)));
    expect(absentes).toEqual([]);
  });

  it("le monogramme rG est un seul tracé en currentColor : il suit l'encre du thème, sans couleur écrite en dur", () => {
    const svg = readFileSync(join(SRC, "assets", "rg-mark.svg"), "utf8");
    expect(svg).toContain('fill="currentColor"');
    expect(svg.match(/<path\b/g)).toHaveLength(1);
    expect(svg).not.toMatch(/(?:fill|stroke|stop-color)="(?!currentColor|none)/i);
    expect(svg).not.toMatch(/style=/i);
  });
});
