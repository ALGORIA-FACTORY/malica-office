/**
 * Les secrets d'appareil que la coque présente à la connexion.
 *
 * L'API reconnaît un appareil d'où une personne s'est déjà connectée : il garde l'accès au compte
 * quand un inconnu y multiplie les mots de passe faux. Le navigateur porte ce secret dans un cookie
 * que la page ne lit pas ; la coque n'envoie pas de cookie, elle le range donc ici.
 *
 * Il ne connecte personne et survit à la déconnexion : c'est l'appareil qui est connu, pas la
 * session. Un par compte. Un stockage qui se dérobe n'empêche jamais d'entrer.
 */
import { CIBLE_COQUE, estNatif } from "@/capabilities/coque";

import { rangementPreferences, stockageDeLaPage, type Rangement } from "./jetons";

const CLE = "malica.appareils-connus";

export interface AppareilsConnus {
  lire(email: string): Promise<string | null>;
  retenir(email: string, secret: string): Promise<void>;
}

const cleDuCompte = (email: string) => email.trim().toLowerCase();

export function appareilsSur(rangement: Rangement): AppareilsConnus {
  async function tous(): Promise<Record<string, unknown>> {
    try {
      const lu: unknown = JSON.parse((await rangement.lire(CLE)) ?? "{}");
      return lu && typeof lu === "object" && !Array.isArray(lu)
        ? (lu as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {
    async lire(email) {
      const secret = (await tous())[cleDuCompte(email)];
      return typeof secret === "string" ? secret : null;
    },
    async retenir(email, secret) {
      try {
        await rangement.ecrire(
          CLE,
          JSON.stringify({ ...(await tous()), [cleDuCompte(email)]: secret }),
        );
      } catch {
        // Rien de retenu : l'appareil comptera comme inconnu, et la connexion reste possible.
      }
    },
  };
}

/** `null` dans un navigateur : son cookie suffit, et la connexion part sans rien attendre. */
export function appareilsConnus(): AppareilsConnus | null {
  if (!CIBLE_COQUE) return null;
  return appareilsSur(estNatif() ? rangementPreferences() : stockageDeLaPage);
}
