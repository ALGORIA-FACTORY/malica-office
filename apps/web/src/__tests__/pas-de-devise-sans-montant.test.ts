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
      // La carte n'est plus un lien (son mois se choisit dessus, 7 décembre 2026) : elle
      // commence à son cadre.
      accueil.indexOf('<div className="mois"'),
      accueil.indexOf("pme.tva.col.collectee"),
    );
    expect(tuile).toContain("pme.tva.aucunePiece");
    // Aucune devise écrite sans condition sur le solde.
    expect(tuile).not.toMatch(/(?<!\$)\{carte\.devise\}/);
    expect(tuile).toMatch(/carte\.tva\.solde === null \? null : `\$\{carte\.devise\} `/);
  });
});
