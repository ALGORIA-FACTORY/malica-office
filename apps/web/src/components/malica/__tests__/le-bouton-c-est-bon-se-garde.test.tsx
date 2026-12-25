// @vitest-environment jsdom
/**
 * « C'est bon » ne part pas sur une valeur que personne n'a regardée (audit du 1er décembre
 * 2026 : OCR-34). Le bouton n'avait aucune condition ; il ne s'offre plus sur un total absent,
 * et ne s'offre sur un total que rien ne prouve qu'après un geste explicite.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
  }),
}));

import { GardeDuBon } from "@/components/malica/garde-du-bon";

const poser = (props: Partial<Parameters<typeof GardeDuBon>[0]> = {}) => {
  const onBon = vi.fn();
  const onPasser = vi.fn();
  const r = render(
    <GardeDuBon alerte={null} derniere={false} onBon={onBon} onPasser={onPasser} {...props} />,
  );
  return { onBon, onPasser, ...r };
};

describe("le bouton « C'est bon »", () => {
  afterEach(() => cleanup());

  it("sans alerte, il est offert et rien ne se demande", () => {
    const { onBon } = poser();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    const b = screen.getByRole("button", { name: "pme.capture.verif.suivante" });
    expect((b as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(b);
    expect(onBon).toHaveBeenCalledOnce();
  });

  it("sans date : l'indiquer est le geste principal, continuer sans elle reste offert", () => {
    const onIndiquer = vi.fn();
    const { onBon } = poser({
      manque: { libelle: "Indiquer la date", onIndiquer, sansLui: "Continuer sans date" },
    });
    expect(screen.queryByRole("button", { name: "pme.capture.verif.suivante" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Indiquer la date" }));
    expect(onIndiquer).toHaveBeenCalledOnce();
    expect(onBon).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Continuer sans date" }));
    expect(onBon).toHaveBeenCalledOnce();
  });

  it("un total absent : le geste qui le donne remplace « C'est bon », sans passe-droit", () => {
    poser({
      alerte: { code: "total_absent", niveau: "bloque" },
      manque: { libelle: "Indiquer le total", onIndiquer: vi.fn() },
    });
    expect(screen.getByRole("button", { name: "Indiquer le total" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "pme.capture.verif.suivante" })).toBeNull();
    expect(screen.getByRole("button", { name: "pme.verif.passer" })).toBeTruthy();
  });

  it("dit « C'est bon » sur la dernière pièce", () => {
    poser({ derniere: true });
    expect(screen.getByRole("button", { name: "pme.capture.verif.bon" })).toBeTruthy();
  });

  it("un total absent : l'alerte se dit, le bouton est fermé, la pièce se passe sans partir", () => {
    const { onBon, onPasser } = poser({ alerte: { code: "total_absent", niveau: "bloque" } });
    expect(screen.getByRole("alert").textContent).toContain("pme.verif.alerte.total_absent");
    const b = screen.getByRole("button", { name: "pme.capture.verif.suivante" });
    expect((b as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(b);
    expect(onBon).not.toHaveBeenCalled();
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "pme.verif.passer" }));
    expect(onPasser).toHaveBeenCalledOnce();
  });

  it("un total en écart : fermé jusqu'à la confirmation, ouvert après", () => {
    const { onBon } = poser({ alerte: { code: "total_en_ecart", niveau: "confirmer" } });
    expect(screen.getByRole("alert").textContent).toContain("pme.verif.alerte.total_en_ecart");
    const b = screen.getByRole("button", { name: "pme.capture.verif.suivante" });
    expect((b as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "pme.verif.confirme" }));
    expect((b as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(b);
    expect(onBon).toHaveBeenCalledOnce();
  });

  it("une pièce au nom d'une autre société : l'alerte se dit, fermé jusqu'à la confirmation (OCR-38)", () => {
    const { onBon } = poser({ alerte: { code: "autre_societe", niveau: "confirmer" } });
    expect(screen.getByRole("alert").textContent).toContain("pme.verif.alerte.autre_societe");
    const b = screen.getByRole("button", { name: "pme.capture.verif.suivante" });
    expect((b as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "pme.verif.confirme" }));
    fireEvent.click(b);
    expect(onBon).toHaveBeenCalledOnce();
  });

  it("la confirmation d'une pièce ne vaut pas pour la suivante", () => {
    const { rerender } = poser({ pieceId: "a", alerte: { code: "avoir", niveau: "confirmer" } });
    fireEvent.click(screen.getByRole("checkbox"));
    rerender(
      <GardeDuBon
        pieceId="b"
        alerte={{ code: "avoir", niveau: "confirmer" }}
        derniere={false}
        onBon={vi.fn()}
        onPasser={vi.fn()}
      />,
    );
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect(
      (screen.getByRole("button", { name: "pme.capture.verif.suivante" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("tant que le jugement charge, « C'est bon » attend, et l'écran le dit", () => {
    poser({ jugement: "en_cours" });
    expect(
      (screen.getByRole("button", { name: "pme.capture.verif.suivante" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("pme.verif.jugementEnCours");
  });

  it("si le jugement échoue, « C'est bon » attend ; on peut réessayer ou passer la pièce", () => {
    const onReessayer = vi.fn();
    const { onPasser } = poser({ jugement: "echec", onReessayer });
    expect(
      (screen.getByRole("button", { name: "pme.capture.verif.suivante" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByRole("alert").textContent).toContain("pme.verif.jugementEchec");
    fireEvent.click(screen.getByRole("button", { name: "common.reessayer" }));
    expect(onReessayer).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "pme.verif.passer" }));
    expect(onPasser).toHaveBeenCalledOnce();
  });
});
