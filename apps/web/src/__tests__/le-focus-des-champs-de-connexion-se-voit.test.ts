// @vitest-environment node
/**
 * Le focus des champs de connexion se voit (recette H, H-11).
 *
 * `/auth`, Tab jusqu'à l'adresse : `outline: none`, une bordure de 1 px qui change de teinte et
 * une ombre à 24 % — presque rien sur le fond sombre. Le champ porte maintenant, au clavier,
 * le même anneau de 2 px que les autres commandes de la page (`.cx-submit`, `.cx-eye`…).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "..", "styles-connexion.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** Les déclarations des règles dont un sélecteur est exactement `sel`. */
const declarations = (sel: string) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => m[1]!.split(",").some((s) => s.trim() === sel))
    .map((m) => m[2]!)
    .join(";");

describe("le focus des champs de connexion se voit (H-11)", () => {
  it("au clavier, le champ porte l'anneau de 2 px des autres commandes de la page", () => {
    const champ = declarations(".cx-input:focus-visible");
    const bouton = declarations(".cx-submit:focus-visible");
    const anneau = /outline\s*:\s*([^;]+)/;
    expect(anneau.exec(champ)?.[1]?.trim()).toMatch(/^2px solid var\(--[\w-]+\)$/);
    expect(anneau.exec(champ)?.[1]?.trim()).toBe(anneau.exec(bouton)?.[1]?.trim());
  });
});
