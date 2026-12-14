// Banc des présentations : le corpus PIÈGE du lexique des lignes (Lot 2b, 14 décembre 2026).
// Des plans FICTIFS, comme le corpus de base (`generer.mjs`), écrits pour tenter le lexique en
// ombre : les signes entre la quantité et le prix (« × », « * », « @ »), le préfixe « TVA » d'un
// taux, un tableau qui imprime ses taux préfixés, et des désignations qui portent ces mêmes
// signes et préfixes (« Vis 6 x 40 », « TVA incluse », « Lait UHT T7% »). Exigence : 0 prouvé
// faux, en actif comme en ombre. Aucune donnée réelle.
//
//   node outils/banc-des-presentations/generer-pieges.mjs <corpus.json>
import { writeFileSync } from "node:fs";

import { cas, FAMILLES } from "./generer.mjs";

const TICKETS = FAMILLES.filter((f) => f.startsWith("R"));
const TABLEAUX = FAMILLES.filter((f) => f.startsWith("T"));
const PERTURBATIONS = ["propre", "decalage", "rotation_1", "colle"];

/** Des désignations qui portent les signes et préfixes du lexique. */
const PIEGES = [
  "Vis 6 x 40",
  "Cable 2 x 1,5mm",
  "Lot @ promo",
  "* Offre speciale",
  "T-shirt coton",
  "TVA incluse",
  "Taille x",
  "Kit 3 * 2",
  "T7 support mural",
  "Bac 2 × 3",
  "Lait UHT T7%",
  "Pack TVA19%",
];

const familles = [
  // les signes du lexique, un par famille de reçus
  ...["×", "*", "@"].flatMap((operateur) =>
    TICKETS.map((f) => ({ f, variante: { operateur, tagUnTaux: true }, nom: `op ${operateur}` })),
  ),
  // le préfixe long
  ...TICKETS.map((f) => ({ f, variante: { prefixe: "TVA", tagUnTaux: true }, nom: "prefixe TVA" })),
  // les désignations piégées, sur les reçus et les tableaux
  ...FAMILLES.map((f) => ({
    f,
    variante: { designations: PIEGES, tagUnTaux: true },
    nom: "designations",
  })),
  // le tableau qui imprime ses taux préfixés
  ...TABLEAUX.map((f) => ({
    f,
    variante: { prefixeTableau: true, designations: PIEGES },
    nom: "tableau prefixe",
  })),
];

const out = [];
let k = 0;
for (const { f, variante, nom } of familles)
  for (const p of PERTURBATIONS) {
    k++;
    const taux = [[19], [7, 19], [7, 13, 19]][k % 3];
    const c = cas(`P2B-${String(k).padStart(3, "0")}`, f, p, taux, 2 + (k % 4), variante);
    out.push({ ...c, piege: nom });
  }
const [fichier] = process.argv.slice(2);
if (!fichier) throw new Error("usage : generer-pieges.mjs <corpus.json>");
writeFileSync(fichier, JSON.stringify(out));
console.log(out.length, "cas");
