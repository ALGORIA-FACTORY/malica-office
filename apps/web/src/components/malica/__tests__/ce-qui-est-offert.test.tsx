// @vitest-environment jsdom
/** Un don de Malica Office se lit sous l'offre, avec sa fin ; à venir, il dit aussi son début. */
import { MESSAGES } from "@malica/socle/messages";
import type { OffertAuClient } from "@malica/socle/ports/repositories";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    locale: "fr",
    t: (cle: keyof typeof MESSAGES.fr, v: Record<string, string>) =>
      String(MESSAGES.fr[cle]).replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? ""),
  }),
}));
vi.mock("@/hooks/use-offres", () => ({
  useCatalogueDesOffres: () => ({ data: undefined }),
  libelleDOffre: (_c: unknown, code: string) => ({ solo: "Solo", premium: "Premium" })[code],
}));

import { CeQuiEstOffert } from "../ce-qui-est-offert";

const DON = {
  offre: "premium",
  nature: "package",
  du: "2027-01-01",
  au: "2027-01-31",
  commence: true,
} as const;
const lu = (offert: OffertAuClient | null) =>
  render(<CeQuiEstOffert forfait={{ offre: "solo", offert }} />).container.textContent;

afterEach(cleanup);

describe("ce qui est offert", () => {
  it("en cours : l'offre donnée et sa fin", () => {
    expect(lu(DON)).toBe("Premium vous est offert jusqu'au 31 janvier 2027.");
  });
  it("à venir : ses deux dates", () => {
    expect(lu({ ...DON, commence: false })).toBe(
      "Premium vous est offert du 1 janvier 2027 au 31 janvier 2027.",
    );
  });
  it("sans offre plus haute, c'est la sienne", () => {
    expect(lu({ ...DON, offre: null, nature: "duree" })).toBe(
      "Solo vous est offert jusqu'au 31 janvier 2027.",
    );
  });
  it("rien d'offert, rien d'affiché", () => {
    expect(lu(null)).toBe("");
  });
});
