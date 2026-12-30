// @vitest-environment jsdom
/**
 * La page de paiement dit pourquoi on ne peut pas encore payer : le payeur qui n'a pas pu se lire,
 * avec « Réessayer », ou des conditions de vente qui ne sont pas publiées. Côté société comme côté
 * comptabilité, un bouton gris ne reste jamais sans raison.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));
vi.mock("@tanstack/react-router", async (importer) => ({
  ...(await importer<object>()),
  getRouteApi: () => ({ useParams: () => ({ paiementId: "p-1" }) }),
}));

import { PayerEnLigneCabinet, PayerEnLigneSociete } from "@/components/malica/payer-en-ligne";

import { laisserArriver, laPanneSeDitEtSeRelit, monter, serveur } from "./ecran-et-serveur-simules";

const PAYEUR = {
  tenant_id: "alpha",
  nom: "Alpha SARL",
  matricule: "1234567A/A/M/000",
  adresse: "1 rue de l'Essai",
  juridiction: "TN",
  complet: true,
};
const MOYENS = {
  prestataire: { code: "essai", libelle: "Prestataire d'essai", logo: null },
  virement: null,
  moyens: [
    { code: "carte", libelle: "Carte", logo: "/c.svg", rang: 1, actif: true, accepte: true },
  ],
  cgv: { id: "cgv-1", version: "2026-12-01", url: "https://essai.local/cgv" },
};

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "facturation.mesPaiements": [
      {
        paiement_id: "p-1",
        objet: "montee_demandee",
        libelle: "Offre d'essai",
        montant_ht: "19.000",
        montant_tva: "3.610",
        timbre: "1.000",
        montant_ttc: "23.610",
        devise: "TND",
        etat: "a_payer",
        impute: false,
        cree_le: "2026-12-06",
        par_virement: false,
      },
    ],
    "facturation.moyensDePaiementEnLigne": MOYENS,
    "facturation.payeurDuPaiement": PAYEUR,
  });
});
afterEach(cleanup);

describe.each([
  ["société", PayerEnLigneSociete, /^Payer/],
  ["comptabilité", PayerEnLigneCabinet, "Carte"],
] as const)("la page de paiement, côté %s", (_cote, Page, nomDuBouton) => {
  const payer = () => screen.getByRole<HTMLButtonElement>("button", { name: nomDuBouton });

  it("dit que le payeur n'a pas pu se lire, et « Réessayer » le relit et rouvre le paiement", async () => {
    serveur.tombe("facturation.payeurDuPaiement");
    monter(<Page />);
    await laPanneSeDitEtSeRelit("facturation.payeurDuPaiement");
    expect(payer().disabled).toBe(true);

    serveur.repond({ "facturation.payeurDuPaiement": PAYEUR });
    fireEvent.click(await screen.findByRole("button", { name: fr["common.reessayer"] }));
    fireEvent.click(await screen.findByRole("checkbox"));
    await waitFor(() => expect(payer().disabled).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("dit que le paiement attend les conditions de vente quand aucune n'est publiée", async () => {
    serveur.repond({ "facturation.moyensDePaiementEnLigne": { ...MOYENS, cgv: null } });
    monter(<Page />);
    expect(await screen.findByText(fr["pme.payer.cgv.absentes"])).toBeTruthy();
    expect(payer().disabled).toBe(true);
  });

  it("ne dit rien de tel quand tout est lu", async () => {
    monter(<Page />);
    await screen.findByRole("checkbox");
    await laisserArriver();
    expect(screen.queryByText(fr["pme.payer.cgv.absentes"])).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
