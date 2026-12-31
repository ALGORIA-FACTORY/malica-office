/**
 * L'application Android n'embarque pas les textes de la tour (`dictionnaires-par-espace.ts`) : une clé `tour.*`
 * lue par un autre écran s'y afficherait nue. Seuls la tour et ce qu'elle seule importe les nomment.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { fr } from "@malica/socle/messages-fr";
import { expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../..");
/** La tour : ses cartes, ses routes, et le calcul de la frise que seules ses cartes importent. */
const DE_LA_TOUR = [
  /^components\/malica\/tour\//,
  /^routes\/_authenticated\/tour[.]/,
  /^lib\/avantages-de-la-tour\.ts$/,
];
const CLES = new Set(Object.keys(fr).filter((c) => c.startsWith("tour.")));
/** Une clé écrite en entier, ou composée (`tour.etat.${…}`). */
const LECTURE = /["'`](tour\.[\w.]*)(?:["'`]|\$\{)/g;

it("aucun écran hors de la tour ne lit un texte de la tour", () => {
  const sources = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => /\.tsx?$/.test(f) && !f.includes("__tests__"));
  const lit = (f: string) =>
    [...readFileSync(join(SRC, f), "utf8").matchAll(LECTURE)]
      .map((m) => m[1]!)
      .filter((c) => CLES.has(c) || c.endsWith("."));
  expect(sources.length).toBeGreaterThan(300);
  // Le motif trouve bien les clés là où elles sont.
  expect(lit("components/malica/tour/sections.ts")).toContain("tour.menu.grille");
  expect(
    sources
      .filter((f) => !DE_LA_TOUR.some((m) => m.test(f)))
      .flatMap((f) => lit(f).map((c) => `${relative(".", f)} : ${c}`)),
  ).toEqual([]);
});
