// @vitest-environment jsdom
/** La TVA retenue en trop : son montant et sa date limite, ou ce qui manque pour la dire. */
import type { TvaARestituer as Restitution } from "@malica/socle/ports/repositories";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { I18nProvider } from "@/i18n";

import { TvaARestituer } from "../tva-a-restituer";

const R: Restitution = {
  payeLe: "2026-11-20",
  montant: "153.748",
  devise: "TND",
  deductible: true,
  deposeeLe: "2026-12-15",
  limite: "2029-12-15",
  annees: 3,
};
const monter = (r: Restitution) =>
  render(
    <I18nProvider>
      <TvaARestituer restitution={[r]} />
    </I18nProvider>,
  );
afterEach(cleanup);

describe("la TVA à demander en restitution", () => {
  it("le dépôt est connu : le montant, la date limite, et la TVA déductible à reprendre", () => {
    monter(R);
    const dit = screen.getByRole("status").textContent!;
    expect(dit).toContain("153,748 TND");
    expect(dit).toContain("15/12/2026");
    expect(dit).toContain("au plus tard le 15/12/2029");
    expect(dit).toContain("Retirez le même montant de la TVA déductible.");
  });

  it("le dépôt n'est pas inscrit : l'écran le dit et ne calcule aucune date", () => {
    monter({ ...R, deposeeLe: null, limite: null, deductible: false });
    const dit = screen.getByRole("status").textContent!;
    expect(dit).toContain("La date du versement n’est pas connue");
    expect(dit).toContain("3 ans");
    expect(dit).not.toContain("au plus tard");
    expect(dit).not.toContain("TVA déductible");
  });
});
