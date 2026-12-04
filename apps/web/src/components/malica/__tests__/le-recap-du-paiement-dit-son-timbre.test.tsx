// @vitest-environment jsdom
/**
 * Le récapitulatif du paiement dit son timbre (PAY-28) : HT, TVA, timbre, puis le total — la somme
 * affichée tombe juste. Les montants sont ceux que la base a figés ; rien n'est recalculé à l'écran.
 */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));

import { RecapDuPaiement } from "../recap-du-paiement";

const P = {
  montant_ht: "9.000",
  montant_tva: "1.710",
  timbre: "1.000",
  montant_ttc: "11.710",
  devise: "TND",
};

afterEach(cleanup);

describe("le récapitulatif du paiement", () => {
  it("dit HT, TVA, timbre, puis le total, dans cet ordre", () => {
    const { container } = render(<RecapDuPaiement paiement={P} />);
    const lignes = [...container.querySelectorAll("dl > div")].map((d) => [
      d.querySelector("dt")!.textContent,
      d.querySelector("dd")!.textContent!.replace(/\s/g, " "),
    ]);
    expect(lignes.map((l) => l[0])).toEqual([
      "pme.payer.recap.ht",
      "pme.payer.recap.tva",
      "pme.payer.recap.timbre",
      "pme.payer.recap.ttc",
    ]);
    expect(lignes[2]![1]).toBe("1,000");
  });

  it("la somme des parts affichées est le total affiché", () => {
    const { container } = render(<RecapDuPaiement paiement={P} />);
    const v = [...container.querySelectorAll("dl > div dd")].map((d) =>
      Number(d.textContent!.replace(/[^\d,]/g, "").replace(",", ".")),
    );
    expect(Math.round((v[0]! + v[1]! + v[2]!) * 1000)).toBe(Math.round(v[3]! * 1000));
  });

  it("se montre aussi au téléphone : le client voit HT, TVA et timbre avant de payer (B-12)", () => {
    const { container } = render(<RecapDuPaiement paiement={P} />);
    expect(container.querySelector("dl")!.classList.contains("rg-bureau-seul")).toBe(false);
  });
});
