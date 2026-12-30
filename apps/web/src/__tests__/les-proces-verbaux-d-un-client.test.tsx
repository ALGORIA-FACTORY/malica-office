// @vitest-environment jsdom
/**
 * Les procès-verbaux : la page suit le client choisi ; un procès-verbal part avec ce qui est écrit
 * à l'écran, après confirmation ; et une rédaction interrompue reprend celui qui existe déjà.
 */
import type { ClientSummary, PvReunion } from "@malica/socle/ports/repositories";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { Route } from "../routes/_authenticated/cabinet.pv";
import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import {
  laisserArriver,
  laPanneSeDitEtSeRelit,
  lEchecSeDit,
  serveur,
} from "./ecran-et-serveur-simules";

const client = (tenantId: string, name: string) =>
  ({ tenantId, name, engagementStatus: "actif", archive: false }) as unknown as ClientSummary;
const pv = (id: string, clientTenantId: string, plus: Partial<PvReunion> = {}): PvReunion => ({
  id,
  cabinetTenantId: "cabinet",
  clientTenantId,
  at: "2026-11-12",
  titre: `Réunion ${id}`,
  participants: null,
  ordreDuJour: null,
  decisions: null,
  createdAt: "2026-11-12T09:00:00Z",
  sections: [{ kicker: "Activité", corps: "Le mois est calme." }],
  chiffres: [],
  ton: null,
  statut: "brouillon",
  envoyeLe: null,
  redigeParMalica: false,
  arrete: null,
  ...plus,
});

/** Les procès-verbaux que le serveur garde : les gestes les changent, comme en base. */
let pvs: PvReunion[] = [];
const gestes = () =>
  serveur.appels
    .filter((a) => ["collab.pvEnregistrer", "collab.pvEnvoyer"].includes(a.methode))
    .map((a) => a.methode);

beforeEach(() => {
  ecrireDossierCourant(null);
  pvs = [pv("atlas", "a"), pv("atlas-2", "a"), pv("badia", "b")];
  serveur.remettreAZero();
  serveur.repond({
    "supervision.listClients": [client("a", "Atlas"), client("b", "Badia"), client("c", "Cirta")],
    "collab.pvList": () => pvs.map((p) => ({ ...p })),
    "collab.pvReceptions": [],
    "collab.pvEnregistrer": ({ id, ...champs }: { id: string } & Partial<PvReunion>) => {
      pvs = pvs.map((p) => (p.id === id ? { ...p, ...champs } : p));
      return pvs.find((p) => p.id === id);
    },
    "collab.pvEnvoyer": (id: string) => {
      pvs = pvs.map((p) => (p.id === id ? { ...p, statut: "envoye", envoyeLe: "2026-11-13" } : p));
      return { id, statut: "envoye", envoyeLe: "2026-11-13" };
    },
    "collab.addPv": ({ clientTenantId }: { clientTenantId: string }) => {
      const id = `nouveau-${pvs.length}`;
      pvs = [...pvs, pv(id, clientTenantId, { sections: [] })];
      return id;
    },
  });
});
afterEach(cleanup);

const ouvrir = () => ouvrirLEcran(Route, "/cabinet/pv");
const choisir = async (nom: string) => {
  fireEvent.click(await screen.findByRole("button", { name: /^Dossier / }));
  fireEvent.click(await screen.findByRole("menuitemradio", { name: nom }));
};
const ouvrirLePv = async (id: string) => {
  fireEvent.click(await screen.findByRole("button", { name: `Réunion ${id}` }));
  return screen.findByRole("dialog", { name: `Réunion ${id}` });
};
const taperDesDecisions = (texte: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: "Décisions à consigner" }), {
    target: { value: texte },
  });
const envoyer = () =>
  fireEvent.click(screen.getAllByRole("button", { name: "Envoyer au client" }).at(-1)!);
/** La fenêtre qui confirme : celle du dessus. */
const confirmation = async () => {
  await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(2));
  return screen.getAllByRole("dialog").at(-1)!;
};
const tuile = (intitule: string) =>
  screen.getByText(intitule, { selector: ".cb-livre-tuile span" }).parentElement!.textContent;

