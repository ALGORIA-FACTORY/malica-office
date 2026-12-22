/**
 * L'ACCÈS À UN FOURNISSEUR D'IA branché par la tour (`plateforme.reglages_fournisseurs_ia`).
 *
 * La tour nomme comment s'authentifier ; ce module obtient le secret, et lui seul. Deux accès :
 *
 * - `cle` : la valeur d'une variable d'environnement du serveur, dont la base ne garde que le NOM.
 *   Seules les clés d'IA se nomment : `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, ou `IA_…_API_KEY`.
 *   Un réglage qui nommerait `BREVO_API_KEY` ou `JWT_SECRET` enverrait ce secret à l'URL du
 *   fournisseur : la base le refuse déjà, et ce module le refuse encore, au moment d'appeler.
 * - `gcp` : le jeton du compte de service de la machine, lu au serveur de métadonnées de Google
 *   Cloud. Il ne part que vers `*.googleapis.com` : ailleurs, ce serait prêter la machine.
 *
 * Un accès refusé ou introuvable rend `undefined` : le maillon tombe en panne, journalisée, et le
 * suivant prend la main. Jamais un secret dans un message d'erreur.
 */

/** Les deux clés d'IA d'avant le registre, et la forme de toutes les suivantes. */
const CLES_D_IA = /^(ANTHROPIC_API_KEY|DEEPSEEK_API_KEY|IA_[A-Z0-9]+(_[A-Z0-9]+)*_API_KEY)$/;
/** Les hôtes de Google Cloud : le seul endroit où un jeton de la machine peut aller. */
const HOTE_GOOGLE = /^([a-z0-9-]+\.)*googleapis\.com$/;
/** Le serveur de métadonnées de Google Cloud, par son adresse : le nom ne se résout pas partout. */
const JETON_DE_LA_MACHINE =
  "http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/token";
/** Un jeton se renouvelle avant de mourir, pour qu'aucun appel ne parte avec un jeton expiré. */
const MARGE_AVANT_EXPIRATION_MS = 120_000;

export type Acces = { readonly acces: "cle"; readonly cleEnv: string } | { readonly acces: "gcp" };

/** Le nom de variable est-il celui d'une clé d'IA ? */
export const estUneCleDIa = (nom: string): boolean => CLES_D_IA.test(nom);

/** L'URL peut-elle recevoir un jeton de la machine ? */
export function estChezGoogle(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && HOTE_GOOGLE.test(u.hostname);
  } catch {
    return false;
  }
}

const jetonsEnCache = new Map<string, { valeur: string; expireLe: number }>();

/**
 * Le secret à présenter au fournisseur, ou `undefined` s'il n'y en a pas — ou s'il ne doit pas
 * partir vers cette URL.
 */
export async function secretDuFournisseur(
  acces: Acces,
  url: string,
  deps: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch; maintenant?: () => number } = {},
): Promise<string | undefined> {
  if (acces.acces === "cle") {
    if (!estUneCleDIa(acces.cleEnv)) return undefined;
    return (deps.env ?? process.env)[acces.cleEnv]?.trim() || undefined;
  }
  return jetonDeLaMachine(url, deps);
}

/**
 * Le jeton du compte de service de la machine (Google Cloud), pour une URL de
 * `*.googleapis.com` seulement, ou `undefined`. `portee` demande un jeton
 * restreint à une API (`?scopes=` du serveur de métadonnées) ; sans elle, celui
 * des portées de la machine. Un jeton par portée, gardé jusqu'à deux minutes de
 * sa fin. Aucune clé n'existe nulle part : la machine EST l'identité.
 */
export async function jetonDeLaMachine(
  url: string,
  deps: { portee?: string; fetch?: typeof fetch; maintenant?: () => number } = {},
): Promise<string | undefined> {
  if (!estChezGoogle(url)) return undefined;
  const portee = deps.portee ?? "";
  const maintenant = (deps.maintenant ?? Date.now)();
  const garde = jetonsEnCache.get(portee);
  if (garde && garde.expireLe - MARGE_AVANT_EXPIRATION_MS > maintenant) return garde.valeur;
  try {
    const adresse = portee
      ? `${JETON_DE_LA_MACHINE}?scopes=${encodeURIComponent(portee)}`
      : JETON_DE_LA_MACHINE;
    const r = await (deps.fetch ?? fetch)(adresse, {
      headers: { "Metadata-Flavor": "Google" },
      signal: AbortSignal.timeout(5_000),
    });
    if (!r.ok) return undefined;
    const j = (await r.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof j.access_token !== "string" || typeof j.expires_in !== "number") return undefined;
    jetonsEnCache.set(portee, {
      valeur: j.access_token,
      expireLe: maintenant + j.expires_in * 1000,
    });
    return j.access_token;
  } catch {
    return undefined;
  }
}

/** Pour les épreuves : oublier le jeton gardé. */
export function oublierLeJeton(): void {
  jetonsEnCache.clear();
}
