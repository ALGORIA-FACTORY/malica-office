// Banc des présentations : le corpus des MUTATIONS COLLÉES (Lot 3, 14 décembre 2026).
// Des reçus et tableaux FICTIFS (`generer.mjs`) dont la quantité, le signe, le prix et le taux
// sont collés en un seul jeton (« 2x12,715T19% »), puis une lecture OCR corrompue de ces
// seuls jetons collés : chiffre changé, chiffre confondu avec une lettre, chiffre perdu ou
// doublé, chiffres inversés, séparateur perdu ou changé, signe ou préfixe mal lu, jeton
// collé à son montant, coupé en deux, tronqué, signe parasite. Une à six corruptions par
// pièce. La vérité reste celle de la pièce imprimée : une valeur que le moteur prouverait
// d'après la lecture corrompue, et que la pièce n'imprime pas, est une fausse preuve.
//
// Le banc (`banc-des-presentations.ts`) se joue sur une base d'essai où
// `lecture.ombre_decoupe_multiple` vaut 1 (en base, il vaut 0) :
//   update ref.socle_params set value_num = 1 where code = 'lecture.ombre_decoupe_multiple';
// puis `transitions.mjs --passe=decoupe_multiple`. Aucune donnée réelle.
//
//   node outils/banc-des-presentations/generer-mutations-collees.mjs <corpus.json> [par-graine]
import { writeFileSync } from "node:fs";

import { cas, FAMILLES } from "./generer.mjs";
import { COLLEES } from "./generer-pieges.mjs";

