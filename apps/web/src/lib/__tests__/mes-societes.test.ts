import { describe, expect, it } from "vitest";

import { ordreDesSocietes, plier, societesMontrees } from "../mes-societes";

/* Le sélecteur de l'en-tête (6 décembre 2026) : chaque société une seule fois. */
const s = (id: string, name: string) => ({ id, name });
const societes = [
  s("b", "Byrsa"),
  s("a", "ALGORIA"),
  s("z", "Atelier Zitouna"),
  s("c", "Carthage"),
  s("d", "Dougga"),
];
const ids = (l: readonly { id: string }[]) => l.map((x) => x.id);

describe("l'ordre des sociétés", () => {
  it("épinglées d'abord, puis récentes, puis les autres de A à Z — sans doublon", () => {
    const o = ordreDesSocietes(societes, ["c"], ["c", "b", "a"], "fr");
    expect(ids(o.epinglees)).toEqual(["c"]);
    expect(ids(o.recentes)).toEqual(["b", "a"]);
    expect(ids(o.autres)).toEqual(["z", "d"]);
    const toutes = [...o.epinglees, ...o.recentes, ...o.autres].map((x) => x.id);
    expect(new Set(toutes).size).toBe(societes.length);
    expect(toutes).toHaveLength(societes.length);
  });

  it("sans épingle ni récente, toutes de A à Z", () => {
    const o = ordreDesSocietes(societes, [], [], "fr");
    expect(o.epinglees).toEqual([]);
    expect(o.recentes).toEqual([]);
    expect(ids(o.autres)).toEqual(["a", "z", "b", "c", "d"]);
  });

  it("ignore un identifiant inconnu et une répétition", () => {
    const o = ordreDesSocietes(societes, ["x", "d", "d"], ["y", "d", "b"], "fr");
    expect(ids(o.epinglees)).toEqual(["d"]);
    expect(ids(o.recentes)).toEqual(["b"]);
  });

  it("la recherche ignore accents et casse", () => {
    expect(plier("Société Générale")).toBe("societe generale");
  });
});

describe("les sociétés que suit un écran", () => {
  const dossiers = [{ id: "a" }, { id: "b" }];
  it("une société nommée par l'en-tête : elle seule", () => {
    expect(societesMontrees({ societeAffichee: "b", dossiers, tenantId: "a" })).toEqual(["b"]);
  });
  it("« Toutes les sociétés » : toutes", () => {
    expect(societesMontrees({ societeAffichee: null, dossiers, tenantId: "a" })).toEqual([
      "a",
      "b",
    ]);
  });
  it("sans liste de dossiers : le dossier ouvert", () => {
    expect(societesMontrees({ societeAffichee: null, dossiers: [], tenantId: "a" })).toEqual(["a"]);
  });
});