describe("les procès-verbaux du client choisi", () => {
  it("la liste et les compteurs portent sur lui seul", async () => {
    ouvrir();
    expect(await screen.findByText("Réunion atlas")).toBeTruthy();
    expect(screen.queryByText("Réunion badia")).toBeNull();
    expect(tuile("PV")).toBe("PV2");
    await choisir("Badia");
    expect(await screen.findByText("Réunion badia")).toBeTruthy();
    expect(screen.queryByText("Réunion atlas")).toBeNull();
    expect(tuile("PV")).toBe("PV1");
  });

  it("sans procès-verbal pour lui, la page le dit", async () => {
    ouvrir();
    await choisir("Cirta");
    expect(await screen.findByText("Aucun procès-verbal pour ce client.")).toBeTruthy();
  });

  it("la liste des clients en échec se dit et se relit, sans liste vide", async () => {
    serveur.tombe("supervision.listClients");
    ouvrir();
    await laPanneSeDitEtSeRelit("supervision.listClients");
    expect(screen.queryByText(/^Aucun/)).toBeNull();
  });

  it("la liste des procès-verbaux en échec se dit et se relit", async () => {
    serveur.tombe("collab.pvList");
    ouvrir();
    await laPanneSeDitEtSeRelit("collab.pvList");
    expect(screen.queryByText(/^Aucun/)).toBeNull();
  });
});

