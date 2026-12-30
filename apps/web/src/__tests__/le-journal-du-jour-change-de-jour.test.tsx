// @vitest-environment jsdom
/** Le journal du jour dit son jour et en change ; il dit aussi l'absence de client et l'échec. */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const serveur = vi.hoisted(() => ({
  supervision: { listClients: vi.fn() },
  journalDuJour: { lire: vi.fn() },
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => serveur }));
vi.mock("@/components/malica/ecriture-libre", () => ({ EcritureLibre: () => null }));

import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { Route } from "../routes/_authenticated/cabinet.journal";
import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import { relireApresLEchec } from "./lecture-en-echec-d-essai";

const AUJOURD_HUI = "2026-10-28";
const VIDE = "Aucune écriture inscrite ce jour-là.";
const { lire } = serveur.journalDuJour;
const { listClients } = serveur.supervision;

/** Le jour demandé au serveur ; sans jour, le sien, comme l'API. */
const journalDe = async (_cabinet: string, _client: string, jour: string | null) => ({
  jour: jour ?? AUJOURD_HUI,
  aujourdhui: AUJOURD_HUI,
  fuseau: "Africa/Tunis",
  journaux: [],
  totaux: { ecritures: 0, validees: 0, forcees: 0, contrePassations: 0, soldes: [] },
  dernierExport: null,
  exports: [],
});
/** Le champ de date de l'écran, une fois le journal lu. */
const champDuJour = () =>
  waitFor(() => {
    const champ = document.querySelector<HTMLInputElement>('input[type="date"]');
    if (!champ) throw new Error("aucun champ de date à l'écran");
    return champ;
  });
/** Le geste vers le jour voisin, bouton ou lien. */
const geste = (nom: RegExp) =>
  screen.queryByRole("button", { name: nom }) ?? screen.getByRole("link", { name: nom });
const jourDemande = () => (lire.mock.lastCall as unknown[])[2];

beforeEach(() => {
  ecrireDossierCourant(null);
  listClients.mockResolvedValue([
    { tenantId: "client", name: "Client", engagementStatus: "actif" },
  ]);
  lire.mockImplementation(journalDe);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("le jour du journal", () => {
  it("montre le jour lu, même sans jour dans l'adresse", async () => {
    ouvrirLEcran(Route, "/cabinet/journal");
    await screen.findByText(VIDE);
    expect((await champDuJour()).value).toBe(AUJOURD_HUI);
  });

  it("choisir une date ouvre ce jour, et l'adresse le garde", async () => {
    const routeur = ouvrirLEcran(Route, `/cabinet/journal?jour=${AUJOURD_HUI}`);
    await screen.findByText(VIDE);
    fireEvent.change(await champDuJour(), { target: { value: "2026-09-30" } });
    await waitFor(() => expect(jourDemande()).toBe("2026-09-30"));
    expect(routeur.state.location.search).toMatchObject({ jour: "2026-09-30" });
  });

  it("va au jour précédent, par-dessus le mois, puis revient au suivant", async () => {
    ouvrirLEcran(Route, "/cabinet/journal?jour=2026-10-01");
    await screen.findByText(VIDE);
    fireEvent.click(geste(/jour précédent|veille/i));
    await waitFor(() => expect(jourDemande()).toBe("2026-09-30"));
    await screen.findByText(VIDE);
    fireEvent.click(geste(/jour suivant|lendemain/i));
    await waitFor(() => expect(jourDemande()).toBe("2026-10-01"));
  });

  it("ne va pas au-delà du jour du cabinet, ni au bouton ni à la date", async () => {
    ouvrirLEcran(Route, "/cabinet/journal");
    await screen.findByText(VIDE);
    expect(screen.getByRole("heading", { name: "28 octobre 2026" })).toBeTruthy();
    expect((geste(/jour suivant|lendemain/i) as HTMLButtonElement).disabled).toBe(true);
    const avant = lire.mock.calls.length;
    fireEvent.change(await champDuJour(), { target: { value: "2026-10-29" } });
    fireEvent.change(await champDuJour(), { target: { value: "0202-10-01" } });
    expect(lire.mock.calls.length).toBe(avant);
  });
});

describe("le journal sans client, ou en échec", () => {
  it("sans client, invite à en ajouter un au lieu de charger sans fin", async () => {
    listClients.mockResolvedValue([]);
    ouvrirLEcran(Route, "/cabinet/journal");
    const invitation = await waitFor(() => {
      const lien = document.querySelector('a[href^="/cabinet/clients"]');
      if (!lien) throw new Error("aucun lien vers les clients");
      return lien;
    });
    expect(invitation.textContent).toMatch(/client/i);
    expect(screen.queryByText("Chargement…")).toBeNull();
    expect(screen.queryByText(VIDE)).toBeNull();
    expect(lire).not.toHaveBeenCalled();
  });

  it("quand le journal échoue, le dit et relit, sans annoncer un jour vide", async () => {
    lire.mockRejectedValue(new Error("panne"));
    ouvrirLEcran(Route, "/cabinet/journal");
    await relireApresLEchec(lire);
    expect(screen.queryByText(VIDE)).toBeNull();
  });

  it("quand la liste des clients échoue, le dit et relit, sans charger sans fin", async () => {
    listClients.mockRejectedValue(new Error("panne"));
    ouvrirLEcran(Route, "/cabinet/journal");
    await relireApresLEchec(listClients);
    expect(screen.queryByText("Chargement…")).toBeNull();
  });
});
