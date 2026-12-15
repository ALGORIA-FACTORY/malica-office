// Les agrégats d'un banc sur des pièces réelles (`banc-production.yml`, 15 décembre 2026) : des
// COMPTES seulement. Aucun identifiant de pièce, aucune valeur lue ni attendue, aucune raison
// du moteur : le dépôt est public, et le journal d'un workflow l'est avec lui.
//
//   node outils/banc-des-presentations/agregats-du-banc.mjs <actif.json> [<allumee.json> <promue.json>] [titre]
//
// Rend, en Markdown, sur la sortie standard : les pièces par issue, les champs par issue
// (juste, faux, inventé, silence, signalé), et avec une ombre : l'actif inchangé ou non, la
// matrice des issues actif → promue, les faux et inventés que la promue ajoute.
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const args = process.argv.slice(2);
const [actifF, allumeeF, promueF] = args.length >= 3 ? args : [args[0]];
const titre = args.length >= 4 ? args[3] : args.length === 2 ? args[1] : "Banc de production";
if (!actifF)
  throw new Error(
    "usage : agregats-du-banc.mjs <actif.json> [<allumee.json> <promue.json>] [titre]",
  );

const lire = (f) =>
  new Map(JSON.parse(readFileSync(f, "utf8")).map((m) => [`${m.corpus} ${m.id}`, m]));
const ISSUES = ["juste", "faux", "invente", "silence", "signale"];
const champs = (ms) => {
  const c = Object.fromEntries(ISSUES.map((i) => [i, 0]));
  for (const m of ms) for (const ch of m.champs) c[ch.issue] += 1;
  return c;
};
const pieces = (ms) => {
  const c = {};
  for (const m of ms) c[m.issue] = (c[m.issue] ?? 0) + 1;
  return c;
};
const ligne = (o) =>
  Object.entries(o)
    .map(([k, v]) => `${k} ${v}`)
    .join(" · ");

const A = lire(actifF);
const out = [`## ${titre}`, "", `Pièces : ${A.size}`, ""];
out.push(`- pièces par issue (actif) : ${ligne(pieces(A.values()))}`);
out.push(`- champs (actif) : ${ligne(champs(A.values()))}`);
let code = 0;
if (allumeeF && promueF) {
  const L = lire(allumeeF);
  const P = lire(promueF);
  const decision = (m) =>
    m && {
      issue: m.issue,
      raison: m.raison,
      sens: m.sens,
      champs: m.champs,
      production: m.production,
    };
  const bouge = [...A.keys()].filter(
    (k) => !isDeepStrictEqual(decision(A.get(k)), decision(L.get(k))),
  ).length;
  out.push(
    `- actif, ombre allumée : ${bouge === 0 ? "identique" : `${bouge} pièce(s) changée(s)`}`,
  );
  out.push(`- champs (ombre promue) : ${ligne(champs(P.values()))}`);
  const matrice = {};
  for (const [k, a] of A) {
    const t = `${a.issue} → ${P.get(k)?.issue ?? "absente"}`;
    matrice[t] = (matrice[t] ?? 0) + 1;
  }
  out.push(`- transitions actif → promue : ${ligne(matrice)}`);
  // un faux ou un inventé de la promue que l'actif n'affirmait pas, au même champ
  let ajoutes = 0;
  for (const [k, p] of P) {
    const a = A.get(k);
    for (const ch of p.champs) {
      if (ch.issue !== "faux" && ch.issue !== "invente") continue;
      const avant = a?.champs.find((x) => x.champ === ch.champ);
      if (!avant || avant.issue !== ch.issue) ajoutes += 1;
    }
  }
  out.push(`- faux ou inventés ajoutés par l'ombre : ${ajoutes}`);
  if (bouge > 0 || ajoutes > 0) code = 1;
}
console.log(out.join("\n"));
process.exit(code);