describe("envoyer un procès-verbal", () => {
  it("le premier clic n'envoie rien : la fenêtre nomme le client ; annuler ne change rien", async () => {
    ouvrir();
    await ouvrirLePv("atlas");
    taperDesDecisions("Relancer la banque");
    envoyer();
    await laisserArriver();
    expect(gestes()).toEqual([]);
    const fenetre = await confirmation();
    expect(fenetre.textContent).toContain("Atlas");
    fireEvent.click(within(fenetre).getByRole("button", { name: "Annuler" }));
    await laisserArriver();
    expect(gestes()).toEqual([]);
    expect(screen.getByDisplayValue("Relancer la banque")).toBeTruthy();
  });

  it("au clavier, le focus reste dans la fenêtre qui confirme", async () => {
    // jsdom ne met rien en page : tout élément attaché y passe pour visible.
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
    ouvrir();
    await ouvrirLePv("atlas");
    envoyer();
    const fenetre = await confirmation();
    within(fenetre).getByRole("button", { name: "Annuler" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(document.activeElement!.textContent).toBe("Annuler");
    within(fenetre).getByRole("button", { name: "Envoyer au client" }).focus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(document.activeElement).toBe(within(fenetre).getByRole("button", { name: "Fermer" }));
    vi.restoreAllMocks();
  });

  it("confirmé, les décisions tapées sont enregistrées avant l'envoi", async () => {
    ouvrir();
    await ouvrirLePv("atlas");
    taperDesDecisions("Relancer la banque");
    envoyer();
    await confirmation();
    envoyer();
    await waitFor(() => expect(gestes()).toEqual(["collab.pvEnregistrer", "collab.pvEnvoyer"]));
    expect(serveur.demandes("collab.pvEnregistrer")[0]![0]).toMatchObject({
      id: "atlas",
      decisions: "Relancer la banque",
    });
  });

  it("le texte en cours de reprise part aussi", async () => {
    ouvrir();
    await ouvrirLePv("atlas");
    fireEvent.click(screen.getByRole("button", { name: "Reprendre le texte" }));
    fireEvent.change(screen.getByDisplayValue("Le mois est calme."), {
      target: { value: "Le mois est chargé." },
    });
    envoyer();
    await confirmation();
    envoyer();
    await waitFor(() => expect(gestes()).toEqual(["collab.pvEnregistrer", "collab.pvEnvoyer"]));
    expect(serveur.demandes("collab.pvEnregistrer")[0]![0]).toMatchObject({
      sections: [{ kicker: "Activité", corps: "Le mois est chargé." }],
    });
  });

  it("l'enregistrement refusé, rien ne part et la saisie reste", async () => {
    serveur.tombe("collab.pvEnregistrer");
    ouvrir();
    await ouvrirLePv("atlas");
    taperDesDecisions("Relancer la banque");
    envoyer();
    await confirmation();
    envoyer();
    await lEchecSeDit();
    expect(gestes()).toEqual(["collab.pvEnregistrer"]);
    expect(screen.getByDisplayValue("Relancer la banque")).toBeTruthy();
  });

  it("sans rien de neuf, il part tel quel", async () => {
    ouvrir();
    await ouvrirLePv("atlas");
    envoyer();
    await confirmation();
    envoyer();
    await waitFor(() => expect(gestes()).toEqual(["collab.pvEnvoyer"]));
  });

  it("enregistrer le texte garde les décisions encore en saisie", async () => {
    ouvrir();
    await ouvrirLePv("atlas");
    taperDesDecisions("Relancer la banque");
    fireEvent.click(screen.getByRole("button", { name: "Reprendre le texte" }));
    fireEvent.change(screen.getByDisplayValue("Le mois est calme."), {
      target: { value: "Le mois est chargé." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le texte" }));
    expect(await screen.findByText("Le mois est chargé.")).toBeTruthy();
    expect(screen.getByDisplayValue("Relancer la banque")).toBeTruthy();
  });
});

describe("un client dont le mandat est terminé", () => {
  beforeEach(() => {
    pvs = [...pvs, pv("dar", "d", { decisions: "Clore les comptes" })];
    serveur.repond({
      "supervision.listClients": [
        client("a", "Atlas"),
        { ...client("d", "Dar"), engagementStatus: "termine", archive: true },
      ],
    });
  });

  it("ses procès-verbaux se relisent et s'exportent, rien ne s'y écrit", async () => {
    ouvrir();
    await choisir("Dar");
    await screen.findByText("Mandat terminé · lecture seule");
    expect(screen.queryByRole("button", { name: "Nouveau PV" })).toBeNull();
    const fenetre = within(await ouvrirLePv("dar"));
    expect(fenetre.getByText("Le mois est calme.")).toBeTruthy();
    expect(fenetre.getByText("Clore les comptes")).toBeTruthy();
    expect(fenetre.queryByRole("textbox")).toBeNull();
    expect(
      fenetre
        .getAllByRole<HTMLButtonElement>("button")
        .map((b) => b.getAttribute("aria-label") ?? b.textContent),
    ).toEqual(["Fermer", "Exporter PDF"]);
  });

  it("il ne se propose pas pour un nouveau procès-verbal", async () => {
    ouvrir();
    fireEvent.click(await screen.findByRole("button", { name: "Nouveau PV" }));
    const choix = within(await screen.findByRole("dialog")).getByRole("combobox");
    expect([...choix.children].map((o) => o.textContent)).toEqual(["—", "Atlas"]);
  });
});

describe("rédiger un procès-verbal", () => {
  it("la rédaction interrompue reprend le même, sans en créer un second", async () => {
    serveur.tombe("malica.redigerLePv");
    ouvrir();
    await screen.findByText("Réunion atlas");
    fireEvent.click(screen.getByRole("button", { name: "Nouveau PV" }));
    const rediger = () =>
      fireEvent.click(screen.getByRole("button", { name: /^(Rédiger|Reprendre la rédaction)/ }));
    rediger();
    await waitFor(() => expect(serveur.demandes("malica.redigerLePv")).toHaveLength(1));
    await lEchecSeDit();
    serveur.repond({ "malica.redigerLePv": { ok: true } });
    rediger();
    await waitFor(() => expect(serveur.demandes("malica.redigerLePv")).toHaveLength(2));
    expect(serveur.demandes("collab.addPv")).toHaveLength(1);
    const [premier, second] = serveur
      .demandes("malica.redigerLePv")
      .map(([envoi]) => (envoi as { pvId: string }).pvId);
    expect(second).toBe(premier);
  });

  it("se propose pour le client affiché, même après un changement de client", async () => {
    ouvrir();
    await screen.findByText("Réunion atlas");
    const clientPropose = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Nouveau PV" }));
      const fenetre = await screen.findByRole("dialog");
      const choix = within(fenetre).getByRole<HTMLSelectElement>("combobox").value;
      fireEvent.click(within(fenetre).getByRole("button", { name: "Fermer" }));
      return choix;
    };
    expect(await clientPropose()).toBe("a");
    await choisir("Badia");
    expect(await clientPropose()).toBe("b");
  });
});
