// @vitest-environment jsdom
/**
 * Le panneau Malica prend le focus quand on l'ouvre (recette H, H-12).
 *
 * Entrée sur « Malica » : le panneau s'ouvrait, le focus restait sur la page, et rien ne disait
 * au clavier qu'il était ouvert. Ouvert par un geste, il reçoit le focus (sa région est nommée) ;
 * ouvert d'office au chargement de la page, il ne le vole pas.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));

import { MalicaPanel } from "../office-ui";

afterEach(cleanup);

describe("le panneau Malica prend le focus quand on l'ouvre (H-12)", () => {
  it("ouvert par un geste : sa région nommée reçoit le focus", () => {
    render(
      <MalicaPanel title="Malica" focusALOuverture>
        <p>contenu</p>
      </MalicaPanel>,
    );
    const region = screen.getByRole("complementary", { name: "Malica" });
    expect(document.activeElement).toBe(region);
  });

  it("ouvert d'office : il ne vole pas le focus", () => {
    render(
      <MalicaPanel title="Malica">
        <p>contenu</p>
      </MalicaPanel>,
    );
    expect(document.activeElement).toBe(document.body);
  });
});
