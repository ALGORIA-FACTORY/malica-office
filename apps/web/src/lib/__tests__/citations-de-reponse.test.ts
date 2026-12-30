import { describe, expect, it } from "vitest";

import type { SourceDeLAssistant } from "@malica/socle/ports/assistant";

import { auxAppels, numeroterLesSources, origineDe, poserLesAppels } from "../citations-de-reponse";

const source = (cle: string, p: Partial<SourceDeLAssistant> = {}): SourceDeLAssistant =>
  ({ cle, genre: "article", titre: cle, objetId: null, ...p }) as SourceDeLAssistant;

describe("les appels de source d'une réponse", () => {
  const texte = "Le taux est de 19 %. Il s'applique à l'encaissement.";
  const fin = texte.indexOf(".") + 1;
  const sources = numeroterLesSources([
    source("ensemble"),
    source("encaissement", { appels: [texte.length] }),
    source("taux", { appels: [fin, texte.length] }),
  ]);

  it("numérote dans l'ordre de lecture, ce qui vaut pour l'ensemble en dernier", () => {
    expect(sources.map((s) => [s.numero, s.source.cle])).toEqual([
      [1, "taux"],
      [2, "encaissement"],
      [3, "ensemble"],
    ]);
  });

  it("pose chaque numéro à sa place, et décale les blocs d'autant", () => {
    const pose = poserLesAppels(texte, sources, [
      { type: "chiffre", apres: fin } as never,
      { type: "chiffre" } as never,
    ]);
    expect(auxAppels(pose.texte)).toEqual([texte.slice(0, fin), 1, texte.slice(fin), 1, 2]);
    expect(pose.blocs.map((b) => b.apres)).toEqual([fin + 1, undefined]);
  });

  it("attend que le texte soit écrit pour poser un appel", () => {
    expect(auxAppels(poserLesAppels(texte.slice(0, 5), sources, []).texte)).toEqual(["Le ta"]);
  });

  it("range chaque source sous son origine, et le reste sous le dossier", () => {
    const genres = ["article", "parametre", "web", "calcul", "connaissances", "piece"] as const;
    expect(genres.map((genre) => origineDe(source("s", { genre })))).toEqual([
      "corpus",
      "corpus",
      "internet",
      "calcul",
      "connaissances",
      "dossier",
    ]);
  });
});
