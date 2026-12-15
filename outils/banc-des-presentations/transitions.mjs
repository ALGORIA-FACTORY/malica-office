// Banc des présentations : la matrice des transitions d'une passe d'ombre (Lot 2b, 14 décembre
// 2026). Trois passes du même corpus par le banc (`banc-des-presentations.ts`) :
//   - actif  : la base telle quelle (l'ombre éteinte) ;
//   - ombre  : l'interrupteur d'ombre allumé ; la sortie active doit être celle de « actif »,
//              et la sortie d'ombre est rangée dans `sortie.ombre.lexique_des_lignes` ;
//   - promue : les formes d'ombre passées en actif dans une base d'essai ; sa sortie doit être
//              celle de l'ombre, et sa mesure dit ce que l'activation donnerait.
// Le rapport : l'identité de l'actif, la cohérence ombre = promue, les transitions (issue,
// abstention, lignes), les lignes et les taux contre la vérité du corpus, les prouvés faux, et
// la légitimité de chaque solution qui change (jetons distincts, appuis disjoints, taux vérifiés).
//
//   node outils/banc-des-presentations/transitions.mjs <actif.json> <ombre.json> <promue.json> \
//     <corpus.json> <rapport.md> [titre]
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

// `--passe=decoupe_multiple` (Lot 3) lit la passe de la découpe : sa sortie est
// `ombre.decoupe_multiple.sortie`, et chaque morceau qu'elle cite doit être tracé dans
// `ombre.decoupe_multiple.segments`. `--passe=rangees_candidates` (Lot 4) lit
// `ombre.rangees_candidates`, `--passe=taux_implicites` (Lot 5) `ombre.taux_implicites`,
// `--passe=reconciliation_globale` (Lot 6) `ombre.reconciliation_globale`,
// `--passe=sudoku_complexe` (Lot 7) `ombre.sudoku_complexe`.
// Par défaut : `lexique_des_lignes` (Lot 2b). Une passe de la découpe, des rangées, des
// taux ou de la réconciliation absente vaut l'actif (rien à rejouer).
const options = process.argv.slice(2).filter((a) => a.startsWith("--"));
const passe =
  options.find((a) => a.startsWith("--passe="))?.slice("--passe=".length) ?? "lexique_des_lignes";
const [actifF, ombreF, promueF, corpusF, mdF, titre = "Transitions de l'ombre"] = process.argv
  .slice(2)
  .filter((a) => !a.startsWith("--"));
if (!mdF) throw new Error("usage : transitions.mjs <actif> <ombre> <promue> <corpus> <rapport.md>");
const lire = (f) => JSON.parse(readFileSync(f, "utf8"));
const parId = (f) => new Map(lire(f).map((r) => [r.id, r]));
const A = parId(actifF);
const O = parId(ombreF);
const P = parId(promueF);
const C = new Map(lire(corpusF).map((c) => [c.id, c]));

/** Un enregistrement sans ses durées (elles changent d'une passe à l'autre). */
const sansDurees = (o) =>
  Array.isArray(o)
    ? o.map(sansDurees)
    : o && typeof o === "object"
      ? Object.fromEntries(
          Object.entries(o)
            .filter(([k]) => k !== "ms" && !k.endsWith("Ms"))
            .map(([k, v]) => [k, sansDurees(v)]),
        )
      : o;
const sansOmbre = (s) => {
  if (!s || typeof s !== "object") return s;
  const { ombre: _ombre, ...reste } = s;
  return reste;
};

const mil = (v) => Math.round(Number(String(v)) * 1000);
const norm = (x) =>
  String(x ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]/g, "");
/** Le taux d'un code du barème (« TVA07 » → 7). */
const tauxDuCode = (code) => (code ? Number(String(code).replace(/\D/g, "")) : null);
const compte = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);

/** Les lignes d'une sortie, contre la vérité du corpus. */
function lignes(sortie, vraiesDuCorpus) {
  const vraies = vraiesDuCorpus.map((l) => ({
    ...l,
    m: mil(l.montant_ligne_ht),
    q: mil(l.quantite),
    p: mil(l.prix_unitaire_ht),
    pris: false,
  }));
  const L = sortie?.lignes;
  const prouve = L?.statut === "prouve";
  const o = {
    prouvees_justes: 0,
    prouvees_fausses: 0,
    lues: 0,
    desig_juste: 0,
    desig_fausse: 0,
    desig_tue: 0,
    taux_juste: 0,
    taux_faux: 0,
    taux_tu: 0,
  };
  for (const l of L?.instances ?? []) {
    o.lues++;
    const v = vraies.find((x) => !x.pris && x.m === Number(l.montant?.valeur));
    if (v) v.pris = true;
    const ok =
      !!v &&
      (!l.quantite || Number(l.quantite.valeur) === v.q) &&
      (!l.prix || Number(l.prix.valeur) === v.p);
    if (prouve) ok ? o.prouvees_justes++ : o.prouvees_fausses++;
    const d = l.designation?.valeur ?? null;
    if (d === null) o.desig_tue++;
    else if (v && norm(d) === norm(v.designation)) o.desig_juste++;
    else o.desig_fausse++;
    if (!l.taux) o.taux_tu++;
    else if (v && tauxDuCode(l.taux.code) === Number(v.taux_tva_ligne)) o.taux_juste++;
    else o.taux_faux++;
  }
  return o;
}

