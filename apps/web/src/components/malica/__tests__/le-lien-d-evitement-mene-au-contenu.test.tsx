// @vitest-environment jsdom
/**
 * Un lien d'évitement mène au contenu (recette H, H-10).
 *
 * Il fallait 12 à 16 tabulations pour atteindre le contenu (PME : « Passer à l'abonnement » au
 * 15e arrêt). Le premier arrêt de chaque page est maintenant « Aller au contenu » : il donne le
 * focus au `<main>` de l'espace, quel qu'il soit (PME, cabinet, Tour).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (k: string) => k }) }));

import { LienDEvitement } from "../lien-d-evitement";

afterEach(cleanup);

describe("le lien d'évitement mène au contenu (H-10)", () => {
  it("donne le focus au contenu principal de la page", () => {
    render(
      <>
        <LienDEvitement />
        <nav>
          <a href="/a">a</a>
        </nav>
        <main>contenu</main>
      </>,
    );
    fireEvent.click(screen.getByRole("link", { name: "common.allerAuContenu" }));
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("est posé à la racine, avant toutes les routes : le premier arrêt de chaque page", () => {
    const racine = readFileSync(join(__dirname, "../../../routes/__root.tsx"), "utf8");
    expect(racine.indexOf("<LienDEvitement />")).toBeGreaterThan(-1);
    expect(racine.indexOf("<LienDEvitement />")).toBeLessThan(racine.indexOf("<Outlet />"));
  });
});
