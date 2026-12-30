// @vitest-environment jsdom
/**
 * Décliner une invitation : la question et sa conséquence d'abord, puis le geste. Rien ne part au
 * premier clic, et « Annuler » rend l'invitation telle qu'elle était.
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { monterDansLaSociete, ranger, simulerLeServeur } from "@/__tests__/ecran-de-la-societe";
import { fr } from "@malica/socle/messages-fr";

import { InvitationsPourMoi } from "../InvitationsPourMoi";

const REPONDRE = "collab.repondreAInvitation";
const invitation = (kind: "pme" | "cabinet", role: string) => ({
  id: "i1",
  kind,
  role,
  cabinet: "Atlas Verger",
  expiresAt: "2027-01-31T00:00:00Z",
});
const bouton = (nom: string) => screen.findByRole("button", { name: nom });

afterEach(ranger);

describe.each([
  ["le mandat d'une société", invitation("pme", "expert")],
  ["une place dans une comptabilité", invitation("cabinet", "collaborateur")],
] as const)("décliner %s", (_quoi, recue) => {
  const monter = () => {
    const serveur = simulerLeServeur({
      "collab.invitationsPourMoi": [recue],
      "identite.listMyOrganizations": [
        { id: "c1", kind: "cabinet", role: "expert", name: "Orvane" },
      ],
      [REPONDRE]: { rejoint: false, tenantId: null },
    });
    monterDansLaSociete(<InvitationsPourMoi />);
    return serveur;
  };

  it("demande d'abord, et ne part qu'au second clic", async () => {
    const serveur = monter();
    fireEvent.click(await bouton(fr["portal.invitations.decliner"]));
    expect(document.body.textContent).toContain("Décliner l’invitation d’Atlas Verger ?");
    expect(serveur.combien(REPONDRE)).toBe(0);
    fireEvent.click(await bouton(fr["portal.invitations.decliner"]));
    await waitFor(() => expect(serveur.combien(REPONDRE)).toBe(1));
    expect(serveur.appels.find((a) => a.methode === REPONDRE)?.args).toEqual(["i1", false]);
  });

  it("« Annuler » ne refuse rien et rend les deux gestes", async () => {
    const serveur = monter();
    fireEvent.click(await bouton(fr["portal.invitations.decliner"]));
    fireEvent.click(await bouton(fr["common.cancel"]));
    await bouton(fr["portal.invitations.rejoindre"]);
    expect(serveur.combien(REPONDRE)).toBe(0);
  });
});
