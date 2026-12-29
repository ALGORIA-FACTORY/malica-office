// @vitest-environment jsdom
/**
 * Les honoraires montrent à chacun les gestes que son droit ouvre : préparer et émettre une note,
 * l'encaisser, l'annuler par un avoir. La note, elle, se lit toujours en entier.
 */
import type { Droit, FactureHonorairesDossier } from "@malica/socle/ports/repositories";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { Route as Facture } from "@/routes/_authenticated/cabinet.facture.$factureId";
import { Route as Honoraires } from "@/routes/_authenticated/cabinet.honoraires";

import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import { laisserArriver, serveur } from "./ecran-et-serveur-simules";

const NOTE = {
  id: "f1",
  tenantId: "cabinet",
  clientTenantId: "pme-1",
  clientName: "Atelier Samia",
  mandatId: null,
  numero: "H-2026-0003",
  periodeDu: "2026-11-01",
  periodeAu: "2026-11-30",
  statut: "emise",
  tauxTvaCode: "TVA_ESSAI",
  tauxTva: "0.1900",
  totalHt: "600.000",
  totalTva: "114.000",
  droitsFixes: "0.000",
  droitsLibelle: null,
  totalTtc: "714.000",
  encaisse: "0.000",
  devise: "TND",
  emiseLe: "2026-12-03",
  echeanceLe: "2099-01-02",
  payeeLe: null,
  annuleeLe: null,
  avoirDe: null,
  createdAt: "2026-12-03T00:00:00.000Z",
  cabinet: { name: "Cabinet d'essai", legalId: null },
  client: { name: "Atelier Samia", legalId: null },
  mandat: null,
  lignes: [
    {
      id: "l1",
      ordre: 1,
      libelle: "Forfait d'essai",
      quantite: "1.000",
      prixUnitaire: "600.000",
      montantHt: "600.000",
    },
  ],
  encaissements: [],
  mentions: [],
} as FactureHonorairesDossier;
const BROUILLON = { ...NOTE, statut: "brouillon", numero: null, emiseLe: null, echeanceLe: null };

const GESTES = {
  supprimer: fr["cab.hono.facture.supprimer"],
  enregistrer: fr["cab.hono.facture.enregistrer"],
  emettre: fr["cab.hono.facture.emettre"],
  encaisser: fr["cab.hono.facture.encaisser"],
  avoir: fr["cab.hono.facture.avoir"],
  nouvelle: fr["cab.hono.nouvelle"],
};
const offerts = () =>
  Object.entries(GESTES)
    .filter(([, nom]) => screen.queryAllByRole("button", { name: nom }).length > 0)
    .map(([geste]) => geste);

const avecLesDroits = (...droits: Droit[]) =>
  serveur.repond({ "acces.monAcces": { role: "collaborateur", plateforme: false, droits } });

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "honoraires.notesOuvertes": true,
    "honoraires.facture": NOTE,
    "honoraires.factures": [],
    "referential.activePack": null,
  });
});
afterEach(cleanup);

describe("une note d'honoraires", () => {
  const ouvrir = async () => {
    ouvrirLEcran(Facture, "/cabinet/facture/f1");
    await screen.findAllByText("Atelier Samia");
    await laisserArriver();
  };

  it.each<[Droit[], string[]]>([
    [[], []],
    [["honoraires.facturer"], []],
    [["honoraires.encaisser"], ["encaisser"]],
    [["honoraires.avoir"], ["avoir"]],
  ])("émise, avec le droit %j : %j", async (droits, attendus) => {
    avecLesDroits(...droits);
    await ouvrir();
    expect(offerts()).toEqual(attendus);
    expect(screen.getByRole("button", { name: fr["cab.hono.facture.pdf"] })).toBeTruthy();
  });

  it("en brouillon, se prépare avec le droit de facturer", async () => {
    serveur.repond({ "honoraires.facture": BROUILLON });
    avecLesDroits("honoraires.facturer");
    await ouvrir();
    expect(offerts()).toEqual(["supprimer", "enregistrer", "emettre"]);
    expect(screen.getByDisplayValue("Forfait d'essai")).toBeTruthy();
  });

  it("en brouillon, se lit sans se modifier quand ce droit manque", async () => {
    serveur.repond({ "honoraires.facture": BROUILLON });
    avecLesDroits("honoraires.encaisser");
    await ouvrir();
    expect(offerts()).toEqual([]);
    expect(screen.getByText("Forfait d'essai")).toBeTruthy();
    expect(document.querySelectorAll("input, select")).toHaveLength(0);
  });
});

describe("la page Honoraires", () => {
  const onglet = (cle: "cab.abos.factureMalica" | "cab.hono.tab.facturation") =>
    screen.queryByRole("button", { name: fr[cle] });

  it("offre « Nouvelle facture » à qui peut facturer", async () => {
    avecLesDroits("honoraires.facturer");
    ouvrirLEcran(Honoraires, "/cabinet/honoraires?vue=facturation");
    expect(await screen.findByRole("button", { name: GESTES.nouvelle })).toBeTruthy();
  });

  it("ouvre d'abord la facturation à qui ne tient pas les abonnements, sans l'onglet Malica", async () => {
    avecLesDroits("honoraires.encaisser");
    ouvrirLEcran(Honoraires, "/cabinet/honoraires");
    await screen.findByText(fr["cab.hono.factures.vide"]);
    expect(onglet("cab.abos.factureMalica")).toBeNull();
    expect(onglet("cab.hono.tab.facturation")!.getAttribute("aria-pressed")).toBe("true");
    expect(offerts()).toEqual([]);
  });

  it("ne montre pas la facture Malica par son adresse à qui ne tient pas les abonnements", async () => {
    avecLesDroits("honoraires.encaisser");
    ouvrirLEcran(Honoraires, "/cabinet/honoraires?vue=malica");
    await screen.findByText(fr["cab.hono.factures.vide"]);
    expect(serveur.appels.some((a) => a.methode.startsWith("facturation."))).toBe(false);
  });

  it("garde la facture Malica en premier pour qui tient les abonnements", async () => {
    avecLesDroits("cabinet.abonnements");
    ouvrirLEcran(Honoraires, "/cabinet/honoraires");
    await laisserArriver();
    expect(onglet("cab.abos.factureMalica")!.getAttribute("aria-pressed")).toBe("true");
  });
});
