/**
 * Un échec d'authentification, dit en clair — une seule traduction pour tous les écrans d'entrée
 * (connexion, nouveau mot de passe, confirmation d'adresse).
 *
 * Le port expose un motif typé (`EchecAuth`) : le jour où un motif s'ajoute, le compilateur le
 * signale ici.
 *
 * ============================================ NE PAS ACCUSER L'INNOCENT
 *
 * Le motif « reseau » rendait jadis le même message que « identifiants » : on disait de vérifier
 * un mot de passe juste. Le 3 décembre 2026 (A-02), c'était l'inverse : un refus pour trop
 * d'essais (429) s'affichait comme une panne — « le service ne répond pas, vos identifiants ne
 * sont pas en cause » — faux deux fois. Il a désormais son motif, et l'écran dit pour combien de
 * temps l'accès est suspendu : le délai que le serveur a donné (`Retry-After`), arrondi à la
 * minute au-dessus, dans la langue de l'écran.
 */
import { langueDesNombres } from "@malica/socle/langue-des-nombres";
import { EchecAuth, LONGUEUR_MIN_DU_MOT_DE_PASSE } from "@malica/socle/ports/auth";

import type { useI18n } from "@/i18n";

type Traduire = ReturnType<typeof useI18n>["t"];

/** Une attente lisible : « 45 secondes », « 15 minutes », jamais « 0 minute ». */
export function attenteLisible(secondes: number, locale: string): string {
  const enSecondes = secondes < 60;
  return new Intl.NumberFormat(langueDesNombres(locale), {
    style: "unit",
    unit: enSecondes ? "second" : "minute",
    unitDisplay: "long",
  }).format(enSecondes ? Math.max(1, Math.ceil(secondes)) : Math.ceil(secondes / 60));
}

export function messageTropDEssais(
  attenteSecondes: number | null,
  t: Traduire,
  locale: string,
): string {
  return attenteSecondes
    ? t("auth.error.tooMany", { delai: attenteLisible(attenteSecondes, locale) })
    : t("auth.error.tooMany.sansDelai");
}

/** `repli` : ce que dit l'écran d'un échec qui n'est pas un refus d'authentification. */
export function texteDeLEchecAuth(
  err: unknown,
  t: Traduire,
  locale: string,
  repli: Parameters<Traduire>[0] = "auth.error.generic",
): string {
  if (!(err instanceof EchecAuth)) return t(repli);
  switch (err.motif) {
    case "identifiants":
      return t("auth.error.invalidCredentials");
    case "adresse_prise":
      return t("refus.inscription.adresse_prise");
    case "saisie":
      return t("auth.error.weakPassword", { n: LONGUEUR_MIN_DU_MOT_DE_PASSE });
    case "reseau":
      return t("auth.error.unreachable");
    case "lien_expire":
      return t("auth.reset.expired");
    case "trop_d_essais":
      return messageTropDEssais(err.attenteSecondes, t, locale);
    case "compte_ralenti":
      return err.attenteSecondes
        ? t("refus.connexion.trop_d_essais", {
            duree: attenteLisible(err.attenteSecondes, locale),
          })
        : t("auth.error.tooMany.sansDelai");
    case "reinitialisation_requise":
      return t("refus.connexion.reinitialiser");
    case "trop_de_comptes":
      return t("refus.inscription.trop_de_comptes");
    case "autre_compte":
      return t("refus.adresse.autre_compte");
    case "mot_de_passe":
      return t("refus.adresse.mot_de_passe");
    case "adresse_a_un_autre":
      return t("refus.adresse.prise");
    case "deja_prouvee":
      return t("refus.adresse.deja_prouvee");
  }
}
