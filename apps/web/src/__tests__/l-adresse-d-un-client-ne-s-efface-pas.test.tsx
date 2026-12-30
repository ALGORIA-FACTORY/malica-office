// @vitest-environment jsdom
/**
 * La fiche d'un client n'enregistre que ce qu'elle a lu : son adresse ne se remplace jamais par du
 * vide parce que l'écran ne la connaissait pas encore.
 */
import type { ClientSummary, EtatDuClient } from "@malica/socle/ports/repositories";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", name: "Comptabilité", jurisdiction: "TN" } }),
  useMalicaPanel: () => undefined,
}));

import { Route } from "../routes/_authenticated/cabinet.dossier.$clientId";
import { laisserArriver, laPanneSeDitEtSeRelit, ouvrir, serveur } from "./ecran-et-serveur-simules";

const CLIENT = {
  tenantId: "samia",
  name: "Atelier Samia",
  legalId: "1234567A/A/M/000",
  jurisdiction: "TN",
  currency: "TND",
  engagementStatus: "actif",
  archive: false,
} as unknown as ClientSummary;
const ETAT = {
  tenantId: "samia",
  adresse: "12 rue du Lac, Tunis",
  dirigeantPresent: false,
  invitationEmail: null,
} as unknown as EtatDuClient;

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "supervision.listClients": [CLIENT],
    "acces.monAcces": { role: "expert", droits: [] },
    "identity.ficheCourante": null,
    "identity.matriculeFige": false,
    "identity.regimesDisponibles": [],
    "identity.formesDisponibles": [],
    "identity.etatDesClients": [ETAT],
    "identity.modifierDossier": {},
    "honoraires.mandats": [],
    "facturation.catalogueDesOffres": [],
  });
});
afterEach(cleanup);

const ouvrirLaFiche = async () => {
  ouvrir(
    { route: Route, chemin: "/cabinet/dossier/$clientId", sous: "/_authenticated" },
    "/cabinet/dossier/samia?onglet=societe",
  );
  return screen.findByDisplayValue<HTMLInputElement>("Atelier Samia");
};
/** La personne change le nom et enregistre, si l'écran le permet. */
const changerLeNom = async () => {
  fireEvent.change(screen.getByDisplayValue("Atelier Samia"), {
    target: { value: "Atelier Samia SARL" },
  });
  const bouton = screen.queryByRole("button", { name: "Enregistrer" });
  if (bouton) fireEvent.click(bouton);
  await laisserArriver();
};
/** Les adresses que le serveur a reçues ; `undefined` ne touche à rien. */
const adressesEnvoyees = () =>
  serveur
    .demandes("identity.modifierDossier")
    .map(([envoi]) => (envoi as { adresse?: string | null }).adresse);

describe("l'adresse d'un client", () => {
  it("lue après l'ouverture de la fiche, elle s'affiche et repart telle quelle", async () => {
    let rendre: (v: EtatDuClient[]) => void = () => undefined;
    serveur.repond({
      "identity.etatDesClients": () => new Promise((r) => (rendre = r)),
    });
    await ouvrirLaFiche();
    await laisserArriver();
    rendre([ETAT]);
    expect(await screen.findByDisplayValue("12 rue du Lac, Tunis")).toBeTruthy();
    await changerLeNom();
    await waitFor(() => expect(adressesEnvoyees()).toEqual(["12 rue du Lac, Tunis"]));
  });

  it("pas encore lue, elle n'est jamais remplacée par du vide", async () => {
    serveur.repond({ "identity.etatDesClients": () => new Promise(() => undefined) });
    await ouvrirLaFiche();
    await changerLeNom();
    expect(adressesEnvoyees()).not.toContain(null);
  });

  it("sa lecture échoue : l'écran le dit et relit, sans rien effacer", async () => {
    serveur.tombe("identity.etatDesClients");
    await ouvrirLaFiche();
    await changerLeNom();
    expect(adressesEnvoyees()).not.toContain(null);
    await laPanneSeDitEtSeRelit("identity.etatDesClients");
  });

  it("vidée par la personne, elle s'efface", async () => {
    await ouvrirLaFiche();
    fireEvent.change(await screen.findByDisplayValue("12 rue du Lac, Tunis"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(() => expect(adressesEnvoyees()).toEqual([null]));
  });
});
