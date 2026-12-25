// @vitest-environment jsdom
/** Où une valeur a été lue : la zone vient de la citation, jamais de l'écran. */
import type { CorrectionDeLecture } from "@malica/socle/ports/repositories";
import type { ValeurDeLaVue } from "@malica/socle/vue-de-la-lecture";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));

import { champsDeLaFacture, zoneDeLaLigne, zoneDeLaValeur } from "@/lib/zone-de-la-valeur";
import { CeQueDitLaFacture } from "../valeur-situee";

const LECTURE = {
  references: { numero: "F-2026-118" },
  document_date: "2026-11-14",
  totals: { base_ht: "300.000", vat: "57.000", ttc: "358.000" },
  other_charges: [{ code: "TIMBRE", label: "Timbre fiscal", amount: "1.000" }],
};
const ZONE = (field: string) => ({
  field,
  page: 1,
  bbox: { x0: 0.6, y0: 0.7, x1: 0.8, y1: 0.72 },
  zone: null,
});
const saisie = (valeur: string, confirme: boolean): CorrectionDeLecture => ({
  champ: "totals.vat",
  valeur,
  lue: "57.000",
  par: "Leïla",
  le: "2026-12-02T09:00:00Z",
  confirme,
});
const cellule = (role: string, bbox: [number, number, number, number], page = 1) =>
  ({
    role,
    valeur: "x",
    citation: { page, bbox: { x0: bbox[0], y0: bbox[1], x1: bbox[2], y1: bbox[3] } },
  }) as unknown as ValeurDeLaVue;

afterEach(cleanup);

describe("la zone d'une valeur", () => {
  it("une valeur sans citation n'a pas de zone", () => {
    expect(zoneDeLaValeur({ role: "date", citation: null } as ValeurDeLaVue)).toBeNull();
    expect(zoneDeLaLigne(1, [])).toBeNull();
  });

  it("une ligne tient dans la boîte de ses valeurs, sur une seule page", () => {
    const zone = zoneDeLaLigne(2, [
      cellule("date", [0.1, 0.3, 0.2, 0.32]),
      cellule("debit", [0.7, 0.29, 0.8, 0.31]),
      cellule("libelle", [0, 0, 1, 1], 2),
    ]);
    expect(zone).toEqual({
      field: "ligne[2]",
      page: 1,
      bbox: { x0: 0.1, y0: 0.29, x1: 0.8, y1: 0.32 },
      zone: null,
    });
  });

  it("deux lignes de même rôle ne s'éclairent pas ensemble", () => {
    const x = cellule("vote", [0, 0, 1, 1]);
    expect(zoneDeLaValeur(x, 1)?.field).not.toBe(zoneDeLaValeur(x, 2)?.field);
  });
});

describe("ce que dit la facture", () => {
  it("la valeur d'une personne l'emporte ; une confirmation n'est pas une saisie", () => {
    const tva = (c: CorrectionDeLecture) =>
      champsDeLaFacture(LECTURE, [c]).find((x) => x.champ === "totals.vat");
    expect(tva(saisie("19.000", false))).toMatchObject({
      valeur: "19.000",
      saisie: { par: "Leïla" },
    });
    expect(tva(saisie("57.000", true))).toMatchObject({ valeur: "57.000", saisie: null });
  });

  it("une valeur lue éclaire sa zone, une valeur saisie n'en a plus", () => {
    const voir = vi.fn();
    const citations = new Map(
      ["totals.vat", "totals.ttc"].map((champ) => [champ, ZONE(champ)] as const),
    );
    render(
      <CeQueDitLaFacture
        payload={LECTURE}
        corrections={[saisie("19.000", false)]}
        citations={citations}
        reperage={{ zone: ZONE("totals.ttc"), voir }}
      />,
    );
    expect(screen.getByText("Timbre fiscal")).toBeTruthy();
    // seul le total est situé ; déjà éclairé, le toucher l'éteint
    fireEvent.click(screen.getByRole("button", { pressed: true }));
    expect(voir).toHaveBeenCalledWith(null);
    expect(screen.queryByRole("button", { pressed: false })).toBeNull();
  });

  it("chaque référence porte son nom : un matricule n'est pas un numéro de pièce", () => {
    const { container } = render(
      <CeQueDitLaFacture
        payload={{
          references: {
            numero: "A-1",
            matricule_fiscal: "M-1",
            matricule_fiscal_client: "M-2",
            identifiant_fiscal_client: "E-1",
            commande: "C-1",
          },
        }}
        corrections={[]}
        citations={new Map()}
        reperage={{ zone: null, voir: vi.fn() }}
      />,
    );
    expect([...container.querySelectorAll("dt")].map((x) => x.textContent)).toEqual([
      "cab.champ.numero",
      "cab.champ.matricule",
      "pme.extract.matricule.client",
      "pme.extract.identifiantEtranger",
      "cab.champ.numero",
    ]);
  });

  it("sans lecture, rien ne s'affiche", () => {
    const { container } = render(
      <CeQueDitLaFacture
        payload={undefined}
        corrections={[]}
        citations={new Map()}
        reperage={{ zone: null, voir: vi.fn() }}
      />,
    );
    expect(container.innerHTML).toBe("");
  });
});
