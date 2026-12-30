/**
 * Les mots de fabrication restent à l'atelier, et « siège » ne dit qu'une chose.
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

/** Un mot entier, dans toute écriture : le `\b` de JavaScript ne voit pas l’arabe, ni ses voyelles. */
const mot = (alternatives: string) =>
  new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${alternatives})(?![\\p{L}\\p{M}\\p{N}_])`, "iu");

const INTERDITS: Record<Locale, RegExp> = {
  fr: mot("socles?|packs?|corpus|jetons?|gouvernée?s?"),
  en: mot("socles?|packs?|corpus|tokens?|governed"),
  // « رمز » seul reste permis : c'est aussi le code d'un pays ou d'une taxe.
  ar: mot("(?:[وفبكل]?ال|لل)?(?:سوكل|حزمة|حزم|مدوّ?نة)|خطة (?:ال)?رموز.*"),
};

/** Où le mot dit autre chose, et quoi. */
const EXCEPTIONS: Record<string, string> = {
  "fr/pme.assistant.origine.corpus":
    "« Corpus » : l'origine d'une citation, face à « Internet » (décision du dirigeant)",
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

/**
 * « Siège » voulait dire deux choses : l'adresse de la société, et la place d'une
 * personne. Il ne dit plus que l'adresse ; la personne est un « utilisateur », ce
 * qu'elle occupe dans l'offre est une « place ».
 */
describe("« siège » ne dit que l'adresse de la société", () => {
  const SIEGE: Record<Locale, RegExp> = {
    fr: mot("sièges?"),
    en: mot("head offices?|headquarters"),
    ar: mot("[وبل]?المقر|مقر"),
  };
  const ADRESSE: Record<Locale, RegExp> = {
    fr: /adresse du siège/iu,
    en: /(?:head office|registered) address/iu,
    ar: /عنوان المقر/u,
  };
  /** Les champs où l'on écrit cette adresse. */
  const ADRESSES = [
    "cab.cli.champ.adresse",
    "onboarding.adresse",
    "pme.bienvenue.champAdresse",
    "pme.payer.payeur.adresse",
  ];

  it.each(LOCALES)("« %s » : seulement dans « adresse du siège », et partout là", (locale) => {
    const dict = MESSAGES[locale] as Record<string, string>;
    const fautes = Object.entries(dict)
      .filter(([, texte]) => SIEGE[locale].test(texte) && !ADRESSE[locale].test(texte))
      .map(([cle]) => cle);
    expect(fautes).toEqual([]);
    const adresses = Object.keys(dict).filter((cle) => ADRESSE[locale].test(dict[cle]!));
    expect(adresses.sort()).toEqual(ADRESSES);
  });

  it("la rangée des utilisateurs dit la personne dans les trois langues", () => {
    expect(MESSAGES.fr["pme.dossier.sieges"]).toBe("Utilisateurs");
    expect(MESSAGES.en["pme.dossier.sieges"]).toBe("Users");
    expect(MESSAGES.ar["pme.dossier.sieges"]).toBe("المستخدمون");
  });
});
