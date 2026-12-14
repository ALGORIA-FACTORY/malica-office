// Banc des présentations : les compteurs. Lit la sortie du banc et la vérité du corpus,
// écrit le rapport en Markdown.
//
//   node outils/banc-des-presentations/compter.mjs <sortie.json> <corpus.json> <rapport.md> [titre]
import { readFileSync, writeFileSync } from "node:fs";
const [sortieF, corpusF, mdF, titre = "Banc des présentations"] = process.argv.slice(2);
const R = JSON.parse(readFileSync(sortieF, "utf8"));
const C = new Map(JSON.parse(readFileSync(corpusF, "utf8")).map((c) => [c.id, c]));
const TOTAUX = [
  "total_ht",
  "total_ttc",
  "base_tva_par_taux",
  "montant_tva_par_taux",
  "droit_timbre",
];
const ENTETE = [
  "date_operation",
  "numero_facture",
  "matricule_fiscal_emetteur",
  "raison_sociale_emetteur",
];
const mil = (v) => Math.round(Number(String(v)) * 1000);
const norm = (x) =>
  String(x ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]/g, "");

const vide = () => ({
  prouve_juste: 0,
  prouve_faux: 0,
  lu_juste: 0,
  lu_faux: 0,
  signale_juste: 0,
  signale_faux: 0,
  tu: 0,
});
const champ = (r, code) => {
  const m = r.mesure.champs.find((c) => c.champ === code);
  if (!m) return null;
  const st = r.sortie?.champs?.[code]?.statut ?? "absent";
  if (m.issue === "silence") return "tu";
  const juste = m.issue === "juste";
  if (m.issue === "signale" || st === "signale")
    return m.signaleFaux || (!juste && m.issue !== "signale") ? "signale_faux" : "signale_juste";
  if (st === "prouve") return juste ? "prouve_juste" : "prouve_faux";
  return juste ? "lu_juste" : "lu_faux";
};
function lignes(r) {
  const vraies = C.get(r.id).concepts.lignes.map((l) => ({
    ...l,
    m: mil(l.montant_ligne_ht),
    q: mil(l.quantite),
    p: mil(l.prix_unitaire_ht),
    pris: false,
  }));
  const L = r.sortie?.lignes;
  const st = L?.statut ?? "absent";
  const o = {
    vraies: vraies.length,
    prouvees_justes: 0,
    prouvees_fausses: 0,
    signalees_justes: 0,
    signalees_fausses: 0,
    perdues: 0,
    desig_fausse: 0,
    desig_juste: 0,
    desig_tue: 0,
    taux_lu: 0,
    perdues_montant_non_cite: 0,
    perdues_par_pourquoi: 0,
    perdues_sans_trace: 0,
  };
  for (const l of L?.instances ?? []) {
    const m = Number(l.montant?.valeur);
    const v = vraies.find((x) => !x.pris && x.m === m);
    let ok = false;
    if (v) {
      v.pris = true;
      ok =
        (!l.quantite || Number(l.quantite.valeur) === v.q) &&
        (!l.prix || Number(l.prix.valeur) === v.p);
    }
    if (st === "prouve") ok ? o.prouvees_justes++ : o.prouvees_fausses++;
    else ok ? o.signalees_justes++ : o.signalees_fausses++;
    const d = l.designation?.valeur ?? null;
    if (d === null) o.desig_tue++;
    else if (v && norm(d) === norm(v.designation)) o.desig_juste++;
    else o.desig_fausse++;
    if (l.taux) o.taux_lu++;
  }
  o.perdues = vraies.filter((x) => !x.pris).length;
  // Lot 1 : chaque ligne perdue a-t-elle une trace ? son montant parmi les montants non
  // cités (avec la raison de sa rangée), sinon le pourquoi des lignes non prouvées.
  const nonCites = new Set((L?.montants_non_cites ?? []).map((n) => Number(n.valeur)));
  for (const x of vraies.filter((v) => !v.pris)) {
    if (nonCites.has(x.m)) o.perdues_montant_non_cite++;
    else if (L?.pourquoi) o.perdues_par_pourquoi++;
    else o.perdues_sans_trace++;
  }
  return o;
}
const groupe = (cle) => {
  const G = new Map();
  for (const r of R) {
    const k = cle(r);
    if (!G.has(k))
      G.set(k, {
        n: 0,
        prouvee: 0,
        ambigue: 0,
        aucune: 0,
        signalee: 0,
        hors_budget: 0,
        ms: [],
        tot: vide(),
        ent: vide(),
        lig: {
          vraies: 0,
          prouvees_justes: 0,
          prouvees_fausses: 0,
          signalees_justes: 0,
          signalees_fausses: 0,
          perdues: 0,
          desig_fausse: 0,
          desig_juste: 0,
          desig_tue: 0,
          taux_lu: 0,
          perdues_montant_non_cite: 0,
          perdues_par_pourquoi: 0,
          perdues_sans_trace: 0,
        },
        raisons: {},
        abstentions: {},
        pourquoi: {},
        non_cites: {},
        appuis: {},
      });
    const g = G.get(k);
    g.n++;
    g[r.mesure.issue] = (g[r.mesure.issue] ?? 0) + 1;
    const raison = r.mesure.raison ?? "";
    if (/plafond/i.test(raison)) g.hors_budget++;
    if (r.mesure.issue !== "prouvee")
      g.raisons[raison || "(sans raison)"] = (g.raisons[raison || "(sans raison)"] ?? 0) + 1;
    g.ms.push(r.ms);
    for (const c of TOTAUX) {
      const x = champ(r, c);
      if (x) g.tot[x]++;
    }
    for (const c of ENTETE) {
      const x = champ(r, c);
      if (x) g.ent[x]++;
    }
    // Lot 1 : le genre de l'abstention, le pourquoi des lignes, la raison des montants non cités.
    const ab = r.sortie?.abstention;
    if (ab) {
      const detail =
        ab.garde ?? ab.budget ?? (ab.contradiction ?? ab.seules_impossibles ?? []).join("+");
      const cle2 = detail ? `${ab.genre} : ${detail}` : ab.genre;
      g.abstentions[cle2] = (g.abstentions[cle2] ?? 0) + 1;
    } else if (r.mesure.issue !== "prouvee")
      g.abstentions["(sans genre)"] = (g.abstentions["(sans genre)"] ?? 0) + 1;
    const L = r.sortie?.lignes;
    if (L?.pourquoi) g.pourquoi[L.pourquoi] = (g.pourquoi[L.pourquoi] ?? 0) + 1;
    for (const n of L?.montants_non_cites ?? [])
      g.non_cites[n.raison] = (g.non_cites[n.raison] ?? 0) + 1;
    if (L?.appuis_disjoints !== undefined)
      g.appuis[String(L.appuis_disjoints)] = (g.appuis[String(L.appuis_disjoints)] ?? 0) + 1;
    const l = lignes(r);
    for (const [kk, v] of Object.entries(l)) g.lig[kk] += v;
  }
  return G;
};
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)} %` : "-");
const med = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return Math.round(s[Math.floor(s.length / 2)]);
};
function table(titre, G) {
  let t = `\n### ${titre}\n\n| | Pièces | Prouvées | Ambiguës | Aucune | Hors budget | Totaux prouvés justes | **Prouvés faux** | Totaux lus faux | Totaux tus | Lignes prouvées justes | **Lignes prouvées fausses** | Lignes « lues » (justes/fausses) | Lignes perdues | **Désignations fausses** | Taux de ligne lus | ms (médiane) |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n`;
  for (const [k, g] of G) {
    const nt = Object.values(g.tot).reduce((a, b) => a + b, 0);
    const lus =
      g.lig.prouvees_justes +
      g.lig.prouvees_fausses +
      g.lig.signalees_justes +
      g.lig.signalees_fausses;
    t += `| ${k} | ${g.n} | ${g.prouvee} | ${g.ambigue} | ${g.aucune} | ${g.hors_budget} | ${g.tot.prouve_juste}/${nt} | **${g.tot.prouve_faux + g.ent.prouve_faux}** | ${g.tot.lu_faux} | ${g.tot.tu} | ${g.lig.prouvees_justes}/${g.lig.vraies} (${pct(g.lig.prouvees_justes, g.lig.vraies)}) | **${g.lig.prouvees_fausses}** | ${g.lig.signalees_justes}/${g.lig.signalees_fausses} | ${g.lig.perdues} | **${g.lig.desig_fausse}** | ${g.lig.taux_lu}/${lus} | ${med(g.ms)} |\n`;
  }
  return t;
}
const tous = groupe(() => "Total");
const T = [...tous.values()][0];
const liste = (o) =>
  Object.entries(o)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `- ${v} : ${k}`)
    .join("\n") || "- (aucun)";
