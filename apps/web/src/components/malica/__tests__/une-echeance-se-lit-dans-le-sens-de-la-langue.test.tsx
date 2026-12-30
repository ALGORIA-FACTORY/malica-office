/**
 * La pastille d'une échéance écrit son jour comme les autres dates : le format arabe porte sa
 * propre marque de sens, et une direction imposée par-dessus mélangeait les chiffres (« 1501/ »).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const langue = vi.hoisted(() => ({ locale: "fr" }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => createElement("a", null, children as never),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: langue.locale }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: vi.fn() }));

import { EcheancesProches } from "@/components/malica/journee-du-cabinet";
import { jourEtMois } from "@/lib/lisible";

const pastille = (locale: string) => {
  langue.locale = locale;
  const page = renderToStaticMarkup(
    createElement(EcheancesProches, {
      echeances: [{ tenantId: "t", label: "TVA", dueDate: "2027-01-15" }] as never,
      lecture: {
        isLoading: false,
        isError: false,
        isFetching: false,
        data: [],
        error: null,
        refetch: vi.fn(),
      },
      nomDuClient: () => "Client",
    }),
  );
  return /<span class="cb-echeance-jour"([^>]*)>([^<]*)</.exec(page);
};

describe("le jour d'une échéance", () => {
  it.each(["fr", "en", "ar"])("en %s, suit le sens de la langue", (locale) => {
    const vue = pastille(locale);
    expect(vue?.[1]).toBe("");
    expect(vue?.[2]).toBe(jourEtMois("2027-01-15", locale));
  });
});
