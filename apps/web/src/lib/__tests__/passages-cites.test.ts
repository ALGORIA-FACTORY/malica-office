import { describe, expect, it } from "vitest";

import { passagesCites } from "../passages-cites";

const ARTICLE =
  "Article 18\nLes assujettis sont tenus d'émettre une facture\npour chaque opération (vente, service). Ils la numérotent dans une série ininterrompue.";

describe("le passage cité, dans l'article entier", () => {
  it("se retrouve malgré des blancs différents, et le texte reste entier", () => {
    const morceaux = passagesCites(
      ARTICLE,
      "tenus d'émettre une  facture pour chaque opération (vente, service). […] Ils la numérotent dans une série",
    )!;
    expect(morceaux.map((m) => m.texte).join("")).toBe(ARTICLE);
    expect(morceaux.filter((m) => m.cite).map((m) => m.texte)).toEqual([
      "tenus d'émettre une facture\npour chaque opération (vente, service).",
      "Ils la numérotent dans une série",
    ]);
  });

  it("ne surligne pas deux fois un passage qui en recouvre un autre", () => {
    const morceaux = passagesCites(
      ARTICLE,
      "émettre une facture pour chaque opération\nfacture pour chaque opération (vente, service)",
    )!;
    expect(morceaux.map((m) => m.texte).join("")).toBe(ARTICLE);
  });

  it("ne désigne rien quand l'extrait est trop court ou absent du texte", () => {
    expect(passagesCites(ARTICLE, "Article 18")).toBeNull();
    expect(passagesCites(ARTICLE, "Une phrase qui n'est pas dans cet article.")).toBeNull();
  });
});
