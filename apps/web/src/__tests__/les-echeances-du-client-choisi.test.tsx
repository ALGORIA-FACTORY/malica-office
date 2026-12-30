// @vitest-environment jsdom
/**
 * Échéances : « Tous les clients » d'abord ; choisir un client filtre tout ce qui est dessous, et le
 * choix vit dans l'adresse de la page. Le dossier courant des livres n'en change pas.
 */
import type { ClientSummary, Echeance } from "@malica/socle/ports/repositories";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fichiers = vi.hoisted(() => [] as Blob[]);
vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({
  enregistrerUnFichier: async (fichier: Blob) => void fichiers.push(fichier),
}));

import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { Route } from "../routes/_authenticated/cabinet.echeances";
import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import { laisserArriver, serveur } from "./ecran-et-serveur-simules";

const client = (tenantId: string, name: string) =>
  ({ tenantId, name, engagementStatus: "actif", archive: false }) as unknown as ClientSummary;
const echeance = (tenantId: string, id: string, plus: Partial<Echeance> = {}) =>
  ({
    id,
    tenantId,
    kind: "tva",
    label: `Obligation ${id}`,
    period: null,
    // Bien passée : en retard quel que soit le jour où l'épreuve se joue.
    dueDate: "2026-01-15",
    dateLegale: "2026-01-15",
    dateOrigine: "loi",
    status: "en_retard",
    faitLe: null,
    regle: null,
    texteSource: null,
    article: null,
    depotPieceId: null,
    documentType: null,
    grille: null,
    nomCourt: null,
    estTva: false,
    tvaARevoir: null,
    ...plus,
  }) as unknown as Echeance;

beforeEach(() => {
  fichiers.length = 0;
  ecrireDossierCourant({ id: "a", name: "Atlas" });
  serveur.remettreAZero();
  serveur.repond({
    "supervision.listClients": [client("a", "Atlas"), client("b", "Badia"), client("c", "Cirta")],
    "collab.deriverEcheances": [
      { tenantId: "a", raison: "fiche.absente" },
      { tenantId: "b", raison: "fiche.incomplete" },
    ],
    "collab.echeances": [echeance("a", "a1"), echeance("a", "a2"), echeance("b", "b1")],
    "referentiel.dossiers": [],
    "referentiel.typesDeDocument": [],
  });
});
afterEach(cleanup);

const ouvrir = (recherche = "") => ouvrirLEcran(Route, `/cabinet/echeances${recherche}`);
const puce = () => screen.findByRole("button", { name: /^Dossier / });
const choisir = async (nom: string) => {
  fireEvent.click(await puce());
  fireEvent.click(await screen.findByRole("menuitemradio", { name: nom }));
};
const tuile = (intitule: string) =>
  screen.getByText(intitule, { selector: ".cb-livre-tuile span" }).parentElement!.textContent;

