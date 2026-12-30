// @vitest-environment jsdom
/**
 * « Déjà payées ? » quand la liste des moyens de paiement ne se lit pas : l'écran le dit et la relit.
 * Il ne demande pas de choisir parmi des moyens qu'il ne montre pas.
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  monterDansLaSociete,
  panne,
  ranger,
  reessayerRelit,
  simulerLeServeur,
} from "@/__tests__/ecran-de-la-societe";
import { fr } from "@malica/socle/messages-fr";
import type { PieceLue } from "@malica/socle/ports/repositories";

import { ReglementDuLot } from "../reglement-du-lot";

const MOYENS = "referentiel.moyensDePaiement";
const ESPECES = [
  { code: "especes", libelle: "Espèces", exigeJustificatif: false, exigeReference: false },
];
const CHOISISSEZ = fr["pme.paiement.manque.moyen"];

afterEach(() => ranger());

const ouvrir = (moyens: unknown, pack: unknown = { id: "pack" }) => {
  const serveur = simulerLeServeur({
    "referentiel.activePack": pack,
    [MOYENS]: moyens,
  });
  monterDansLaSociete(
    <ReglementDuLot
      pieces={[{ id: "a", total: "119.000", devise: null } as PieceLue]}
      total={1}
      onPasEncore={vi.fn()}
      onInscrit={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: fr["pme.capture.pay.oui"] }));
  return serveur;
};

describe("les moyens de paiement du lot", () => {
  it("illisibles, la panne se dit et « Réessayer » les ramène", async () => {
    const serveur = ouvrir(panne());
    await waitFor(() => expect(serveur.combien(MOYENS)).toBeGreaterThan(0));
    await screen.findByRole("alert");
    expect(document.body.textContent).not.toContain(CHOISISSEZ);
    await reessayerRelit(serveur, MOYENS, ESPECES);
    await screen.findByRole("button", { name: "Espèces" });
  });

  it("lus, ils se proposent, et l'écran demande d'en choisir un", async () => {
    ouvrir(ESPECES);
    await screen.findByRole("button", { name: "Espèces" });
    expect(document.body.textContent).toContain(CHOISISSEZ);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sans règle en vigueur pour le pays, l'écran le dit", async () => {
    ouvrir(ESPECES, null);
    const alerte = await screen.findByRole("alert");
    expect(alerte.textContent).toContain(fr["refus.pays.sans_regles"]);
  });
});
