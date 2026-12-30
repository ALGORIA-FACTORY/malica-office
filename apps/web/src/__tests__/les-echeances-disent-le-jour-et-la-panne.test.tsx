// @vitest-environment jsdom
/**
 * Les échéances : celle du jour se dit « Aujourd'hui », en haut comme sur sa ligne ; et une lecture
 * en échec se dit, avec « Réessayer », sans conclure « Aucune échéance ».
 */
import { screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { Route } from "@/routes/_authenticated/pme.echeances";

const echeance = (dueDate: string) => ({
  id: dueDate,
  tenantId: "alpha",
  kind: "tva_mensuelle",
  label: "Déclaration de TVA",
  period: "2026-11",
  dueDate,
  status: "a_venir",
  dateLegale: dueDate,
  dateOrigine: "loi",
  reportMotif: null,
  reportSource: null,
});

const SAIN = {
  ...REFERENTIEL,
  "collab.deriverEcheances": [{ tenantId: "alpha", raison: null }],
  "collab.echeances": [],
};

const ligne = () => document.querySelector(".ec-liste .rw")?.textContent ?? "";

beforeEach(() => {
  // Midi : la même date à Tunis et en temps universel.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T11:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
  ranger();
});

describe("le jour d'une échéance", () => {
  it("le jour même, la ligne dit « Aujourd'hui », jamais « Dans un jour »", async () => {
    simulerLeServeur({ ...SAIN, "collab.echeances": [echeance("2026-12-28")] });
    monterLEcran(Route);
    await waitFor(() => expect(ligne()).toContain("Déclaration de TVA"));
    // La phrase du haut le dit déjà.
    expect(document.querySelector(".trd")?.textContent).toMatch(/aujourd['’]hui/i);
    expect(ligne()).toMatch(/aujourd['’]hui/i);
    expect(ligne()).not.toMatch(/dans (un|0) jours?/i);
  });

  it("le lendemain et plus tard, la ligne ne dit pas « Aujourd'hui »", async () => {
    simulerLeServeur({ ...SAIN, "collab.echeances": [echeance("2026-12-31")] });
    monterLEcran(Route);
    await waitFor(() => expect(ligne()).toMatch(/dans 3 jours/i));
    expect(ligne()).not.toMatch(/aujourd['’]hui/i);
  });
});

describe("les échéances qui ne se lisent pas", () => {
  it("l'écran dit la panne, sans « Aucune échéance », et relit", async () => {
    const serveur = simulerLeServeur({ ...SAIN, "collab.echeances": panne() });
    monterLEcran(Route);
    await screen.findByRole("alert");
    expect(document.body.textContent).not.toContain(fr["pme.echeances.empty"]);
    expect(document.body.textContent).not.toContain(fr["pme.echeances.sansMontant"]);
    await laPanneSeDit();
    await reessayerRelit(serveur, "collab.echeances", []);
    await screen.findByText(fr["pme.echeances.empty"]);
  });

  it("le calendrier n'a pas pu se préparer : ce qui en est lu ne passe pas pour complet", async () => {
    const serveur = simulerLeServeur({ ...SAIN, "collab.deriverEcheances": panne() });
    monterLEcran(Route);
    await screen.findByRole("alert");
    await waitFor(() => expect(serveur.combien("collab.echeances")).toBe(1));
    await waitFor(() => expect(screen.queryByText(fr["common.loading"])).toBeNull());
    expect(document.body.textContent).not.toContain(fr["pme.echeances.empty"]);
    await reessayerRelit(serveur, "collab.deriverEcheances", SAIN["collab.deriverEcheances"]);
  });

  it("lues et vides, elles se disent vides, sans alerte", async () => {
    simulerLeServeur(SAIN);
    monterLEcran(Route);
    await screen.findByText(fr["pme.echeances.empty"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
