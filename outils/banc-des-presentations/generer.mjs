// Banc des présentations (Lot 0, 14 décembre 2026) : un corpus FICTIF de plans OCR
// (fragments et boîtes), 6 présentations × 8 perturbations × 3 jeux de taux, graine fixe.
// Aucune donnée réelle : noms, matricules et montants sont tirés ici. Le moteur n'est pas
// touché : ce fichier n'écrit que des cas { fragments, concepts } que le banc
// (apps/api/src/malica/lecture/banc-des-presentations.ts) donne à la chaîne de production.
//
//   node outils/banc-des-presentations/generer.mjs <corpus.json>
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

let s = 20261214;
const r = () => (s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 2 ** 32;
const pick = (a) => a[Math.floor(r() * a.length)];
const fmt = (mil) => {
  const e = Math.floor(mil / 1000);
  const d = String(mil % 1000).padStart(3, "0");
  return `${e},${d}`;
};
const dec = (mil) => `${Math.floor(mil / 1000)}.${String(mil % 1000).padStart(3, "0")}`;
const DESIG = [
  "Cable HDMI 2m",
  "Papier A4 80g",
  "Stylo bleu",
  "Classeur dos 8cm",
  "Toner noir",
  "Cle USB 32Go",
  "Agrafeuse",
  "Chemise cartonnee",
  "Ruban adhesif",
  "Enveloppes kraft",
  "Souris optique",
  "Clavier AZERTY",
  "Calculatrice",
  "Ramette couleur",
  "Marqueur noir",
  "Bloc notes",
];
const NOMS = [
  "STE ALPHA BUREAU SARL",
  "STE OMEGA FOURNITURES",
  "MAGASIN EL AMAL",
  "STE DELTA INFO SARL",
];

const FAMILLES = [
  "T1_tableau",
  "T2_tableau_designation_2_lignes",
  "R1_ticket_1_ligne",
  "R2_ticket_montant_2e_ligne",
  "R3_ticket_montant_mi_hauteur",
  "R4_ticket_montant_1re_ligne",
];
const PERTURBATIONS = [
  "propre",
  "colle",
  "decalage",
  "rotation_1",
  "rotation_2_5",
  "cisaillement",
  "perspective",
  "combo",
];
const TAUX = [[19], [7, 19], [7, 13, 19]];

/**
 * Un cas. `variante` (corpus piège, Lot 2b) change l'écriture, jamais la graine du corpus de
 * base : `operateur` entre la quantité et le prix d'un reçu (« x » par défaut), `prefixe` du
 * taux d'un reçu (« T »), `designations` (au lieu de la liste commune), `prefixeTableau` (le
 * taux d'un tableau imprimé avec le préfixe), `tagUnTaux` (un reçu à un taux l'imprime aussi).
 */
export function cas(id, famille, perturbation, taux, n, variante = {}) {
  const { operateur = "x", prefixe = "T", prefixeTableau = false, tagUnTaux = false } = variante;
  const ticket = famille.startsWith("R");
  const cw = ticket ? 0.0105 : 0.0075; // largeur d'un caractère
  const h = ticket ? 0.016 : 0.012; // hauteur d'une ligne
  const pas = h * 1.55;
  const xg = ticket ? 0.26 : 0.06;
  const xd = ticket ? 0.74 : 0.93;
  const colle = perturbation === "colle" || perturbation === "combo";
  const decal = perturbation === "decalage" || perturbation === "combo" ? 0.5 * pas : 0;
  const F = [];
  const frag = (t, x, y, droite = false) => {
    const w = t.length * cw;
    F.push({ t, x0: droite ? x - w : x, x1: droite ? x : x + w, y0: y - h / 2, y1: y + h / 2 });
  };
  let y = 0.05;
  const nom = pick(NOMS);
  const mf = `${String(1000000 + Math.floor(r() * 8999999)).slice(0, 7)}${pick("ABCDEFGHJKLMNPQRSTVWXYZ")}/A/M/000`;
  const jour = 1 + Math.floor(r() * 27);
  const date = `${String(jour).padStart(2, "0")}/11/2026`;
  const num = `F-2026-${String(Math.floor(r() * 900) + 100)}`;
  frag(nom, xg, y);
  y += pas;
  frag(`MF : ${mf}`, xg, y);
  y += pas;
  frag(`Date : ${date}`, xg, y);
  frag(`${ticket ? "Ticket" : "Facture"} N° ${num}`, xd, y, true);
  y += pas * 1.6;

  // les articles
  const lignes = [];
  const desigs = [...(variante.designations ?? DESIG)].sort(() => r() - 0.5);
  for (let i = 0; i < n; i++) {
    const q = 1 + Math.floor(r() * 12);
    const pu = 500 + Math.floor(r() * 49500);
    const m = q * pu;
    const t = taux[i % taux.length];
    lignes.push({ designation: desigs[i], q, pu, m, t });
  }
  if (famille.startsWith("T")) {
    frag("Designation", xg, y);
    frag("Qte", 0.56, y, true);
    frag("P.U.HT", 0.71, y, true);
    frag("TVA", 0.76, y);
    frag("Montant HT", xd, y, true);
    y += pas;
    for (const l of lignes) {
      frag(l.designation, xg, y);
      if (colle) {
        frag(`${l.q} ${fmt(l.pu)}`, 0.71, y, true);
        frag(`${prefixeTableau ? prefixe : ""}${l.t}% ${fmt(l.m)}`, xd, y + decal, true);
      } else {
        frag(String(l.q), 0.56, y, true);
        frag(fmt(l.pu), 0.71, y, true);
        frag(`${prefixeTableau ? prefixe : ""}${l.t}%`, 0.76, y);
        frag(fmt(l.m), xd, y + decal, true);
      }
      if (famille === "T2_tableau_designation_2_lignes") {
        y += pas;
        frag(`ref ${100 + Math.floor(r() * 899)} lot ${1 + Math.floor(r() * 9)}`, xg, y);
      }
      y += pas;
    }
  } else {
    const taux1 = taux.length === 1 && !tagUnTaux;
    for (const l of lignes) {
      const tag = taux1 ? "" : `${prefixe}${l.t}%`;
      const qp = colle
        ? `${l.q}${operateur}${fmt(l.pu)}${tag}`
        : `${l.q} ${operateur} ${fmt(l.pu)}${tag ? " " + tag : ""}`;
      if (famille === "R1_ticket_1_ligne") {
        frag(l.designation, xg, y);
        frag(qp, 0.5, y);
        frag(fmt(l.m), xd, y + decal, true);
        y += pas;
      } else {
        const y1 = y,
          y2 = y + pas;
        frag(l.designation, xg, y1);
        frag(qp, xg + 0.03, y2);
        const ym =
          famille === "R2_ticket_montant_2e_ligne"
            ? y2
            : famille === "R3_ticket_montant_mi_hauteur"
              ? (y1 + y2) / 2
              : y1;
        frag(fmt(l.m), xd, ym + decal, true);
        y += 2 * pas;
      }
    }
  }
  y += pas * 0.6;
  // le pied : seuls les taux qu'un article porte s'impriment
  taux = taux.filter((t) => lignes.some((l) => l.t === t));
  const ht = lignes.reduce((a, l) => a + l.m, 0);
  const bases = {},
    tvas = {};
  for (const t of taux) {
    const b = lignes.filter((l) => l.t === t).reduce((a, l) => a + l.m, 0);
    bases[t] = b;
    tvas[t] = Math.round((b * t) / 100);
  }
  const timbre = ticket ? 0 : 1000;
  const ttc = ht + Object.values(tvas).reduce((a, v) => a + v, 0) + timbre;
  const xl = ticket ? xg : 0.55;
  frag("Total HT", xl, y);
  frag(fmt(ht), xd, y + decal, true);
  y += pas;
  for (const t of taux) {
    if (taux.length === 1) frag(`TVA ${t}%`, xl, y);
    else if (ticket) frag(`TVA ${t}% /${fmt(bases[t])}`, xl, y);
    else {
      frag(`TVA ${t}%`, xl, y);
      frag(fmt(bases[t]), 0.76, y + decal, true);
    }
    frag(fmt(tvas[t]), xd, y + decal, true);
    y += pas;
  }
  if (timbre) {
    frag("Timbre fiscal", xl, y);
    frag(fmt(timbre), xd, y + decal, true);
    y += pas;
  }
  frag("Total TTC", xl, y);
  frag(fmt(ttc), xd, y + decal, true);
  y += pas;

  // la géométrie de la prise de vue
  const deg =
    perturbation === "rotation_1" || perturbation === "combo"
      ? 1
      : perturbation === "rotation_2_5"
        ? 2.5
        : 0;
  const a = (deg * Math.PI) / 180;
  const shear = perturbation === "cisaillement" ? 0.03 : 0;
  const persp = perturbation === "perspective" ? 0.15 : 0;
  const tr = ([x, yy]) => {
    let X = x - 0.5,
      Y = yy - 0.5;
    [X, Y] = [X * Math.cos(a) - Y * Math.sin(a), X * Math.sin(a) + Y * Math.cos(a)];
    Y += shear * X;
    Y *= 1 + persp * X;
    X *= 1 + persp * (Y + 0.5) * 0.3;
    return [X + 0.5, Y + 0.5];
  };
  const fragments = F.map((f) => {
    const pts = [
      [f.x0, f.y0],
      [f.x1, f.y0],
      [f.x1, f.y1],
      [f.x0, f.y1],
    ].map(tr);
    const xs = pts.map((p) => p[0]),
      ys = pts.map((p) => p[1]);
    return {
      texte: f.t,
      x0: Math.min(...xs),
      y0: Math.min(...ys),
      x1: Math.max(...xs),
      y1: Math.max(...ys),
    };
  });

  const concepts = {
    raison_sociale_emetteur: nom,
    matricule_fiscal_emetteur: mf,
    date_operation: date,
    numero_facture: num,
    total_ht: dec(ht),
    total_ttc: dec(ttc),
    base_tva_par_taux: Object.fromEntries(taux.map((t) => [String(t), dec(bases[t])])),
    montant_tva_par_taux: Object.fromEntries(taux.map((t) => [String(t), dec(tvas[t])])),
    ...(timbre ? { droit_timbre: dec(timbre) } : {}),
    lignes: lignes.map((l) => ({
      designation: l.designation,
      quantite: String(l.q),
      prix_unitaire_ht: dec(l.pu),
      montant_ligne_ht: dec(l.m),
      taux_tva_ligne: String(l.t),
    })),
  };
  return { id, famille, perturbation, taux: taux.length, articles: n, fragments, concepts };
}

export { FAMILLES };

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const out = [];
  let k = 0;
  for (const f of FAMILLES)
    for (const p of PERTURBATIONS)
      for (const t of TAUX) {
        k++;
        out.push(cas(`L0-${String(k).padStart(3, "0")}`, f, p, t, 2 + (k % 5)));
      }
  const [fichier] = process.argv.slice(2);
  if (!fichier) throw new Error("usage : generer.mjs <corpus.json>");
  writeFileSync(fichier, JSON.stringify(out));
  console.log(out.length, "cas");
}
