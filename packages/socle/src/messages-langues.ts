/**
 * Les langues de l'interface : leur code, leur nom, leur sens d'écriture.
 * Sans aucun libellé : l'écran les lit avant d'avoir chargé un dictionnaire.
 */

export const LOCALES = ["fr", "en", "ar"] as const;
export type Locale = (typeof LOCALES)[number];

export const LOCALE_NAMES: Record<Locale, string> = {
  fr: "Français",
  en: "English",
  ar: "العربية",
};

export const RTL_LOCALES: readonly Locale[] = ["ar"];

/**
 * Les formes de nombre que l'arabe ajoute à une phrase à nombre (`clé#other`).
 * Deux, quelques-uns (3 à 10) et beaucoup (11 à 99) sont exigés : une forme
 * oubliée ne compile pas. Zéro ne s'écrit que là où la forme générale
 * (« 0 وثيقة ») ne conviendrait pas.
 */
export type FormesArabes<Cle extends string> = {
  [
    K in Cle as K extends `${infer Base}#other` ? `${Base}#${"two" | "few" | "many"}` : never
  ]: string;
} & {
  [K in Cle as K extends `${infer Base}#other` ? `${Base}#zero` : never]?: string;
};
