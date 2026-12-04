/**
 * Pas de devise sans montant (recette H, H-14).
 *
 * L'accueil PME écrivait « — TND Aucune facture comptée ce mois-ci » : sans solde de TVA, le
 * montant est « — » mais la devise restait, orpheline, devant la phrase. La devise suit le
 * montant : sans montant, pas de devise.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const accueil = readFileSync(join(__dirname, "../routes/_authenticated/pme.index.tsx"), "utf8");

describe("pas de devise sans montant (H-14)", () => {
  it("la tuile TVA n'écrit la devise que lorsqu'un solde existe", () => {
    const tuile = accueil.slice(
      accueil.indexOf('to="/pme/tva"'),
      accueil.indexOf("pme.tva.col.collectee"),
    );
    expect(tuile).toContain("pme.tva.aucunePiece");
    // Aucune devise écrite sans condition sur le solde.
    expect(tuile).not.toMatch(/(?<!\$)\{a\.devise\}/);
    expect(tuile).toMatch(/a\.tva\.solde === null \? null : `\$\{a\.devise\} `/);
  });
});
