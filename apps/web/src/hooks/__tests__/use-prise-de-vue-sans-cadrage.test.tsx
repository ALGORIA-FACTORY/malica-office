// @vitest-environment jsdom
/**
 * Re-test H-27 (4 décembre 2026), cas A : nouvelle session, hors ligne, « Photographier ».
 *
 * Le cadrage du navigateur (`CameraScanner`) est chargé à la demande ; son morceau ne se
 * télécharge pas sans réseau. Le chargement différé n'avait pas de repli : l'erreur montait
 * jusqu'à la limite d'erreur de la route, et tout l'écran devenait « Cet écran n'a pas pu
 * s'afficher. ».
 *
 * Ce qui est éprouvé : l'écran reste debout, dit pourquoi en une phrase, et propose
 * l'appareil photo natif — le chemin d'« Importer des images », qui encode la photo sans
 * cadrage (H-25) et la range dans la file. « Annuler » reste possible.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

import { usePriseDeVue, type SuiteDeLaPrise } from "../use-prise-de-vue";

vi.mock("@/capabilities/files", () => ({ files: { scannerDeLAppareil: () => null } }));

// Le morceau du cadrage ne se charge pas : c'est la coupure d'une session froide.
vi.mock("@/components/malica/CameraScanner", () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => (fr as Record<string, string>)[cle] ?? cle }),
}));

class LimiteDErreur extends Component<{ children: ReactNode }, { tombe: boolean }> {
  override state = { tombe: false };
  static getDerivedStateFromError() {
    return { tombe: true };
  }
  override render() {
    return this.state.tombe ? <p>Cet écran n'a pas pu s'afficher.</p> : this.props.children;
  }
}

function Banc(suite: SuiteDeLaPrise) {
  const p = usePriseDeVue(suite);
  return (
    <>
      <button type="button" onClick={p.photographier}>
        photographier
      </button>
      {p.ecran}
    </>
  );
}

function monter() {
  const suite = { surPages: vi.fn(), surRepli: vi.fn(), surAbandon: vi.fn() };
  render(
    <LimiteDErreur>
      <Banc {...suite} />
    </LimiteDErreur>,
  );
  return suite;
}

afterEach(cleanup);

describe("« Photographier » sans le module de cadrage (H-27 A)", () => {
  it("l'écran ne tombe pas, il dit pourquoi et propose l'appareil photo", async () => {
    const suite = monter();

    fireEvent.click(screen.getByText("photographier"));

    expect(await screen.findByText(fr["scan.cam.cadrage"])).toBeTruthy();
    expect(screen.queryByText("Cet écran n'a pas pu s'afficher.")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: fr["scan.fallback"] }));
    expect(suite.surRepli).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(fr["scan.cam.cadrage"])).toBeNull();
  });

  it("« Annuler » ferme le panneau et annonce l'abandon", async () => {
    const suite = monter();

    fireEvent.click(screen.getByText("photographier"));
    fireEvent.click(await screen.findByRole("button", { name: fr["common.cancel"] }));

    expect(suite.surAbandon).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(fr["scan.cam.cadrage"])).toBeNull();
  });
});
