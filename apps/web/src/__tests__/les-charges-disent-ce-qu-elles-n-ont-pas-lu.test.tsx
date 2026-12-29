// @vitest-environment jsdom
/**
 * Charges : une lecture en échec n'est pas un mois sans charge, l'absence des règles du pays met fin
 * à l'attente, et les familles se relisent dans la langue choisie.
 */
import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { fr } from "@malica/socle/messages-fr";

import { monterLEcran, ranger, simulerLeServeur } from "./ecran-de-la-societe";
import { useI18n, type Locale } from "@/i18n";
import { Route } from "../routes/_authenticated/pme.charges";

const VIDE = fr["pme.charges.empty"];
const LECTURES = {
  "referentiel.activePack": { id: "pack", version: "1" },
  "referentiel.socleParams": { moneyDecimals: 3 },
  "charges.familles": [
    { code: "ENERGIE", label: "Énergie", isFallback: false },
    { code: "NON_CLASSE", label: "Non classée", isFallback: true },
  ],
  "charges.anomalyThreshold": null,
  "charges.articles": [],
  "charges.questions": [],
  "charges.enAttenteDeDate": { pieces: 0, totalHt: null, piecesSansCours: 0 },
  "charges.enAttenteDeCours": { pieces: 0, devises: [] },
};

afterEach(ranger);

describe("la langue des familles", () => {
  it("un changement de langue relit leurs noms", async () => {
    const serveur = simulerLeServeur(LECTURES);
    let choisir: (l: Locale) => void = () => undefined;
    const Ecran = (Route as unknown as { options: { component: () => React.ReactNode } }).options
      .component;
    const DansLaLangue = () => {
      choisir = useI18n().setLocale;
      return <Ecran />;
    };
    monterLEcran({ options: { component: DansLaLangue } });
    await screen.findByText(VIDE);
    await act(async () => choisir("ar"));
    await waitFor(() => {
      const langues = serveur.appels
        .filter((a) => a.methode === "charges.familles")
        .map((a) => a.args[1]);
      expect(langues).toEqual(["fr", "ar"]);
    });
    await act(async () => choisir("fr"));
  });
});
