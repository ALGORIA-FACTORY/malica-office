// @vitest-environment jsdom
/**
 * Honoraires, Facture Malica : un abonnement, un prix ou un relevé non lu se dit et se reprend.
 * L'écran ne montre jamais zéro à la place, et ne laisse pas croire qu'il n'y a rien à régler.
 */
import { cleanup, screen } from "@testing-library/react";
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

import { AbonnementsDuCabinet } from "@/components/malica/abonnements-du-cabinet";

import {
  CABINET,
  laPanneSeDitEtSeReprend,
  laisserLire,
  monter,
  serveur,
} from "./banc-des-ecrans-du-cabinet";

const lireLesAbonnements = async () => [
  {
    acces_id: "a1",
    client_tenant_id: "c1",
    client_nom: "Atelier Samia",
    client_legal_id: null,
    offre_code: "team",
    statut: "actif",
    reference: null,
    propose_le: "2026-10-01",
    effet_du: "2026-10-01",
    effet_au: null,
    motif_fin: null,
  },
];
const lireLesOffres = async () => [{ code: "team", libelle: "Team", prix_mensuel_ht: "58.000" }];
const lireLesReleves = async () => ({
  banque: null,
  releves: [
    {
      releve_id: "r1",
      periode: "2026-10-01",
      etabli_le: "2026-11-01",
      abonnements: 1,
      montant_ht: "58.000",
      montant_tva: "11.020",
      timbre: "1.000",
      montant_ttc: "70.020",
      devise: "TND",
      facture_id: null,
      numero: null,
      paiement_id: "p1",
      bloque_le: "2099-01-01",
      suspendu_le: "2099-01-17",
      lignes: [],
    },
  ],
});

const LECTURES = {
  "facturation.abonnementsDuCabinet": lireLesAbonnements,
  "facturation.offresDuCabinet": lireLesOffres,
  "facturation.relevesDuCabinet": lireLesReleves,
} as const;

const monterLaFacture = async () => {
  monter(<AbonnementsDuCabinet cabinet={CABINET} facturesSeules />);
  await laisserLire();
};
const carte = () => screen.queryByRole("complementary")?.textContent ?? "";

beforeEach(() => {
  serveur.remettreANeuf();
  for (const [methode, lire] of Object.entries(LECTURES)) serveur.repond(methode, lire);
});
afterEach(cleanup);

describe("la facture Malica de la comptabilité", () => {
  it("tout est lu : l'abonnement, son prix et le relevé à régler", async () => {
    await monterLaFacture();
    expect(screen.getByText("Atelier Samia")).toBeTruthy();
    expect(carte()).toContain("58,000");
    expect(document.querySelector("[data-releve='r1']")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("lue et vide : aucun abonnement, zéro à régler", async () => {
    serveur.repond("facturation.abonnementsDuCabinet", async () => []);
    serveur.repond("facturation.relevesDuCabinet", async () => ({ banque: null, releves: [] }));
    await monterLaFacture();
    expect(screen.getByText("Aucun abonnement attribué pour l'instant.")).toBeTruthy();
    expect(carte()).toContain("0,000");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(Object.entries(LECTURES))(
    "%s en échec : l'écran le dit et se reprend, sans zéro ni vide affirmé",
    async (methode, guerie) => {
      serveur.tombe(methode);
      await monterLaFacture();
      expect(carte()).not.toMatch(/(^|\D)0,000/);
      expect(screen.queryByText("Aucun abonnement attribué pour l'instant.")).toBeNull();
      await laPanneSeDitEtSeReprend(methode, guerie);
      expect(carte()).toContain("58,000");
      expect(document.querySelector("[data-releve='r1']")).toBeTruthy();
    },
  );

  it("sans relevé, une offre absente du catalogue ne fait pas un total partiel", async () => {
    serveur.repond("facturation.relevesDuCabinet", async () => ({ banque: null, releves: [] }));
    serveur.repond("facturation.abonnementsDuCabinet", async () => [
      ...(await lireLesAbonnements()),
      { ...(await lireLesAbonnements())[0], acces_id: "a2", offre_code: "retiree" },
    ]);
    await monterLaFacture();
    expect(carte()).not.toContain("58,000");
    expect(carte()).toContain("—");
    expect(carte()).toContain("2 abonnements");
  });

  it("sans relevé, un prix non lu ne fait pas une facture à zéro", async () => {
    serveur.repond("facturation.relevesDuCabinet", async () => ({ banque: null, releves: [] }));
    serveur.tombe("facturation.offresDuCabinet");
    await monterLaFacture();
    expect(carte()).not.toMatch(/(^|\D)0,000/);
  });
});
