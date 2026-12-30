// @vitest-environment jsdom
/** L'écran d'une pièce dit qu'il se charge : la page ne reste jamais vide. */
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { EcranSelonLaFamille } from "@/components/malica/piece-par-famille";

import { monter, serveur } from "./ecran-et-serveur-simules";

const VUE = "capture.vueDeLaLecture";
const COMMUN = "L'écran commun";
const ouvrir = () => monter(<EcranSelonLaFamille pieceId="p1" commun={<p>{COMMUN}</p>} />);

beforeEach(() => serveur.remettreAZero());
afterEach(cleanup);

describe("l'écran d'une pièce", () => {
  it("dit qu'il se charge tant que la lecture n'est pas arrivée", async () => {
    ouvrir();
    await waitFor(() => expect(serveur.demandes(VUE)).toHaveLength(1));
    expect(screen.getByRole("status").textContent).toBe(fr["common.loading"]);
    expect(screen.queryByText(COMMUN)).toBeNull();
  });

  it("laisse la place à l'écran commun quand la lecture ne se lit pas", async () => {
    serveur.tombe(VUE);
    ouvrir();
    await screen.findByText(COMMUN);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
