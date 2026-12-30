/**
 * Où aller après la connexion. Deux destinations admises en dehors de l'accueil : la page
 * d'invitation, qui ramène le contact à son lien, et celle qui prouve l'adresse, dont le lien
 * attend dans l'onglet. Une
 * `suite` libre ferait de l'écran de connexion un tremplin vers n'importe
 * quelle adresse.
 */
const SUITES = ["/invitation", "/confirmer-adresse"] as const;

export interface SuiteApresConnexion {
  suite?: (typeof SUITES)[number];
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
  const suite = SUITES.find((s) => s === search["suite"]);
  return {
    ...(suite ? { suite } : {}),
    ...(search["mode"] === "signup" || search["mode"] === "forgot" ? { mode: search["mode"] } : {}),
    ...(typeof search["offre"] === "string" && FORME_D_UN_CODE_D_OFFRE.test(search["offre"])
      ? { offre: search["offre"] }
      : {}),
    ...(search["nature"] === "cabinet" ? { nature: "cabinet" as const } : {}),
  };
}
