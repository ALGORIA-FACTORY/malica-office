// @vitest-environment jsdom
/**
 * Mandat terminé : les comptes de tiers du client se relisent, rien ne s'y lettre ni ne s'y défait.
 * Données fictives.
 */
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { Route as Tiers } from "../routes/_authenticated/cabinet.tiers";
import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import { laisserArriver, serveur } from "./ecran-et-serveur-simules";

const client = (engagementStatus: string) => ({
  tenantId: "client",
  name: "Client d'essai",
  jurisdiction: "TN",
  currency: "TND",
  engagementStatus,
  archive: engagementStatus !== "actif",
});
const ligne = (id: string, debit: string, credit: string, lettree: boolean) => ({
  id,
  ecritureId: id,
  pieceId: null,
  at: "2026-02-10",
  journal: "HA",
  compte: "401",
  libelle: `Ligne ${id}`,
  debit,
  credit,
  tiersCle: "a",
  tiersNom: "TIERS A",
  partielle: false,
  lettrage: lettree ? { id: "g", code: "A", le: "2026-02-11", origine: "manuel" } : null,
});

const ouvrir = async (statut: string) => {
  serveur.repond({
    "supervision.listClients": [client(statut)],
    "supervision.motifs": [],
    "referential.journaux": [],
    "tiers.lignesDuCompte": {
      compte: "401",
      lettrees: 2,
      lignes: [
        ligne("f1", "0.000", "10.000", false),
        ligne("r1", "10.000", "0.000", false),
        ligne("f2", "0.000", "20.000", true),
        ligne("r2", "20.000", "0.000", true),
      ],
    },
  });
  ouvrirLEcran(Tiers, "/cabinet/tiers");
  await screen.findAllByText("Ligne f1");
  await laisserArriver();
};
const gestes = () =>
  (["cab.banque.match", "cab.banque.unmatch"] as const).flatMap((cle) =>
    screen.queryAllByRole("button", { name: `${fr[cle]} · TIERS A` }),
  );

beforeEach(() => {
  ecrireDossierCourant(null);
  serveur.remettreAZero();
});
afterEach(cleanup);

describe("les comptes de tiers d'un client au mandat terminé", () => {
  it("la page dit la lecture seule, et ne propose aucun geste", async () => {
    await ouvrir("termine");
    expect(screen.queryByText(fr["cab.archive.badge"])).toBeTruthy();
    expect(gestes()).toEqual([]);
  });

  it("mandat en cours, lettrer et délettrer restent", async () => {
    await ouvrir("actif");
    expect(screen.queryByText(fr["cab.archive.badge"])).toBeNull();
    expect(gestes()).toHaveLength(2);
  });
});
