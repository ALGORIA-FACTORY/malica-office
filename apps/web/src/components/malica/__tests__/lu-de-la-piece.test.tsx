// @vitest-environment jsdom
/**
 * « Vérifier la lecture » montre ce que la lecture a trouvé — OCR-40.
 *
 * Recette du 27 novembre 2026 : l'écran n'affichait que l'émetteur, la date, le
 * type et le total. Une pièce dont l'HT était lu faux (2 399,259 pour 2 391,259)
 * se validait sur ces quatre lignes : la personne ne voyait ni l'HT ni la TVA,
 * seuls montants qui permettent de relire la somme. HT, TVA et — quand une retenue
 * est tranchée — la retenue et le net s'affichent désormais ; un montant absent
 * se dit « non lu » au lieu de se taire.
 *
 * Les montants du test sont ceux du constat (HT 2 391,259, TVA 458,883, TTC
 * 2 875,055) ; aucun nom de tiers réel.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k, locale: "fr" }),
}));

import { LuDeLaPiece, type PieceAVerifier } from "../lu-de-la-piece";

const piece = (p: Partial<PieceAVerifier> = {}): PieceAVerifier => ({
  emetteur: "FOURNISSEUR D'ESSAI",
  dateDocument: "2026-02-14",
  kind: "facture_achat",
  total: "2875.055",
  devise: "TND",
  ht: "2391.259",
  tva: "458.883",
  retenue: null,
  ...p,
});

const monter = (p: PieceAVerifier, devise = "TND") =>
  render(<LuDeLaPiece piece={p} devise={devise} jour={(d) => d} onCorriger={() => {}} />);

const ligne = (cle: string) =>
  screen.getAllByRole("button").find((b) => b.getAttribute("aria-label")?.startsWith(`${cle} —`));

afterEach(cleanup);

describe("LuDeLaPiece", () => {
  it("montre la base HT et la TVA lues, avec la devise", () => {
    monter(piece());
    expect(ligne("pme.extract.base")?.textContent).toContain("2");
    expect(ligne("pme.extract.base")?.textContent).toMatch(/391,259/);
    expect(ligne("pme.extract.vat")?.textContent).toMatch(/458,883/);
    expect(ligne("pme.capture.lu.total")?.textContent).toMatch(/875,055/);
  });

  it("dit « non lu » quand l'HT ou la TVA manquent, jamais le silence", () => {
    monter(piece({ ht: null, tva: null }));
    expect(ligne("pme.extract.base")?.textContent).toContain("pme.capture.lu.nonLu");
    expect(ligne("pme.extract.vat")?.textContent).toContain("pme.capture.lu.nonLu");
  });

  it("une retenue tranchée montre le TTC avant retenue, la retenue et le net à payer", () => {
    monter(piece({ total: "9579.617", retenue: { montant: "145.882", totalTtc: "9725.499" } }));
    expect(ligne("pme.extract.totalAvantRetenue")?.textContent).toMatch(/725,499/);
    expect(ligne("pme.extract.retenue")?.textContent).toMatch(/145,882/);
    expect(ligne("pme.extract.netAPayer")?.textContent).toMatch(/579,617/);
    expect(ligne("pme.capture.lu.total")).toBeUndefined();
  });

  it("sans retenue, le total reste une seule ligne", () => {
    monter(piece());
    expect(ligne("pme.extract.retenue")).toBeUndefined();
    expect(ligne("pme.extract.netAPayer")).toBeUndefined();
  });

  it("garde l'émetteur, la date et le type", () => {
    monter(piece());
    expect(ligne("pme.extract.issuer")?.textContent).toContain("FOURNISSEUR D'ESSAI");
    expect(ligne("pme.extract.date")).toBeDefined();
    expect(ligne("pme.capture.lu.type")?.textContent).toContain("pme.capture.type.achat");
  });

  describe("une pièce lue hors facture (OCR-26, OCR-27, OCR-38)", () => {
    const typee = (p: Partial<PieceAVerifier> = {}) =>
      piece({
        kind: null,
        ht: null,
        tva: null,
        total: null,
        typeLu: "pv_ago",
        typeSansTotal: true,
        ...p,
      });
    const monterTypee = (p: PieceAVerifier, libelle: string | null = "PV d'AGO") =>
      render(
        <LuDeLaPiece
          piece={p}
          devise="TND"
          jour={(d) => d}
          libelleDuType={libelle}
          onCorriger={() => {}}
        />,
      );

    it("dit le bon type, lu — pas « je n'ai pas lu », pas achat ni vente", () => {
      monterTypee(typee());
      expect(ligne("pme.capture.lu.type")?.textContent).toContain("PV d'AGO");
      expect(ligne("pme.capture.lu.type")?.textContent).not.toContain("pme.capture.lu.nonLu");
    });

    it("ne réclame ni base HT ni TVA à un procès-verbal ni à un relevé", () => {
      monterTypee(typee());
      expect(ligne("pme.extract.base")).toBeUndefined();
      expect(ligne("pme.extract.vat")).toBeUndefined();
    });

    it("ne réclame pas de total à un type qui n'en a pas (procès-verbal, relevé)", () => {
      monterTypee(typee());
      expect(ligne("pme.capture.lu.total")).toBeUndefined();
    });

    it("réclame le total d'un type qui en porte un (quittance) : « non lu » quand il manque", () => {
      monterTypee(typee({ typeLu: "recu_quittance", typeSansTotal: false }), "Payment receipt");
      expect(ligne("pme.capture.lu.total")?.textContent).toContain("pme.capture.lu.nonLu");
      expect(ligne("pme.extract.base")).toBeUndefined();
    });

    it("montre le net reçu d'une quittance lue", () => {
      monterTypee(
        typee({ typeLu: "recu_quittance", typeSansTotal: false, total: "21913.000" }),
        "Reçu de paiement",
      );
      expect(ligne("pme.capture.lu.total")?.textContent).toMatch(/913,000/);
    });

    it("nomme le type par son code quand le référentiel ne le nomme pas : jamais le silence", () => {
      monterTypee(typee(), null);
      expect(ligne("pme.capture.lu.type")?.textContent).toContain("pv_ago");
    });

    it("une facture reste inchangée : achat, base HT, TVA, total", () => {
      monter(piece());
      expect(ligne("pme.extract.base")).toBeDefined();
      expect(ligne("pme.capture.lu.type")?.textContent).toContain("pme.capture.type.achat");
    });
  });

  // 9 décembre 2026, « un geste » : la case que le jugement dit douteuse porte « À vérifier ».
  it("marque « À vérifier » les seules cases que le jugement nomme", () => {
    render(
      <LuDeLaPiece
        piece={piece()}
        devise="TND"
        jour={(d) => d}
        onCorriger={() => {}}
        aVerifier={new Set(["issuer", "totals.vat"])}
      />,
    );
    expect(ligne("pme.extract.issuer")?.textContent).toContain("pme.champ.aVerifier");
    expect(ligne("pme.extract.vat")?.textContent).toContain("pme.champ.aVerifier");
    expect(ligne("pme.extract.base")?.textContent).not.toContain("pme.champ.aVerifier");
    expect(screen.getAllByText("pme.champ.aVerifier")).toHaveLength(2);
  });
});
