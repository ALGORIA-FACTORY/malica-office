// @vitest-environment node
/**
 * Deux pastilles sous 4,5:1 (recette H, H-06) : « À lire (4) » de la Bibliothèque PME
 * (3,03:1 en sombre) et le compteur de la cloche du cabinet (3,2:1 en 9 px). Chacune se lit ici
 * par ses jetons, lus dans les feuilles — jamais recopiés —, dans chaque palette où elle vit.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
const lire = (f: string) => readFileSync(join(SRC, f), "utf8");

function jetons(source: string, selecteur: string): Record<string, string> {
  const sortie: Record<string, string> = {};
  const motif = new RegExp(
    `^${selecteur.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([\\s\\S]*?)^\\}`,
    "gm",
  );
  for (const bloc of source.matchAll(motif))
    for (const d of (bloc[1] ?? "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g))
      sortie[d[1]!] = d[2]!.trim();
  return sortie;
}
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
function lum(hex: string): number {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function valeur(p: Record<string, string>, nom: string, n = 0): string {
  const brut = p[nom];
  if (!brut || n > 8) throw new Error(`jeton illisible : ${nom}`);
  const renvoi = /^var\((--[\w-]+)\)$/.exec(brut);
  return renvoi ? valeur(p, renvoi[1]!, n + 1) : brut;
}
const rapport = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

describe("les pastilles se lisent (H-06)", () => {
  it("« À lire » de la Bibliothèque PME : 4,5:1 en clair et en sombre", () => {
    const PME = lire("styles-pme.css");
    const regle = /\.fil \.alire\{([^}]*)\}/.exec(PME)?.[1] ?? "";
    const texte = /(?:^|;)\s*color:\s*var\((--[\w-]+)\)/.exec(regle)?.[1];
    const fond = /background:\s*var\((--[\w-]+)\)/.exec(regle)?.[1];
    expect(texte && fond, regle).toBeTruthy();
    const clair = jetons(PME, '[data-surface="pme"]');
    const sombre = { ...clair, ...jetons(PME, '.dark [data-surface="pme"]') };
    for (const [nom, p] of [
      ["clair", clair],
      ["sombre", sombre],
    ] as const) {
      expect(rapport(valeur(p, texte!), valeur(p, fond!)), nom).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("le compteur de la cloche du cabinet : 4,5:1 sur sa pastille", () => {
    // La pastille de la maquette du 13 décembre 2026 : sa règle, ses jetons (`--cb-*`).
    const regle =
      /\.cb-cloche-compte \{([^}]*)\}/.exec(lire("styles-comptabilite-bureau.css"))?.[1] ?? "";
    const texte = /(?:^|;)\s*color:\s*var\((--[\w-]+)\)/.exec(regle)?.[1];
    const fond = /background:\s*var\((--[\w-]+)\)/.exec(regle)?.[1];
    expect(texte && fond, regle).toBeTruthy();
    const p = jetons(lire("styles-comptabilite.css"), ".cabinet-workspace");
    expect(rapport(valeur(p, texte!), valeur(p, fond!))).toBeGreaterThanOrEqual(4.5);
  });
});
