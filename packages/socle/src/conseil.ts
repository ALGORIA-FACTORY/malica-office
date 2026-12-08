/**
 * Le conseil, côté texte : ce que le client lit quand le cabinet a décidé.
 *
 * ============================================================== POURQUOI ICI
 *
 * Le cabinet décide dans SA langue ; le client lit dans LA SIENNE. Le message
 * qui part dans le fil du client se compose donc à partir de la langue rangée
 * sur l'arbitrage, pas de celle de l'écran qui décide. Ce module est pur —
 * pas de React, pas d'appel — pour que l'écran du cabinet et le serveur qui
 * répond aux clients composent exactement les mêmes phrases.
 */
import { remplirLeGabarit } from "./gabarit.ts";
import { MESSAGES, type Locale, type MessageKey } from "./messages.ts";
import type { Arbitrage, DecisionArbitrage, SourceCitee } from "./ports/repositories.ts";

const LANGUE_PAR_DEFAUT: Locale = "fr";

/** La langue d'un client telle que le conseil la parle : fr, en ou ar, le français sinon. */
export function langueDuClient(langue: string | null | undefined): Locale {
  return langue === "en" || langue === "ar" ? langue : LANGUE_PAR_DEFAUT;
}

/** Dire une clé dans une langue : `texte` au serveur, le dictionnaire chargé à l'écran. */
export type Dire = (
  langue: string | null | undefined,
  cle: MessageKey,
  vars?: Record<string, string | number>,
) => string;

/**
 * Le même rendu que `t()`, hors React, sur les dictionnaires qu'on lui donne :
 * la variante plurielle si `count` est un nombre, puis les variables.
 *
 * Les dictionnaires sont un paramètre, et non `MESSAGES`, pour que l'écran du
 * cabinet n'embarque pas les trois langues entières (7 décembre 2026 : 340 Ko
 * gzippés en double dans le paquet de la coque) — il passe celles qu'il a chargées.
 */
export function texteDans(
  dictionnaire: (locale: Locale) => Partial<Record<string, string>> | undefined,
  langue: string | null | undefined,
  cle: MessageKey,
  vars?: Record<string, string | number>,
): string {
  const locale = langueDuClient(langue);
  const dict = dictionnaire(locale) ?? {};
  const repli = dictionnaire(LANGUE_PAR_DEFAUT) ?? {};
  let brut: string = dict[cle] ?? repli[cle] ?? cle;
  const n = vars?.["count"];
  if (typeof n === "number") {
    for (const forme of [new Intl.PluralRules(locale).select(n), "other"]) {
      const variante = `${cle}#${forme}`;
      const trouvee = dict[variante] ?? repli[variante];
      if (trouvee !== undefined) {
        brut = trouvee;
        break;
      }
    }
  }
  if (!vars) return brut;
  return remplirLeGabarit(brut, vars);
}

/**
 * Le rendu de `texteDans` sur les dictionnaires entiers du Socle. Sert là où aucun
 * composant ne tourne : un serveur qui range un message.
 */
export const texte: Dire = (langue, cle, vars) =>
  texteDans((locale) => MESSAGES[locale], langue, cle, vars);

/** « code de la TVA art. 9 » — le nom du corpus quand on le connaît, son code sinon. */
export function nomDeLaSource(
  source: SourceCitee,
  noms: Record<string, string>,
  langue: string | null | undefined,
  dire: Dire,
): string {
  const corpus = noms[source.corpus] ?? source.corpus;
  return `${corpus} ${dire(langue, "cab.conseil.corpus.article", { numero: source.numero })}`;
}

/**
 * Ce que le client lira dans son fil après la décision du cabinet.
 *
 *   approuvee — la réponse de Malica, ses sources, et la mention que le
 *               comptable l'a relue. Rien ne part si elle était déjà envoyée.
 *   corrigee  — la réponse du cabinet, précédée de qui parle, suivie de
 *               l'article invoqué s'il y en a un.
 *   ecartee   — une phrase : le comptable préfère en parler de vive voix.
 *
 * `null` dit qu'aucun message n'a à partir.
 */
export function messagePourLeClient(
  arbitrage: Arbitrage,
  decision: DecisionArbitrage,
  reponse: string | null,
  article: string | null,
  noms: Record<string, string>,
  dire: Dire,
): string | null {
  const langue = arbitrage.langue;
  const dejaEnvoyee = arbitrage.statut === "repondue";

  if (decision === "approuvee") {
    if (dejaEnvoyee) return null;
    const lignes = [arbitrage.reponseProposee.trim()];
    if (arbitrage.sources.length > 0) {
      lignes.push(
        dire(langue, "pme.conseil.sources", {
          liste: arbitrage.sources.map((s) => nomDeLaSource(s, noms, langue, dire)).join(" · "),
        }),
      );
    }
    lignes.push(dire(langue, "pme.conseil.relu"));
    return lignes.join("\n\n");
  }

  if (decision === "corrigee") {
    const propre = (reponse ?? "").trim();
    if (!propre) return null;
    const lignes = [
      dire(langue, dejaEnvoyee ? "pme.conseil.correction" : "pme.conseil.duCabinet"),
      propre,
    ];
    const fondement = (article ?? "").trim();
    if (fondement) lignes.push(dire(langue, "pme.conseil.articleInvoque", { article: fondement }));
    return lignes.join("\n\n");
  }

  return dire(langue, "pme.conseil.ecartee");
}

/** Une certitude 0..1, en entier de pourcentage — jamais une décimale à l'écran. */
export function certitudeEnPourcent(certitude: number): number {
  return Math.round(Math.min(Math.max(certitude, 0), 1) * 100);
}
