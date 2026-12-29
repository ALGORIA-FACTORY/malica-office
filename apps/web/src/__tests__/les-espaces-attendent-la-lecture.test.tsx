// @vitest-environment jsdom
/**
 * « Vos espaces » et la création de société ne décident qu'après une lecture réussie : une panne se
 * dit et se relit, elle ne se prend jamais pour un compte neuf.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { Route as Creation } from "@/routes/_authenticated/onboarding";
import { Route as Espaces } from "@/routes/_authenticated/office";

import {
  readActiveOrgId,
  writeActiveOrgId,
  writeVueConsolidee,
  readVueConsolidee,
} from "@/lib/active-org";

import {
  comptabilite,
  laPanneSeDitEtSeRelit,
  lectureTombee,
  ouvrir,
  serveur,
  societe,
} from "./ecran-et-serveur-simules";

const espaces = () =>
  ouvrir({ route: Espaces, chemin: "/office", sous: "/_authenticated" }, "/office");
const creation = () =>
  ouvrir({ route: Creation, chemin: "/onboarding", sous: "/_authenticated" }, "/onboarding");
const nomDeLaSociete = () => screen.queryByLabelText(fr["onboarding.name"]);

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "identity.listMyOrganizations": [],
    "identity.monProfil": null,
    "tour.suisJePlateforme": false,
    "collab.invitationsPourMoi": [],
    "referential.juridictions": [{ jurisdiction: "TN", currency: "TND" }],
    "referential.indicatifsTelephoniques": [],
  });
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("« Vos espaces » quand les sociétés n'ont pas pu être lues", () => {
  beforeEach(() => serveur.tombe("identity.listMyOrganizations"));

  it("ne mène pas à la création d'une société, et n'annonce pas qu'il n'y en a pas", async () => {
    const page = espaces();
    await lectureTombee("identity.listMyOrganizations");
    expect(page.chemin()).toBe("/office");
    expect(screen.queryByText(fr["espaces.pasEncore"])).toBeNull();
  });

  it("le dit, et « Réessayer » les relit", async () => {
    const page = espaces();
    await lectureTombee("identity.listMyOrganizations");
    expect(page.chemin()).toBe("/office");
    await laPanneSeDitEtSeRelit("identity.listMyOrganizations");
  });

  it("une fois revenues, la personne entre dans sa société", async () => {
    let essais = 0;
    serveur.repond({
      "identity.listMyOrganizations": () => {
        essais += 1;
        if (essais === 1) throw new Error("service indisponible");
        return [societe("alpha", "Alpha SARL")];
      },
    });
    const page = espaces();
    await laPanneSeDitEtSeRelit("identity.listMyOrganizations");
    await waitFor(() => expect(page.chemin()).toBe("/pme"));
  });
});

describe("« Vos espaces » d'un compte neuf", () => {
  it("mène à la création de sa société, une fois la liste lue et vide", async () => {
    const page = espaces();
    await waitFor(() => expect(page.chemin()).toBe("/onboarding"));
  });

  it("ne l'y mène pas tant que ses invitations n'ont pas pu être lues", async () => {
    serveur.tombe("collab.invitationsPourMoi");
    const page = espaces();
    await lectureTombee("collab.invitationsPourMoi");
    expect(page.chemin()).toBe("/office");
  });
});

describe("« Vos espaces » d'une personne de plusieurs comptabilités", () => {
  beforeEach(() =>
    serveur.repond({
      "identity.listMyOrganizations": [
        societe("alpha", "Alpha SARL"),
        comptabilite("cab-1", "Comptabilité du Lac"),
        comptabilite("cab-2", "Comptabilité de la Marsa"),
      ],
      "supervision.listClients": (id: string) =>
        id === "cab-2" ? [{ tenantId: "beta", engagementStatus: "actif" }] : [],
    }),
  );

  it("mène à celle qu'on touche, et compte ses dossiers à elle", async () => {
    const page = espaces();
    const carte = await screen.findByRole("link", { name: /Comptabilité de la Marsa/ });
    await waitFor(() => expect(carte.textContent).toContain("1 dossier"));
    fireEvent.click(carte);
    await waitFor(() => expect(page.adresse()).toBe("/cabinet?societe=cab-2"));
  });

  it("dont les dossiers n'ont pas pu être lus ne dit pas « 0 dossier »", async () => {
    serveur.tombe("supervision.listClients");
    espaces();
    await laPanneSeDitEtSeRelit("supervision.listClients");
    expect(screen.queryByText(/0 dossier/)).toBeNull();
  });
});

describe("rejoindre une société depuis « Vos espaces »", () => {
  const INVITATION = {
    id: "i-1",
    kind: "pme",
    role: "dirigeant",
    cabinet: "Beta SUARL",
    expiresAt: "2099-01-31T00:00:00Z",
  };

  it("ouvre celle qu'on vient de rejoindre, seule", async () => {
    writeActiveOrgId("alpha");
    writeVueConsolidee(true);
    let rejointe = false;
    serveur.repond({
      "identity.listMyOrganizations": () => [
        societe("alpha", "Alpha SARL"),
        ...(rejointe ? [societe("beta", "Beta SUARL")] : []),
      ],
      "collab.invitationsPourMoi": () => (rejointe ? [] : [INVITATION]),
      "auth.adresseConfirmee": true,
      "capture.monEspaceHorsSociete": [],
      "collab.repondreAInvitation": () => {
        rejointe = true;
        return { id: "i-1", tenantId: "beta", role: "dirigeant", rejoint: true };
      },
    });
    const page = espaces();
    fireEvent.click(
      await screen.findByRole("button", { name: fr["portal.invitations.rejoindre"] }),
    );
    await waitFor(() => expect(page.chemin()).toBe("/pme"));
    expect(readActiveOrgId()).toBe("beta");
    expect(readVueConsolidee()).toBe(false);
  });

  it("dont les invitations n'ont pas pu être lues : l'écran le dit, et « Réessayer » les relit", async () => {
    serveur.repond({ "auth.adresseConfirmee": true });
    serveur.tombe("collab.invitationsPourMoi");
    espaces();
    await laPanneSeDitEtSeRelit("collab.invitationsPourMoi");
  });
});

describe("la création de société quand les sociétés n'ont pas pu être lues", () => {
  beforeEach(() => serveur.tombe("identity.listMyOrganizations"));

  it("n'ouvre pas le formulaire", async () => {
    creation();
    await lectureTombee("identity.listMyOrganizations");
    expect(nomDeLaSociete()).toBeNull();
  });

  it("le dit, et « Réessayer » les relit", async () => {
    creation();
    await laPanneSeDitEtSeRelit("identity.listMyOrganizations");
  });
});

describe("la bienvenue d'un compte neuf", () => {
  const photographier = () =>
    screen.queryByRole<HTMLButtonElement>("button", {
      name: fr["arrivee.bienvenue.photographier"],
    });

  it("dit pourquoi la carte ne se photographie pas encore, et « Réessayer » rouvre le geste", async () => {
    let essais = 0;
    serveur.repond({
      "referential.juridictions": () => {
        essais += 1;
        if (essais === 1) throw new Error("service indisponible");
        return [{ jurisdiction: "TN", currency: "TND" }];
      },
    });
    creation();
    await waitFor(() => expect(photographier()).not.toBeNull());
    expect(photographier()!.disabled).toBe(true);
    await laPanneSeDitEtSeRelit("referential.juridictions");
    await waitFor(() => expect(photographier()!.disabled).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("le pays de la société", () => {
  // Un compte qui a déjà une société vient en ajouter une : le formulaire s'ouvre aussitôt.
  beforeEach(() =>
    serveur.repond({ "identity.listMyOrganizations": [societe("alpha", "Alpha SARL")] }),
  );

  it("se dit en clair quand un seul est ouvert", async () => {
    creation();
    expect(await screen.findByText(/Tunisie/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("n'a pas pu être lu : l'écran le dit, et « Réessayer » relit la liste", async () => {
    serveur.tombe("referential.juridictions");
    creation();
    await waitFor(() => expect(nomDeLaSociete()).not.toBeNull());
    await laPanneSeDitEtSeRelit("referential.juridictions");
  });

  it("revient avec la liste, sans perdre ce qui est déjà saisi", async () => {
    let essais = 0;
    serveur.repond({
      "referential.juridictions": () => {
        essais += 1;
        if (essais === 1) throw new Error("service indisponible");
        return [{ jurisdiction: "TN", currency: "TND" }];
      },
    });
    creation();
    await waitFor(() => expect(nomDeLaSociete()).not.toBeNull());
    fireEvent.change(nomDeLaSociete()!, { target: { value: "Beta SUARL" } });
    await laPanneSeDitEtSeRelit("referential.juridictions");
    expect(await screen.findByText(/Tunisie/)).toBeTruthy();
    expect((nomDeLaSociete() as HTMLInputElement).value).toBe("Beta SUARL");
  });
});
