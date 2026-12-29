/**
 * Les mots de fabrication restent à l'atelier.
 *
 * « Socle », « pack », « corpus », « jeton », « gouverné » nomment des pièces du
 * produit, pas des choses que connaît une personne qui tient une comptabilité.
 * L'écran dit « Malica », « les règles en vigueur », « le calendrier fiscal »,
 * « les textes en vigueur », « la pièce ».
 *
 * La tour de contrôle (`tour.*`) parle à ceux qui fabriquent : elle garde leurs mots.
 */
import { describe, expect, it } from "vitest";

import { LOCALES, MESSAGES, type Locale } from "../messages.ts";

/** Un mot entier, dans toute écriture : le `\b` de JavaScript ne voit pas l'arabe. */
const mot = (alternatives: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alternatives})(?![\\p{L}\\p{N}_])`, "iu");

const INTERDITS: Record<Locale, RegExp> = {
  fr: mot("socles?|packs?|corpus|jetons?|gouvernée?s?"),
  en: mot("socles?|packs?|corpus|tokens?|governed"),
  // « رمز » seul reste permis : c'est aussi le code d'un pays ou d'une taxe.
  ar: mot("(?:[وفبكل]?ال|لل)?(?:سوكل|حزمة|حزم|مدوّ?نة)|خطة (?:ال)?رموز.*"),
};

/** Où le mot dit autre chose, et quoi. */
const EXCEPTIONS: Record<string, string> = {
  "ar/cab.confrere.lettre.aide": "« مدونة » : le code des devoirs professionnels de l'OECT",
  "ar/cab.confrere.lettre.modele": "« مدونة » : le code des devoirs professionnels de l'OECT",
};

const horsDeLaTour = (locale: Locale) =>
  Object.entries(MESSAGES[locale]).filter(([cle]) => !cle.startsWith("tour."));
/** Une variable n'est pas un mot de la phrase. */
const sansVariables = (texte: string) => texte.replace(/\{\w+\}/g, "");

describe("les mots de fabrication ne paraissent pas à l'écran", () => {
  it("l'épreuve reconnaît ce qu'elle interdit, et rien d'autre", () => {
    for (const texte of ["Le Socle propose", "le taux du pack.", "plan de jetons", "taux gouverné"])
      expect(INTERDITS.fr.test(texte), texte).toBe(true);
    for (const texte of ["Gouvernance", "le code des devoirs"])
      expect(INTERDITS.fr.test(texte), texte).toBe(false);
    for (const texte of ["اقترح السوكل قيدًا", "من الحزمة:", "خطة الرموز", "في المدوّنة"])
      expect(INTERDITS.ar.test(texte), texte).toBe(true);
    expect(INTERDITS.ar.test("رمز البلد")).toBe(false);
  });

  it.each(LOCALES)(
    "« %s » : aucune phrase hors de la tour, sauf les exceptions nommées",
    (locale) => {
      const fautes = horsDeLaTour(locale)
        .filter(([, texte]) => INTERDITS[locale].test(sansVariables(texte)))
        .map(([cle]) => `${locale}/${cle}`);
      const nommees = Object.keys(EXCEPTIONS).filter((k) => k.startsWith(`${locale}/`));
      // Égalité, pas inclusion : une exception qui ne sert plus se retire.
      expect(fautes.sort()).toEqual(nommees.sort());
    },
  );
});
