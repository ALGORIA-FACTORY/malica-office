// @vitest-environment jsdom
/**
 * G-06 (recette du 3 décembre 2026) : le libellé, la source et la note d'une référence sont des
 * données en français ; sur l'écran arabe, leur ponctuation (« … ») se rangeait mal. Chacun est isolé
 * dans son propre sens d'écriture (`<bdi>`), sans changer l'alignement de la ligne. La traduction de ces
 * données en base reste à faire (après le 5/12). Données d'essai manifestement fictives.
 */
import type { CatalogueDeLaTour } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "ar", dir: "rtl" }),
}));

const CATALOGUE: CatalogueDeLaTour = {
  jour: "2026-12-03",
  total: 1,
  par_confiance: { a_confirmer: 1 },
  packs: [],
  lignes: [
    {
      domaine: "parametre",
      juridiction: "TN",
      code: "essai_marge",
      libelle: "Marge d'essai",
      valeur: "0.06",
      source: "Texte d'essai",
      autorite: "Essai",
      confiance: "a_confirmer",
      depuis: "2026-01-01",
      jusqu_au: null,
      note: "Note d'essai « à confirmer ».",
      en_vigueur: true,
    },
  ],
};

vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ tour: { catalogue: vi.fn(async () => CATALOGUE) } }),
}));

import { LeCatalogueDeReferences } from "../catalogue";

afterEach(cleanup);

describe("Tour › Catalogue, une donnée en français sur l'écran arabe", () => {
  it("isole le libellé, la source et la note dans leur sens d'écriture", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <LeCatalogueDeReferences />
      </QueryClientProvider>,
    );
    for (const texte of ["Marge d'essai", "Texte d'essai", "Note d'essai « à confirmer »."])
      expect((await screen.findByText(texte)).tagName).toBe("BDI");
  });
});
