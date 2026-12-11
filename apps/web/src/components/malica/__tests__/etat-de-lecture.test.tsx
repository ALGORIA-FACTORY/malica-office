// @vitest-environment jsdom
/**
 * L'état de lecture d'une pièce, dans une liste — dire le motif une seule fois.
 *
 * Garantit que le motif déjà dit par la section (pièce personnelle) n'est pas répété sur
 * chaque ligne, mais qu'un autre motif de refus (plafond atteint) garde sa phrase, même sur
 * une pièce rendue privée : la personne doit savoir pourquoi une pièce n'a pas été lue.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));

import { EtatDeLecture, RefusDeLecture } from "../lecture-refusee";

describe("l'état de lecture d'une pièce, dans une liste", () => {
  afterEach(cleanup);

  it("tait le motif que la section dit déjà une fois", () => {
    render(<EtatDeLecture refus={null} vis="personnel" motifDitAilleurs="piece_personnelle" />);
    expect(screen.getByText("pme.refus.titre")).toBeTruthy();
    expect(screen.queryByText("pme.refus.piece_personnelle")).toBeNull();
  });

  it("garde la phrase d'un AUTRE motif, même sur une pièce rendue privée", () => {
    render(
      <EtatDeLecture
        refus={{ motif: "plafond_atteint", le: "2026-10-23T10:00:00Z" }}
        vis="personnel"
        motifDitAilleurs="piece_personnelle"
      />,
    );
    expect(screen.getByText("pme.refus.plafond_atteint")).toBeTruthy();
  });

  it("dit une pièce privée d'un ton neutre, pas du vermillon de l'erreur", () => {
    render(<EtatDeLecture refus={null} vis="personnel" />);
    expect(screen.getByText("pme.refus.titre").getAttribute("data-k")).toBe("prive");
  });

  it("garde le vermillon pour un vrai refus et le marigold pour le plafond", () => {
    const { container } = render(
      <>
        <RefusDeLecture motif="format_illisible" dateLisible={null} />
        <RefusDeLecture motif="plafond_atteint" dateLisible={null} />
        <RefusDeLecture motif="piece_personnelle" dateLisible={null} />
      </>,
    );
    const tons = [...container.querySelectorAll(".manque")].map((n) => n.getAttribute("data-k"));
    expect(tons).toEqual(["refus", "plafond", "prive"]);
  });
});
