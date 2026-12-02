// @vitest-environment jsdom
/**
 * LEC-15 : demander la suppression d'une pièce que le cabinet a reçue se fait
 * en deux temps. Un clic ne part pas : il ouvre la question, et seule la
 * confirmation envoie.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));

import { DemandeDeSuppression } from "../DemandeDeSuppression";

afterEach(cleanup);

describe.each(["mobile", "dossier"] as const)("DemandeDeSuppression (%s)", (variante) => {
  it("un premier clic ne demande rien : il pose la question", () => {
    const onConfirmer = vi.fn();
    render(
      <DemandeDeSuppression
        qui="le cabinet"
        enCours={false}
        onConfirmer={onConfirmer}
        variante={variante}
      />,
    );
    fireEvent.click(screen.getByText("pme.piece.demanderSuppression"));
    expect(onConfirmer).not.toHaveBeenCalled();
    expect(screen.getByText("pme.piece.demanderSuppression.sur")).toBeTruthy();
  });

  it("seule la confirmation envoie, une fois", () => {
    const onConfirmer = vi.fn();
    render(
      <DemandeDeSuppression
        qui="le cabinet"
        enCours={false}
        onConfirmer={onConfirmer}
        variante={variante}
      />,
    );
    fireEvent.click(screen.getByText("pme.piece.demanderSuppression"));
    fireEvent.click(screen.getByText("pme.piece.demanderSuppression.oui"));
    expect(onConfirmer).toHaveBeenCalledTimes(1);
  });

  it("annuler referme sans rien envoyer", () => {
    const onConfirmer = vi.fn();
    render(
      <DemandeDeSuppression
        qui="le cabinet"
        enCours={false}
        onConfirmer={onConfirmer}
        variante={variante}
      />,
    );
    fireEvent.click(screen.getByText("pme.piece.demanderSuppression"));
    fireEvent.click(screen.getByText("common.cancel"));
    expect(onConfirmer).not.toHaveBeenCalled();
    expect(screen.getByText("pme.piece.demanderSuppression")).toBeTruthy();
    expect(screen.queryByText("pme.piece.demanderSuppression.sur")).toBeNull();
  });
});
