/**
 * Une phrase que le serveur range et que l'écran dit dans la langue de la personne.
 *
 * Le jugement d'une pièce se garde en base ; la personne qui l'ouvre peut lire l'arabe ou l'anglais.
 * Il range donc la CLÉ du dictionnaire et les valeurs qu'elle cite, et non une phrase française
 * (`refus-a-dire.ts` fait de même pour un refus). Une valeur peut être elle-même une suite de
 * phrases (« À saisir : montant illisible « 12 » »), des champs de la lecture, que l'écran nomme,
 * ou un libellé du référentiel dans ses trois langues.
 *
 * Module pur, sans dictionnaire : il ne connaît que la fonction qui dit une clé.
 */
import type { MessageKey } from "./messages-fr.ts";
import type { Locale } from "./messages-langues.ts";

/** Un libellé du référentiel, dans les trois langues. */
export type ParLangue = Readonly<Record<Locale, string>>;

export interface Phrase {
  readonly cle: MessageKey;
  readonly valeurs?: Readonly<Record<string, ValeurDite>>;
}

/**
 * Une phrase par sa clé ; ou écrite au référentiel dans les trois langues ; ou un texte déjà rédigé
 * (un jugement d'avant les clés).
 */
export type Dit = Phrase | ParLangue | string;

export type ValeurDite =
  | string
  | number
  /** Des phrases, l'une après l'autre. */
  | readonly Dit[]
  /** Des champs de la lecture, par leur chemin (« totals.vat »). */
  | { readonly champs: readonly string[] }
  /** Des libellés du référentiel. */
  | { readonly libelles: readonly ParLangue[] };

/** Ce qu'il faut pour dire : la langue, son dictionnaire, et le nom d'un champ de la lecture. */
export interface Diseur {
  readonly langue: Locale;
  readonly dire: (cle: MessageKey, valeurs?: Record<string, string | number>) => string;
  readonly champ: (chemin: string) => string;
}

/** La ponctuation qui sépare les parties d'une même phrase, et les termes d'une liste. */
const ENTRE_PARTIES: ParLangue = { fr: " ; ", en: "; ", ar: "؛ " };
const ENTRE_TERMES: ParLangue = { fr: ", ", en: ", ", ar: "، " };

function valeur(v: ValeurDite, d: Diseur): string | number {
  if (typeof v !== "object") return v;
  if ("champs" in v) return v.champs.map(d.champ).join(ENTRE_TERMES[d.langue]);
  if ("libelles" in v) return v.libelles.map((l) => l[d.langue]).join(ENTRE_TERMES[d.langue]);
  return v.map((x) => direUne(x, d)).join(ENTRE_PARTIES[d.langue]);
}

function direUne(dit: Dit, d: Diseur): string {
  if (typeof dit === "string") return dit;
  if (!("cle" in dit)) return dit[d.langue];
  const valeurs = Object.entries(dit.valeurs ?? {}).map(([nom, v]) => [nom, valeur(v, d)] as const);
  return d.dire(dit.cle, Object.fromEntries(valeurs));
}

/** Des phrases entières, l'une après l'autre. */
export const direLesPhrases = (dites: readonly Dit[], d: Diseur): string =>
  dites.map((x) => direUne(x, d)).join(" ");

/** Toutes les clés citées, à toute profondeur : l'écran sait s'il les connaît toutes. */
export function clesCitees(dites: readonly Dit[]): MessageKey[] {
  return dites.flatMap((x) =>
    typeof x === "string" || !("cle" in x)
      ? []
      : [
          x.cle,
          ...Object.values(x.valeurs ?? {}).flatMap((v) => (Array.isArray(v) ? clesCitees(v) : [])),
        ],
  );
}
