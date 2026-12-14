// Banc des présentations : deux sorties du banc (avant, après) comparées pièce par pièce.
// Une décision change si la sortie du moteur, les champs de trace retirés, diffère d'un
// octet ; le temps se compare au p95. Code 1 au premier écart de décision.
//
//   node outils/banc-des-presentations/comparer.mjs <avant.json> <apres.json>
import { readFileSync } from "node:fs";

// Les champs de trace du Lot 1 : ils ne portent aucune décision.
const TRACE_PIECE = ["abstention"];
const TRACE_LIGNES = ["pourquoi", "montants_non_cites", "appuis_disjoints"];

const sansTrace = (s) => {
  if (!s) return s;
  const o = structuredClone(s);
  for (const k of TRACE_PIECE) delete o[k];
  if (o.lignes) for (const k of TRACE_LIGNES) delete o.lignes[k];
  return o;
};
const quantile = (v, f) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(f * s.length))];
};

const [avantF, apresF] = process.argv.slice(2);
if (!avantF || !apresF) throw new Error("usage : comparer.mjs <avant.json> <apres.json>");
const avant = JSON.parse(readFileSync(avantF, "utf8"));
const apres = new Map(JSON.parse(readFileSync(apresF, "utf8")).map((r) => [r.id, r]));
const ecarts = [];
for (const a of avant) {
  const b = apres.get(a.id);
  if (!b || JSON.stringify(sansTrace(a.sortie)) !== JSON.stringify(sansTrace(b.sortie)))
    ecarts.push(a.id);
}
const temps = (rs, cle) => rs.map(cle).filter((x) => typeof x === "number");
for (const [nom, cle] of [
  ["pièce (ms)", (r) => r.ms],
  ["moteur (ms)", (r) => r.mesure?.sudokuMs],
]) {
  const a = temps(avant, cle);
  const b = temps([...apres.values()], cle);
  if (!a.length || !b.length) continue;
  const pa = quantile(a, 0.95);
  const pb = quantile(b, 0.95);
  console.log(
    `${nom} : p95 ${pa.toFixed(1)} → ${pb.toFixed(1)} (${pa ? (((pb - pa) / pa) * 100).toFixed(0) : "-"} %), médiane ${quantile(a, 0.5).toFixed(1)} → ${quantile(b, 0.5).toFixed(1)}`,
  );
}
console.log(`${avant.length} pièces, ${apres.size} après, ${ecarts.length} écart(s) de décision`);
if (ecarts.length) {
  console.log(ecarts.join("\n"));
  process.exitCode = 1;
}
