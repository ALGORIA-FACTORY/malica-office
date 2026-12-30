// @vitest-environment jsdom
/**
 * Une action groupée sur les clients va au bout : un client refusé n'arrête pas les autres,
 * le bilan le nomme, et recommencer ne refait pas ceux qui sont faits. Le mandat type ne
 * remplace pas le mandat en cours d'un client.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@tanstack/react-router",
  async () => (await import("./banc-des-ecrans-du-cabinet")).routeur,
);
vi.mock(
  "@/components/malica/cabinet-context",
  async () => (await import("./banc-des-ecrans-du-cabinet")).contexteDuCabinet,
);
vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./banc-des-ecrans-du-cabinet")).serveur.office,
}));

import { Route } from "@/routes/_authenticated/cabinet.clients";

import {
  CABINET,
  clientDEssai,
  laisserLire,
  monterLaRoute,
  serveur,
} from "./banc-des-ecrans-du-cabinet";

const CLIENTS = [
  clientDEssai("c1", "Alpha"),
  clientDEssai("c2", "Beta"),
  clientDEssai("c3", "Gamma"),
];
const etatDe = (tenantId: string) => ({
  tenantId,
  dirigeantPresent: false,
  invitationEmail: `${tenantId}@essai.local`,
  invitationEnvoyee: "2026-11-01T00:00:00Z",
  invitationExpiree: false,
  accesStatut: null,
  origine: "invitee_par_nous",
});
const mandatDe = (clientTenantId: string, extra: object) => ({
  id: `m-${clientTenantId}`,
  clientTenantId,
  clientName: "",
  mode: "forfait",
  frequence: "mensuelle",
  jourFacturation: 1,
  forfait: "250.000",
  tauxHoraire: null,
  delaiPaiementJours: 30,
  couverture: [],
  validFrom: "2026-01-01",
  prochaine: null,
  ...extra,
});

async function choisirLesTrois() {
  monterLaRoute(Route);
  for (const { name } of CLIENTS)
    fireEvent.click(await screen.findByRole("checkbox", { name: `Choisir ${name}` }));
}
const appliquer = async () => {
  fireEvent.click(screen.getByRole("button", { name: /^Appliquer( aux \d+)?$/ }));
  await laisserLire();
};
const cePourQui = (methode: string, lire: (args: unknown[]) => unknown) =>
  serveur.appels(methode).map(lire);
const messages = () =>
  [...screen.queryAllByRole("alert"), ...screen.queryAllByRole("status")]
    .map((m) => m.textContent)
    .join(" ");

/** Les gestes qui vont client par client : comment les lancer, et à qui ils sont partis. */
const GESTES = {
  "Relancer les dirigeants": {
    methode: "identity.inviterContact",
    client: (args: unknown[]) => args[0],
    regler: () => undefined,
  },
  "Affecter un collaborateur": {
    methode: "collab.assign",
    client: (args: unknown[]) => (args[0] as { clientTenantId: string }).clientTenantId,
    regler: () =>
      fireEvent.change(screen.getByRole("combobox", { name: "Affecter un collaborateur" }), {
        target: { value: "u1" },
      }),
  },
} as const;

beforeEach(() => {
  serveur.remettreANeuf();
  serveur.repond("supervision.listClients", async () => CLIENTS);
  serveur.repond("identity.etatDesClients", async () => CLIENTS.map((c) => etatDe(c.tenantId)));
  serveur.repond("identity.ficheCourante", async () => null);
  serveur.repond("collab.members", async () => [
    { tenantId: CABINET.id, userId: "u1", email: "amine@essai.local", nom: "Amine" },
  ]);
});
afterEach(cleanup);

describe.each(Object.entries(GESTES))("%s, en lot", (nom, geste) => {
  const lancer = async () => {
    await choisirLesTrois();
    fireEvent.click(screen.getByRole("button", { name: nom }));
    geste.regler();
    await appliquer();
  };

  it("chaque client accepté : le bilan les compte", async () => {
    await lancer();
    expect(cePourQui(geste.methode, geste.client)).toEqual(["c1", "c2", "c3"]);
    expect(messages()).toContain("Fait pour 3");
  });

  it("le deuxième refusé : le troisième est fait, le refusé est nommé, la page se relit", async () => {
    serveur.repond(geste.methode, async (...args: unknown[]) => {
      if (geste.client(args) === "c2") throw new Error("refusé");
      return {};
    });
    await lancer();
    expect(cePourQui(geste.methode, geste.client)).toEqual(["c1", "c2", "c3"]);
    expect(messages()).toContain("Beta");
    expect(serveur.appels("identity.etatDesClients").length).toBeGreaterThan(1);
  });

  it("recommencer après un refus ne refait pas les clients déjà faits", async () => {
    let refuser = true;
    serveur.repond(geste.methode, async (...args: unknown[]) => {
      if (refuser && geste.client(args) === "c2") throw new Error("refusé");
      return {};
    });
    await lancer();
    refuser = false;
    if (screen.queryByRole("button", { name: /^Appliquer( aux \d+)?$/ })) await appliquer();
    const faits = cePourQui(geste.methode, geste.client).filter((c) => c === "c1");
    expect(faits).toHaveLength(1);
  });
});

describe("Appliquer un mandat type, en lot", () => {
  it("ne redéfinit pas le mandat d'un client qui en a déjà un", async () => {
    serveur.repond("honoraires.mandats", async () => [
      mandatDe("c2", {
        mode: "mixte",
        frequence: "trimestrielle",
        jourFacturation: 10,
        forfait: "900.000",
        tauxHoraire: "80.000",
      }),
      mandatDe("c3", { forfait: "450.000" }),
    ]);
    serveur.repond("honoraires.appliquerMandatType", async () => ({
      faits: ["c1"],
      passes: [
        { client: "c2", raison: "mandat_existant" },
        { client: "c3", raison: "mandat_existant" },
      ],
    }));
    await choisirLesTrois();
    fireEvent.click(screen.getByRole("button", { name: "Appliquer un mandat type" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Forfait mensuel HT" }), {
      target: { value: "300" },
    });
    await appliquer();
    await waitFor(() => expect(messages()).toContain("Fait pour 1 · laissés tels quels : 2"));
    expect(serveur.appels("honoraires.appliquerMandatType")).toEqual([
      [{ cabinetTenantId: CABINET.id, clientTenantIds: ["c1", "c2", "c3"], forfait: "300" }],
    ]);
    const redefinis = cePourQui(
      "honoraires.definirMandat",
      (args) => (args[0] as { clientTenantId: string }).clientTenantId,
    );
    expect(redefinis).not.toContain("c2");
    expect(redefinis).not.toContain("c3");
  });
});
