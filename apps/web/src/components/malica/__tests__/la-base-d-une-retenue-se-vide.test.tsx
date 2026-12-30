// @vitest-environment jsdom
/**
 * La base d'une retenue se propose une fois, puis la saisie appartient à la personne : effacer le
 * montant laisse le champ vide, et rien ne part au calcul tant qu'il l'est.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));

import { RetenueDuReglement, type ReglementPropose } from "../retenue-du-reglement";
import { SAISIE_DE_RETENUE_VIDE, type SaisieDeRetenue } from "@/lib/saisie-de-retenue";

const REGLEMENT = {
  ok: true,
  inscrite: null,
  ecriture: { journal: "BQ", dateEcriture: "2026-10-20", devise: "TND", libelle: "", lignes: [] },
  tauxDisponibles: [{ code: "RAS", taux: "0.015", libelle: "RAS 1,5 %", famille: "ir" }],
  tauxDeTva: [],
  ttc: "1234.500",
  paye: "1215.988",
  retenue: { cas: "a_confirmer" },
  retenueLue: null,
} as unknown as ReglementPropose;

const onQualifier = vi.fn();
function Formulaire() {
  const [saisie, setSaisie] = useState<SaisieDeRetenue>({
    ...SAISIE_DE_RETENUE_VIDE,
    codes: ["RAS"],
    justification: "Certificat 12",
  });
  return (
    <RetenueDuReglement
      r={REGLEMENT}
      base="1234.500"
      lue={null}
      saisie={saisie}
      onSaisie={setSaisie}
      qualification={undefined}
      onQualifier={onQualifier}
    />
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe.each(["cab.retenue.grossSettled", "cab.retenue.irBase"])("le montant « %s »", (nom) => {
  const champ = () => screen.getByLabelText<HTMLInputElement>(nom);

  it("se propose à l'ouverture, et se remplace", () => {
    render(<Formulaire />);
    expect(champ().value).toBe("1234,500");
    fireEvent.change(champ(), { target: { value: "900" } });
    expect(champ().value).toBe("900");
  });

  it("effacé, il reste vide", () => {
    render(<Formulaire />);
    fireEvent.change(champ(), { target: { value: "900" } });
    fireEvent.change(champ(), { target: { value: "" } });
    expect(champ().value).toBe("");
    const calculer = screen.getByRole<HTMLButtonElement>("button", { name: "cab.retenue.preview" });
    expect(calculer.disabled).toBe(true);
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});

it("la base de l'impôt suit la part réglée tant que personne ne l'a touchée", () => {
  render(<Formulaire />);
  fireEvent.change(screen.getByLabelText("cab.retenue.grossSettled"), { target: { value: "900" } });
  expect(screen.getByLabelText<HTMLInputElement>("cab.retenue.irBase").value).toBe("900");
  fireEvent.click(screen.getByRole("button", { name: "cab.retenue.preview" }));
  expect(onQualifier).toHaveBeenCalledWith(
    expect.objectContaining({ baseReglee: "900", assietteIR: null }),
  );
});