/** Les champs prouvés faux d'une mesure du banc. */
const prouvesFaux = (r) =>
  (r.mesure?.champs ?? []).filter(
    (c) =>
      c.issue !== "juste" &&
      c.issue !== "silence" &&
      r.sortie?.champs?.[c.champ]?.statut === "prouve",
  ).length;

/** La sortie d'une passe d'ombre, et les morceaux qu'elle a lus (découpe seulement). */
const deLOmbre = (sortie) =>
  passe === "decoupe_multiple" ? sortie?.ombre?.decoupe_multiple?.sortie : sortie?.ombre?.[passe];
const morceauxDe = (sortie) =>
  new Set(
    (sortie?.ombre?.decoupe_multiple?.segments ?? []).map(
      (s) => `${s.page}:${s.ordinal}:${s.segment}`,
    ),
  );

/** Toutes les citations d'une sortie. */
function citations(o, acc = []) {
  if (Array.isArray(o)) o.forEach((x) => citations(x, acc));
  else if (o && typeof o === "object") {
    if ("page" in o && "ordinal" in o) acc.push(o);
    Object.values(o).forEach((x) => citations(x, acc));
  }
  return acc;
}

/** La légitimité d'une sortie qui change : ce qu'elle doit tenir pour être retenue. */
function legitimite(sortie, morceaux = new Set()) {
  const defauts = [];
  // un morceau cité doit être un morceau tracé (jeton d'origine, caractères lus)
  for (const r of citations(sortie))
    if (r.segment !== undefined && !morceaux.has(`${r.page}:${r.ordinal}:${r.segment}`))
      defauts.push(`morceau ${r.page}:${r.ordinal}:${r.segment} non tracé`);
  const L = sortie?.lignes;
  if (L?.statut === "prouve" || L?.statut === "signale")
    for (const l of L.instances ?? []) {
      // le montant d'une ligne est un appui indépendant : jamais le jeton de sa quantité ou
      // de son prix
      const jetonsDe = (cell) =>
        new Set((l[cell]?.refs ?? []).map((r) => `${r.page}:${r.ordinal}`));
      const m = jetonsDe("montant");
      for (const cell of ["quantite", "prix"])
        for (const k of jetonsDe(cell))
          if (m.has(k)) defauts.push(`montant et ${cell} sur le même jeton ${k}`);
    }
  if (L?.statut === "prouve") {
    const vus = new Map();
    (L.instances ?? []).forEach((l, i) => {
      for (const cell of ["quantite", "prix", "montant", "remise", "taux"])
        for (const ref of l[cell]?.refs ?? []) {
          const k = `${ref.page}:${ref.ordinal}:${ref.segment ?? 0}`;
          const deja = vus.get(k);
          if (deja && deja !== `${i}:${cell}`) defauts.push(`jeton ${k} cité deux fois`);
          vus.set(k, `${i}:${cell}`);
        }
    });
    if (L.appuis_disjoints === false) defauts.push("appuis non disjoints");
    if (L.taux_par_base === "echec") defauts.push("taux des lignes contredits par les bases");
  }
  return defauts;
}