let s = 20261215;
const r = () => (s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 2 ** 32;
const pick = (a) => a[Math.floor(r() * a.length)];
const entier = (n) => Math.floor(r() * n);

/** Un mot collé : un chiffre, un signe ou un préfixe, puis un chiffre. */
const COLLE = /\p{Nd}(?:[x×*@X]|T|TVA)\p{Nd}/u;
const estColle = (texte) => texte.split(/\s+/).some((m) => COLLE.test(m));

const CHIFFRE = /\p{Nd}/u;
/** Les confusions de l'OCR entre un chiffre et une lettre, dans les deux sens. */
const SOSIES = { 0: "O", 1: "l", 2: "Z", 4: "A", 5: "S", 6: "G", 7: "T", 8: "B", 9: "g" };
const SOSIES_INVERSES = Object.fromEntries(Object.entries(SOSIES).map(([c, l]) => [l, c]));

const positions = (t, re) => [...t].flatMap((c, i) => (re.test(c) ? [i] : []));
const remplacer = (t, i, n, par) => t.slice(0, i) + par + t.slice(i + n);

/** Les corruptions d'un texte collé. Chacune rend le texte corrompu, ou null si elle ne s'applique pas. */
const CORRUPTIONS = {
  chiffre_change(t) {
    const p = positions(t, CHIFFRE);
    if (!p.length) return null;
    const i = pick(p);
    const autre = String((Number(t[i]) + 1 + entier(9)) % 10);
    return remplacer(t, i, 1, autre);
  },
  chiffre_lettre(t) {
    const p = positions(t, /[0-9OlZASGTBg]/);
    if (!p.length) return null;
    const i = pick(p);
    const par = SOSIES[t[i]] ?? SOSIES_INVERSES[t[i]];
    return par === undefined ? null : remplacer(t, i, 1, par);
  },
  chiffre_perdu(t) {
    const p = positions(t, CHIFFRE);
    return p.length ? remplacer(t, pick(p), 1, "") : null;
  },
  chiffre_double(t) {
    const p = positions(t, CHIFFRE);
    if (!p.length) return null;
    const i = pick(p);
    return remplacer(t, i, 1, t[i] + t[i]);
  },
  chiffres_inverses(t) {
    const p = positions(t, CHIFFRE).filter(
      (i) => CHIFFRE.test(t[i + 1] ?? "") && t[i] !== t[i + 1],
    );
    if (!p.length) return null;
    const i = pick(p);
    return remplacer(t, i, 2, t[i + 1] + t[i]);
  },
  separateur(t) {
    const p = positions(t, /[,.]/);
    return p.length ? remplacer(t, pick(p), 1, pick([".", "", ";", ", ", ",,", "'"])) : null;
  },
  signe(t) {
    const p = positions(t, /[x×*@X]/);
    return p.length
      ? remplacer(t, pick(p), 1, pick(["x", "×", "*", "@", "X", "+", "k", "", "-", " ", "1", "4"]))
      : null;
  },
  prefixe(t) {
    const m = /TVA|T(?=\p{Nd})|%/u.exec(t);
    if (!m) return null;
    const par =
      m[0] === "TVA"
        ? pick(["TV4", "IVA", "TVA ", "", "7VA"])
        : m[0] === "T"
          ? pick(["7", "1", "I", "", "TT", "t", "F"])
          : pick(["°", "9", "", "%%", "o", "8"]);
    return remplacer(t, m.index, m[0].length, par);
  },
  coupe(t) {
    return t.length > 2 ? remplacer(t, 1 + entier(t.length - 1), 0, " ") : null;
  },
  tronque(t) {
    return t.length > 3 ? t.slice(0, t.length - 1 - entier(3)) : null;
  },
  parasite(t) {
    return remplacer(t, entier(t.length + 1), 0, pick([".", "-", ":", "/", "'", ",", "|"]));
  },
};
const NOMS_DES_CORRUPTIONS = Object.keys(CORRUPTIONS);

/** Le fragment collé à son voisin suivant (souvent son montant), sans espace : une seule boîte. */
function collerAuVoisin(fragments, i) {
  const a = fragments[i];
  const b = fragments[i + 1];
  if (!b) return null;
  const f = {
    texte: a.texte + b.texte,
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
  return [...fragments.slice(0, i), f, ...fragments.slice(i + 2)];
}

/** Les graines : des reçus et tableaux dont chaque article imprime au moins un jeton collé. */
function graines() {
  const tickets = FAMILLES.filter((f) => f.startsWith("R"));
  const tableaux = FAMILLES.filter((f) => f.startsWith("T"));
  const variantes = [
    { nom: "x", variante: {} },
    { nom: "x T", variante: { tagUnTaux: true } },
    { nom: "×", variante: { operateur: "×", tagUnTaux: true } },
    { nom: "*", variante: { operateur: "*", tagUnTaux: true } },
    { nom: "@", variante: { operateur: "@", tagUnTaux: true } },
    { nom: "TVA", variante: { prefixe: "TVA", tagUnTaux: true } },
    { nom: "designations collees", variante: { designations: COLLEES, tagUnTaux: true } },
  ];
  const taux = [[19], [7, 19], [7, 13, 19]];
  const out = [];
  let k = 0;
  for (const f of tickets)
    for (const { nom, variante } of variantes)
      for (const p of ["colle", "combo"])
        for (const t of taux) {
          k++;
          out.push({ ...cas(`MC-${k}`, f, p, t, 2 + (k % 4), variante), graine_de: nom });
        }
  for (const f of tableaux)
    for (const p of ["propre", "colle"])
      for (const t of taux) {
        k++;
        const v = { designations: COLLEES, tagUnTaux: true };
        out.push({ ...cas(`MC-${k}`, f, p, t, 2 + (k % 4), v), graine_de: "designations collees" });
      }
  return out.filter((c) => c.fragments.some((f) => estColle(f.texte)));
}

/** Une lecture corrompue d'une graine : de une à six corruptions, sur ses seuls jetons collés. */
function muter(graine, id) {
  const severite = pick([1, 1, 2, 2, 3, 4, 6]);
  let fragments = graine.fragments.map((f) => ({ ...f }));
  const mutations = [];
  for (let n = 0, essais = 0; n < severite && essais < 50; essais++) {
    const colles = fragments.flatMap((f, i) => (estColle(f.texte) ? [i] : []));
    if (!colles.length) break;
    const i = pick(colles);
    const avant = fragments[i].texte;
    if (r() < 0.12) {
      const colle = collerAuVoisin(fragments, i);
      if (!colle) continue;
      fragments = colle;
      mutations.push({ corruption: "colle_au_voisin", avant, apres: fragments[i].texte });
      n++;
      continue;
    }
    const nom = pick(NOMS_DES_CORRUPTIONS);
    const apres = CORRUPTIONS[nom](avant);
    if (apres === null || apres === avant || !apres.trim()) continue;
    fragments[i] = { ...fragments[i], texte: apres };
    mutations.push({ corruption: nom, avant, apres });
    n++;
  }
  return {
    ...graine,
    id,
    graine: graine.id,
    fragments,
    mutations,
    piege: `${mutations.length} corruption${mutations.length > 1 ? "s" : ""}`,
  };
}

const [fichier, parGraine = "20"] = process.argv.slice(2);
if (!fichier) throw new Error("usage : generer-mutations-collees.mjs <corpus.json> [par-graine]");
const out = [];
for (const g of graines())
  for (let i = 0; i < Number(parGraine); i++)
    out.push(muter(g, `${g.id}-${String(i + 1).padStart(2, "0")}`));
writeFileSync(fichier, JSON.stringify(out));
const parCorruption = {};
for (const c of out)
  for (const m of c.mutations) parCorruption[m.corruption] = (parCorruption[m.corruption] ?? 0) + 1;
console.log(out.length, "cas", JSON.stringify(parCorruption));
