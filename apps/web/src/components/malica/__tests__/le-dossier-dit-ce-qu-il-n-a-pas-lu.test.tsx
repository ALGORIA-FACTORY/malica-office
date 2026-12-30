// @vitest-environment jsdom
/**
 * Le dossier d'un client quand une de ses lectures échoue : la panne se dit, avec « Réessayer », et
 * rien ne s'affirme à sa place, ni un compte à zéro, ni « aucune échéance », ni « aucun briefing ».
 */
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fr } from "@malica/socle/messages-fr";

vi.mock("@tanstack/react-router", async () => {
  const { routeur } = await import("./banc-des-ecrans-du-cabinet");
  return {
    ...routeur,
    createFileRoute: () => (options: unknown) => ({
      options,
      useSearch: () => ({}),
      useParams: () => ({ clientId: "c1" }),
    }),
  };
});
vi.mock(
  "@/components/malica/cabinet-context",
  async () => (await import("./banc-des-ecrans-du-cabinet")).contexteDuCabinet,
);
vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./banc-des-ecrans-du-cabinet")).serveur.office,
}));
vi.mock("@/hooks/use-mois-du-cabinet", () => ({ useMoisDuCabinet: () => "2026-11" }));

import { Route } from "@/routes/_authenticated/cabinet.dossier.$clientId";

import {
  clientDEssai,
  laisserLire,
  laPanneSeDitEtSeReprend,
  monterLaRoute,
  serveur,
} from "./banc-des-ecrans-du-cabinet";

const AFFECTATION = {
  clientTenantId: "c1",
  collaboratorId: "u1",
  active: true,
  briefing: "Le gérant préfère le téléphone.",
  createdAt: "2026-11-02T10:00:00Z",
};
const MEMBRE = { userId: "u1", nom: "Leïla Essai", email: "leila@exemple.test" };
const REGLE = { valeurs: [{ valeur: "jour", libelle: "Cours du jour", options: null }] };

/** La valeur d'une tuile, par son intitulé. */
const tuile = (intitule: string) =>
  [...document.querySelectorAll(".cb-dos-chiffre")]
    .find((d) => d.querySelector(".cb-dos-chiffre-titre")?.textContent === intitule)
    ?.querySelector(".cb-dos-chiffre-valeur")?.textContent;
const texte = () => document.body.textContent ?? "";
const ouvrirLeBriefing = () =>
  fireEvent.click(screen.getByRole("button", { name: fr["cab.dos.briefing.titre"] }));

beforeEach(() => {
  serveur.remettreANeuf();
  serveur.repond("supervision.listClients", async () => [clientDEssai("c1", "Atelier Samia")]);
  serveur.repond("referential.activePack", async () => ({
    id: "pack",
    version: "2026",
    ratified: true,
  }));
  serveur.repond("referential.regleDeChange", async () => REGLE);
  serveur.repond("referential.socleParams", async () => ({ moneyDecimals: 3 }));
  serveur.repond("identity.ficheCourante", async () => null);
  serveur.repond("parametrage.fuseauDuCabinet", async () => null);
  serveur.repond("collab.assignments", async () => [AFFECTATION]);
  serveur.repond("collab.members", async () => [MEMBRE]);
});
afterEach(cleanup);

const monter = async () => {
  monterLaRoute(Route);
  await screen.findByRole("heading", { name: "Atelier Samia" });
  await laisserLire();
};

describe("le dossier d'un client", () => {
  it("tout lu et vide : il le dit, sans alerte", async () => {
    await monter();
    expect(screen.queryAllByRole("alert")).toEqual([]);
    expect(tuile(fr["cab.dos.kpi.pieces"])).toBe("0");
    expect(texte()).toContain(fr["cab.dos.echeances.vide"]);
    expect(texte()).toContain(fr["cab.dos.conformite.vide"]);
    expect(texte()).toContain(fr["change.regle.titre"]);
    expect(texte()).toContain("Leïla Essai");
  });

  it("les pièces ne se lisent pas : leur compte ne se dit pas zéro", async () => {
    serveur.tombe("supervision.queue");
    await monter();
    expect(tuile(fr["cab.dos.kpi.pieces"])).toBe("—");
    await laPanneSeDitEtSeReprend("supervision.queue", async () => []);
    expect(tuile(fr["cab.dos.kpi.pieces"])).toBe("0");
  });

  it("les échéances ne se lisent pas : ni conformité, ni échéance, ni mois de TVA absents", async () => {
    serveur.tombe("collab.echeances");
    await monter();
    for (const vide of [
      "cab.dos.echeances.vide",
      "cab.dos.conformite.vide",
      "cab.dos.tva.vide",
    ] as const)
      expect(texte()).not.toContain(fr[vide]);
    await laPanneSeDitEtSeReprend("collab.echeances", async () => []);
    expect(texte()).toContain(fr["cab.dos.echeances.vide"]);
  });

  it("la règle de change ne se lit pas : sa carte reste, et le dit", async () => {
    serveur.tombe("referential.regleDeChange");
    await monter();
    expect(texte()).toContain(fr["change.regle.titre"]);
    await laPanneSeDitEtSeReprend("referential.regleDeChange", async () => REGLE);
    expect(texte()).toContain("Cours du jour");
  });

  it("les documents déposés ne se lisent pas : la panne se dit, et se relit", async () => {
    serveur.tombe("collab.documentsDeposes");
    await monter();
    expect(texte()).not.toContain(fr["cab.depot.liste.vide"]);
    await laPanneSeDitEtSeReprend("collab.documentsDeposes", async () => []);
    expect(texte()).toContain(fr["cab.depot.liste.vide"]);
  });

  it.each([
    ["qui suit le dossier", "collab.assignments", [AFFECTATION]],
    ["les membres", "collab.members", [MEMBRE]],
  ] as const)("%s ne se lit pas : la panne se dit", async (_nom, methode, lu) => {
    serveur.tombe(methode);
    await monter();
    await laPanneSeDitEtSeReprend(methode, async () => lu);
    expect(texte()).toContain("Leïla Essai");
  });

  it("les mandats ne se lisent pas : leur onglet le dit, et ne signale pas un mandat absent", async () => {
    serveur.repond("honoraires.notesOuvertes", async () => true);
    serveur.repond("acces.monAcces", async () => ({ droits: ["honoraires.mandat"] }));
    const onglet = () => screen.getByRole("tab", { name: fr["cab.cli.onglet.mandat"] });
    const point = () => onglet().querySelector(".cb-onglet-alerte");
    await monter();
    expect(point()).not.toBeNull();
    cleanup();

    serveur.tombe("honoraires.mandats");
    await monter();
    expect(point()).toBeNull();
    fireEvent.click(onglet());
    await laPanneSeDitEtSeReprend("honoraires.mandats", async () => []);
  });

  it("le briefing ne se dit pas absent tant qu'il n'est pas lu", async () => {
    serveur.tombe("collab.assignments");
    await monter();
    ouvrirLeBriefing();
    const fenetre = within(screen.getByRole("dialog"));
    expect(fenetre.queryByText(fr["cab.dos.briefing.vide"])).toBeNull();
    serveur.repond("collab.assignments", async () => [AFFECTATION]);
    fireEvent.click(fenetre.getByRole("button", { name: fr["common.reessayer"] }));
    await waitFor(() => expect(texte()).toContain(AFFECTATION.briefing));
  });
});
