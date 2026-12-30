// @vitest-environment jsdom
/**
 * Mandat terminé : le relevé du client et ses rapprochements se relisent, rien ne s'y ajoute et
 * rien ne s'y défait. Données fictives.
 */
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { ecrireDossierCourant } from "@/components/malica/dossier-courant";
import { Route as Rapprochement } from "../routes/_authenticated/cabinet.rapprochement";
import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import { laisserArriver, serveur } from "./ecran-et-serveur-simules";

const LECTURE_SEULE = fr["cab.archive.badge"];
const client = (engagementStatus: string) => ({
  tenantId: "client",
  name: "Client d'essai",
  jurisdiction: "TN",
  currency: "TND",
  engagementStatus,
  archive: engagementStatus !== "actif",
});
const ligne = (id: string, label: string, status: string) => ({
  id,
  compteId: "c1",
  at: "2026-02-10",
  label,
  montant: "-900.000",
  reference: null,
  status,
});

beforeEach(() => {
  ecrireDossierCourant(null);
  serveur.remettreAZero();
  serveur.repond({
    "supervision.listClients": [client("termine")],
    "supervision.motifs": [],
    "referential.activePack": { id: "pack" },
    "referential.taxRates": [],
    "referential.socleParams": {
      moneyDecimals: 3,
      rapprochementToleranceJours: 3,
      rapprochementToleranceMontant: "0.000",
    },
    "parametrage.fuseauDuCabinet": { aujourdhui: "2026-02-28" },
    "parametrage.plan": [],
    "office.ecrituresByIds": [],
    "banque.listAccounts": [
      {
        id: "c1",
        tenantId: "client",
        label: "Banque d'essai",
        iban: null,
        devise: "TND",
        accountCode: "532",
        active: true,
      },
    ],
    "banque.familles": [],
    "banque.lines": [
      ligne("trouvee", "PRLV LOYER", "ouverte"),
      ligne("question", "VIREMENT INCONNU", "ouverte"),
      ligne("faite", "PRLV ASSURANCE", "rapprochee"),
      ligne("ignoree", "DOUBLON DE LA BANQUE", "ignoree"),
    ],
    "banque.bookLines": [
      {
        id: "e1",
        pieceId: null,
        at: "2026-02-10",
        journal: "BQ",
        label: "Loyer de février",
        montant: "-900.000",
        reference: null,
        lettree: false,
      },
    ],
    "banque.facturesOuvertes": [],
    "banque.propositions": [],
    "banque.lettrages": [
      {
        id: "t1",
        ligneId: "faite",
        ecritureId: "e0",
        action: "lettrage",
        motifId: null,
        note: null,
        createdAt: "2026-02-11T09:00:00Z",
      },
    ],
    "banque.inscrites": [],
    "banque.etat": [{ ligneId: "faite", ecritureId: "e0", active: true }],
    "banque.relevesLus": [],
    "banque.ecritureDeLigne": null,
  });
});
afterEach(cleanup);

const GESTES = new RegExp(
  `^(${[
    "cab.banque.import",
    "cab.banque.valider",
    "cab.banque.repondre",
    "cab.banque.tout_valider",
    "cab.banque.unmatch",
    "cab.banque.corriger",
    "cab.banque.remettre",
  ]
    .map((cle) => fr[cle as keyof typeof fr].replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
    .join("|")})`,
  "u",
);
const gestes = (racine: HTMLElement) =>
  within(racine)
    .queryAllByRole("button", { name: GESTES })
    .map((b) => b.getAttribute("aria-label") ?? b.textContent);

const ouvrir = async (adresse = "/cabinet/rapprochement") => {
  ouvrirLEcran(Rapprochement, adresse);
  await screen.findAllByText("PRLV ASSURANCE");
  await laisserArriver();
};
const ouvrirLaLigne = async (libelle: string) => {
  const rangee = screen.getAllByText(libelle)[0]!.closest<HTMLElement>("[role=row]")!;
  const ouvre = within(rangee).queryByRole("button", { name: /^10/u });
  if (ouvre) fireEvent.click(ouvre);
  await laisserArriver();
};

describe("le rapprochement d'un client au mandat terminé", () => {
  it("la page dit la lecture seule, et ses lignes se lisent sans aucun geste", async () => {
    await ouvrir();
    expect(screen.queryByText(LECTURE_SEULE)).toBeTruthy();
    expect(screen.getAllByText("VIREMENT INCONNU").length).toBeGreaterThan(0);
    expect(gestes(document.body)).toEqual([]);
  });

  it("une ligne qui attend une réponse ne s'ouvre pas, même par son lien", async () => {
    await ouvrir("/cabinet/rapprochement?ligne=question");
    expect(screen.queryByRole("dialog")).toBeNull();
    await ouvrirLaLigne("VIREMENT INCONNU");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["PRLV ASSURANCE", "DOUBLON DE LA BANQUE"])(
    "la ligne terminée « %s » se relit, sans se défaire",
    async (libelle) => {
      await ouvrir();
      await ouvrirLaLigne(libelle);
      expect(gestes(screen.getByRole("dialog"))).toEqual([]);
    },
  );

  it("mandat en cours, les gestes restent", async () => {
    serveur.repond({ "supervision.listClients": [client("actif")] });
    await ouvrir();
    expect(screen.queryByText(LECTURE_SEULE)).toBeNull();
    expect(gestes(document.body).length).toBeGreaterThanOrEqual(3);
    await ouvrirLaLigne("PRLV ASSURANCE");
    expect(gestes(screen.getByRole("dialog"))).toEqual([fr["cab.banque.unmatch"]]);
  });
});
