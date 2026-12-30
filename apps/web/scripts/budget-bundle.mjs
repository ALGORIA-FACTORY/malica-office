/**
 * Le budget du bundle de la coque — ce qu'un téléphone télécharge avant le
 * premier écran, et ce qu'une mise à jour en vol lui coûte.
 *
 *   npm run build:coque:staging -w @malica/web && node scripts/budget-bundle.mjs
 *
 * Deux nombres, deux plafonds :
 *   - le JavaScript initial (l'entrée, ce que index.html précharge, et leurs imports), gzippé :
 *     200 Ko. Le démarrage à froid sur un Tecno dépasse 3,5 s au-delà de
 *     350 Ko ; le lot P (7 novembre 2026) l'a ramené de 250 à 132 Ko — le
 *     dictionnaire français et les feuilles des espaces n'y sont plus. Les
 *     deux paquets de dictionnaire de la langue (base et espaces, 70 à 80 Ko,
 *     `i18n/dictionnaires.ts`) se chargent au démarrage sans être préchargés
 *     ici : 200 Ko laissent leur place sous l'ancien plafond, et un retour en
 *     arrière se voit ;
 *   - le bundle entier tel que Capgo l'envoie (tout .output/public, gzippé
 *     fichier par fichier) : 2,5 Mo — au-delà, une mise à jour en 3G se coupe
 *     à 3 Mo ; le lot P l'a ramené de 2 459 à 2 193 Ko (les `.woff` hérités,
 *     jamais lus par la WebView, n'y sont plus).
 *
 * Le script échoue si un plafond est dépassé : la CI le dit avant Play.
 */
import { gzipSync } from "node:zlib";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const RACINE = new URL("../.output/public/", import.meta.url);
const PUBLIC = decodeURIComponent(RACINE.pathname.replace(/^\/([A-Za-z]:)/, "$1"));

const PLAFOND_INITIAL = 200 * 1024;
const PLAFOND_BUNDLE = 2.5 * 1024 * 1024;

const gz = (chemin) => gzipSync(readFileSync(chemin)).length;
const ko = (n) => `${(n / 1024).toFixed(0)} Ko`;

const index = readFileSync(join(PUBLIC, "index.html"), "utf8");
const initiaux = [
  ...new Set([...index.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1])),
];
if (initiaux.length === 0) {
  console.error("index.html ne précharge aucun script : le bundle de coque est-il construit ?");
  process.exit(2);
}

/*
 * index.html ne nomme que l'entrée : ce qu'elle importe d'emblée se charge aussi avant le premier
 * écran. Sans suivre ces imports, la mesure lisait 1 Ko et le plafond ne gardait plus rien.
 * L'entrée ne fait que lancer le démarrage par un `import("…")` : celui-là compte. Les imports
 * différés des autres fichiers sont des écrans, qui viennent après.
 */
const IMPORT_D_EMBLEE = /(?:\bfrom|\bimport)\s*["'`]\.\/([^"'`]+\.js)["'`]/g;
const IMPORT_DE_L_ENTREE = /(?:\bfrom|\bimport)\s*\(?["'`]\.\/([^"'`]+\.js)["'`]/g;
const entrees = new Set(initiaux);
for (const f of initiaux) {
  const imports = entrees.has(f) ? IMPORT_DE_L_ENTREE : IMPORT_D_EMBLEE;
  for (const [, nom] of readFileSync(join(PUBLIC, f), "utf8").matchAll(imports)) {
    const suivi = `assets/${nom}`;
    // Le tableau s'allonge pendant le parcours : les imports des imports suivent.
    if (!initiaux.includes(suivi)) initiaux.push(suivi);
  }
}

let initial = 0;
for (const f of initiaux) initial += gz(join(PUBLIC, f));

function parcourir(dossier) {
  let total = 0;
  for (const nom of readdirSync(dossier)) {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) total += parcourir(chemin);
    else total += gz(chemin);
  }
  return total;
}
const bundle = parcourir(PUBLIC);

const lignes = [
  ["JavaScript initial (gzip)", initial, PLAFOND_INITIAL, `${initiaux.length} fichiers`],
  ["bundle entier (gzip)", bundle, PLAFOND_BUNDLE, relative(process.cwd(), PUBLIC)],
];
let depasse = false;
for (const [nom, mesure, plafond, detail] of lignes) {
  const ok = mesure <= plafond;
  depasse ||= !ok;
  console.log(`${ok ? "OK " : "KO "} ${nom} : ${ko(mesure)} / ${ko(plafond)}  (${detail})`);
}
process.exit(depasse ? 1 : 0);
