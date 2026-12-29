// @vitest-environment jsdom
/**
 * « Ma comptabilité » : « Reprendre la photo » remplace la pièce demandée, au lieu d'en ajouter une ;
 * et « Aucune demande en attente » ne se dit qu'après avoir lu les demandes.
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  laPanneSeDit,
  monterLEcran,
  panne,
  ranger,
  reessayerRelit,
  REFERENTIEL,
  simulerLeServeur,
} from "./ecran-de-la-societe";
import { fr } from "@malica/socle/messages-fr";

import { Route } from "@/routes/_authenticated/pme.regler";

const SAIN = {
  ...REFERENTIEL,
  "identite.monCabinet": { id: "cabinet", name: "Cabinet Orvane", tientLesLivres: true },
  "collab.notifications": [],
  "capture.listAvecLecture": [],
  "supervision.motifs": [{ id: "flou", label: "Photo illisible", geste: "reprendre_photo" }],
};

/** Une pièce que le cabinet a retournée en demandant une nouvelle photo. */
const RETOURNEE = {
  ...SAIN,
  "capture.listAvecLecture": [
    {
      id: "floue",
      status: "retournee",
      vis: "partage",
      createdAt: "2026-11-12T09:00:00Z",
      auteurId: null,
      emetteur: "TAZRANE",
      kind: "facture_achat",
      typeDeDocument: "facture_achat",
      total: "119.000",
      devise: "TND",
    },
  ],
  "collab.notifications": [
    {
      id: "n1",
      tenantId: "alpha",
      kind: "piece.retournee",
      createdAt: "2026-11-13T09:00:00Z",
      payload: { piece_id: "floue", motif_id: "flou", note: null },
    },
  ],
};

afterEach(ranger);

describe("une nouvelle photo demandée par la comptabilité", () => {
  it("« Reprendre la photo » remplace la pièce demandée", async () => {
    simulerLeServeur(RETOURNEE);
    const reprendreLaPhoto = vi.fn();
    const ouvrirScanner = vi.fn();
    monterLEcran(Route, { societe: { reprendreLaPhoto, ouvrirScanner } });
    fireEvent.click(await screen.findByRole("button", { name: fr["pme.regler.reprendre"] }));
    // Le scanner sans lien ajouterait une pièce de plus, et la demande resterait ouverte.
    expect(ouvrirScanner).not.toHaveBeenCalled();
    expect(reprendreLaPhoto).toHaveBeenCalledWith(
      expect.objectContaining({ id: "floue", vis: "partage" }),
    );
  });
});

describe("les demandes qui ne se lisent pas", () => {
  it.each([
    ["les demandes", "collab.notifications"],
    ["les pièces", "capture.listAvecLecture"],
    ["la comptabilité", "identite.monCabinet"],
  ] as const)(
    "%s en échec : la panne se dit, sans « rien en attente », et se relit",
    async (_n, m) => {
      const serveur = simulerLeServeur({ ...SAIN, [m]: panne() });
      monterLEcran(Route);
      await screen.findByRole("alert");
      expect(document.body.textContent).not.toContain(fr["pme.regler.rien.titre"]);
      expect(document.body.textContent).not.toContain(fr["relation.sansMandat"]);
      await laPanneSeDit();
      await reessayerRelit(serveur, m, SAIN[m]);
      await screen.findByText(fr["pme.regler.rien.titre"]);
    },
  );

  it("les motifs en échec : la panne se dit, au lieu de demander une photo à tout hasard", async () => {
    const serveur = simulerLeServeur({ ...RETOURNEE, "supervision.motifs": panne() });
    monterLEcran(Route);
    await screen.findByText("TAZRANE");
    await laPanneSeDit();
    await reessayerRelit(serveur, "supervision.motifs", SAIN["supervision.motifs"]);
    await waitFor(() => expect(document.body.textContent).toContain("Photo illisible"));
  });

  it("lues et vides : rien n'est en attente, sans alerte", async () => {
    simulerLeServeur(SAIN);
    monterLEcran(Route);
    await waitFor(() => expect(document.body.textContent).toContain(fr["pme.regler.rien.titre"]));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
