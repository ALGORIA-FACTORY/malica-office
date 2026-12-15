/**
 * La page Clients de la comptabilité : ce que chaque ligne dit, et les filtres
 * « ce qui reste à faire ». Des fonctions pures, lues par la page et testées
 * seules ; tout ce qu'elles lisent vient de la base.
 */
import type {
  ClientSummary,
  EtatDuClient,
  FicheCourante,
  MandatHonoraires,
} from "@malica/socle/ports/repositories";
import type { MessageKey } from "@malica/socle/messages";

export type FiltreClients = "tous" | "fiche" | "relancer" | "sanscollab" | "sansabo";

/**
 * L'ordre de la maquette du 13 décembre 2026 : Tous, Fiche à compléter, Dirigeant, Sans
 * collaborateur, Abonnement. Les honoraires ont leur page (`/cabinet/honoraires`).
 */
const FILTRES: readonly FiltreClients[] = ["tous", "fiche", "relancer", "sanscollab", "sansabo"];

/** Ce qui relève de la comptabilité externe (honoraires, abonnement) : hors de la comptabilité interne. */
const FILTRES_DE_L_EXTERNE: readonly FiltreClients[] = ["sansabo"];

/** Les filtres de la page : la comptabilité interne ne tient ni honoraires ni abonnement (D-03). */
export function filtresDe(interne: boolean): FiltreClients[] {
  return FILTRES.filter((f) => !interne || !FILTRES_DE_L_EXTERNE.includes(f));
}

/**
 * La comptabilité peut proposer de payer l'abonnement du client : elle l'a amené sur Malica, l'a
 * repris, ou tient le mandat accepté d'une société venue seule, qui accepte (règles des
 * 23 novembre, 3 et 13 décembre 2026). L'origine vient de la base
 * (`facturation.origine_pour_la_comptabilite`), jamais d'une règle d'écran.
 */
export function peutAttribuer(e: Pick<EtatDuClient, "origine"> | undefined): boolean {
  return (
    e?.origine === "invitee_par_nous" || e?.origine === "reprise" || e?.origine === "inscrite_seule"
  );
}

/** Venue seule et sans abonnement payé par nous : elle paie le sien, on peut proposer de le prendre. */
export function payeeParLaSociete(e: Pick<EtatDuClient, "origine" | "accesStatut"> | undefined) {
  return e?.origine === "inscrite_seule" && !e.accesStatut;
}

/** Pourquoi la comptabilité ne propose pas d'abonnement : le message exact de son état (D-01). */
export function messageDeLOrigine(e: Pick<EtatDuClient, "origine"> | undefined): MessageKey | null {
  switch (e?.origine) {
    case "sans_mandat_accepte":
      return "refus.abonnement.sans_mandat_accepte";
    case "mandat_non_accepte":
      return "cab.cli.abo.mandatNonAccepte";
    default:
      return null;
  }
}

/**
 * L'étiquette de l'en-tête du dossier : le comptable interne n'a pas de mandat, il lit
 * « comptabilité interne » (re-test D du 3 décembre, D-03) ; sinon le mandat, actif ou archivé.
 * Un mandat seulement demandé n'est pas archivé : il attend la société.
 */
export function etiquetteDuMandat(
  e: Pick<EtatDuClient, "origine"> | undefined,
  enArchive: boolean,
  demande = false,
): MessageKey {
  if (e?.origine === "interne") return "cab.cli.bandeau.interne";
  if (demande) return "cab.cli.mandat.attenteSociete";
  return enArchive ? "cab.dos.mandat.archive" : "cab.cli.bandeau.actif";
}

/** Une fiche est complète quand le calendrier fiscal peut en naître. */
export function ficheComplete(f: FicheCourante | null | undefined): boolean {
  return Boolean(f?.regimeImposition && f.regimeTva && f.clotureExercice && f.formeJuridique);
}

/** Le dirigeant n'est pas venu : invitation en attente, expirée, ou jamais envoyée. */
function aRelancer(e: EtatDuClient | undefined): boolean {
  return Boolean(e && !e.dirigeantPresent);
}

/**
 * Aucun abonnement que la comptabilité paie ou propose, ni par la licence partagée — et elle
 * pourrait en proposer un : l'abonnement d'une société venue seule n'est pas à faire (D-01).
 */
function sansAbonnementCouvert(e: EtatDuClient | undefined, parLaLicence?: string | null): boolean {
  return !e?.accesStatut && !parLaLicence && peutAttribuer(e) && !payeeParLaSociete(e);
}

export interface LigneClient {
  client: ClientSummary;
  etat: EtatDuClient | undefined;
  fiche: FicheCourante | null | undefined;
  mandat: MandatHonoraires | undefined;
  /**
   * L'offre qui couvre déjà la licence partagée, payée par la comptabilité
   * pour une autre société du même dirigeant ; `null` sinon.
   */
  parLaLicence?: string | null;
  /** Le collaborateur affecté, nommé ; `null` : personne ; absent : pas encore lu. */
  collaborateur?: string | null;
}

export function correspond(l: LigneClient, filtre: FiltreClients): boolean {
  switch (filtre) {
    case "relancer":
      return aRelancer(l.etat);
    case "fiche":
      return l.fiche !== undefined && !ficheComplete(l.fiche);
    case "sanscollab":
      return l.collaborateur === null && l.client.engagementStatus !== "propose";
    case "sansabo":
      return sansAbonnementCouvert(l.etat, l.parLaLicence);
    default:
      return true;
  }
}

