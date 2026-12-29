/**
 * Ce qu'un appel à l'API peut rendre d'autre qu'une réponse.
 *
 * Trois natures, et l'écran les distingue par l'ORIGINE, jamais par le texte :
 *
 *   ErreurApi      l'API a répondu, et refusé. Son message est écrit par nous,
 *                  pour la personne — ou c'est un code que l'écran traduit.
 *   ErreurReseau   l'API n'a pas répondu : le téléphone est hors ligne, ou le
 *                  serveur injoignable. Rien n'est arrivé jusqu'à lui.
 *   ErreurVersion  l'API refuse de parler à une coque trop ancienne (426). Il
 *                  n'y a rien à réessayer : il faut mettre à jour.
 */

export class ErreurApi extends Error {
  // Champ déclaré puis affecté : le paquet socle et l'API le font ainsi, pour
  // que le même code passe partout où Node décape les types sans compiler.
  readonly statut: number;
  /**
   * La trace que l'API a rendue (`x-malica-trace`) : la référence montrée à l'écran en est
   * tirée, pour que le serveur retrouve sa requête (`erreur-lisible.ts`).
   */
  readonly trace: string | null;
  /** Le délai que l'API demande avant un nouvel essai (`Retry-After`), en secondes, si elle l'a dit. */
  readonly attenteSecondes: number | null;
  constructor(
    message: string,
    statut: number,
    trace: string | null = null,
    attenteSecondes: number | null = null,
  ) {
    super(message);
    this.name = "ErreurApi";
    this.statut = statut;
    this.trace = trace;
    this.attenteSecondes = attenteSecondes;
  }
}

const TRACE_BIEN_FORMEE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** La trace qu'une réponse de l'API porte, si elle est bien formée. */
/** Le refus d'une route hors de `/rpc` (photo, logo) : sa clé, ou le repli donné. */
export async function refusDeLaReponse(reponse: Response, repli: string): Promise<never> {
  const corps = (await reponse.json().catch(() => null)) as { erreur?: string } | null;
  throw new ErreurApi(corps?.erreur ?? repli, reponse.status);
}

export function traceDeLaReponse(reponse: Response): string | null {
  const trace = reponse.headers.get("x-malica-trace");
  return trace !== null && TRACE_BIEN_FORMEE.test(trace) ? trace.toLowerCase() : null;
}

/** Le délai demandé par `Retry-After`, en secondes ; absent ou illisible, il reste inconnu. */
export function attenteDeLaReponse(reponse: Response): number | null {
  const attente = Number.parseInt(reponse.headers.get("Retry-After") ?? "", 10);
  return Number.isFinite(attente) && attente > 0 ? attente : null;
}

/** Deux gestes simultanés en base : la clé que l'API rend quand il suffit de recommencer. */
export const REFUS_A_RECOMMENCER = "refus.moteur.recommencez";

/** Trop long, trop tôt, trop de demandes : le même envoi passera plus tard. */
const STATUTS_PASSAGERS: ReadonlySet<number> = new Set([408, 425, 429]);

/** L'API a répondu, mais pas refusé pour de bon : une panne, ou une réponse qui invite à reprendre. */
export function estPassagere(erreur: ErreurApi): boolean {
  return (
    erreur.statut >= 500 ||
    STATUTS_PASSAGERS.has(erreur.statut) ||
    erreur.message === REFUS_A_RECOMMENCER
  );
}

export type NatureReseau = "hors_ligne" | "injoignable";

export class ErreurReseau extends Error {
  readonly nature: NatureReseau;
  constructor(nature: NatureReseau) {
    super(nature === "hors_ligne" ? "hors ligne" : "API injoignable");
    this.name = "ErreurReseau";
    this.nature = nature;
  }
}

export class ErreurVersion extends Error {
  readonly versionMinimale: string | null;
  constructor(versionMinimale: string | null) {
    super("mise à jour requise");
    this.name = "ErreurVersion";
    this.versionMinimale = versionMinimale;
  }
}

/**
 * La pièce n'existe plus, ou plus pour vous : la clé du dictionnaire que
 * l'API lève (`refus.introuvable.piece`). C'est définitif — rien à reprendre,
 * rien à réessayer (recette H-23).
 */
export const REFUS_PIECE_INTROUVABLE = "refus.introuvable.piece";

export function pieceIntrouvable(erreur: unknown): boolean {
  return erreur instanceof ErreurApi && erreur.message === REFUS_PIECE_INTROUVABLE;
}
