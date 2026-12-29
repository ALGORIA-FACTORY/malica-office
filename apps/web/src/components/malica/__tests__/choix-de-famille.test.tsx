// @vitest-environment jsdom
/** La famille d'une ligne se trouve en ouvrant une carte, ou en cherchant ses mots. */
import type { FamilleBancaire } from "@malica/socle/ports/repositories";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));

import { ChoixDeFamille } from "../choix-de-famille";
import { chercherUnChoix } from "@/lib/chercher-un-choix";

const choix = (
  code: string,
  libelle: string,
  p: Partial<FamilleBancaire["choix"][number]> = {},
): FamilleBancaire["choix"][number] => ({
  code,
  libelle,
  sens: null,
  mots: null,
  frequentePour: null,
  regleFactures: false,
  ...p,
});
const FAMILLES: FamilleBancaire[] = [
  {
    code: "immobilier",
    axe: "motif",
    libelle: "Immobilier",
    icone: "house",
    mots: null,
    choix: [
      choix("loyer", "Loyer", { sens: "debit", mots: "bail", frequentePour: "debit" }),
      choix("loyer_recu", "Loyer encaissé", { sens: "credit" }),
    ],
  },
  {
    code: "impots",
    axe: "motif",
    libelle: "Impôts et taxes",
    icone: "scale",
    mots: "loyer imposé",
    choix: [choix("tva", "TVA", { sens: "debit" })],
  },
  {
    code: "virements",
    axe: "operation",
    libelle: "Virements",
    icone: "send",
    mots: null,
    choix: [choix("virement_emis", "Virement émis")],
  },
];

afterEach(cleanup);

const banc = (p: Partial<Parameters<typeof ChoixDeFamille>[0]> = {}) => {
  const onChoisir = vi.fn();
  render(
    <ChoixDeFamille
      axe="motif"
      familles={FAMILLES}
      sens="debit"
      choisi={null}
      onChoisir={onChoisir}
      {...p}
    />,
  );
  return onChoisir;
};

describe("le choix d'une famille", () => {
  it("ouvre une carte sur ses sous-familles, et ne propose que le sens de l'argent", () => {
    const onChoisir = banc();
    expect(screen.queryByRole("button", { name: "Virements" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Immobilier" }));
    expect(screen.queryByRole("button", { name: "Loyer encaissé" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Loyer" }));
    expect(onChoisir).toHaveBeenCalledWith("loyer");
  });

  it("s'ouvre sur le choix en place", () => {
    banc({ choisi: "tva" });
    expect(screen.getByRole("button", { name: "TVA" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("cherche sans accents, et dit quand rien ne répond", () => {
    banc();
    const champ = screen.getByRole("searchbox");
    fireEvent.change(champ, { target: { value: "BAIL" } });
    expect(screen.getByRole("button", { name: /Loyer/ })).toBeTruthy();
    fireEvent.change(champ, { target: { value: "zzz" } });
    expect(screen.getByText("cab.banque.chercher.aucune")).toBeTruthy();
  });

  it("classe le nom avant les mots de la famille", () => {
    expect(chercherUnChoix(FAMILLES, "loyer").map((r) => r.choix.code)).toEqual([
      "loyer",
      "loyer_recu",
      "tva",
    ]);
  });
});
