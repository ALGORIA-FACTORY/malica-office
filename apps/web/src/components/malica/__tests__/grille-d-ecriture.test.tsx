// @vitest-environment jsdom
/**
 * Un montant de la grille change d'écriture en y entrant (« 1 500 » devient « 1500 ») : ce qui
 * était sélectionné le reste, et la frappe remplace l'ancien montant.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const langue = vi.hoisted(() => ({ locale: "fr" }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (k: string, v?: { champ?: string }) => v?.champ ?? k,
    locale: langue.locale,
  }),
}));

import { LIGNE_VIDE } from "@/lib/ecriture-du-cabinet";

import { GrilleDEcriture } from "../grille-d-ecriture";

function Grille({ debit }: { debit: string }) {
  const [ligne, setLigne] = useState({ ...LIGNE_VIDE, debit });
  return (
    <GrilleDEcriture
      lignes={[ligne]}
      plan={[]}
      onChange={(_, change) => setLigne((l) => ({ ...l, ...change }))}
      onRetirer={() => undefined}
      codesDeTaxe={() => null}
      totalDebit=""
      totalCredit=""
      etat={{ ton: "nu", texte: "" }}
    />
  );
}
const champ = () => screen.getByLabelText<HTMLInputElement>("pme.journal.debit");
const selection = () => [champ().selectionStart, champ().selectionEnd];
const sansEspaceFixe = (v: string) => v.replace(/\s/g, " ");

afterEach(cleanup);

describe("un montant de la grille d'écriture", () => {
  it.each(["fr", "en", "ar"])("au clavier, reste sélectionné en entier (%s)", (locale) => {
    langue.locale = locale;
    render(<Grille debit="1500" />);
    expect(champ().value).not.toBe("1500");
    champ().select();
    fireEvent.focus(champ());
    expect(champ().value).toBe("1500");
    expect(selection()).toEqual([0, 4]);
  });

  it("rempli sans frappe ni clic (dictée, extension), se remplace en entier", () => {
    langue.locale = "fr";
    render(<Grille debit="1500" />);
    act(() => {
      champ().focus();
      champ().select();
    });
    expect(champ().value).toBe("1500");
    expect(selection()).toEqual([0, 4]);
  });

  it("sans pointeur ni sélection, l'entrée prend le montant entier", () => {
    langue.locale = "fr";
    render(<Grille debit="1500" />);
    champ().setSelectionRange(0, 0);
    act(() => champ().focus());
    expect(champ().value).toBe("1500");
    expect(selection()).toEqual([0, 4]);
  });

  it("passer à une autre fenêtre puis revenir laisse le montant et sa sélection en place", () => {
    langue.locale = "fr";
    render(<Grille debit="1500" />);
    act(() => champ().focus());
    champ().select();
    // La fenêtre quittée, le navigateur annonce une sortie mais le champ reste l'élément actif.
    fireEvent.blur(champ());
    fireEvent.focus(champ());
    expect(champ().value).toBe("1500");
    expect(selection()).toEqual([0, 4]);
    act(() => champ().blur());
    expect(sansEspaceFixe(champ().value)).toBe("1 500");
  });

  it("à la souris, le curseur reste après le chiffre cliqué", () => {
    langue.locale = "fr";
    render(<Grille debit="1234567" />);
    fireEvent.pointerDown(champ());
    fireEvent.focus(champ());
    expect(sansEspaceFixe(champ().value)).toBe("1 234 567");
    champ().setSelectionRange(5, 5);
    fireEvent.click(champ());
    expect(champ().value).toBe("1234567");
    expect(selection()).toEqual([4, 4]);
  });

  it.each(["keyDown", "contextMenu"] as const)(
    "%s : le texte saisi est là avant l'écriture",
    (g) => {
      langue.locale = "ar";
      render(<Grille debit="1500" />);
      fireEvent.pointerDown(champ());
      fireEvent.focus(champ());
      fireEvent[g](champ());
      expect(champ().value).toBe("1500");
    },
  );

  it("une virgule tapée se relit dans la langue de l'écran", () => {
    langue.locale = "en";
    render(<Grille debit="1500,5" />);
    expect(champ().value).toBe("1,500.5");
  });
});
