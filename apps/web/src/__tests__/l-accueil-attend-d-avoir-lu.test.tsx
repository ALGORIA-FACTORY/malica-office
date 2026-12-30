// @vitest-environment jsdom
/**
 * L'accueil de la société ne dit « rien encore » et n'ouvre l'arrivée qu'une fois la liste des pièces
 * lue et vide ; pendant l'attente il n'affirme rien, et une panne se dit et se relit. De même pour les
 * règles fiscales du pays : sans elles, l'accueil ne reste pas en attente sans un mot.
 */
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { Route as Coque } from "@/routes/_authenticated/pme";
import { Route } from "@/routes/_authenticated/pme.index";

import {
  contexteDeLaSociete,
  laisserArriver,
  laPanneSeDitEtSeRelit,
  lectureTombee,
  ouvrir,
  serveur,
  societe,
} from "./ecran-et-serveur-simules";

const TITULAIRE = {
  offre: "premium",
  statut: "active",
  titulaire: true,
  lectures_droit: 100,
  lectures_consommees: 0,
};
const PROFIL = {
  prenom: "Amel",
  nom: null,
  display_name: null,
  cote_du_plus: "droite",
  arrivee_vue: false,
};
const forfait = {
  ...contexteDeLaSociete().forfait,
  ligne: TITULAIRE as never,
};
const uneSociete = () =>
  ouvrir(
    { route: Route, chemin: "/", sous: "/_authenticated/pme" },
    "/pme",
    contexteDeLaSociete({ forfait }),
  );
const plusieursSocietes = () =>
  ouvrir(
    { route: Route, chemin: "/", sous: "/_authenticated/pme" },
    "/pme",
    contexteDeLaSociete({
      forfait,
      societeAffichee: null,
      dossiers: [
        { id: "alpha", name: "Alpha SARL", jurisdiction: "TN", currency: "TND" },
        { id: "beta", name: "Beta SUARL", jurisdiction: "TN", currency: "TND" },
      ],
    }),
  );
const sansReponse = () => new Promise(() => {});

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "identity.monProfil": PROFIL,
    "identity.monCabinet": null,
    "identity.listMyOrganizations": [societe("alpha", "Alpha SARL")],
    "identity.listEntities": [],
    "collab.invitationsPourMoi": [],
    "collab.deriverEcheances": [],
    "collab.echeances": [],
    "facturation.catalogueDesOffres": [],
    "facturation.monForfait": TITULAIRE,
    "office.extraitsTransmis": [],
    "office.totauxParClasse": [],
    "office.declarationsDeTva": [],
    "referential.activePack": { id: "pack-tn", ratified: true },
    "referential.taxRates": [],
    "referential.classesDeComptes": [],
    "referential.declarationsTva": [],
    "referential.socleParams": { moneyDecimals: 3 },
    "referential.dossiers": [],
    "referential.typesDeDocument": [],
    "capture.listAvecLecture": [],
    "capture.listAvecLectureDesSocietes": (ids: string[]) =>
      ids.map((tenantId) => ({ tenantId, pieces: [] })),
  });
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("les pièces de la société n'ont pas pu être lues", () => {
  beforeEach(() => serveur.tombe("capture.listAvecLecture"));

  it("l'accueil ne dit pas « rien encore », et n'ouvre pas l'arrivée", async () => {
    const page = uneSociete();
    await lectureTombee("capture.listAvecLecture");
    await laisserArriver();
    expect(page.chemin()).toBe("/pme");
    expect(screen.queryByText(fr["pme.home.voix.rien"])).toBeNull();
  });

  it("l'accueil le dit, et « Réessayer » les relit", async () => {
    serveur.repond({ "identity.monProfil": { ...PROFIL, arrivee_vue: true } });
    uneSociete();
    await laPanneSeDitEtSeRelit("capture.listAvecLecture");
  });
});

describe("les pièces d'une société", () => {
  it("pas encore lues, ne font pas dire « rien encore »", async () => {
    serveur.repond({ "capture.listAvecLecture": sansReponse });
    uneSociete();
    await lectureTombee("capture.listAvecLecture");
    expect(document.querySelector('[data-ecran="accueil"]')).not.toBeNull();
    expect(screen.queryByText(fr["pme.home.voix.rien"])).toBeNull();
  });

  it("lues et absentes, ouvrent l'arrivée à qui ne l'a jamais vue", async () => {
    const page = uneSociete();
    await waitFor(() => expect(page.chemin()).toBe("/pme/bienvenue"));
  });

  it("lues et absentes, font dire « rien encore » à qui l'a déjà vue", async () => {
    serveur.repond({ "identity.monProfil": { ...PROFIL, arrivee_vue: true } });
    uneSociete();
    expect(await screen.findByText(fr["pme.home.voix.rien"])).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("les pièces de toutes les sociétés", () => {
  it("pas encore lues, ne font pas dire « rien encore »", async () => {
    serveur.repond({ "capture.listAvecLectureDesSocietes": sansReponse });
    plusieursSocietes();
    await lectureTombee("capture.listAvecLectureDesSocietes");
    expect(document.querySelector('[data-ecran="accueil"]')).not.toBeNull();
    expect(screen.queryByText(fr["pme.home.voix.rien"])).toBeNull();
  });

  it("qui n'ont pas pu être lues non plus : la panne se dit, et « Réessayer » les relit", async () => {
    serveur.tombe("capture.listAvecLectureDesSocietes");
    plusieursSocietes();
    await lectureTombee("capture.listAvecLectureDesSocietes");
    expect(screen.queryByText(fr["pme.home.voix.rien"])).toBeNull();
    await laPanneSeDitEtSeRelit("capture.listAvecLectureDesSocietes");
  });

  it("lues et absentes, font dire « rien encore »", async () => {
    plusieursSocietes();
    expect(await screen.findByText(fr["pme.home.voix.rien"])).toBeTruthy();
  });
});

/* La vraie coque de l'espace : c'est elle qui lit les règles du pays pour ses écrans. */
describe("les règles fiscales du pays", () => {
  const sousLaCoque = () =>
    ouvrir({ route: Route, chemin: "/", sous: "/_authenticated/pme", coque: Coque }, "/pme");
  const carteDeTva = () => document.querySelector<HTMLElement>('[data-ecran="accueil"] .mois');
  beforeEach(() => serveur.repond({ "identity.monProfil": { ...PROFIL, arrivee_vue: true } }));

  it("lues, font nommer le mois à la carte de TVA", async () => {
    sousLaCoque();
    await waitFor(() => expect(carteDeTva()?.textContent).toMatch(/TVA · \p{L}+/u));
  });

  it("qui n'ont pas pu être lues : la carte quitte son attente", async () => {
    serveur.tombe("referential.activePack");
    sousLaCoque();
    await waitFor(() => expect(carteDeTva()).not.toBeNull());
    await lectureTombee("referential.activePack");
    expect(carteDeTva()!.textContent).toMatch(/TVA · \p{L}+/u);
  });

  it("qui n'ont pas pu être lues : l'accueil le dit, et « Réessayer » les relit", async () => {
    serveur.tombe("referential.activePack");
    sousLaCoque();
    await waitFor(() => expect(carteDeTva()).not.toBeNull());
    await laPanneSeDitEtSeRelit("referential.activePack");
  });
});
