// @vitest-environment jsdom
/**
 * La fiche d'un reçu ou d'un justificatif dont la page ne se dessine pas, ou ne se lit pas : la
 * feuille le dit et invite à ouvrir le document, au lieu de rester grise et muette.
 */
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  monterDansLaSociete,
  ranger,
  REFERENTIEL,
  simulerLeServeur,
} from "@/__tests__/ecran-de-la-societe";
import { fr } from "@malica/socle/messages-fr";
import { office } from "@/verticals/malica-office/composition";

import { PieceQuiAccompagneFiche } from "../piece-qui-accompagne";

const SANS_APERCU = fr["pme.accompagne.sansApercu"];

afterEach(() => {
  vi.restoreAllMocks();
  ranger();
});

const monter = (genre: "recu" | "justificatif", apercu: () => Promise<Blob | null>) => {
  simulerLeServeur(REFERENTIEL);
  vi.spyOn(office().capture, "apercu").mockImplementation(apercu);
  const onAgrandir = vi.fn();
  monterDansLaSociete(
    <PieceQuiAccompagneFiche
      pieceId="p1"
      typeDeDocument={null}
      donnees={{
        genre,
        vis: "entite",
        creeLe: "2026-12-01T10:00:00Z",
        mere: null,
        reglements: [],
        vaut: true,
        annulation: null,
        candidats: [],
      }}
      onAgrandir={onAgrandir}
    />,
  );
  return onAgrandir;
};

describe.each(["recu", "justificatif"] as const)("l'aperçu d'un %s", (genre) => {
  it.each([
    ["qui n'a pas d'image", async () => null],
    ["qui ne se lit pas", () => Promise.reject(new Error("panne"))],
  ])("%s : la feuille le dit, et le document s'ouvre au toucher", async (_cas, apercu) => {
    const onAgrandir = monter(genre, apercu);
    fireEvent.click(await screen.findByText(SANS_APERCU));
    expect(onAgrandir).toHaveBeenCalledOnce();
  });

  it("dont la page se montre ne dit rien", async () => {
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined }),
    );
    monter(genre, async () => new Blob(["x"], { type: "image/jpeg" }));
    await vi.waitFor(() => expect(document.querySelector(".apercu img")).not.toBeNull());
    expect(screen.queryByText(SANS_APERCU)).toBeNull();
  });
});
