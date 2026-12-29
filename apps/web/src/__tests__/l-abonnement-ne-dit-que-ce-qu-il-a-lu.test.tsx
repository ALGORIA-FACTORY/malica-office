// @vitest-environment jsdom
/**
 * L'abonnement ne dit que ce qu'il a lu, et un geste refusé se dit là où il a été fait.
 */
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { ChangerDOffre } from "@/components/malica/abonnement-pilote";

import {
  contexteDeLaSociete,
  lEchecSeDit,
  monter as monterAvec,
  serveur,
} from "./ecran-et-serveur-simules";

/** La propriétaire principale : elle seule lit et change l'abonnement. */
const principale = () => {
  const contexte = contexteDeLaSociete();
  return contexteDeLaSociete({
    forfait: {
      ...contexte.forfait,
      ligne: { offre: "solo", statut: "active", titulaire: true } as never,
    },
  });
};
const monter = (contenu: React.ReactNode) => monterAvec(contenu, principale());

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "referential.socleParams": { moneyDecimals: 3 },
    "facturation.mesOffres": [],
    "facturation.maDescente": null,
  });
});
afterEach(cleanup);

describe("un passage à une autre offre, programmé", () => {
  it("dit pourquoi il n'a pas pu s'annuler, et reste affiché", async () => {
    serveur.repond({ "facturation.maDescente": { offre: "basic", le: "2027-01-15" } });
    serveur.tombe("facturation.annulerDescente");
    monter(<ChangerDOffre />);
    fireEvent.click(
      await screen.findByRole("button", { name: fr["pme.reglages.offres.descenteAnnuler"] }),
    );
    await lEchecSeDit();
    expect(screen.queryByText(/15 janvier 2027/)).not.toBeNull();
  });
});
