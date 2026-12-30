// @vitest-environment jsdom
/**
 * Les Réglages de la société : retirer un accès et annuler une invitation se confirment en nommant la
 * personne ; un lien avec la comptabilité qui n'a pas pu être lu ne se dit pas « aucun ».
 */
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { InviterDansMonDossier } from "@/components/malica/inviter-dans-mon-dossier";
import { Route } from "@/routes/_authenticated/pme.reglages";

import {
  laisserArriver,
  laPanneSeDitEtSeRelit,
  lectureTombee,
  monter,
  ouvrir,
  seConfirmeAvantDePartir,
  serveur,
} from "./ecran-et-serveur-simules";

const place = (user_id: string, nom: string, role: string, titulaire: boolean) => ({
  user_id,
  nom,
  role,
  tenant_id: "alpha",
  organisation: "Alpha SARL",
  email: `${user_id}@essai.local`,
  titulaire,
});
const entrer = (page: string) =>
  ouvrir(
    { route: Route, chemin: "/reglages", sous: "/_authenticated/pme" },
    `/pme/reglages?page=${page}`,
  );

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "auth.session": { id: "amel", email: "amel@essai.local" },
    "acces.monAcces": { role: "dirigeant", plateforme: false, droits: [] },
    "facturation.catalogueDesOffres": [],
    "facturation.organisationsDesSocietes": [
      { tenant_id: "alpha", nom: "Alpha SARL", lectures_consommees: 0, titulaire: true },
    ],
    "facturation.fichesDesSocietes": [{ tenantId: "alpha", offre: "premium", cabinet: null }],
    "facturation.siegesDesSocietes": [
      place("amel", "Amel Trabelsi", "dirigeant", true),
      place("sami", "Sami Gharbi", "collaborateur", false),
    ],
    "identity.monCabinet": null,
    "collab.invitations": [],
  });
});
afterEach(cleanup);

describe("retirer l'accès d'une personne", () => {
  const ouvrirSaFiche = async () => {
    entrer("utilisateurs");
    fireEvent.click(await screen.findByRole("button", { name: /Sami Gharbi/ }));
    return within(await screen.findByRole("dialog")).getByRole("button", {
      name: fr["pme.reglages.siege.confirmer"],
    });
  };

  it("se confirme en nommant la personne et la société", async () => {
    serveur.repond({ "facturation.libererPlace": { libere: true, motif: null, pieces: 0 } });
    await seConfirmeAvantDePartir(
      await ouvrirSaFiche(),
      ["Sami Gharbi", "Alpha SARL"],
      () => serveur.demandes("facturation.libererPlace").length > 0,
    );
    expect(serveur.demandes("facturation.libererPlace")).toEqual([["alpha", "sami"]]);
  });

  it("se laisse abandonner sans rien envoyer", async () => {
    fireEvent.click(await ouvrirSaFiche());
    fireEvent.click(screen.getByRole("button", { name: fr["common.cancel"] }));
    await laisserArriver();
    expect(serveur.demandes("facturation.libererPlace")).toEqual([]);
  });
});

