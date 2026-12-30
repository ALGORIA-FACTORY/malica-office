/**
 * Recette du 27 novembre 2026 (UX-12) : pas de jeton dans l'URL. Les trois pages qui reçoivent un secret par lien
 * (invitation, confirmation d'adresse, nouveau mot de passe) le lisent dans le FRAGMENT, l'effacent de l'historique
 * et ne le laissent partir dans aucun Referer ; aucune ne le prend dans la chaîne de requête.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROUTES = join(__dirname, "..", "routes");
const PAGES = ["invitation.tsx", "confirmer-adresse.tsx", "reinitialiser.tsx"] as const;

describe.each(PAGES)("%s", (page) => {
  const source = readFileSync(join(ROUTES, page), "utf8");
  it("lit le secret dans le fragment, jamais dans la chaîne de requête", () => {
    expect(source).toContain("window.location.hash");
    expect(source).not.toMatch(/URLSearchParams/);
    // Le seul paramètre admis dit QUEL lien a été suivi (« Ce n'est pas moi »), jamais son secret.
    if (page === "confirmer-adresse.tsx") {
      expect(source).toContain('s["arret"] === 1 ? { arret: 1 } : {}');
      expect(source.match(/s\["/g)).toHaveLength(1);
    } else expect(source).not.toMatch(/location\.search|useSearch\(/);
  });
  it("l'efface de l'historique dès qu'il est lu", () => {
    expect(source).toMatch(
      /window\.history\.replaceState\(\s*null,\s*"",\s*window\.location\.pathname[\s+a-z.]*\)/,
    );
  });
  it("ne le laisse partir dans aucun Referer et ne se laisse pas indexer", () => {
    expect(source).toMatch(/name: "referrer",\s*content: "no-referrer"/);
    expect(source).toMatch(/name: "robots",\s*content: "noindex"/);
  });
});
