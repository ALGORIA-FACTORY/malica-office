// @vitest-environment jsdom
/**
 * LEC-15, côté cabinet : le motif que le client a donné se lit sur la demande,
 * à côté de ce qu'on lui demande de trancher. Rien quand il n'y en a pas (un
 * rappel peut n'en porter aucun), et le texte du client reste un texte : il se
 * lit dans son propre sens (`dir="auto"`), jamais comme du balisage.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));

import { MotifDeLaDemande } from "../motif-de-la-demande";

afterEach(cleanup);

describe("MotifDeLaDemande", () => {
  it("ne rend rien sans motif", () => {
    for (const motif of [null, undefined, ""]) {
      const { container } = render(<MotifDeLaDemande motif={motif} />);
      expect(container.innerHTML).toBe("");
      cleanup();
    }
  });

  it("dit d'où vient le motif et le rend en texte, dans son sens", () => {
    render(<MotifDeLaDemande motif={"<b>Doublon</b> de la facture 12"} />);
    expect(screen.getByText("cab.demande.motifDuClient")).toBeTruthy();
    const texte = screen.getByText("<b>Doublon</b> de la facture 12");
    expect(texte.getAttribute("dir")).toBe("auto");
    expect(texte.querySelector("b")).toBeNull();
  });
});
