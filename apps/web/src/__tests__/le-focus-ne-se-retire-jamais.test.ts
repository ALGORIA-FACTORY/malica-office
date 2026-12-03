// @vitest-environment node
/**
 * Le focus clavier ne se retire jamais (UX-03, recette v29 : « focus visible »).
 *
 * `styles-pme.css` le dit en toutes lettres : « Il est visible, et il n'est jamais retiré. » Or un champ qui
 * pose `outline: none` pour se fondre dans la pastille qui l'entoure (la recherche d'une société, d'un type de
 * pièce, d'un rayon, la saisie du chat) l'emporte sur la règle générale `:focus-visible` — elle est moins
 * spécifique — et la personne qui tabule ne voit plus où elle est.
 *
 * La règle tenue ici, sur TOUTES les feuilles de style : tout sélecteur qui retire le contour d'un élément doit
 * être remplacé, par une règle du même élément en `:focus` / `:focus-visible`, ou de son conteneur en
 * `:focus-within`, qui pose un contour, une ombre ou une bordure. Un retrait sans remplaçant est une faute.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const FEUILLES = readdirSync(SRC)
  .filter((f) => /^styles.*\.css$/.test(f))
  .map((f) => ({ f, css: readFileSync(join(SRC, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "") }));

interface Regle {
  fichier: string;
  selecteur: string;
  declarations: string;
}

const REGLES: Regle[] = FEUILLES.flatMap(({ f, css }) =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) =>
    m[1]!
      .split(",")
      .map((s) => s.trim().replace(/^@media[^{]*$/, ""))
      .filter(Boolean)
      .map((selecteur) => ({ fichier: f, selecteur, declarations: m[2]! })),
  ),
);

const RETIRE = /(?:^|[;\s])outline\s*:\s*(?:none|0)\s*(?:;|$|!)/;
const MONTRE =
  /(?:^|[;\s])(?:outline\s*:\s*(?!none|0\b)|box-shadow\s*:\s*(?!none)|border(?:-[a-z]+)?-color\s*:)/;
const FOCUS = /:(?:focus|focus-visible|focus-within)$/;

/** Le conteneur d'un champ : le sélecteur sans son dernier composé (« … .cherche input » → « … .cherche »). */
const conteneur = (sel: string) => sel.replace(/\s+[^\s]+$/, "");

/** Les sélecteurs qui retirent le contour sans que leur propre règle ne le remplace. */
function retraitsSansRemplacant(regles: readonly Regle[]): string[] {
  const montrent = regles.filter((r) => MONTRE.test(r.declarations));
  return regles
    .filter((r) => RETIRE.test(r.declarations))
    .filter((r) => !(FOCUS.test(r.selecteur) && MONTRE.test(r.declarations)))
    .filter((r) => {
      const soi = r.selecteur;
      const parent = conteneur(soi);
      return !montrent.some(
        (m) =>
          m.selecteur === `${soi}:focus` ||
          m.selecteur === `${soi}:focus-visible` ||
          m.selecteur === `${parent}:focus-within` ||
          m.selecteur === `${parent}:has(input:focus-visible)`,
      );
    })
    .map((r) => `${r.fichier} : ${r.selecteur}`);
}

describe("le focus clavier ne se retire jamais (UX-03)", () => {
  it("la lecture des feuilles voit les retraits (la garde ne tourne pas à vide)", () => {
    expect(REGLES.filter((r) => RETIRE.test(r.declarations)).length).toBeGreaterThanOrEqual(7);
  });

  it("tout contour retiré est remplacé, sur toutes les feuilles", () => {
    expect(retraitsSansRemplacant(REGLES)).toEqual([]);
  });

  it("la garde reconnaît un retrait sans remplaçant, et un retrait remplacé", () => {
    const seul: Regle[] = [
      { fichier: "x.css", selecteur: ".a .cherche input", declarations: "outline:none;" },
    ];
    expect(retraitsSansRemplacant(seul)).toEqual(["x.css : .a .cherche input"]);
    const remplace: Regle[] = [
      ...seul,
      {
        fichier: "x.css",
        selecteur: ".a .cherche:focus-within",
        declarations: "outline:2px solid red;",
      },
    ];
    expect(retraitsSansRemplacant(remplace)).toEqual([]);
    const sansEffet: Regle[] = [
      ...seul,
      { fichier: "x.css", selecteur: ".a .cherche:focus-within", declarations: "color:red;" },
    ];
    expect(retraitsSansRemplacant(sansEffet)).toEqual(["x.css : .a .cherche input"]);
  });
});
