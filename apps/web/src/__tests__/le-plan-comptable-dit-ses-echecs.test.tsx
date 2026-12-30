// @vitest-environment jsdom
/** Le plan comptable, les rôles et les tiers : une lecture en échec n'est jamais une liste vide. */
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const serveur = vi.hoisted(() => ({
  parametrage: { plan: vi.fn(), roles: vi.fn() },
  referential: { activePack: vi.fn() },
  supervision: { listClients: vi.fn() },
  tiers: { comptesCollectifs: vi.fn(), lister: vi.fn() },
  exports: { logicielsComptables: vi.fn() },
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => serveur }));
// Le choix du logiciel a son propre écran et ses propres épreuves.
vi.mock("@/components/malica/plan-du-logiciel", () => ({
  PlanEtCodes: () => null,
  CodesDuPlan: () => null,
  usePlanDuLogiciel: () => ({ data: null }),
}));

import { Route } from "../routes/_authenticated/cabinet.plan";
import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import { relireApresLEchec } from "./lecture-en-echec-d-essai";

const PLAN_VIDE = "Aucun compte pour cette recherche.";
const ROLES_VIDES = "Aucun rôle dans cette famille.";
const TIERS_VIDES = "Aucun tiers de cette nature dans ce dossier.";

beforeEach(() => {
  serveur.parametrage.plan.mockResolvedValue([]);
  serveur.parametrage.roles.mockResolvedValue([]);
  serveur.referential.activePack.mockResolvedValue({ id: "pack", version: "1" });
  serveur.supervision.listClients.mockResolvedValue([
    { tenantId: "client", name: "Client", engagementStatus: "actif" },
  ]);
  serveur.tiers.comptesCollectifs.mockResolvedValue([]);
  serveur.tiers.lister.mockResolvedValue([]);
  serveur.exports.logicielsComptables.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const ouvrir = () => ouvrirLEcran(Route, "/cabinet/plan");
const ouvrirLesRoles = async () =>
  fireEvent.click(await screen.findByRole("button", { name: "Comptes par rôle" }));
async function ouvrirLesTiers() {
  fireEvent.click(await screen.findByRole("button", { name: "Tiers du dossier", expanded: false }));
  const dossier = await screen.findByRole("combobox", { name: /Dossier/ });
  await within(dossier).findByRole("option", { name: "Client" });
  fireEvent.change(dossier, { target: { value: "client" } });
}

describe("le plan comptable", () => {
  it("lu et vide, il le dit sans alerte", async () => {
    ouvrir();
    expect(await screen.findByText(PLAN_VIDE)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("en échec, il le dit et relit, sans plan vide ni compte à zéro", async () => {
    serveur.parametrage.plan.mockRejectedValue(new Error("panne"));
    ouvrir();
    await relireApresLEchec(serveur.parametrage.plan);
    expect(screen.queryByText(PLAN_VIDE)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Tout\s*0$/ })).toBeNull();
  });

  it("les rôles lus et vides le disent", async () => {
    ouvrir();
    await ouvrirLesRoles();
    expect(await screen.findByText(ROLES_VIDES)).toBeTruthy();
  });

  it("les rôles en échec le disent et se relisent, sans famille vide", async () => {
    serveur.parametrage.roles.mockRejectedValue(new Error("panne"));
    ouvrir();
    await ouvrirLesRoles();
    await relireApresLEchec(serveur.parametrage.roles);
    expect(screen.queryByText(ROLES_VIDES)).toBeNull();
  });

  it("les tiers lus et vides le disent", async () => {
    ouvrir();
    await ouvrirLesTiers();
    expect(await screen.findByText(TIERS_VIDES)).toBeTruthy();
  });

  it("les tiers en échec le disent et se relisent, sans fichier vide", async () => {
    serveur.tiers.lister.mockRejectedValue(new Error("panne"));
    ouvrir();
    await ouvrirLesTiers();
    await relireApresLEchec(serveur.tiers.lister);
    expect(screen.queryByText(TIERS_VIDES)).toBeNull();
  });
});
