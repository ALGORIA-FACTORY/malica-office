/** La clé d'un choix retenu (décision du dirigeant, 28 décembre 2026) : ce qui se répète d'un mois à l'autre. */
import { describe, expect, it } from "vitest";

import { cleDuLibelle } from "../engines/banque/choix-de-ligne.ts";

const cle = (libelle: string) =>
  cleDuLibelle(libelle, { generaux: ["VIR", "RECU"], deDate: ["JANVIER", "FEVRIER"] });

describe("la clé d'un choix retenu", () => {
  it("ignore les accents, la casse, les numéros et les mois", () => {
    expect(cle("Prélèvement Atlas 01/2026 janvier")).toBe("PRELEVEMENT ATLAS");
    expect(cle("PRELEVEMENT ATLAS 02/2026 FÉVRIER")).toBe("PRELEVEMENT ATLAS");
  });

  it("ne retient rien d'un libellé qui ne nomme personne", () => {
    expect(cle("VIR RECU 4412")).toBeNull();
    expect(cle("VIR RECU ATLAS")).toBe("VIR RECU ATLAS");
    expect(cle("12/03 4412")).toBeNull();
  });
});
