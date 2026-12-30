import { describe, expect, it } from "vitest";

import { langueDesNombres } from "../langue-des-nombres.ts";

describe("une date ou un nombre s'écrit en chiffres latins, quel que soit le navigateur", () => {
  it.each(["fr", "en", "ar"])("%s : chiffres latins demandés, langue gardée", (langue) => {
    const nombre = new Intl.NumberFormat(langueDesNombres(langue)).resolvedOptions();
    const date = new Intl.DateTimeFormat(langueDesNombres(langue)).resolvedOptions();
    expect([nombre.numberingSystem, date.numberingSystem]).toEqual(["latn", "latn"]);
    expect(new Intl.Locale(nombre.locale).language).toBe(langue);
  });

  it("l'emporte sur une langue qui choisit d'elle-même les chiffres arabes, comme Safari", () => {
    expect(new Intl.NumberFormat("ar-EG").format(21)).toBe("٢١");
    expect(new Intl.NumberFormat(langueDesNombres("ar-EG")).format(21)).toBe("21");
  });
});
