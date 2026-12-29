/**
 * Distinguer un refus délibéré d'une panne.
 *
 * Le produit met ses règles métier dans la base, sous forme de déclencheurs :
 * « un compte collectif reçoit des tiers, pas des sous-comptes », « le rôle
 * n'admet que la classe 4 », « ce compte existe déjà dans le plan livré ». Ces
 * messages sont écrits POUR l'utilisateur, et ils sont souvent meilleurs que ce
 * qu'un écran saurait dire — ils nomment le compte, proposent la sortie.
 *
 * Les renvoyer tous serait pourtant une faute : le message d'une contrainte
 * PostgreSQL non interceptée dit « rompt la contrainte unique
 * « auxiliaires_tenant_id_nature_code_key » », ce qui livre un nom de table et
 * un nom d'index à qui n'a rien demandé.
 *
 * La frontière est nette et vérifiable. Un `raise exception ... using errcode`
 * écrit par nous ne renseigne NI `constraint`, NI `table`, NI `column` — ces
 * champs ne sont peuplés que par les violations que PostgreSQL détecte
 * lui-même. Un message sans eux est donc un message que quelqu'un a rédigé ;
 * un message avec eux est une fuite en puissance.
 */

import { estUnRefusParCle, refusAvecValeurs } from "@malica/socle/refus-a-dire";

/**
 * La clé d'un refus qui n'a pas su se dire : un `raise` qui lève une phrase au
 * lieu d'une clé `refus.*`. Règle du dirigeant (6 novembre 2026) : aucun
 * texte technique ne part vers l'écran — ni phrase française brute (R12), ni
 * écho de la saisie. L'écran dit cette clé dans la langue de la personne ; le
 * détail reste au serveur (`detailTechnique`, étape `rpc` du journal).
 */
export const REFUS_SANS_CLE = "refus.inattendu";

/** Ce que l'appelant a envoyé n'a pas la forme attendue. */
const REFUS_DE_SAISIE = "refus.saisie.mal_formee";

/** L'objet demandé n'existe pas, ou pas pour l'appelant : `refus.introuvable[.<objet>]`. */
const CLE_D_INTROUVABLE = /^refus\.introuvable(\.[a-z_]+)?$/;

/** Les codes que nos déclencheurs emploient pour refuser. */
const CODES_DE_REFUS = new Set([
  "23505", // unique_violation        — « ce compte existe déjà »
  "23503", // foreign_key_violation   — « ce rattachement n'existe pas »
  "23514", // check_violation         — « ce rôle n'admet que la classe 4 »
  "22023", // invalid_parameter_value — « choisissez la juridiction »
  "P0002", // no_data_found           — « aucun compte relié à ce rôle »
  "42501", // insufficient_privilege  — « ce compte est officiel »
  "40001", // serialization_failure   — « un autre export vient d'être produit : recommencez »
]);

/**
 * Les SQLSTATE applicatifs qui ne portent un refus QUE par sa clé : `MLM05` (les refus de fiscalité) et `P0003`
 * (`refus.referentiel.ambigu`). Ils ne passent que si le message est une clé `refus.*` : un `P0003` du moteur
 * (« query returned more than one row ») n'est pas un refus, c'est une panne, et ne se montre pas.
 */
const CODES_DE_REFUS_PAR_CLE = new Set(["MLM05", "P0003"]);

/**
 * Les règles de la base qui se nomment dans leur message, et la clé qui les
 * dit (`@malica/socle/messages`, en fr, en et ar).
 */
const REGLES_NOMMEES: Readonly<Record<string, string>> = {
  chk_ecr_4eyes: "refus.supervision.second_regard",
};

/**
 * Les codes dont un dépôt dit qu'une saisie n'a pas la forme attendue. Ils se lèvent sans SQLSTATE,
 * comme « piece.not_found » ; les deux sortaient en « erreur interne ».
 */
const SAISIES_HORS_FORME: ReadonlySet<string> = new Set([
  REFUS_DE_SAISIE,
  "corpus.jour_invalide",
  "notifications.invalides",
  "profil.cote_invalide",
  "rangement.invalide",
]);

interface ErreurPostgres {
  code?: string;
  message?: string;
  constraint?: string;
  table?: string;
  column?: string;
  /** La fonction du moteur qui a levé l'erreur ; absente quand c'est l'API qui refuse. */
  routine?: string;
}

/** Un `raise` de nos fonctions passe toujours par là. */
const ROUTINE_D_UN_RAISE = "exec_stmt_raise";

