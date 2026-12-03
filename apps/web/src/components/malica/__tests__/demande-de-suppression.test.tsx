// @vitest-environment jsdom
/**
 * LEC-15 : demander la suppression d'une pièce que le cabinet a reçue se fait
 * en deux temps, et dit pourquoi. Un clic ne part pas : il ouvre la question et
 * le champ du motif ; seule la confirmation, motif écrit, envoie — et le motif
 * part avec.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));
const limite = vi.hoisted(() => ({ valeur: undefined as number | undefined }));
vi.mock("@/hooks/use-limite-du-motif", () => ({ useLimiteDuMotif: () => limite.valeur }));

import { DemandeDeSuppression } from "../DemandeDeSuppression";

afterEach(() => {
  cleanup();
  limite.valeur = undefined;
});

const champ = () => screen.getByLabelText("pme.piece.demanderSuppression.motif");
const ouvrir = () => fireEvent.click(screen.getByText("pme.piece.demanderSuppression"));

describe.each(["mobile", "dossier"] as const)("DemandeDeSuppression (%s)", (variante) => {
  const monter = (onConfirmer = vi.fn(), enCours = false) => {
    render(
      <DemandeDeSuppression
        qui="le cabinet"
        enCours={enCours}
        onConfirmer={onConfirmer}
        variante={variante}
      />,
    );
    return onConfirmer;
  };

  it("un premier clic ne demande rien : il pose la question et le champ du motif", () => {
    const onConfirmer = monter();
    ouvrir();
    expect(onConfirmer).not.toHaveBeenCalled();
    expect(screen.getByText("pme.piece.demanderSuppression.sur")).toBeTruthy();
    expect((champ() as HTMLTextAreaElement).value).toBe("");
  });

  it("sans motif, la confirmation est fermée : rien ne part, même au clic", () => {
    const onConfirmer = monter();
    ouvrir();
    const oui = screen.getByText("pme.piece.demanderSuppression.oui") as HTMLButtonElement;
    expect(oui.disabled).toBe(true);
    fireEvent.click(oui);
    fireEvent.change(champ(), { target: { value: "  \n\t " } });
    expect(oui.disabled).toBe(true);
    fireEvent.click(oui);
    expect(onConfirmer).not.toHaveBeenCalled();
  });

  it("la confirmation envoie une fois, avec le motif nettoyé", () => {
    const onConfirmer = monter();
    ouvrir();
    fireEvent.change(champ(), { target: { value: "  Photo prise deux fois.  " } });
    fireEvent.click(screen.getByText("pme.piece.demanderSuppression.oui"));
    expect(onConfirmer).toHaveBeenCalledTimes(1);
    expect(onConfirmer).toHaveBeenCalledWith("Photo prise deux fois.");
  });

  it("le champ est borné par la limite lue en base, et libre tant qu'elle n'est pas lue", () => {
    monter();
    ouvrir();
    expect((champ() as HTMLTextAreaElement).maxLength).toBe(-1);
    cleanup();
    limite.valeur = 1000;
    monter();
    ouvrir();
    expect((champ() as HTMLTextAreaElement).maxLength).toBe(1000);
  });

  it("pendant l'envoi, la confirmation reste fermée", () => {
    const onConfirmer = monter(vi.fn(), true);
    // En cours, le geste n'est même pas offert : on ne l'ouvre pas.
    expect(
      (screen.getByText("common.loading").closest("button") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(onConfirmer).not.toHaveBeenCalled();
  });

  it("annuler referme sans rien envoyer, et oublie le motif", () => {
    const onConfirmer = monter();
    ouvrir();
    fireEvent.change(champ(), { target: { value: "Doublon." } });
    fireEvent.click(screen.getByText("common.cancel"));
    expect(onConfirmer).not.toHaveBeenCalled();
    expect(screen.getByText("pme.piece.demanderSuppression")).toBeTruthy();
    expect(screen.queryByText("pme.piece.demanderSuppression.sur")).toBeNull();
    ouvrir();
    expect((champ() as HTMLTextAreaElement).value).toBe("");
  });

  it("le champ du motif se lit dans le sens de ce qui est écrit", () => {
    monter();
    ouvrir();
    expect(champ().getAttribute("dir")).toBe("auto");
  });
});
