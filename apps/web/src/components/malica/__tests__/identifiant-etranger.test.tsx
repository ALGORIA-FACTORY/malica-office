// @vitest-environment jsdom
/**
 * L'identifiant fiscal d'un client étranger (maquette retenue le 25 décembre 2026) : « Pas lu »
 * garde son crayon ; l'identifiant s'écrit de gauche à droite ; la feuille envoie « PAYS:ID », ou
 * l'identifiant seul quand le pays vient de sa forme ; le pays du dossier n'est pas proposé.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));
vi.mock("@/hooks/use-superposition", () => ({ useSuperposition: () => undefined }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    referential: {
      paysDesIdentifiantsFiscaux: async () => [
        { pays: "DE", formeConnue: true },
        { pays: "SN", formeConnue: false },
        { pays: "TN", formeConnue: false },
      ],
    },
  }),
}));

import {
  FeuilleDeLIdentifiantEtranger,
  LigneDeLIdentifiantEtranger,
} from "../identifiant-etranger";

const avec = (enfant: ReactNode) =>
  render(<QueryClientProvider client={new QueryClient()}>{enfant}</QueryClientProvider>);
afterEach(cleanup);

describe("la ligne de l'identifiant étranger", () => {
  it("pas lu : la ligne le dit et garde son crayon", () => {
    const corriger = vi.fn();
    render(<LigneDeLIdentifiantEtranger identifiant={null} onCorriger={corriger} />);
    expect(screen.getByText("pme.extract.identifiantEtranger.pasLu")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "pme.extract.identifiantEtranger.corriger" }),
    );
    expect(corriger).toHaveBeenCalled();
  });

  it("lu : le pays et l'identifiant, de gauche à droite, sans « vérifié »", () => {
    const { container } = render(
      <LigneDeLIdentifiantEtranger
        identifiant={{ pays: "FR", valeur: "FR00123456789", champ: "c", dit: false }}
      />,
    );
    expect(container.querySelector('[dir="ltr"]')?.textContent).toBe("FRFR00123456789");
    expect(container.textContent).not.toMatch(/vérifi/iu);
  });
});

describe("la feuille du crayon", () => {
  const ouvrir = (enregistrer: (v: string) => void) =>
    avec(
      <FeuilleDeLIdentifiantEtranger
        actuel={null}
        juridictionDuDossier="TN"
        enCours={false}
        faitLe={0}
        erreur={null}
        onEnregistrer={enregistrer}
        onFermer={() => {}}
        onTermine={() => {}}
      />,
    );

  it("selon l'identifiant : l'identifiant seul ; un pays choisi le précède", async () => {
    const enregistrer = vi.fn();
    ouvrir(enregistrer);
    const champ = screen.getByLabelText("pme.identifiantEtranger.valeur");
    fireEvent.change(champ, { target: { value: " DE 123456789 " } });
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.enregistrer" }));
    expect(enregistrer).toHaveBeenLastCalledWith("DE 123456789");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(4));
    expect(screen.queryByRole("option", { name: /Tunisie/u })).toBeNull();
    fireEvent.change(screen.getByLabelText("pme.identifiantEtranger.pays"), {
      target: { value: "SN" },
    });
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.enregistrer" }));
    expect(enregistrer).toHaveBeenLastCalledWith("SN:DE 123456789");
  });

  it("un autre pays se dit par son code à deux lettres", () => {
    const enregistrer = vi.fn();
    ouvrir(enregistrer);
    fireEvent.change(screen.getByLabelText("pme.identifiantEtranger.pays"), {
      target: { value: "*" },
    });
    fireEvent.change(screen.getByLabelText("pme.identifiantEtranger.valeur"), {
      target: { value: "123-45" },
    });
    const bouton = screen.getByRole("button", { name: "pme.crayon.enregistrer" });
    expect((bouton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("pme.identifiantEtranger.code"), {
      target: { value: "ma" },
    });
    fireEvent.click(bouton);
    expect(enregistrer).toHaveBeenCalledWith("MA:123-45");
  });
});
