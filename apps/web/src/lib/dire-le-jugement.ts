/**
 * La raison d'un jugement, dans la langue de la personne.
 *
 * Le serveur range les clés et leurs valeurs (`@malica/socle/phrase`), à côté de la phrase
 * française. L'écran dit les clés ; il ne rend la phrase française que pour un jugement d'avant
 * elles, ou d'un serveur plus récent que l'application installée, dont il ne connaît pas la clé.
 */
import { clesCitees, direLesPhrases, type Dit } from "@malica/socle/phrase";

import type { Locale, MessageKey } from "@/i18n";

import { libelleDuChamp } from "./champ-lisible";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Les champs à compléter (`champMetier`, propose-ecriture.ts), par leur libellé. */
const CHAMPS_METIER: Record<string, MessageKey> = {
  date: "pme.extract.date",
  emetteur: "pme.extract.issuer",
  devise: "cab.champ.devise",
  type: "cab.champ.sens",
  lignes: "jugement.champ.lignes",
  totaux: "jugement.champ.totaux",
};

export function direLeJugement(
  dites: readonly Dit[] | undefined,
  enFrancais: string,
  { t, locale }: { t: T; locale: Locale },
): string {
  // Une clé inconnue de ce dictionnaire se rend telle quelle : c'est à cela qu'on la reconnaît.
  if (!dites?.length || clesCitees(dites).some((cle) => t(cle) === cle)) return enFrancais;
  return direLesPhrases(dites, {
    langue: locale,
    dire: t,
    champ: (chemin) => {
      const metier = CHAMPS_METIER[chemin];
      return metier ? t(metier) : libelleDuChamp(chemin, t);
    },
  });
}
