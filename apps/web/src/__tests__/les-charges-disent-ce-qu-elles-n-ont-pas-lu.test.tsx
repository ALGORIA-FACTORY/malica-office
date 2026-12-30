// @vitest-environment jsdom
/**
 * Charges : une lecture en échec n'est pas un mois sans charge, l'absence des règles du pays met fin
 * à l'attente, et les familles se relisent dans la langue choisie.
 */
import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { fr } from "@malica/socle/messages-fr";

import {
  laPanneSeDit,
  monterLEcran,
  panne,
  ranger,
  reessayerRelit,
  simulerLeServeur,
} from "./ecran-de-la-societe";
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

describe("les charges du mois", () => {
  it("lues et vides, il n'y a pas de charge, et rien n'alerte", async () => {
    simulerLeServeur(LECTURES);
    monterLEcran(Route);
    expect(await screen.findByText(VIDE)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  for (const [quoi, methode] of [
    ["les lignes de charge", "charges.articles"],
    ["les familles", "charges.familles"],
  ] as const) {
    it(`${quoi} en échec : la page le dit et relit, sans mois vide ni compte à zéro`, async () => {
      const serveur = simulerLeServeur({ ...LECTURES, [methode]: () => panne() });
      const { container } = monterLEcran(Route);
      await laPanneSeDit();
      expect(screen.queryByText(VIDE)).toBeNull();
      expect(screen.queryByText(fr["common.loading"])).toBeNull();
      expect(container.textContent).not.toMatch(/\b0 (pièce|classe|famille)/);
      await reessayerRelit(serveur, methode, LECTURES[methode]);
      expect(await screen.findByText(VIDE)).toBeTruthy();
    });
  }

  for (const methode of [
    "charges.questions",
    "charges.enAttenteDeDate",
    "charges.enAttenteDeCours",
  ] as const) {
    it(`${methode} en échec se dit, sans cacher le reste`, async () => {
      const serveur = simulerLeServeur({ ...LECTURES, [methode]: () => panne() });
      monterLEcran(Route);
      expect(await screen.findByText(VIDE)).toBeTruthy();
      await reessayerRelit(serveur, methode, LECTURES[methode]);
    });
  }

  it("les règles du pays non lues : la page le dit et relit, sans attendre sans fin", async () => {
    const serveur = simulerLeServeur({ ...LECTURES, "referentiel.activePack": () => panne() });
    monterLEcran(Route, { societe: { packId: null } });
    await laPanneSeDit();
    expect(screen.queryByText(fr["common.loading"])).toBeNull();
    expect(screen.queryByText(VIDE)).toBeNull();
    await reessayerRelit(serveur, "referentiel.activePack", LECTURES["referentiel.activePack"]);
  });

  it("aucune règle en vigueur pour le pays : la page le dit, sans attendre sans fin", async () => {
    simulerLeServeur({ ...LECTURES, "referentiel.activePack": null });
    monterLEcran(Route, { societe: { packId: null } });
    expect((await screen.findByRole("alert")).textContent).toContain(fr["refus.pays.sans_regles"]);
    expect(screen.queryByText(fr["common.loading"])).toBeNull();
    expect(screen.queryByText(VIDE)).toBeNull();
  });

  it("en cours de lecture, elles se chargent", async () => {
    simulerLeServeur({ ...LECTURES, "charges.articles": () => new Promise(() => undefined) });
    monterLEcran(Route);
    expect(await screen.findByText(fr["common.loading"])).toBeTruthy();
    expect(screen.queryByText(VIDE)).toBeNull();
  });
});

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
