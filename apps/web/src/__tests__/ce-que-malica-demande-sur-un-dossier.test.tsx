// @vitest-environment jsdom
/**
 * « Ce que Malica demande », au dossier d'un client : une lecture en échec n'est pas « aucune
 * question », et une réponse refusée se dit à côté de la question.
 */
import type { ChargeQuestionRow, ClientSummary } from "@malica/socle/ports/repositories";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", name: "Comptabilité", jurisdiction: "TN" } }),
  useMalicaPanel: () => undefined,
}));

import { Route } from "../routes/_authenticated/cabinet.dossier.$clientId";
import {
  laisserArriver,
  laPanneSeDitEtSeRelit,
  lEchecSeDit,
  ouvrir,
  serveur,
} from "./ecran-et-serveur-simules";

const QUESTION = {
  id: "q1",
  period: "2026-11",
  familleCode: "ENERGIE",
  observed: "900.000",
  baseline: "300.000",
  deviationRatio: "2.0",
  thresholdCode: "FAMILLE_CONSO",
  answer: null,
  answeredSide: null,
} as unknown as ChargeQuestionRow;
const VIDE = fr["cab.dos.questions.vide"];
const REPONSE = fr["cab.dos.questions.exceptionnel"];

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "supervision.listClients": [
      {
        tenantId: "samia",
        name: "Atelier Samia",
        jurisdiction: "TN",
        currency: "TND",
        engagementStatus: "actif",
      } as unknown as ClientSummary,
    ],
    "acces.monAcces": { role: "expert", droits: [] },
    "referential.activePack": { id: "pack-tn", version: "1" },
    "charges.questions": [QUESTION],
  });
});
afterEach(cleanup);

const ouvrirLeDossier = async () => {
  ouvrir(
    { route: Route, chemin: "/cabinet/dossier/$clientId", sous: "/_authenticated" },
    "/cabinet/dossier/samia",
  );
  await screen.findByRole("heading", { name: fr["cab.dos.questions.titre"] });
};

describe("ce que Malica demande sur un dossier", () => {
  it("lues et vides, il n'y a pas de question", async () => {
    serveur.repond({ "charges.questions": [] });
    await ouvrirLeDossier();
    expect(await screen.findByText(VIDE)).toBeTruthy();
  });

  it("en cours de lecture, l'écran ne dit pas qu'il n'y en a pas", async () => {
    serveur.repond({ "charges.questions": () => new Promise(() => undefined) });
    await ouvrirLeDossier();
    await laisserArriver();
    expect(screen.queryByText(VIDE)).toBeNull();
  });

  it("en échec, l'écran le dit et relit", async () => {
    serveur.tombe("charges.questions");
    await ouvrirLeDossier();
    await laisserArriver();
    expect(screen.queryByText(VIDE)).toBeNull();
    await laPanneSeDitEtSeRelit("charges.questions");
  });

  it("une réponse refusée se dit, et la question reste à répondre", async () => {
    serveur.tombe("charges.answer");
    await ouvrirLeDossier();
    fireEvent.click(await screen.findByRole("button", { name: REPONSE }));
    await waitFor(() => expect(serveur.demandes("charges.answer")).toHaveLength(1));
    await lEchecSeDit();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: REPONSE }).disabled).toBe(false);
  });

  it("sans les règles du pays, aucune réponse ne part", async () => {
    serveur.tombe("referential.activePack");
    await ouvrirLeDossier();
    const bouton = await screen.findByRole("button", { name: REPONSE });
    await laisserArriver();
    fireEvent.click(bouton);
    await laisserArriver();
    expect(serveur.demandes("charges.answer")).toEqual([]);
    await laPanneSeDitEtSeRelit("referential.activePack");
  });
});
