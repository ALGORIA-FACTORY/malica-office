// @vitest-environment jsdom
/**
 * « Je trouve le fournisseur… » ne se dit plus d'un procès-verbal (OCR-26, 27 novembre 2026).
 *
 * L'étape montrée pendant la lecture est une activité : elle dit ce que fait la lecture du type lu ou
 * déclaré ; sans type (« Je ne sais pas », pilote du 8 décembre 2026), des étapes neutres, jamais
 * celles d'une facture. Le texte est celui du dictionnaire français, pas une clé.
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

  it.each([
    "pv_ago",
    "releve_bancaire",
    "recu_de_paiement",
    "carte_identification_fiscale",
    "declaration_cnss",
  ])(
    "%s ne cherche pas de fournisseur ni ne recompte HT + TVA : il reconnaît le type de document",
    (type) => {
      const { container } = render(<LectureEnCours demandeLe={DEMANDE} typeDeDocument={type} />);
      expect(screen.getByText(fr["pme.lecture.hf.titre"])).toBeTruthy();
      expect(container.textContent).not.toMatch(/fournisseur|HT \+ TVA/i);
    },
  );

  it.each([null, "absent", "un_type_que_personne_ne_connait"])(
    "type inconnu (%s, « Je ne sais pas ») : pas d'étape facture, des étapes neutres",
    (type) => {
      const { container } = render(
        type === "absent" ? (
          <LectureEnCours demandeLe={DEMANDE} />
        ) : (
          <LectureEnCours demandeLe={DEMANDE} typeDeDocument={type} />
        ),
      );
      expect(screen.getByText(fr["pme.lecture.hf.titre"])).toBeTruthy();
      expect(container.textContent).not.toMatch(/fournisseur|matricule|HT \+ TVA/i);
    },
  );

  it("type inconnu, à toutes les étapes : jamais une étape de facture", () => {
    const facture = [
      "pme.lecture.pas.fournisseur",
      "pme.lecture.pas.matricule",
      "pme.lecture.pas.lignes",
      "pme.lecture.pas.recompte",
      "pme.lecture.pas.lettres",
    ].map((k) => (fr as Record<string, string>)[k]!);
    for (const ecoule of [0, 4_000, 8_000, 12_000, 600_000]) {
      const demande = new Date(Date.now() - ecoule).toISOString();
      const { container, unmount } = render(
        <LectureEnCours demandeLe={demande} typeDeDocument={null} />,
      );
      for (const texte of facture) expect(container.textContent).not.toContain(texte);
      unmount();
    }
  });
});
