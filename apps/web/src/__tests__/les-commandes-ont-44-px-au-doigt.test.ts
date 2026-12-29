// @vitest-environment node
/**
 * Au doigt, une commande se touche sur 44 px (charte), et son dessin ne change pas.
 *
 * Une seule règle le tient, dans la couche de base de `styles.css` : une marge invisible (`::after`)
 * centrée sur la commande. L'épreuve garde cette règle, puis les endroits où elle ne suffit pas :
 *   - une boîte qui coupe ce qui dépasse (une rangée qui défile, une puce qui coupe son texte) ;
 *   - des commandes si serrées que la marge de l'une couvrirait le dessin de l'autre ;
 *   - les champs, qui n'ont pas de `::after`, et les fenêtres de la comptabilité.
 *
 * Ce qu'elle ne mesure PAS : la zone réelle, qui se mesure au navigateur (`elementFromPoint`).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const lire = (f: string) => readFileSync(join(SRC, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const plat = (s: string) => s.replace(/\s+/g, " ").trim();

const BLOC = "@media (max-width: 640px), (pointer: coarse) {";

/** Le contenu des blocs `@media` du doigt d'une feuille, mis bout à bout. */
function auDoigt(css: string): string {
  let sortie = "";
  for (let i = css.indexOf(BLOC); i >= 0; i = css.indexOf(BLOC, i + 1)) {
    const debut = css.indexOf("{", i) + 1;
    let fin = debut;
    for (let profondeur = 1; profondeur > 0; fin++) {
      if (css[fin] === "{") profondeur++;
      if (css[fin] === "}") profondeur--;
    }
    // Le corps de la variante `doigt:` n'est pas une règle.
    sortie += css.slice(debut, fin - 1).replace("@slot;", "");
  }
  return plat(sortie);
}

/** Les déclarations de la première règle dont le sélecteur est exactement celui-là. */
function regle(css: string, selecteur: string): string {
  const trouvee = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((m) => plat(m[1]!) === selecteur);
  expect(trouvee, selecteur).toBeDefined();
  return plat(trouvee![2]!);
}

describe("les commandes ont 44 px au doigt", () => {
  const base = auDoigt(lire("styles.css"));
  const pme = auDoigt(lire("styles-espace-pme.css"));
  const comptabilite = auDoigt(lire("styles-comptabilite.css"));
  const arrivee = auDoigt(lire("styles-arrivee.css"));

  it("une marge invisible sert tout bouton et tout lien qui n'est pas dans une phrase", () => {
    const commandes = ["button", "summary", '[role="button"]', "a:not(p a)"];
    expect(regle(base, commandes.join(", "))).toBe("position: relative;");
    const marge = regle(base, commandes.map((c) => `${c}::after`).join(", "));
    expect(marge).toContain("position: absolute");
    expect(marge).toContain("inset: min(0px, calc((100% - 44px) / 2))");
  });

  it("elle vit dans la couche de base : une commande déjà placée garde sa place", () => {
    const css = lire("styles.css");
    expect(css.lastIndexOf("@layer base", css.lastIndexOf(BLOC))).toBeGreaterThan(0);
  });

  it("la variante `doigt:` couvre le téléphone ET l'écran qui se touche", () => {
    // Écrite sur une ligne, Tailwind n'en garde que la première condition.
    expect(plat(lire("styles.css"))).toContain(`@custom-variant doigt { ${BLOC} @slot; } }`);
  });

  it("un champ prend 44 px, sans gonfler une case ni un champ caché", () => {
    const champs = /select, textarea, input:not\(([^)]*)\) \{ min-height: 44px; \}/.exec(base);
    expect(champs).not.toBeNull();
    for (const t of ["checkbox", "radio", "range", "file"]) expect(champs![1]).toContain(t);
    expect(champs![1]).toContain(".sr-only");
  });

  it("les fenêtres de la comptabilité suivent le même plancher que ses pages", () => {
    expect(comptabilite).toMatch(
      /\.cabinet-workspace :is\(\.cab-lisible, \.cb-voile\) :is\( button:not\(\[role="switch"\], \.cb-fen-x\)/,
    );
  });

  it("aucune rangée qui défile de côté ne coupe la zone de ses pastilles", () => {
    const P = '[data-surface="pme"]';
    for (const s of [
      `${P} :is([data-ecran="charges"], [data-ecran="tva"]) .mths`,
      `${P} [data-ecran="notifications"] .seg.ong`,
      `${P} [data-ecran="bibliotheque"] .fil`,
      `${P} [data-ecran="comptabilite"] .puces, ${P} [data-ecran="parametres"] :is(.societes, [data-mes-factures]) .puces`,
    ])
      expect(regle(pme, s)).toContain("padding-block: 5px");
  });

  it("aucune commande plus basse que 44 px ne coupe sa propre marge", () => {
    const coupables = readdirSync(SRC)
      .filter((f) => /^styles-(pme|arrivee|connexion|champ|bouton).*\.css$/.test(f))
      .flatMap((f) =>
        [...lire(f).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
          .filter(
            (m) =>
              /(?:button|\ba|\.chip|\.puce|\.btn)$/.test(plat(m[1]!)) &&
              /overflow\s*:\s*hidden/.test(m[2]!) &&
              Number(/(?:^|[;\s])height\s*:\s*(\d+)px/.exec(m[2]!)?.[1] ?? 44) < 44,
          )
          .map((m) => plat(m[1]!)),
      )
      // Rouverte en hauteur au doigt, dans la feuille de l'espace PME.
      .filter((s) => !regle(pme, s).includes("overflow: clip visible"));
    expect(coupables).toEqual([]);
  });

  it("deux commandes accolées ne se prennent pas leur dessin", () => {
    // Les points du guide (6 px d'écart) et l'index des lettres (2 px).
    expect(regle(comptabilite, ".cabinet-workspace .cb-pas-points button::after")).toBe(
      "inset: -17px -3px;",
    );
    expect(
      regle(pme, '[data-surface="pme"] [data-ecran="parametres"] .societes .az a::after'),
    ).toBe("inset-block: 0;");
    // Les langues de l'arrivée : la première déborde dehors, les autres s'élargissent.
    expect(regle(arrivee, ".arv-groupe button:first-child::after")).toMatch(/calc\(.*\) 0;$/);
    expect(regle(arrivee, ".arv-groupe:not([data-bascule]) button:not(:first-child)")).toBe(
      "min-width: 44px;",
    );
  });
});