/**
 * Les refus que PostgreSQL rédige lui-même — et que nous réécrivons.
 *
 * Deux erreurs sont de vrais refus adressés à l'appelant, mais aucun de nos
 * déclencheurs ne les lève : c'est le moteur qui parle, dans SA langue et avec
 * SES noms. « valeur en entrée invalide pour le enum app.validation_mode_t »
 * livre un schéma et un type ; « rompt la contrainte d'exclusion
 * "fiches_sans_chevauchement" » livre un nom de contrainte. Les taire rendait
 * `500 « erreur interne »` pour une faute de saisie (famille D29) ; les répéter
 * serait la fuite que ce fichier existe pour empêcher.
 *
 * Alors on les traduit : notre CLÉ, que l'écran dit dans la langue de la
 * personne (audit du 1er novembre 2026 : ces phrases partaient en français à
 * un écran arabe), et d'elles on ne retient que ce qui vient déjà de
 * l'appelant — la valeur qu'il a proposée, qui suit la clé (`refusAvecValeurs`).
 *
 * La langue des messages de PostgreSQL suit la locale du serveur : français
 * sur le poste, anglais sur le staging. L'extraction accepte donc les deux
 * ponctuations, et se replie sur une phrase sans valeur plutôt que d'en
 * inventer une.
 */
const TRADUCTIONS: Record<string, (e: ErreurPostgres) => string> = {
  // cardinality_violation - `mon_forfait` sans organisation, pour quelqu'un qui
  // en tient plusieurs (sentinelle du 21 octobre 2026 : 500).
  "21000": () => "refus.moteur.organisation_a_preciser",
  // invalid_text_representation — un mode de validation qui n'existe pas, une
  // date illisible, un identifiant tronqué.
  "22P02": (e) => {
    const m = /(?:«\s*(.*?)\s*»|"(.*?)")\s*$/.exec(e.message ?? "");
    const valeur = (m?.[1] ?? m?.[2])?.trim();
    return valeur
      ? refusAvecValeurs("refus.moteur.valeur_non_admise", { valeur })
      : "refus.moteur.une_valeur_non_admise";
  },
  // exclusion_violation — deux versions datées se chevauchent : une fiche
  // fiscale réécrite à la date où commence déjà la précédente, par exemple.
  "23P01": () => "refus.moteur.periode_couverte",
  // Campagne du 21 octobre 2026 (ANO-036) : ces refus du moteur sortaient en 500.
  // not_null_violation — un champ requis manque.
  "23502": () => "refus.moteur.valeur_obligatoire",
  // string_data_right_truncation — un texte plus long que la colonne.
  "22001": () => "refus.moteur.texte_trop_long",
  // numeric_value_out_of_range — un montant ou une quantité hors limites.
  "22003": () => "refus.moteur.nombre_hors_limites",
  // invalid_datetime_format, datetime_field_overflow — une date illisible.
  "22007": () => "refus.moteur.date_illisible",
  "22008": () => "refus.moteur.date_inexistante",
  // character_not_in_repertoire, untranslatable_character — un octet nul.
  "22021": () => "refus.moteur.caractere_illisible",
  "22P05": () => "refus.moteur.caractere_illisible",
};

/**
 * Rend le message si l'erreur est un refus rédigé, `null` sinon.
 *
 * `null` ne veut pas dire « tout va bien » : il veut dire « cette erreur n'a pas
 * été écrite pour être lue par un utilisateur », et l'appelant doit alors
 * répondre comme pour n'importe quelle panne.
 */
