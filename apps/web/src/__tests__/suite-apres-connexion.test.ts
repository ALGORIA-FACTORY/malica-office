/**
 * Après la connexion, `/auth` ne mène qu'à l'accueil ou à la page
 * d'invitation : une `suite` libre ferait de l'écran de connexion un tremplin
 * vers n'importe quelle adresse (redirection ouverte).
 */
import { describe, expect, it } from "vitest";

import { lireSuite } from "@/lib/suite-apres-connexion";

describe("la suite après connexion", () => {
  it("admet la page d'invitation", () => {
    expect(lireSuite({ suite: "/invitation" })).toEqual({ suite: "/invitation" });
  });

  it("ignore toute autre destination", () => {
    for (const suite of [
      "https://ailleurs.example",
      "//ailleurs.example",
      "/cabinet",
      "/invitation/x",
      42,
    ]) {
      expect(lireSuite({ suite })).toEqual({});
    }
  });

  it("n'ouvre l'onglet de création d'accès que sur demande explicite", () => {
    expect(lireSuite({ mode: "signup" })).toEqual({ mode: "signup" });
    expect(lireSuite({ mode: "forgot" })).toEqual({ mode: "forgot" });
    expect(lireSuite({ mode: "admin" })).toEqual({});
  });

  it("garde l'offre cliquée sur le site, si elle a la forme d'un code", () => {
    expect(lireSuite({ offre: "solo" })).toEqual({ offre: "solo" });
    expect(lireSuite({ mode: "signup", offre: "premium" })).toEqual({
      mode: "signup",
      offre: "premium",
    });
    for (const offre of ["", "S", "Solo", "solo;drop", "../x", "https://x", 3, null]) {
      expect(lireSuite({ offre })).toEqual({});
    }
  });

  it("n'ouvre la création sur un cabinet que sur demande explicite", () => {
    expect(lireSuite({ nature: "cabinet" })).toEqual({ nature: "cabinet" });
    expect(lireSuite({ nature: "pme" })).toEqual({});
    expect(lireSuite({ nature: "plateforme" })).toEqual({});
  });
});