describe("les échéances du client choisi", () => {
  it("s'ouvrent sur tous les clients, première option du choix", async () => {
    ouvrir();
    expect(await screen.findByText("Obligation b1")).toBeTruthy();
    expect(screen.getByText("Obligation a1")).toBeTruthy();
    expect((await puce()).textContent).toContain("Tous les clients");
    fireEvent.click(await puce());
    const options = screen.getAllByRole("menuitemradio");
    expect(options.map((o) => o.textContent)).toEqual([
      "Tous les clients",
      "Atlas",
      "Badia",
      "Cirta",
    ]);
    expect(options[0]!.getAttribute("aria-checked")).toBe("true");
  });

  it("choisir un client filtre la liste, les compteurs et les fiches à compléter", async () => {
    ouvrir();
    await screen.findByText("Obligation b1");
    await choisir("Badia");
    await waitFor(() => expect(screen.queryByText("Obligation a1")).toBeNull());
    expect(screen.getByText("Obligation b1")).toBeTruthy();
    expect(tuile("Échéances")).toBe("Échéances1");
    expect(tuile("En retard")).toBe("En retard1");
    expect(screen.queryByRole("link", { name: "Atlas" })).toBeNull();
    expect(screen.getByRole("link", { name: "Badia" })).toBeTruthy();
  });

  it("le calendrier exporté ne porte que les siennes", async () => {
    ouvrir("?client=b");
    await screen.findByText("Obligation b1");
    fireEvent.click(screen.getByRole("button", { name: "Calendrier" }));
    await waitFor(() => expect(fichiers).toHaveLength(1));
    const ics = await new Promise<string>((rendre) => {
      const lecteur = new FileReader();
      lecteur.onload = () => rendre(String(lecteur.result));
      lecteur.readAsText(fichiers[0]!);
    });
    expect(ics).toContain("Obligation b1");
    expect(ics).not.toContain("Obligation a1");
  });

  it("le choix vit dans l'adresse, et le retour arrière le rend", async () => {
    const routeur = ouvrir();
    await screen.findByText("Obligation b1");
    await choisir("Badia");
    await waitFor(() => expect(routeur.state.location.search).toMatchObject({ client: "b" }));
    routeur.history.back();
    expect(await screen.findByText("Obligation a1")).toBeTruthy();
    expect((await puce()).textContent).toContain("Tous les clients");
  });

  it("revenir à tous les clients vide l'adresse", async () => {
    const routeur = ouvrir("?client=b");
    await screen.findByText("Obligation b1");
    await choisir("Tous les clients");
    expect(await screen.findByText("Obligation a1")).toBeTruthy();
    expect(routeur.state.location.search).not.toHaveProperty("client");
  });

  it("un client hors de la liste rend tous les clients", async () => {
    ouvrir("?client=inconnu");
    expect(await screen.findByText("Obligation a1")).toBeTruthy();
    expect(screen.getByText("Obligation b1")).toBeTruthy();
    expect((await puce()).textContent).toContain("Tous les clients");
  });

  it("sans échéance pour lui, la page le dit", async () => {
    ouvrir("?client=c");
    expect(await screen.findByText("Aucune échéance pour ce client.")).toBeTruthy();
  });

  it("le dossier courant des livres ne change pas", async () => {
    window.localStorage.clear();
    ecrireDossierCourant({ id: "a", name: "Atlas" });
    ouvrir();
    await screen.findByText("Obligation b1");
    await choisir("Badia");
    await laisserArriver();
    expect(window.localStorage.getItem("cabinet.dossier.courant")).toContain('"a"');
  });
});

describe("déposer depuis les échéances", () => {
  it("avec tous les clients, le dépôt part de la ligne choisie, jamais d'un client supposé", async () => {
    ouvrir();
    await screen.findByText("Obligation b1");
    expect(screen.queryByRole("button", { name: "Déposer la déclaration" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Badia" }));
    const fiche = await screen.findByRole("dialog");
    fireEvent.click(within(fiche).getByRole("button", { name: "Déposer" }));
    await waitFor(() =>
      expect(screen.getAllByRole<HTMLSelectElement>("combobox")[0]!.value).toBe("b"),
    );
  });

  it("un client choisi, le dépôt s'ouvre pour lui", async () => {
    ouvrir("?client=b");
    await screen.findByText("Obligation b1");
    fireEvent.click(screen.getByRole("button", { name: "Déposer la déclaration" }));
    expect((await screen.findAllByRole<HTMLSelectElement>("combobox"))[0]!.value).toBe("b");
  });
});

describe("une lecture en échec", () => {
  it("ne compte pas zéro échéance et ne dit pas qu'il n'y en a pas", async () => {
    serveur.tombe("collab.echeances");
    ouvrir();
    const alerte = await screen.findByRole("alert");
    expect(within(alerte).getByRole("button", { name: "Réessayer" })).toBeTruthy();
    expect(tuile("Échéances")).toBe("Échéances—");
    expect(screen.queryByText(/^Aucune échéance/)).toBeNull();
    serveur.repond({ "collab.echeances": [echeance("a", "a1")] });
    fireEvent.click(within(alerte).getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText("Obligation a1")).toBeTruthy();
  });
});
