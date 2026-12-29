// @vitest-environment jsdom
/**
 * « À lire », la Bibliothèque et un dossier : quand la liste des pièces ne se lit pas, l'écran le
 * dit et propose « Réessayer ». « Vide », « 0 pièce » ou « Aucune pièce » ne se disent qu'après une
 * lecture réussie — sous une société comme sous « Toutes les sociétés ».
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

import { Route as ALire } from "@/routes/_authenticated/pme.a-lire";
import { Route as Dossier } from "@/routes/_authenticated/pme.dossier.$type";
import { Route as Bibliotheque } from "@/routes/_authenticated/pme.list";

const LISTE = "capture.listAvecLecture";

afterEach(ranger);

const ECRANS = [
  { nom: "À lire", route: ALire, params: {}, vide: fr["pme.aLire.vide"] },
  { nom: "la Bibliothèque", route: Bibliotheque, params: {}, vide: fr["pme.list.empty"] },
  {
    nom: "un dossier",
    route: Dossier,
    params: { type: "achats" },
    vide: fr["pme.dossier.vide"],
  },
] as const;

/** Les dossiers du référentiel : sans eux, la Bibliothèque et un dossier ne se rangent pas. */
const DOSSIERS = "referentiel.dossiers";

/** Un compte de zéro pièce, écrit n'importe où : « 0 pièce », « 0 / 0 prise en charge ». */
const ZERO = /\b0 (pièces?|\/ 0)/;

describe.each(ECRANS)(
  "$nom, quand la liste des pièces ne se lit pas",
  ({ route, params, vide }) => {
    it("dit la panne et relit sur « Réessayer »", async () => {
      const serveur = simulerLeServeur({ ...REFERENTIEL, [LISTE]: panne() });
      monterLEcran(route, { params });
      await laPanneSeDit();
      expect(document.body.textContent).not.toContain(vide);
      expect(document.body.textContent).not.toMatch(ZERO);
      await reessayerRelit(serveur, LISTE, []);
      await waitFor(() => expect(document.body.textContent).toContain(vide));
    });

    it("n'annonce jamais une liste vide tant que rien n'est lu", async () => {
      const serveur = simulerLeServeur({ ...REFERENTIEL, [LISTE]: panne() });
      monterLEcran(route, { params });
      await waitFor(() => expect(serveur.combien(LISTE)).toBe(1));
      // La réponse en erreur est rendue : l'écran ne charge plus.
      await waitFor(() => expect(screen.queryByText(fr["common.loading"])).toBeNull());
      expect(document.body.textContent).not.toContain(vide);
    });

    it("lue et vide, la liste se dit vide, sans alerte", async () => {
      simulerLeServeur({ ...REFERENTIEL, [LISTE]: [] });
      monterLEcran(route, { params });
      await screen.findByText(vide);
      expect(screen.queryByRole("alert")).toBeNull();
    });
  },
);

describe.each(ECRANS.slice(1))("$nom, quand les dossiers ne se lisent pas", (e) => {
  it("dit la panne au lieu de charger sans fin", async () => {
    const serveur = simulerLeServeur({ ...REFERENTIEL, [DOSSIERS]: panne(), [LISTE]: [] });
    monterLEcran(e.route, { params: e.params });
    await laPanneSeDit();
    await reessayerRelit(serveur, DOSSIERS, REFERENTIEL[DOSSIERS]);
    await screen.findByText(e.vide);
  });
});

describe("sous « Toutes les sociétés »", () => {
  const LOT = "capture.listAvecLectureDesSocietes";
  const toutes = {
    dossiers: [
      { id: "alpha", name: "Alpha" },
      { id: "beta", name: "Beta" },
    ],
    societeAffichee: null,
  };

  it.each(ECRANS.slice(1))(
    "$nom dit que les pièces des sociétés ne se lisent pas, et les relit",
    async ({ route, params, vide }) => {
      const serveur = simulerLeServeur({ ...REFERENTIEL, [LOT]: panne() });
      monterLEcran(route, { params, societe: toutes });
      await laPanneSeDit();
      expect(document.body.textContent).not.toContain(vide);
      await reessayerRelit(serveur, LOT, [
        { tenantId: "alpha", pieces: [] },
        { tenantId: "beta", pieces: [] },
      ]);
      await screen.findByText(vide);
    },
  );
});