export function refusLisible(erreur: unknown): string | null {
  if (typeof erreur !== "object" || erreur === null) return null;
  const e = erreur as ErreurPostgres;

  if (erreur instanceof Error && SAISIES_HORS_FORME.has(erreur.message)) return REFUS_DE_SAISIE;
  // Un dépôt qui lève une clé sans SQLSTATE refuse aussi : la clé est écrite pour l'écran.
  if (!e.code)
    return erreur instanceof Error && estUnRefusParCle(erreur.message) ? erreur.message : null;

  // Traduit avant tout filtre : on ne répète jamais la phrase du moteur, donc
  // les champs qu'il a peuplés ne menacent rien ici.
  const traduire = TRADUCTIONS[e.code];
  if (traduire) return traduire(e);

  if (CODES_DE_REFUS_PAR_CLE.has(e.code))
    return estUnRefusParCle(e.message ?? "") ? e.message! : null;

  if (!CODES_DE_REFUS.has(e.code)) return null;

  /*
   * Recette du 20 octobre 2026 : « new row violates row-level security policy
   * for table … » s'affichait tel quel (invitations, écritures). C'est un
   * refus — la personne n'a pas ce droit sur ce dossier —, mais la phrase est
   * celle du moteur et nomme une table. On dit le refus, pas la table.
   */
  if (e.code === "42501" && /row-level security|sécurité au niveau ligne/i.test(e.message ?? ""))
    return "refus.geste.non_permis";

  /*
   * Un DROIT refusé sur une table ou une vue n'est pas un refus adressé à
   * l'appelant : aucun client n'écrit plus une table en direct (lot 6, toute
   * écriture par une porte), et une requête qui bute sur un droit est un
   * chemin de l'API qui a oublié sa porte. C'est une panne : elle va au
   * journal, et la phrase du moteur — qui nomme la table — ne sort pas.
   */
  if (
    e.code === "42501" &&
    /^(permission denied for|droit refusé pour|permission refusée pour) /i.test(e.message ?? "")
  )
    return null;

  // Un refus qui se dit par sa clé (« refus.plan.compte_livre?compte=401 ») :
  // la base l'a rédigé pour l'écran, qui le dit dans la langue de la personne.
  if (estUnRefusParCle(e.message ?? "")) return e.message!;

  // Deux gestes simultanés : notre `raise` dit lequel par sa clé (ci-dessus) ;
  // celui du moteur nomme ses verrous, et ne se montre pas.
  if (e.code === "40001") return "refus.moteur.recommencez";

  // Peuplés par PostgreSQL, jamais par un `raise` : c'est la signature d'une
  // violation détectée par le moteur, dont le message porte des noms internes.
  if (e.constraint || e.table || e.column) {
    // Un doublon détecté par un index unique reste un refus lisible — sans
    // le nom de l'index (recette : « ce compte existe déjà » rendait un 500).
    if (e.code === "23505") return "refus.moteur.existe_deja";
    // Campagne du 21 octobre 2026 (ANO-036) : une famille, une catégorie ou
    // un compte inconnus, une valeur hors de la liste admise, une valeur
    // obligatoire absente sortaient en 500. Ce sont des fautes de saisie :
    // notre phrase, jamais le nom de la contrainte.
    if (e.code === "23503") return "refus.moteur.rattachement_absent";
    if (e.code === "23514") return "refus.moteur.une_valeur_non_admise";
    return null;
  }

  // Le moteur a buté sur la forme d'une valeur (un texte là où il attendait une liste) : ce n'est
  // pas une règle à nous, c'est une saisie hors forme.
  if (e.code === "22023" && e.routine && e.routine !== ROUTINE_D_UN_RAISE) return REFUS_DE_SAISIE;

  const message = e.message?.trim();
  if (!message) return null;
  // Une règle de la base qui se nomme en tête de son message (« chk_… : »)
  // se dit par sa phrase, jamais par son nom (recette du cabinet, ANO-CAB-005).
  const regle = /^(\w+) :/.exec(message)?.[1];
  return (regle && REGLES_NOMMEES[regle]) ?? REFUS_SANS_CLE;
}

/**
 * Ce que le journal garde d'une erreur que l'écran ne voit pas : son SQLSTATE
 * et son NOM — jamais son message, qui peut citer une valeur de pièce
 * (MEMOIRE-DU-PROJET.md). Rien n'en est rendu à l'appelant.
 */
export function detailTechnique(erreur: unknown): { code_pg: string | null; erreur: string } {
  const code = (erreur as { code?: unknown } | null)?.code;
  return {
    code_pg: typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : null,
    erreur: erreur instanceof Error ? erreur.name : typeof erreur,
  };
}

/**
 * L'objet demandé n'existe pas — ou n'est pas visible pour l'appelant.
 *
 * Les dépôts lèvent `piece.not_found`, `organisation.introuvable`… : des
 * codes, pas des phrases. Ils sortaient en 500 « erreur interne » (recette du
 * 20 octobre 2026, pièce d'un autre dossier ou inexistante). Ce n'est pas
 * une panne : c'est un 404, et l'on ne distingue pas « n'existe pas » de
 * « pas pour vous » — distinguer les deux renseignerait un curieux.
 */
export function introuvableLisible(erreur: unknown): string | null {
  if (!(erreur instanceof Error)) return null;
  // La base le dit par sa clé, qui nomme l'objet (« refus.introuvable.piece ») :
  // un 404 comme les autres, dans la langue de la personne.
  if (CLE_D_INTROUVABLE.test(erreur.message)) return erreur.message;
  // Les dépôts écrivent aussi « … introuvable ou non autorisé(e) » : une pièce
  // d'autrui ou le conseil sur un dossier étranger sortaient en 500 (ANO-036).
  return /^[a-z_]+\.(not_found|introuvable)$/.test(erreur.message) ||
    /\bintrouvable ou non autoris/.test(erreur.message)
    ? "refus.introuvable"
    : null;
}
