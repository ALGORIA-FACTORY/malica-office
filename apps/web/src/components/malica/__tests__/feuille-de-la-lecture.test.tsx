// @vitest-environment jsdom
/**
 * La feuille du crayon d'une pièce typée (24 décembre 2026, maquette validée) : une ligne de relevé
 * se corrige d'un coup — libellé, montant, sens — et ne rien changer, c'est « C'est juste ».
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
vi.mock("@/hooks/use-superposition", () => ({ useSuperposition: () => undefined }));

import { FeuilleDeLaLecture } from "../feuille-de-la-lecture";

function monter(sens: "debit" | "credit" | null = "debit") {
  const gestes = { onEnregistrer: vi.fn(), onFermer: vi.fn(), onTermine: vi.fn() };
  render(
    <FeuilleDeLaLecture
      titre="Corriger"
      cases={[
        {
          cle: "ligne_libelle",
          libelle: "Libellé",
          genre: "texte",
          lu: "FRAIS",
          initiale: "FRAIS",
        },
        { cle: "montant", libelle: "Montant", genre: "montant", lu: "12.500", initiale: "12.500" },
      ]}
      sens={{ lu: sens }}
      devise="TND"
      decimales={3}
      enCours={false}
      faitLe={0}
      erreur={null}
      {...gestes}
    />,
  );
  return gestes;
}

describe("la feuille du crayon d'une pièce typée", () => {
  afterEach(cleanup);

  it("ne rien changer confirme la lecture telle quelle", () => {
    const g = monter();
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.cestJuste" }));
    expect(g.onEnregistrer).toHaveBeenCalledWith(
      { ligne_libelle: "FRAIS", montant: "12.500" },
      "debit",
    );
  });

  it("un montant et un sens corrigés partent ensemble, sous la forme de la porte", () => {
    const g = monter();
    fireEvent.change(screen.getByLabelText("Montant (TND)"), { target: { value: "1 250,5" } });
    fireEvent.click(screen.getByRole("radio", { name: "pme.crayon.sens.credit" }));
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.enregistrer" }));
    expect(g.onEnregistrer).toHaveBeenCalledWith(
      { ligne_libelle: "FRAIS", montant: "1250.5" },
      "credit",
    );
  });

  it("un montant plus précis que la devise ne part pas", () => {
    const g = monter();
    fireEvent.change(screen.getByLabelText("Montant (TND)"), { target: { value: "1,2345" } });
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.enregistrer" }));
    expect(g.onEnregistrer).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("une ligne sans sens lu attend qu'on le choisisse", () => {
    const g = monter(null);
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.cestJuste" }));
    expect(g.onEnregistrer).not.toHaveBeenCalled();
  });
});
