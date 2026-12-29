// @vitest-environment jsdom
/**
 * Mandat terminé : les stocks du client se relisent, rien ne s'y ajoute. Et la liste des clients en
 * échec se dit, sur les stocks comme sur les immobilisations, au lieu de « aucun client ».
 */
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { Route as Immobilisations } from "../routes/_authenticated/cabinet.immobilisations";
import { Route as Stocks } from "../routes/_authenticated/cabinet.stocks";
import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import { laisserArriver, laPanneSeDitEtSeRelit, serveur } from "./ecran-et-serveur-simules";

const LECTURE_SEULE = "Mandat terminé · lecture seule";
const client = (plus: Record<string, unknown>) => ({
  tenantId: "client",
  name: "Client d'essai",
  jurisdiction: "TN",
  currency: "TND",
  ...plus,
});
const ACTIF = client({ engagementStatus: "actif", archive: false });
const ARCHIVE = client({ engagementStatus: "termine", archive: true });

beforeEach(() => {
  ecrireDossierCourant(null);
  serveur.remettreAZero();
  serveur.repond({
    "supervision.listClients": [ARCHIVE],
    "referential.activePack": { id: "pack" },
    "referential.socleParams": {
      moneyDecimals: 3,
      stockQuantiteDecimals: 3,
      stockMethode: "cump",
    },
    "parametrage.fuseauDuCabinet": { aujourdhui: "2026-02-28" },
    "stocks.categories": [],
    "stocks.listItems": [
      {
        id: "a",
        tenantId: "client",
        categoryId: "marchandises",
        reference: "REF-a",
        designation: "Ciment",
        unite: "u",
        methode: "cump",
        accountStock: "37",
        accountVariation: "6037",
        devise: "TND",
        active: true,
      },
    ],
    "stocks.mouvements": [
      {
        id: "m1",
        itemId: "a",
        sens: "entree",
        at: "2026-02-10",
        quantite: "4.000",
        coutUnitaire: "100.000",
        reference: null,
        pieceId: null,
      },
    ],
    "stocks.inventaires": [],
    "stocks.depreciations": [],
  });
});
afterEach(cleanup);

const ouvrirLArticle = async () => {
  ouvrirLEcran(Stocks, "/cabinet/stocks");
  fireEvent.click(await screen.findByRole("button", { name: "Ciment" }));
  const fiche = await screen.findByRole("dialog");
  await within(fiche).findByText("10/02/2026");
  return fiche;
};
const boutons = (racine: HTMLElement, nom: string) =>
  within(racine).queryAllByRole("button", { name: nom });

describe("les stocks d'un client au mandat terminé", () => {
  it("la page dit la lecture seule, sans proposer d'article nouveau ; l'inventaire s'imprime", async () => {
    ouvrirLEcran(Stocks, "/cabinet/stocks");
    await screen.findByRole("button", { name: "Ciment" });
    expect(screen.getByText(LECTURE_SEULE)).toBeTruthy();
    expect(boutons(document.body, fr["cab.stocks.new"])).toEqual([]);
    expect(boutons(document.body, fr["cab.stocks.feuille"])).toHaveLength(1);
  });

  it("la fiche d'un article se lit, sans aucun geste d'écriture", async () => {
    const fiche = await ouvrirLArticle();
    fireEvent.click(
      within(fiche).getByRole("button", { name: new RegExp(fr["cab.stocks.items"]) }),
    );
    fireEvent.click(
      within(fiche).getByRole("button", { name: new RegExp(fr["cab.stocks.depreciation"]) }),
    );
    fireEvent.change(within(fiche).getByLabelText(fr["cab.stocks.vnr"]), {
      target: { value: "100" },
    });
    await laisserArriver();
    expect(boutons(fiche, fr["cab.stocks.mouvement.nouveau"])).toEqual([]);
    expect(boutons(fiche, fr["cab.stocks.edit"])).toEqual([]);
    for (const geste of [fr["cab.stocks.constater.periode"], fr["cab.stocks.constater"]])
      for (const bouton of boutons(fiche, geste) as HTMLButtonElement[])
        expect(bouton.disabled, geste).toBe(true);
  });

  it("mandat en cours, les gestes restent", async () => {
    serveur.repond({ "supervision.listClients": [ACTIF] });
    const fiche = await ouvrirLArticle();
    expect(screen.queryByText(LECTURE_SEULE)).toBeNull();
    expect(boutons(document.body, fr["cab.stocks.new"])).toHaveLength(1);
    expect(boutons(fiche, fr["cab.stocks.mouvement.nouveau"])).toHaveLength(1);
    expect(boutons(fiche, fr["cab.stocks.edit"]).length).toBeGreaterThan(0);
  });
});

describe("la liste des clients d'un livre", () => {
  for (const [nom, route, adresse] of [
    ["les stocks", Stocks, "/cabinet/stocks"],
    ["les immobilisations", Immobilisations, "/cabinet/immobilisations"],
  ] as const) {
    it(`en échec, ${nom} le disent et relisent, sans dire « aucun client »`, async () => {
      serveur.tombe("supervision.listClients");
      ouvrirLEcran(route, adresse);
      await laPanneSeDitEtSeRelit("supervision.listClients");
      expect(screen.queryByText(fr["cab.clients.empty"])).toBeNull();
    });

    it(`en cours de lecture, ${nom} ne disent pas « aucun client »`, async () => {
      serveur.repond({ "supervision.listClients": () => new Promise(() => undefined) });
      ouvrirLEcran(route, adresse);
      await laisserArriver();
      expect(screen.queryByText(fr["cab.clients.empty"])).toBeNull();
    });

    it(`lue et vide, ${nom} le disent`, async () => {
      serveur.repond({ "supervision.listClients": [] });
      ouvrirLEcran(route, adresse);
      expect(await screen.findByText(fr["cab.clients.empty"])).toBeTruthy();
    });
  }
});

describe("les stocks non lus", () => {
  it("la liste des articles en échec : ni zéro article, ni « aucun article »", async () => {
    serveur.tombe("stocks.listItems");
    ouvrirLEcran(Stocks, "/cabinet/stocks");
    await laPanneSeDitEtSeRelit("stocks.listItems");
    expect(screen.queryByText(fr["cab.stocks.empty"])).toBeNull();
    expect(
      screen.getByText(fr["cab.stocks.kpi.articles"], { selector: ".cb-livre-tuile span" })
        .parentElement!.textContent,
    ).toBe(`${fr["cab.stocks.kpi.articles"]}—`);
  });

  it("les dépréciations en échec : la fiche de l'article le dit, sans cumul à zéro", async () => {
    serveur.tombe("stocks.depreciations");
    const fiche = await ouvrirLArticle();
    await within(fiche).findByRole("alert");
    expect(fiche.textContent).toContain(`${fr["cab.stocks.cumul"]} : —`);
  });
});
