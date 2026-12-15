// Le banc du moteur (`banc-moteur.yml`) avec une passe d'ombre : la matrice des transitions
// et la règle du zéro faux, sur les mesures de `banc-sans-ia.ts` (15 décembre 2026).
// Trois passes du même corpus, sur les mêmes relevés OCR :
//   - actif   : l'interrupteur de l'ombre éteint ;
//   - allumee : l'interrupteur allumé, la sortie active mesurée ; elle doit être celle de
//               « actif », pièce par pièce et champ par champ ;
//   - promue  : l'interrupteur allumé et la sortie d'ombre mesurée (`--ombre-promue`).
// Le rapport : l'identité de l'actif, la matrice des issues actif → promue, les champs
// (juste, faux, inventé, silence, signalé), les pièces qui changent, et chaque valeur fausse
// ou inventée de la promue. Code 1 si l'actif bouge, ou si la promue affirme une valeur
// fausse ou inventée que l'actif n'affirmait pas.
//
//   node outils/banc-des-presentations/transitions-du-banc.mjs <actif.json> <allumee.json> \
//     <promue.json> <rapport.md> [titre]
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const [actifF, allumeeF, promueF, mdF, titre = "Transitions de l'ombre"] = process.argv.slice(2);
if (!mdF)
  throw new Error("usage : transitions-du-banc.mjs <actif> <allumee> <promue> <rapport.md>");
const cle = (m) => `${m.corpus} ${m.id}`;
const lire = (f) => new Map(JSON.parse(readFileSync(f, "utf8")).map((m) => [cle(m), m]));
const A = lire(actifF);
const L = lire(allumeeF);
const P = lire(promueF);

/** Ce qu'une mesure décide, sans ses durées ni le coût du relevé (ils changent d'une passe à l'autre). */
const decision = (m) =>
  m && {
    issue: m.issue,
    raison: m.raison,
    sens: m.sens,
    champs: m.champs,
    production: m.production,
  };
const ISSUES = ["juste", "faux", "invente", "silence", "signale"];
const compte = (ms) => {
  const c = Object.fromEntries(ISSUES.map((i) => [i, 0]));
  for (const m of ms) for (const ch of m.champs) c[ch.issue] += 1;
  return c;
};
const fautes = (m) =>
  (m?.champs ?? [])
    .filter((c) => c.issue === "faux" || c.issue === "invente")
    .map((c) => `${c.champ} : ${c.issue} (lu ${c.lu}, attendu ${JSON.stringify(c.attendu)})`);

const cles = [...A.keys()];
const manquantes = cles.filter((k) => !L.has(k) || !P.has(k));
const ecartsActif = cles.filter((k) => !isDeepStrictEqual(decision(A.get(k)), decision(L.get(k))));

const matrice = new Map();
for (const k of cles) {
  const de = A.get(k).issue;
  const vers = P.get(k)?.issue ?? "absente";
  const t = `${de} → ${vers}`;
  matrice.set(t, (matrice.get(t) ?? 0) + 1);
}
const changees = cles.filter((k) => !isDeepStrictEqual(decision(A.get(k)), decision(P.get(k))));
const nouvellesFautes = cles.flatMap((k) => {
  const avant = new Set(fautes(A.get(k)));
  return fautes(P.get(k))
    .filter((f) => !avant.has(f))
    .map((f) => `${k} ${f}`);
});
const fautesPromue = cles.flatMap((k) => fautes(P.get(k)).map((f) => `${k} ${f}`));
const echangesPromue = cles.filter((k) => P.get(k)?.sens?.juste === false);

const ca = compte([...A.values()]);
const cp = compte([...P.values()]);
const prouvees = (M) => [...M.values()].filter((m) => m.issue === "prouvee").length;
const lignes = [
  `# ${titre}`,
  "",
  `Pièces : ${cles.length}. Prouvées : actif ${prouvees(A)}, ombre promue ${prouvees(P)}.`,
  "",
  "## L'actif, l'ombre allumée",
  "",
  manquantes.length === 0 && ecartsActif.length === 0
    ? `Identique pièce par pièce et champ par champ (${cles.length}/${cles.length}).`
    : `ÉCART : ${ecartsActif.length} pièce(s) dont la décision active change, ${manquantes.length} absente(s) : ${[...ecartsActif, ...manquantes].join(", ")}`,
  "",
  "## Matrice des issues (actif → ombre promue)",
  "",
  "| transition | pièces |",
  "|---|---:|",
  ...[...matrice.entries()].sort().map(([t, n]) => `| ${t} | ${n} |`),
  "",
  "## Les champs",
  "",
  `| | ${ISSUES.join(" | ")} |`,
  `|---|${ISSUES.map(() => "---:").join("|")}|`,
  `| actif | ${ISSUES.map((i) => ca[i]).join(" | ")} |`,
  `| ombre promue | ${ISSUES.map((i) => cp[i]).join(" | ")} |`,
  "",
  "## Zéro faux",
  "",
  `Valeurs fausses ou inventées de l'ombre promue : ${fautesPromue.length} (dont ${nouvellesFautes.length} que l'actif n'affirmait pas). Parties échangées : ${echangesPromue.length}.`,
  ...fautesPromue.map((f) => `- ${f}`),
  "",
  `## Les pièces qui changent (${changees.length})`,
  "",
  ...changees.map((k) => {
    const a = A.get(k);
    const p = P.get(k);
    const n = (m, i) => m.champs.filter((c) => c.issue === i).length;
    return `- ${k} : ${a.issue} → ${p.issue} ; justes ${n(a, "juste")} → ${n(p, "juste")}, silences ${n(a, "silence")} → ${n(p, "silence")}`;
  }),
  "",
];
writeFileSync(mdF, lignes.join("\n"));
console.log(lignes.join("\n"));
if (
  manquantes.length > 0 ||
  ecartsActif.length > 0 ||
  nouvellesFautes.length > 0 ||
  echangesPromue.length > 0
)
  process.exitCode = 1;