export interface GroupeDeClients {
  /** La licence partagée, ou `null` : une société seule sous sa licence. */
  licenceId: string | null;
  titulaire: string | null;
  lignes: LigneClient[];
}

/**
 * Les lignes regroupées par propriétaire principal : les sociétés qui
 * partagent une licence se suivent sous son nom ; les autres restent seules.
 * L'ordre d'arrivée est gardé.
 */
export function regrouperParProprietaire(lignes: readonly LigneClient[]): GroupeDeClients[] {
  const parLicence = new Map<string, LigneClient[]>();
  for (const l of lignes) {
    const id = l.etat?.licenceId;
    if (id) parLicence.set(id, [...(parLicence.get(id) ?? []), l]);
  }
  const groupes: GroupeDeClients[] = [];
  const vus = new Set<string>();
  for (const l of lignes) {
    const id = l.etat?.licenceId ?? null;
    if (id && (parLicence.get(id)?.length ?? 0) > 1) {
      if (vus.has(id)) continue;
      vus.add(id);
      groupes.push({
        licenceId: id,
        titulaire: l.etat?.titulaireNom ?? null,
        lignes: parLicence.get(id)!,
      });
    } else {
      groupes.push({ licenceId: null, titulaire: null, lignes: [l] });
    }
  }
  return groupes;
}

/** Ce que la comptabilité règle chaque mois : les seuls abonnements actifs. */
function rangDe(
  code: string | null | undefined,
  offres: ReadonlyArray<{ code: string; rang: number }>,
) {
  return offres.find((o) => o.code === code)?.rang ?? 0;
}

/**
 * L'offre dont le client jouit : celle que la comptabilité paie, ou celle,
 * plus haute, où le dirigeant est monté à sa charge (le forfait de la licence).
 */
export function offreActuelle(
  e: EtatDuClient | undefined,
  offres: ReadonlyArray<{ code: string; rang: number }>,
): string | null {
  if (!e) return null;
  return rangDe(e.forfaitOffre, offres) > rangDe(e.accesOffre, offres)
    ? e.forfaitOffre
    : e.accesOffre;
}

/** L'effet d'un choix d'offre, avant de l'enregistrer. */
export type EffetDuChoix =
  | "a_proposer"
  | "attente_dirigeant"
  | "attente_reponse"
  | "montee"
  | "descente"
  | "actuelle"
  | "prise_en_charge"
  | "couvrir";

export function effetDuChoix(
  e: EtatDuClient | undefined,
  choix: string,
  offres: ReadonlyArray<{ code: string; rang: number }>,
): EffetDuChoix {
  if (!e?.accesStatut) return e?.dirigeantPresent ? "couvrir" : "a_proposer";
  // Proposée : elle attend l'arrivée du dirigeant, ou sa réponse s'il est là (3.7).
  if (e.accesStatut === "propose")
    return e.dirigeantPresent ? "attente_reponse" : "attente_dirigeant";
  // L'offre que la comptabilité paie, ou celle où le client est monté à sa
  // charge : on ne « monte » pas vers ce qu'il a déjà (recette du 11 novembre, 1.2).
  if (choix === e.accesOffre) return "actuelle";
  // Monté à sa charge au-dessus de ce que la comptabilité paie : elle peut prendre son offre en
  // charge (recette du 13 novembre, B7) ; au-dessous de ce qu'elle paie, rien à reprendre.
  if (choix === offreActuelle(e, offres)) {
    return rangDe(choix, offres) > rangDe(e.accesOffre, offres) ? "prise_en_charge" : "actuelle";
  }
  return rangDe(choix, offres) > rangDe(e.accesOffre, offres) ? "montee" : "descente";
}

/** Pour chaque société sans abonnement à elle : l'offre payée sur sa licence partagée. */
export function couverturesParLicence(lignes: readonly LigneClient[]): LigneClient[] {
  const payee = new Map<string, string>();
  for (const l of lignes) {
    if (l.etat?.licenceId && l.etat.accesStatut === "actif" && l.etat.accesOffre) {
      payee.set(l.etat.licenceId, l.etat.accesOffre);
    }
  }
  return lignes.map((l) =>
    !l.etat?.accesStatut && l.etat?.licenceId && payee.has(l.etat.licenceId)
      ? { ...l, parLaLicence: payee.get(l.etat.licenceId)! }
      : l,
  );
}

/** Ce qui reste à faire pour un client, le plus pressant d'abord (colonne « À faire »). */
export type AFaire =
  | "attenteSociete"
  | "fiche"
  | "inviter"
  | "expiree"
  | "relancer"
  | "aboEnAttente"
  | "aboNonCouvert"
  | "superviser"
  | "aJour";

export function aFaire(l: LigneClient): AFaire {
  if (l.client.engagementStatus === "propose") return "attenteSociete";
  if (l.fiche !== undefined && !ficheComplete(l.fiche)) return "fiche";
  const e = l.etat;
  if (e && !e.dirigeantPresent) {
    if (!e.invitationEmail) return "inviter";
    return e.invitationExpiree ? "expiree" : "relancer";
  }
  if (e?.accesStatut === "propose") return "aboEnAttente";
  if (sansAbonnementCouvert(e, l.parLaLicence)) return "aboNonCouvert";
  if (l.client.aTraiter > 0) return "superviser";
  return "aJour";
}
