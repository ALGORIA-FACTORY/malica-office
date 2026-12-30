// @vitest-environment jsdom
/**
 * L'écran TVA quand une de ses lectures échoue, ou quand les règles du pays ne se lisent pas : il
 * le dit et propose « Réessayer ». Il ne charge pas sans fin, et ne conclut pas « Aucune pièce
 * prise en charge » d'une lecture qui n'a pas abouti.
 */
import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  laPanneSeDit,
  monterLEcran,
  panne,
  ranger,
  reessayerRelit,
  REFERENTIEL,
  simulerLeServeur,
} from "./ecran-de-la-societe";
import { fr } from "@malica/socle/messages-fr";

import { Route } from "@/routes/_authenticated/pme.tva";

/** Un mois sans aucune pièce, tout étant lu. */
const SAIN = {
  ...REFERENTIEL,
  "referentiel.activePack": { id: "pack" },
  "referentiel.taxRates": [],
  "referentiel.declarationTva": { natureParDefaut: "biens", lignes: [] },
  "office.extraitsTransmis": [],
  "office.declarationsDeTva": [],
  "office.transmisesSansDate": [],
};

afterEach(ranger);

describe("la TVA du mois", () => {
  it("tout lu, sans pièce : un chiffre, ni alerte ni attente", async () => {
    simulerLeServeur({ ...SAIN });
    monterLEcran(Route);
    await waitFor(() => expect(document.querySelector(".chiffre")?.textContent).toMatch(/0,000/));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(fr["common.loading"])).toBeNull();
  });

  it.each([
    ["les pièces du mois", "office.extraitsTransmis"],
    ["les taux", "referentiel.taxRates"],
    ["les lignes de la déclaration", "referentiel.declarationTva"],
    ["les décimales de la devise", "referentiel.socleParams"],
    ["les déclarations déposées", "office.declarationsDeTva"],
  ] as const)("%s ne se lisent pas : l'écran le dit, et relit", async (_nom, methode) => {
    const serveur = simulerLeServeur({ ...SAIN, [methode]: panne() });
    monterLEcran(Route);
    await waitFor(() => expect(serveur.combien(methode)).toBe(1));
    await laPanneSeDit();
    expect(document.body.textContent).not.toContain("Aucune pièce prise en charge");
    await reessayerRelit(serveur, methode, SAIN[methode]);
    await waitFor(() => expect(document.querySelector(".chiffre")?.textContent).toMatch(/0,000/));
  });

  it("une panne ne se lit jamais « Aucune pièce prise en charge »", async () => {
    simulerLeServeur({ ...SAIN, "office.extraitsTransmis": panne() });
    monterLEcran(Route);
    await waitFor(() => expect(screen.queryByText(fr["common.loading"])).toBeNull());
    expect(document.body.textContent).not.toContain("Aucune pièce prise en charge");
  });

  it("les règles du pays ne se lisent pas : l'écran le dit au lieu de charger sans fin", async () => {
    simulerLeServeur({ ...SAIN, "referentiel.activePack": panne() });
    monterLEcran(Route, { societe: { packId: null } });
    await laPanneSeDit();
    expect(screen.queryByText(fr["common.loading"])).toBeNull();
  });

  it("aucune règle en vigueur pour le pays : l'écran le dit au lieu de charger sans fin", async () => {
    simulerLeServeur({ ...SAIN, "referentiel.activePack": null });
    monterLEcran(Route, { societe: { packId: null } });
    expect((await screen.findByRole("alert")).textContent).toContain(fr["refus.pays.sans_regles"]);
    expect(screen.queryByText(fr["common.loading"])).toBeNull();
  });
});
