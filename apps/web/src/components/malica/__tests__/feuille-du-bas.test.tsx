// @vitest-environment jsdom
/**
 * La feuille du bas s'ouvre DANS la surface de l'écran qui l'appelle, société ou comptabilité.
 *
 * Recette du 28 décembre 2026 : au cabinet, la feuille du crayon s'ouvrait à la racine du document,
 * hors de toute surface. Le bouton qui enregistre y perdait son geste (`[data-surface] …`) : sa
 * coche remplissait la feuille, et sans la fin de l'animation la feuille ne se refermait jamais,
 * alors que la correction était inscrite.
 */
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@/hooks/use-superposition", () => ({ useSuperposition: () => undefined }));

import { SurfaceComptabilite } from "../surface-comptabilite";
import { SurfacePme } from "../surface-pme";
import { FeuilleDeLaLecture } from "../feuille-de-la-lecture";

const feuille = (faitLe: number, onTermine = vi.fn()) => (
  <FeuilleDeLaLecture
    titre="Corriger"
    cases={[{ cle: "un_jour", libelle: "Un jour", genre: "date", lu: null, initiale: "" }]}
    devise=""
    decimales={0}
    enCours={false}
    faitLe={faitLe}
    erreur={null}
    onEnregistrer={vi.fn()}
    onFermer={vi.fn()}
    onTermine={onTermine}
  />
);

describe("la feuille du bas", () => {
  afterEach(cleanup);

  it.each([
    ["pme", (enfant: ReactNode) => <SurfacePme>{enfant}</SurfacePme>],
    ["comptabilite", (enfant: ReactNode) => <SurfaceComptabilite>{enfant}</SurfaceComptabilite>],
  ])("s'ouvre dans la surface « %s », et se referme quand la coche a fini", (surface, dans) => {
    // La surface est à l'écran avant que le crayon n'ouvre la feuille.
    const { rerender } = render(dans(null));
    const onTermine = vi.fn();
    rerender(dans(feuille(1, onTermine)));
    const dialogue = screen.getByRole("dialog");
    expect(dialogue.closest("[data-surface]")?.getAttribute("data-surface")).toBe(surface);

    // jsdom ne joue pas les animations : la fin de la coche se signale à la main, sous ses deux noms.
    for (const nom of ["animationend", "webkitAnimationEnd"]) {
      const fin = new Event(nom, { bubbles: true });
      Object.defineProperty(fin, "animationName", { value: "bouton-enregistrer-tient" });
      dialogue.querySelector(".coche")!.dispatchEvent(fin);
    }
    expect(onTermine).toHaveBeenCalled();
  });
});
