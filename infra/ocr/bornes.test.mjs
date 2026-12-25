/**
 * Les bornes du service OCR sont celles du dépôt de l'API.
 *
 * L'API refuse au dépôt une image de trop de pixels ou une pièce trop lourde ; le service, qui
 * vit dans une autre image et reçoit aussi des pages extraites d'un PDF, tient les mêmes bornes
 * avant de décoder. Deux langages, donc deux écritures : cette épreuve les compare. Plus basse,
 * la borne du service rendrait « illisible » une pièce admise ; plus haute, elle ne protégerait
 * rien de plus. Elle lit les FICHIERS, sans rien démarrer.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

const lire = (chemin) => readFileSync(new URL(chemin, import.meta.url), "utf8");

/** Le nombre que `motif` capture ; un produit (« 40 * 1024 * 1024 ») est calculé. */
function nombre(texte, motif) {
  const m = texte.match(motif);
  assert.ok(m, `borne introuvable : ${motif}`);
  return m[1]
    .replaceAll("_", "")
    .split("*")
    .reduce((produit, n) => produit * Number(n), 1);
}

it("une image de trop de pixels : la même borne au dépôt et au service", () => {
  assert.equal(
    nombre(lire("redressement.py"), /"OCR_PIXELS_MAX", "(\d+)"/),
    nombre(lire("../../apps/api/src/miniature.ts"), /PLAFOND_PIXELS = ([\d_]+);/),
  );
});

it("une pièce trop lourde : la même borne au dépôt et au service", () => {
  const stockage = lire("../../apps/api/src/stockage.ts");
  assert.equal(
    nombre(lire("service.py"), /"OCR_OCTETS_MAX", str\(([\d *]+)\)/),
    nombre(stockage, /TAILLE_MAX_PIECE = (\d+) \* MEGAOCTET;/) *
      nombre(stockage, /MEGAOCTET = ([\d *]+);/),
  );
});
