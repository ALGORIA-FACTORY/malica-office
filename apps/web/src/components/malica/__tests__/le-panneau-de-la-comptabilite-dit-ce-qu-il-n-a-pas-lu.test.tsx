// @vitest-environment jsdom
/**
 * Le panneau de Malica dans la comptabilité quand une de ses lectures échoue : il le dit et relit. Il
 * ne conclut ni « tout est calme », ni « sans collaborateur » de ce qu'il n'a pas pu lire.
 */
import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  laPanneSeDit,
  monterDansLaSociete,
  panne,
  ranger,
  reessayerRelit,
  simulerLeServeur,
} from "@/__tests__/ecran-de-la-societe";
import { fr } from "@malica/socle/messages-fr";
import type { Organization } from "@malica/socle/ports/repositories";

import { CabinetProvider } from "../cabinet-context";
import { PanneauCabinet } from "../panneau-cabinet";

const NON_LU = fr["cab.malica.agent.nonLu"];
const CALME = fr["cab.malica.lede.calme"];
const ORG = { id: "c1", name: "Orvane", kind: "cabinet", jurisdiction: "TN", currency: "TND" };
/** Un portefeuille d'une société suivie par quelqu'un, sans rien à traiter. */
const SAIN = {
  "supervision.listClients": [{ tenantId: "pme1", engagementStatus: "actif" }],
  "supervision.queue": [],
  "parametrage.reglagesCabinet": { seuilConfianceLot: 0.9, propositionsProactives: true },
  "parametrage.calendrierCabinet": [],
  "collab.assignments": [{ clientTenantId: "pme1", active: true }],
  "collab.deriverEcheances": 0,
  "collab.echeances": [],
  "referentiel.activePack": { id: "pack", version: "1" },
};

afterEach(ranger);

const monter = (reponses: Record<string, unknown>) => {
  const serveur = simulerLeServeur({ ...SAIN, ...reponses });
  monterDansLaSociete(
    <CabinetProvider org={ORG as unknown as Organization} render={() => <PanneauCabinet />} />,
  );
  return serveur;
};

describe("le panneau de Malica", () => {
  it("tout lu et rien à traiter : il dit le calme, sans alerte", async () => {
    monter({});
    await screen.findByText(CALME);
    await waitFor(() => expect(screen.queryByText(NON_LU)).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["les clients", "supervision.listClients"],
    ["la file", "supervision.queue"],
    ["les affectations", "collab.assignments"],
    ["les échéances", "collab.echeances"],
    ["le calendrier", "parametrage.calendrierCabinet"],
  ] as const)("%s en échec : il le dit, ne conclut rien, et relit", async (_nom, methode) => {
    const serveur = monter({ [methode]: panne() });
    await laPanneSeDit();
    expect(screen.queryAllByText(NON_LU).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain(fr["cab.malica.prop.sansMain.cta"]);
    if (methode.startsWith("supervision")) expect(screen.queryByText(CALME)).toBeNull();
    await reessayerRelit(serveur, methode, SAIN[methode]);
    await screen.findByText(CALME);
    await waitFor(() => expect(screen.queryByText(NON_LU)).toBeNull());
  });
});