const issues = new Map();
const abstentions = new Map();
const statuts = new Map();
const tauxParBase = new Map();
let ecartsActifs = 0;
let incoherences = 0;
let manquantes = 0;
const tot = { actif: {}, promue: {} };
const ajoute = (cible, o) => {
  for (const [k, v] of Object.entries(o)) cible[k] = (cible[k] ?? 0) + v;
};
let fauxActif = 0;
let fauxPromue = 0;
const changees = [];
for (const [id, a] of A) {
  const o = O.get(id);
  const p = P.get(id);
  const c = C.get(id);
  if (!o || !p || !c) {
    manquantes++;
    continue;
  }
  if (!isDeepStrictEqual(sansDurees({ ...o, sortie: sansOmbre(o.sortie) }), sansDurees(a)))
    ecartsActifs++;
  // La sortie que le banc garde est celle du moteur, plus ce que l'adaptateur y ajoute après
  // lui (`variante`, la preuve qui a fermé) : la sortie d'ombre est celle du moteur seul.
  const { variante: _variante, ...promueDuMoteur } = sansOmbre(p.sortie) ?? {};
  // Sans jeton à découper, la passe de découpe ne rend rien : la promue est alors l'active.
  const ombreDuMoteur =
    deLOmbre(o.sortie) ?? (passe !== "lexique_des_lignes" ? sansOmbre(a.sortie) : undefined);
  const { variante: _v, ...ombreSansVariante } = ombreDuMoteur ?? {};
  if (!isDeepStrictEqual(ombreSansVariante, promueDuMoteur)) incoherences++;
  const ia = a.mesure?.issue ?? a.sortie?.issue;
  const ip = p.mesure?.issue ?? p.sortie?.issue;
  compte(issues, `${ia} → ${ip}`);
  compte(
    abstentions,
    `${a.sortie?.abstention?.genre ?? "—"} → ${p.sortie?.abstention?.genre ?? "—"}`,
  );
  compte(statuts, `${a.sortie?.lignes?.statut ?? "—"} → ${p.sortie?.lignes?.statut ?? "—"}`);
  compte(
    tauxParBase,
    `${a.sortie?.lignes?.taux_par_base ?? "—"} → ${p.sortie?.lignes?.taux_par_base ?? "—"}`,
  );
  const la = lignes(a.sortie, c.concepts.lignes);
  const lp = lignes(p.sortie, c.concepts.lignes);
  ajoute(tot.actif, la);
  ajoute(tot.promue, lp);
  fauxActif += prouvesFaux(a);
  fauxPromue += prouvesFaux(p);
  if (!isDeepStrictEqual(sansDurees(sansOmbre(a.sortie)), sansDurees(sansOmbre(p.sortie)))) {
    const defauts = legitimite(p.sortie, morceauxDe(o.sortie));
    changees.push({
      id,
      piege: c.piege ?? c.famille,
      issue: `${ia} → ${ip}`,
      lignes: `${a.sortie?.lignes?.statut ?? "—"} → ${p.sortie?.lignes?.statut ?? "—"}`,
      faux: prouvesFaux(p) + lp.prouvees_fausses,
      defauts,
    });
  }
}

const table = (titreT, m) =>
  `\n### ${titreT}\n\n| Actif → promue | Pièces |\n|---|---|\n` +
  [...m]
    .sort((x, y) => y[1] - x[1])
    .map(([k, v]) => `| ${k} | ${v} |`)
    .join("\n") +
  "\n";
const ligne = (k) => `| ${k} | ${tot.actif[k] ?? 0} | ${tot.promue[k] ?? 0} |`;
const parPiege = new Map();
for (const ch of changees) compte(parPiege, ch.piege);
const illegitimes = changees.filter((c) => c.defauts.length > 0 || c.faux > 0);
let md =
  `## ${titre}\n\n` +
  `- Pièces : ${A.size} (sans passe complète : ${manquantes})\n` +
  `- **Écarts de la sortie active avec l'ombre allumée : ${ecartsActifs}**\n` +
  `- Ombre ≠ promue : ${incoherences}\n` +
  `- Pièces dont la sortie change : ${changees.length}\n` +
  `- **Champs prouvés faux : actif ${fauxActif}, promue ${fauxPromue}**\n` +
  `- **Lignes prouvées fausses : actif ${tot.actif.prouvees_fausses ?? 0}, promue ${tot.promue.prouvees_fausses ?? 0}**\n` +
  `- Solutions qui changent sans tenir les règles (jetons distincts, appuis disjoints, taux non contredits, 0 faux) : **${illegitimes.length}**\n` +
  table("Issue de la pièce", issues) +
  table("Genre de l'abstention", abstentions) +
  table("Statut des lignes", statuts) +
  table("Taux des lignes contre les bases", tauxParBase) +
  `\n### Lignes contre la vérité\n\n| | Actif | Promue |\n|---|---|---|\n` +
  [
    "lues",
    "prouvees_justes",
    "prouvees_fausses",
    "desig_juste",
    "desig_fausse",
    "desig_tue",
    "taux_juste",
    "taux_faux",
    "taux_tu",
  ]
    .map(ligne)
    .join("\n") +
  "\n" +
  table("Pièces qui changent, par famille ou piège", parPiege) +
  (illegitimes.length
    ? `\n### Solutions à examiner\n\n` +
      illegitimes
        .map(
          (c) =>
            `- ${c.id} (${c.piege}) : ${c.issue}, lignes ${c.lignes}, faux ${c.faux}, ${c.defauts.join(" ; ") || "—"}`,
        )
        .join("\n") +
      "\n"
    : "");
writeFileSync(mdF, md);
console.log(md);
