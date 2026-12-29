/**
 * Où aller après la connexion. UNE seule destination admise en dehors de
 * l'accueil : la page d'invitation, qui ramène le contact à son lien. Une
 * `suite` libre ferait de l'écran de connexion un tremplin vers n'importe
 * quelle adresse.
 */
export interface SuiteApresConnexion {
  suite?: "/invitation";
  /** `forgot` : le courriel d'un compte visé mène droit au nouveau mot de passe. */
  mode?: "signin" | "signup" | "forgot";
  /**
   * L'offre cliquée sur le site (`?offre=solo`). Seule sa FORME est vérifiée ici : le code
   * existe ou non dans la grille de la base, et c'est la base qui le dit plus loin (R4). Il ne
   * fait que présélectionner une offre à l'étape « Votre forfait », jamais la souscrire.
   */
  offre?: string;
  /** « Créer ma comptabilité » sur le site : la création s'ouvre sur un cabinet. */
  nature?: "cabinet";
}

/** Un code d'offre tel que la grille les écrit : minuscules, chiffres, tiret ou souligné. */
const FORME_D_UN_CODE_D_OFFRE = /^[a-z][a-z0-9_-]{1,31}$/;

export function lireSuite(search: Record<string, unknown>): SuiteApresConnexion {
  return {
    ...(search["suite"] === "/invitation" ? { suite: "/invitation" as const } : {}),
    ...(search["mode"] === "signup" || search["mode"] === "forgot" ? { mode: search["mode"] } : {}),
    ...(typeof search["offre"] === "string" && FORME_D_UN_CODE_D_OFFRE.test(search["offre"])
      ? { offre: search["offre"] }
      : {}),
    ...(search["nature"] === "cabinet" ? { nature: "cabinet" as const } : {}),
  };
}
