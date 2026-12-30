// @vitest-environment jsdom
/** Un avoir en devise dit le cours de sa facture, et ce qu'un autre cours laisserait au tiers. */
import type { LigneSaisie } from "@malica/socle/ecriture-saisie";
import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AvoirEnDevise } from "@/components/malica/avoir-en-devise";
import { I18nProvider } from "@/i18n";

const PROPOSEE = {
  ok: true,
  avoir: {
    facture: "f1",
    origine: "numero",
    lie: true,
    enDevise: {
      sens: "facture_achat",
      devise: "EUR",
      versDevise: "TND",
      coursDeLaFacture: { taux: "3.4", date: "2026-11-20" },
      partDue: "238.00",
      partRendue: "0.00",
      attendu: {
        compte: "401",
        montant: "809.200",
        origine: "238.00",
        perte: { compte: "655", libelle: "Pertes de change" },
        gain: { compte: "756", libelle: "Gains de change" },
      },
    },
  },
} as unknown as PropositionDePiece;

const saisie = (m: string): LigneSaisie[] => [
  { account_code: "401", libelle: "Fournisseur", debit: m, credit: "", tax_code: null },
  { account_code: "607", libelle: "Fournisseur", debit: "", credit: m, tax_code: null },
];
const onReprendre = vi.fn();
const onLignes = vi.fn();
const montrer = (proposition: PropositionDePiece, montant = "809.200", modifiable = true) =>
  render(
    <I18nProvider>
      <AvoirEnDevise
        proposition={proposition}
        lignes={saisie(montant)}
        decimales={3}
        modifiable={modifiable}
        onReprendre={onReprendre}
        onLignes={onLignes}
      />
    </I18nProvider>,
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("l'avoir en devise", () => {
  it("tel que proposé : le cours de la facture se lit, sans alerte", () => {
    montrer(PROPOSEE);
    expect(screen.getByText("Au cours de la facture : 1 EUR = 3,4 TND")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("à un autre cours : l'alerte chiffre le reste, et les deux gestes soldent le tiers", () => {
    montrer(PROPOSEE, "856.800");
    const alerte = screen.getByRole("alert").textContent ?? "";
    expect(alerte).toMatch(
      /au cours de 3,4\. Au cours de 3,6, il laisse 47,600 au compte du fournisseur/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reprendre 3,4" }));
    expect(onReprendre).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Garder 3,6.*655/ }));
    expect(
      onLignes.mock.calls[0]![0].map((l: LigneSaisie) => [l.account_code, l.debit, l.credit]),
    ).toEqual([
      ["401", "809.200", ""],
      ["607", "", "856.800"],
      ["655", "47.600", ""],
    ]);
  });

  it("une facture soldée dans sa devise seulement : la réserve reste, écriture inscrite", () => {
    montrer(
      {
        ...PROPOSEE,
        soldeEnDevise: { compte: "401", montant: "47.600", devise: "EUR", versDevise: "TND" },
      },
      "856.800",
      false,
    );
    expect(screen.getByText("Facture soldée en EUR, pas dans les livres")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
