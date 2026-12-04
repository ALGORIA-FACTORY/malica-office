/**
 * L'état de la licence, une seule vérité (re-test B-17 du 4 décembre 2026) : la base n'écrit que
 * pour une licence active ; une licence résiliée se dit comme telle.
 */
import { describe, expect, it } from "vitest";

import { licenceOuverte, licenceResiliee } from "../etat-de-la-licence";

describe("l'état de la licence", () => {
  it("seule une licence active (ou pas encore lue) laisse ajouter une pièce", () => {
    expect(licenceOuverte("active")).toBe(true);
    expect(licenceOuverte(null)).toBe(true);
    expect(licenceOuverte(undefined)).toBe(true);
    expect(licenceOuverte("resiliee")).toBe(false);
    expect(licenceOuverte("suspendue")).toBe(false);
  });

  it("résiliée se reconnaît, et seulement elle", () => {
    expect(licenceResiliee("resiliee")).toBe(true);
    expect(licenceResiliee("suspendue")).toBe(false);
    expect(licenceResiliee(null)).toBe(false);
  });
});
