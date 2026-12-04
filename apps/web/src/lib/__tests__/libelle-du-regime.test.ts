/**
 * Le régime fiscal d'un dossier, dit dans la langue de la personne (recette H, H-02).
 *
 * « Régime réel », « Régime forfaitaire » restaient en français sur les écrans
 * anglais et arabe : le libellé venait tel quel de `ref.regimes_fiscaux`. Chaque
 * régime connu a sa clé du socle ; un régime nouveau au référentiel garde le
 * libellé de la base plutôt que son code.
 */
import { MESSAGES, type MessageKey } from "@malica/socle/messages";
import { remplirLeGabarit } from "@malica/socle/gabarit";
import { describe, expect, it } from "vitest";

import { libelleDuRegime } from "../libelle-du-regime";

const tEn = (langue: "fr" | "en" | "ar") => (k: MessageKey) =>
  remplirLeGabarit(MESSAGES[langue][k] ?? k, {});

/** Les régimes que la juridiction TN porte (20260901210000_la_fiche_fiscale_du_dossier.sql). */
const REGIMES = [
  { axe: "imposition", code: "reel", libelle: "Régime réel" },
  { axe: "imposition", code: "forfaitaire", libelle: "Régime forfaitaire" },
  { axe: "tva", code: "assujetti", libelle: "Assujetti à la TVA" },
  { axe: "tva", code: "non_assujetti", libelle: "Non assujetti à la TVA" },
  { axe: "tva", code: "partiel", libelle: "Assujetti partiel (prorata de déduction)" },
] as const;

describe("le régime se dit dans la langue de l'écran (H-02)", () => {
  it.each(REGIMES)("$axe/$code : le français reste celui de la base", (r) => {
    expect(libelleDuRegime(r, tEn("fr"))).toBe(r.libelle);
  });

  it.each(REGIMES)("$axe/$code : l'arabe ne garde aucun mot latin", (r) => {
    expect(libelleDuRegime(r, tEn("ar"))).not.toMatch(/[A-Za-zÀ-ÿ]/);
  });

  it.each(REGIMES)("$axe/$code : l'anglais n'est pas le français", (r) => {
    expect(libelleDuRegime(r, tEn("en"))).not.toBe(r.libelle);
  });

  it("un régime nouveau au référentiel garde le libellé de la base, jamais son code", () => {
    const nouveau = { axe: "imposition", code: "micro", libelle: "Micro-entreprise" } as const;
    expect(libelleDuRegime(nouveau, tEn("ar"))).toBe("Micro-entreprise");
  });
});
