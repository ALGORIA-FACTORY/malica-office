// @vitest-environment jsdom
/**
 * Où entre le focus quand une feuille s'ouvre.
 *
 * Une question qui s'ouvre seule (à la réouverture de l'application) ne pose pas l'anneau du focus
 * sur sa première réponse : elle passerait pour déjà choisie. Au clavier, `Tab` mène quand même à
 * la première réponse, et boucle dans la feuille des deux côtés.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePiegeDeFocus } from "@/hooks/use-superposition";

function Feuille({ entree }: { entree?: "premier" | "panneau" }) {
  const feuille = useRef<HTMLDivElement | null>(null);
  usePiegeDeFocus(true, feuille, entree);
  return (
    <div ref={feuille} role="dialog">
      <button type="button">Achats</button>
      <button type="button">Ventes</button>
    </div>
  );
}

beforeEach(() => {
  // jsdom ne met rien en page : sans cela, tout élément passe pour masqué.
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const bouton = (name: string) => screen.getByRole("button", { name });

describe("l'entrée du focus dans une feuille", () => {
  it("va au premier élément, sauf demande contraire", () => {
    render(<Feuille />);
    expect(document.activeElement).toBe(bouton("Achats"));
  });

  it("va sur la feuille quand aucune réponse ne doit paraître choisie", () => {
    render(<Feuille entree="panneau" />);
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });

  it("de la feuille, reculer mène à la dernière réponse, sans sortir", () => {
    render(<Feuille entree="panneau" />);
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(bouton("Ventes"));
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(bouton("Achats"));
  });
});