describe("une invitation en attente", () => {
  const INVITATION = {
    id: "inv-1",
    tenantId: "alpha",
    email: "erreur@essai.local",
    role: "dirigeant",
    expiresAt: "2099-01-01T00:00:00Z",
    acceptedAt: null,
    createdAt: "2026-12-01T00:00:00Z",
  };
  const annulee = () =>
    serveur.appels.filter((a) => /revoquer|annuler/i.test(a.methode) && a.args.includes("inv-1"));

  it("s'annule, après une confirmation qui nomme l'adresse", async () => {
    serveur.repond({
      "collab.invitations": [INVITATION],
      "identity.revoquerInvitation": { id: "inv-1", statut: "revoquee" },
    });
    monter(<InviterDansMonDossier occupes={null} />);
    const ligne = (await screen.findByText(INVITATION.email)).closest("li")!;
    const annuler = within(ligne).queryByRole("button", { name: /annuler/i });
    expect(annuler, "l'invitation a son bouton « Annuler »").not.toBeNull();
    await seConfirmeAvantDePartir(annuler!, [INVITATION.email], () => annulee().length > 0);
    expect(annulee()).toHaveLength(1);
  });

  it("dont l'annulation est refusée reste là, et le refus se lit", async () => {
    serveur.repond({ "collab.invitations": [INVITATION] });
    serveur.tombe("identity.revoquerInvitation");
    monter(<InviterDansMonDossier occupes={null} />);
    const bouton = { name: fr["pme.inviter.annuler"] };
    fireEvent.click(await screen.findByRole("button", bouton));
    fireEvent.click(screen.getByRole("button", bouton));
    expect((await screen.findByRole("alert")).textContent).toBeTruthy();
    expect(screen.queryByText(INVITATION.email)).not.toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  const inviterQuelquUn = async (courriel: string) => {
    serveur.repond({
      "collab.invitations": [],
      "facturation.inviterSiege": (email: string) => ({
        id: "inv-4",
        email,
        courriel,
        jeton: "jeton-d-essai",
        lien: "https://essai.local/invitation#jeton-d-essai",
      }),
    });
    monter(<InviterDansMonDossier occupes={null} />);
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "sami@essai.local" } });
    fireEvent.click(screen.getByRole("button", { name: fr["pme.inviter.envoyer"] }));
    await waitFor(() => expect(serveur.demandes("facturation.inviterSiege")).toHaveLength(1));
  };

  it("se dit envoyée quand le courriel est parti", async () => {
    await inviterQuelquUn("envoye");
    expect(await screen.findByText("Invitation envoyée à sami@essai.local.")).toBeTruthy();
  });

  it("dont le courriel n'est pas parti le dit, et donne son lien à copier", async () => {
    await inviterQuelquUn("echec");
    expect(
      await screen.findByRole("button", { name: fr["pme.inviterCompta.copier"] }),
    ).toBeTruthy();
    expect(screen.queryByText("Invitation envoyée à sami@essai.local.")).toBeNull();
    expect(
      screen.getByText(fr["pme.inviterCompta.nonPartie"].replace("{email}", "sami@essai.local")),
    ).toBeTruthy();
  });

  it("n'est plus listée une fois annulée ou expirée", async () => {
    serveur.repond({
      "collab.invitations": [
        INVITATION,
        { ...INVITATION, id: "inv-2", email: "annulee@essai.local", revokedAt: "2026-12-02" },
        { ...INVITATION, id: "inv-3", email: "expiree@essai.local", expiresAt: "2020-01-01" },
      ],
    });
    monter(<InviterDansMonDossier occupes={null} />);
    await screen.findByText(INVITATION.email);
    expect(screen.queryByText("annulee@essai.local")).toBeNull();
    expect(screen.queryByText("expiree@essai.local")).toBeNull();
  });

  it("qui n'a pas pu être lue ne disparaît pas en silence", async () => {
    serveur.tombe("collab.invitations");
    monter(<InviterDansMonDossier occupes={null} />);
    await laPanneSeDitEtSeRelit("collab.invitations");
  });
});

describe("la comptabilité de la société", () => {
  const ouvrirLaSociete = async () => {
    entrer("societes");
    const ligne = await waitFor(() => {
      const b = [...document.querySelectorAll<HTMLElement>(".az-liste button")].find((e) =>
        e.textContent?.includes("Alpha SARL"),
      );
      expect(b).toBeDefined();
      return b!;
    });
    fireEvent.click(ligne);
    return within(await screen.findByRole("dialog"));
  };
  const comptabiliteDite = (fiche: ReturnType<typeof within>) =>
    fiche.queryByText(
      (_: string, e: Element | null) =>
        e?.tagName === "P" &&
        e.textContent ===
          `${fr["pme.reglages.org.cabinet"]} ${fr["pme.reglages.org.cabinet.aucun"]}`,
    );

  it("lue et absente, se dit « aucun »", async () => {
    const fiche = await ouvrirLaSociete();
    await waitFor(() => expect(comptabiliteDite(fiche)).not.toBeNull());
    expect(fiche.queryByRole("radiogroup")).not.toBeNull();
  });

  it("qui n'a pas pu être lue ne se dit pas « aucun », et n'appelle pas à en inviter une", async () => {
    serveur.tombe("identity.monCabinet");
    const fiche = await ouvrirLaSociete();
    await lectureTombee("identity.monCabinet");
    expect(comptabiliteDite(fiche)).toBeNull();
    // Le choix « externe » n'existe que pour une société sans comptabilité.
    expect(fiche.queryByRole("radiogroup")).toBeNull();
  });

  it("qui n'a pas pu être lue le dit, et « Réessayer » la relit", async () => {
    serveur.tombe("identity.monCabinet");
    await ouvrirLaSociete();
    await laPanneSeDitEtSeRelit("identity.monCabinet");
  });

  it("dont le mandat n'a pas pu être lu ne le dit pas absent", async () => {
    serveur.repond({ "identity.monCabinet": { id: "cab-1", name: "Comptabilité du Lac" } });
    serveur.tombe("identity.monMandat");
    const fiche = await ouvrirLaSociete();
    fireEvent.click(await fiche.findByRole("button", { name: fr["pme.reglages.org.voirMandat"] }));
    await lectureTombee("identity.monMandat");
    expect(fiche.queryByText(fr["pme.reglages.org.cabinet.aucun"])).toBeNull();
    await laPanneSeDitEtSeRelit("identity.monMandat");
  });
});
