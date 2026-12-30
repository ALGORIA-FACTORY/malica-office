// @vitest-environment jsdom
/**
 * Un taux que la base ne sait pas vérifier se retape ; trop loin du dernier cours, il demande aussi
 * un motif. Rien n'est redemandé pour un cours ordinaire.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({}) }));

import { FormulaireDuCours } from "../cours-de-change";

const enregistrer = vi.fn();
const formulaire = (refus: unknown = null) => (
  <FormulaireDuCours
    devise="EUR"
    vers="TND"
    enCours={false}
    portees={["cabinet"]}
    refus={refus}
    onEnregistrer={enregistrer}
  />
);
const ecrire = (nom: string, value: string) =>
  fireEvent.change(screen.getByLabelText(nom), { target: { value } });
const bouton = () => screen.getByRole<HTMLButtonElement>("button");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("un cours saisi", () => {
  it("ordinaire, part en une frappe", () => {
    render(formulaire());
    ecrire("cab.cours.taux", "3,4000");
    expect(screen.queryByLabelText("cab.cours.retaper")).toBeNull();
    fireEvent.click(bouton());
    expect(enregistrer).toHaveBeenCalledWith({ taux: "3.4000", unite: 1, derogation: null });
  });

  it("sans repère, se retape avant de repartir", () => {
    const { rerender } = render(formulaire());
    ecrire("cab.cours.taux", "3,4000");
    rerender(formulaire(new Error("refus.cours.a_retaper")));
    expect(bouton().disabled).toBe(true);
    ecrire("cab.cours.retaper", "3,4000");
    fireEvent.click(bouton());
    expect(enregistrer).toHaveBeenCalledWith(expect.objectContaining({ tauxConfirme: "3.4000" }));
  });

  it("trop loin du dernier, demande aussi un motif", () => {
    const { rerender } = render(formulaire());
    ecrire("cab.cours.taux", "4,2000");
    rerender(formulaire(new Error("refus.cours.ecart_a_confirmer")));
    ecrire("cab.cours.retaper", "4,2000");
    expect(bouton().disabled).toBe(true);
    ecrire("cab.cours.motif.exige", "Cours de la banque");
    fireEvent.click(bouton());
    expect(enregistrer).toHaveBeenCalledWith(
      expect.objectContaining({
        tauxConfirme: "4.2000",
        derogation: { motif: "Cours de la banque", portee: "cabinet" },
      }),
    );
  });
});
