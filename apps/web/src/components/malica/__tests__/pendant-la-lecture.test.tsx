// @vitest-environment jsdom
/**
 * « Je trouve le fournisseur… » ne se dit plus d'un procès-verbal (OCR-26, 27 novembre 2026).
 *
 * L'étape montrée pendant la lecture est une activité : elle dit ce que fait la lecture du type que
 * la personne a déclaré. Le texte est celui du dictionnaire français, pas une clé.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (k: string) => (fr as Record<string, string>)[k] ?? k,
    locale: "fr",
  }),
}));

import { LectureEnCours } from "../pendant-la-lecture";

afterEach(cleanup);
const DEMANDE = new Date().toISOString();

describe("LectureEnCours", () => {
  it("une facture commence par le fournisseur", () => {
    render(<LectureEnCours demandeLe={DEMANDE} typeDeDocument="facture_achat" />);
    expect(screen.getByText(fr["pme.lecture.pas.fournisseur"])).toBeTruthy();
  });

  it.each(["pv_ago", "releve_bancaire", "recu_de_paiement"])(
    "%s ne cherche ni fournisseur ni matricule : il reconnaît le type de document",
    (type) => {
      const { container } = render(<LectureEnCours demandeLe={DEMANDE} typeDeDocument={type} />);
      expect(screen.getByText(fr["pme.lecture.hf.titre"])).toBeTruthy();
      expect(container.textContent).not.toMatch(/fournisseur|matricule/i);
    },
  );

  it("sans type déclaré, l'étape de la facture reste", () => {
    render(<LectureEnCours demandeLe={DEMANDE} />);
    expect(screen.getByText(fr["pme.lecture.pas.fournisseur"])).toBeTruthy();
  });
});
