// @vitest-environment jsdom
/**
 * La page d'invitation sépare un lien refusé d'une lecture impossible, et l'invitation acceptée ouvre
 * l'espace qui vient d'être rejoint, pas celui qu'on tenait déjà.
 */
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { readActiveOrgId, writeActiveOrgId } from "@/lib/active-org";
import { Route } from "@/routes/invitation";

import {
  comptabilite,
  laPanneSeDitEtSeRelit,
  lectureTombee,
  ouvrir,
  serveur,
} from "./ecran-et-serveur-simules";

const INVITATION = {
  valable: true,
  statut: "en_attente",
  pourLaComptabilite: false,
  email: "amel@essai.local",
  pme: "Beta SUARL",
  cabinet: "Comptabilité du Lac",
};
const entrer = () => ouvrir({ route: Route, chemin: "/invitation" }, "/invitation");

beforeEach(() => {
  serveur.remettreAZero();
  window.history.replaceState({}, "", `/invitation#${"a".repeat(64)}`);
  serveur.repond({
    "auth.session": { id: "u-1", email: "amel@essai.local" },
    "auth.adresseConfirmee": true,
    "identity.lireInvitationParLien": INVITATION,
  });
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("l'invitation n'a pas pu être lue", () => {
  beforeEach(() => serveur.tombe("identity.lireInvitationParLien"));

  it("la page ne dit pas que le lien n'ouvre rien", async () => {
    entrer();
    await lectureTombee("identity.lireInvitationParLien");
    expect(screen.queryByText(fr["invitation.titreLienMort"])).toBeNull();
    expect(screen.queryByText(fr["invitation.introuvable"])).toBeNull();
  });

  it("la page le dit, et « Réessayer » la relit", async () => {
    entrer();
    await laPanneSeDitEtSeRelit("identity.lireInvitationParLien");
  });

  it("la page garde un titre, qui dit que l'invitation ne s'est pas lue", async () => {
    entrer();
    await lectureTombee("identity.lireInvitationParLien");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(fr["invitation.titrePanne"]);
  });

  it("un lien que le serveur ne connaît pas dit toujours qu'il n'ouvre rien", async () => {
    serveur.repond({ "identity.lireInvitationParLien": null });
    entrer();
    expect(await screen.findByText(fr["invitation.titreLienMort"])).toBeTruthy();
    expect(screen.getByText(fr["invitation.introuvable"])).toBeTruthy();
  });
});

describe("la session n'a pas pu être lue", () => {
  beforeEach(() => serveur.tombe("auth.session"));

  it("la page n'invite pas à créer un accès", async () => {
    entrer();
    await lectureTombee("auth.session");
    expect(screen.queryByText(fr["invitation.anonyme"])).toBeNull();
    expect(screen.queryByRole("link", { name: fr["invitation.creer"] })).toBeNull();
  });

  it("la page le dit, et « Réessayer » la relit", async () => {
    entrer();
    await laPanneSeDitEtSeRelit("auth.session");
  });

  it("sans session, elle propose toujours de créer son accès", async () => {
    serveur.repond({ "auth.session": null });
    entrer();
    expect(await screen.findByRole("link", { name: fr["invitation.creer"] })).toBeTruthy();
  });
});

describe("l'invitation d'une comptabilité", () => {
  beforeEach(() =>
    serveur.repond({
      "identity.lireInvitationParLien": { ...INVITATION, pourLaComptabilite: true },
      "identity.accepterInvitationDeLaSociete": (m: { cabinetTenantId: string }) => ({
        engagementId: "m-1",
        pmeTenantId: "beta",
        cabinetTenantId: m.cabinetTenantId,
      }),
    }),
  );

  it("dont les comptabilités n'ont pas pu être lues le dit, et « Réessayer » les relit", async () => {
    serveur.tombe("identity.listMyOrganizations");
    entrer();
    await laPanneSeDitEtSeRelit("identity.listMyOrganizations");
  });

  it("ouvre celle qui a accepté le mandat, quand la personne en a deux", async () => {
    serveur.repond({
      "identity.listMyOrganizations": [
        comptabilite("cab-1", "Comptabilité du Lac"),
        comptabilite("cab-2", "Comptabilité de la Marsa"),
      ],
    });
    const page = entrer();
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "cab-2" } });
    fireEvent.click(screen.getByRole("button", { name: fr["invitation.comptabilite.accepter"] }));
    await waitFor(() => expect(page.chemin()).toBe("/cabinet/clients"));
    expect(serveur.demandes("identity.accepterInvitationDeLaSociete")[0]![0]).toMatchObject({
      cabinetTenantId: "cab-2",
    });
    expect(page.adresse()).toContain("societe=cab-2");
  });
});

describe("l'invitation à rejoindre une équipe", () => {
  const phrase = (par: string) => `${par} vous invite à rejoindre l'équipe de Beta SUARL.`;

  it("nomme la personne qui invite et l'équipe, sans parler d'un dossier ouvert", async () => {
    serveur.repond({
      "identity.lireInvitationParLien": {
        ...INVITATION,
        cabinet: "Samia Trabelsi",
        pourUneEquipe: true,
      },
    });
    entrer();
    expect(await screen.findByText(phrase("Samia Trabelsi"))).toBeTruthy();
    expect(screen.queryByText(/a ouvert le dossier/)).toBeNull();
  });

  it("nomme la société quand la personne qui invite n'est pas connue", async () => {
    serveur.repond({
      "identity.lireInvitationParLien": { ...INVITATION, cabinet: null, pourUneEquipe: true },
    });
    entrer();
    expect(await screen.findByText(phrase("Beta SUARL"))).toBeTruthy();
  });

  it("d'une comptabilité sur un dossier, la phrase reste celle du dossier", async () => {
    entrer();
    expect(
      await screen.findByText(
        "Comptabilité du Lac a ouvert le dossier de Beta SUARL, et vous invite à le rejoindre.",
      ),
    ).toBeTruthy();
  });
});

describe("la langue de la page", () => {
  it("se choisit dans le même groupe que sur l'écran de connexion", async () => {
    entrer();
    const groupe = await screen.findByRole("group", { name: fr["nav.language"] });
    fireEvent.click(within(groupe).getByRole("button", { name: "EN · English" }));
    expect(await screen.findByText(en["invitation.titre"])).toBeTruthy();
    fireEvent.click(within(groupe).getByRole("button", { name: "FR · Français" }));
  });
});

describe("rejoindre une société quand on en a déjà une", () => {
  it("ouvre la société rejointe", async () => {
    writeActiveOrgId("alpha");
    serveur.repond({
      "identity.accepterInvitationParLien": { tenantId: "beta", role: "collaborateur" },
    });
    const page = entrer();
    fireEvent.click(await screen.findByRole("button", { name: fr["invitation.rejoindre"] }));
    await waitFor(() => expect(page.chemin()).toBe("/pme"));
    expect(readActiveOrgId()).toBe("beta");
  });
});
