// @vitest-environment jsdom
/**
 * « Ajouter une société » : un prix qui n'a pas pu être calculé se dit et se redemande, et la société
 * créée est celle qui s'ouvre ensuite.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { readActiveOrgId, writeActiveOrgId } from "@/lib/active-org";
import { Route } from "@/routes/_authenticated/pme.societe-en-plus";

import { laPanneSeDitEtSeRelit, ouvrir, serveur } from "./ecran-et-serveur-simules";

/** Une deuxième société, comprise dans l'offre : rien de plus à payer. */
const DEVIS = {
  offre: "premium",
  organisations: 1,
  organisations_incluses: 2,
  prix_organisation_sup: "0",
};
const entrer = () =>
  ouvrir(
    { route: Route, chemin: "/societe-en-plus", sous: "/_authenticated/pme" },
    "/pme/societe-en-plus",
  );
const ajouter = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: fr["pme.societe.ajouter"] });
const nommer = async (nom: string) =>
  fireEvent.change(await screen.findByLabelText(fr["onboarding.name"]), {
    target: { value: nom },
  });

beforeEach(() => {
  serveur.remettreAZero();
  writeActiveOrgId("alpha");
  serveur.repond({
    "facturation.societeEnPlusDevis": DEVIS,
    "facturation.catalogueDesOffres": [],
    "identity.createOrganization": "beta",
    "identity.formatDuMatricule": null,
    "referential.socleParams": null,
    "referential.indicatifsTelephoniques": [
      {
        pays: "TN",
        indicatif: "216",
        prefixeNational: null,
        groupes: [2, 3, 3],
        exemple: "20 123 456",
        zone: null,
      },
    ],
    "referential.examinerTelephone": {
      raison: null,
      e164: "+21620123456",
      indicatif: "216",
      min: 8,
      max: 8,
      exemple: null,
    },
  });
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("le prix de la société en plus n'a pas pu être calculé", () => {
  it("l'écran le dit, et « Réessayer » le redemande", async () => {
    serveur.tombe("facturation.societeEnPlusDevis");
    entrer();
    await nommer("Beta SUARL");
    await laPanneSeDitEtSeRelit("facturation.societeEnPlusDevis");
  });

  it("une fois revenu, la société s'ajoute sans rien ressaisir", async () => {
    let essais = 0;
    serveur.repond({
      "facturation.societeEnPlusDevis": () => {
        essais += 1;
        if (essais === 1) throw new Error("service indisponible");
        return DEVIS;
      },
    });
    entrer();
    await nommer("Beta SUARL");
    expect(ajouter().disabled).toBe(true);
    await laPanneSeDitEtSeRelit("facturation.societeEnPlusDevis");
    await waitFor(() => expect(ajouter().disabled).toBe(false));
  });
});

describe("la société ajoutée", () => {
  it("est celle qui s'ouvre ensuite, pas celle d'où l'on venait", async () => {
    const page = entrer();
    await nommer("Beta SUARL");
    fireEvent.change(document.querySelector('input[type="tel"]')!, {
      target: { value: "20 123 456" },
    });
    await waitFor(() => expect(ajouter().disabled).toBe(false));
    fireEvent.click(ajouter());
    await waitFor(() => expect(page.chemin()).not.toBe("/pme/societe-en-plus"));
    expect(serveur.demandes("identity.createOrganization")).toHaveLength(1);
    expect(readActiveOrgId()).toBe("beta");
  });
});
