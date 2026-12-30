// @vitest-environment jsdom
/**
 * La clôture de l'exercice se dit en jour et en mois : s'il en manque un, l'écran le demande et
 * n'enregistre pas une clôture vide à la place de celle qui est en vigueur.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { ClientSummary } from "@malica/socle/ports/repositories";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", name: "Comptabilité", jurisdiction: "TN" } }),
  useMalicaPanel: () => undefined,
}));

import { FicheEnOnglets } from "@/components/malica/__tests__/fiche-en-onglets";
import { Route } from "../routes/_authenticated/pme.fiche";
import { laisserArriver, monter, serveur } from "./ecran-et-serveur-simules";

const FicheDeLaSociete = (Route as unknown as { options: { component: () => ReactNode } }).options
  .component;
const FICHE = {
  regimeImposition: "reel",
  regimeTva: "assujetti",
  prorataTva: null,
  clotureExercice: "06-30",
  formeJuridique: null,
  modeDepot: null,
  secteur: "Commerce",
  debutActivite: null,
  validFrom: "2026-01-01",
};

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "identity.ficheCourante": FICHE,
    "identity.regimesDisponibles": [],
    "identity.formesDisponibles": [],
    "identity.matriculeFige": true,
    "identity.etablirFiche": { id: "f2" },
    "referentiel.dossiers": [],
    "referentiel.typesDeDocument": [],
  });
});
afterEach(cleanup);

const ECRANS: Array<[string, () => ReactNode]> = [
  ["la fiche de la société", () => <FicheDeLaSociete />],
  [
    "la fiche tenue par la comptabilité",
    () => (
      <FicheEnOnglets
        client={
          {
            tenantId: "samia",
            name: "Atelier Samia",
            legalId: "1234567A/A/M/000",
            engagementStatus: "actif",
          } as unknown as ClientSummary
        }
        etat={undefined}
        mandat={undefined}
        offres={[]}
        expert
        ongletInitial="societe"
        annoncer={() => undefined}
        societesDeLaLicence={[]}
      />
    ),
  ],
];
const liste = (nom: string) => screen.findByRole<HTMLSelectElement>("combobox", { name: nom });
const choisir = async (nom: string, valeur: string) =>
  fireEvent.change(await liste(nom), { target: { value: valeur } });
const enregistrer = async () => {
  fireEvent.click(screen.getByRole("button", { name: /^Enregistrer/ }));
  await laisserArriver();
};
const clotures = () =>
  serveur
    .demandes("identity.etablirFiche")
    .map(([f]) => (f as { clotureExercice: string | null }).clotureExercice);

for (const [ou, ecran] of ECRANS)
  describe(ou, () => {
    it("le mois manque : l'écran le demande et n'enregistre rien", async () => {
      monter(ecran());
      await waitFor(async () => expect((await liste("Mois")).value).toBe("6"));
      await choisir("Mois", "");
      await enregistrer();
      expect(clotures()).toEqual([]);
      expect(screen.getByText(/choisissez aussi le mois/i)).toBeTruthy();
    });

    it("le jour manque : l'écran le demande, puis tout s'enregistre une fois choisi", async () => {
      monter(ecran());
      await waitFor(async () => expect((await liste("Jour")).value).toBe("30"));
      await choisir("Jour", "");
      await enregistrer();
      expect(clotures()).toEqual([]);
      expect(screen.getByText(/choisissez aussi le jour/i)).toBeTruthy();
      await choisir("Jour", "15");
      expect(screen.queryByText(/choisissez aussi/i)).toBeNull();
      await enregistrer();
      expect(clotures()).toEqual(["06-15"]);
    });

    it("les deux vides restent permis : la fiche ne la connaît pas", async () => {
      monter(ecran());
      await waitFor(async () => expect((await liste("Jour")).value).toBe("30"));
      await choisir("Jour", "");
      await choisir("Mois", "");
      await enregistrer();
      expect(clotures()).toEqual([null]);
    });
  });