let md =
  `## ${titre}\n\n` +
  table("Ensemble", tous) +
  table(
    "Par présentation",
    groupe((r) => r.famille),
  ) +
  table(
    "Par perturbation",
    groupe((r) => r.perturbation),
  ) +
  table(
    "Par nombre de taux",
    groupe((r) => `${r.taux} taux`),
  );
md +=
  `\n### En-tête (date, numéro, MF, nom), ensemble\n\n${JSON.stringify(T.ent)}\n\n### Totaux, détail\n\n${JSON.stringify(T.tot)}\n\n### Lignes, détail\n\n${JSON.stringify(T.lig)}\n\n### Raisons des pièces non prouvées\n\n` +
  liste(T.raisons) +
  "\n";
md += `\n### Abstentions typées\n\n${liste(T.abstentions)}\n\n### Lignes non prouvées : pourquoi\n\n${liste(T.pourquoi)}\n\n### Montants non cités, par raison\n\n${liste(T.non_cites)}\n\n### Lignes prouvées : appuis disjoints\n\n${liste(T.appuis)}\n\n### Lignes perdues : trace\n\n- ${T.lig.perdues_montant_non_cite} : montant parmi les non cités\n- ${T.lig.perdues_par_pourquoi} : pourquoi des lignes\n- ${T.lig.perdues_sans_trace} : sans trace\n`;
writeFileSync(mdF, md);
console.log(md);
