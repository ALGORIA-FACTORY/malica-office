// @vitest-environment jsdom
/**
 * Renommer un rayon de l'espace privé (UX-15, recette du 27 novembre 2026 :
 * « aucun moyen de renommer un rayon »). Le geste se propose sur le rayon
 * ouvert, se fait sur place, et ne part qu'avec un mot nouveau.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));

import { RenommerUnRayon } from "../renommer-un-rayon";

afterEach(cleanup);

function monter(over: Partial<React.ComponentProps<typeof RenommerUnRayon>> = {}) {
  const onRenommer = vi.fn();
  render(
    <RenommerUnRayon
      libelle="Voyage"
      occupe={false}
      erreur={null}
      onRenommer={onRenommer}
      {...over}
    />,
  );
  return onRenommer;
}

describe("renommer un rayon", () => {
  it("se propose d'abord, sans champ ouvert", () => {
    monter();
    expect(screen.getByRole("button", { name: "pme.prive.rayon.renommer" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("s'ouvre sur le nom actuel, et ne part qu'avec un mot nouveau", () => {
    const onRenommer = monter();
    fireEvent.click(screen.getByRole("button", { name: "pme.prive.rayon.renommer" }));
    const champ = screen.getByRole("textbox", { name: "pme.prive.rayon.renommer.nom" });
    expect((champ as HTMLInputElement).value).toBe("Voyage");
    const valider = screen.getByRole("button", { name: "pme.prive.rayon.renommer.valider" });
    expect(valider).toHaveProperty("disabled", true); // le même mot : rien à faire

    fireEvent.change(champ, { target: { value: "   " } });
    expect(valider).toHaveProperty("disabled", true); // un mot de blancs n'est pas un mot

    fireEvent.change(champ, { target: { value: "  Vacances " } });
    expect(valider).toHaveProperty("disabled", false);
    fireEvent.click(valider);
    expect(onRenommer).toHaveBeenCalledExactlyOnceWith("Vacances");
  });

  it("limite le mot à 40 caractères, comme la base", () => {
    monter();
    fireEvent.click(screen.getByRole("button", { name: "pme.prive.rayon.renommer" }));
    expect(
      (screen.getByRole("textbox", { name: "pme.prive.rayon.renommer.nom" }) as HTMLInputElement)
        .maxLength,
    ).toBe(40);
  });

  it("s'annule sans rien envoyer", () => {
    const onRenommer = monter();
    fireEvent.click(screen.getByRole("button", { name: "pme.prive.rayon.renommer" }));
    fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onRenommer).not.toHaveBeenCalled();
  });

  it("s'éteint pendant l'envoi, y compris champ ouvert", () => {
    const { rerender } = render(
      <RenommerUnRayon libelle="Voyage" occupe={false} erreur={null} onRenommer={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "pme.prive.rayon.renommer" }));
    fireEvent.change(screen.getByRole("textbox", { name: "pme.prive.rayon.renommer.nom" }), {
      target: { value: "Vacances" },
    });
    rerender(<RenommerUnRayon libelle="Voyage" occupe erreur={null} onRenommer={vi.fn()} />);
    expect(screen.getByRole("button", { name: "pme.prive.rayon.renommer.valider" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("dit le refus quand il y en a un", () => {
    monter({ erreur: "refus.exemple" });
    expect(screen.getByRole("alert").textContent).toBe("refus.exemple");
  });
});
