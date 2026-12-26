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
/** L'adresse du compte de service de la VM, au même serveur. */
const COURRIEL_DE_LA_MACHINE =
  "http://169.254.169.254/computeMetadata/v1/instance/service-accounts/default/email";
/** Le seul en-tête que le serveur de métadonnées exige. */
const METADONNEES = { "Metadata-Flavor": "Google" } as const;
/** IAM Credentials : où le compte de la VM s'emprunte lui-même pour une portée précise. */
const EMPRUNT = "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/";
/** Une adresse de compte de service, rien d'autre ne part dans l'URL d'emprunt. */
const COURRIEL_DE_COMPTE = /^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/;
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

/**
 * L'accès qu'un réglage nomme, s'il peut partir vers cette URL : une clé d'IA, ou le jeton de la
 * machine chez Google, toujours en https. `null` sinon : ce maillon ne s'appelle pas.
 */
export function accesPermis(acces: unknown, cleEnv: unknown, url: unknown): Acces | null {
  if (typeof url !== "string" || !url.startsWith("https://")) return null;
  if (acces === "cle" && typeof cleEnv === "string" && estUneCleDIa(cleEnv))
    return { acces: "cle", cleEnv };
  return acces === "gcp" && estChezGoogle(url) ? { acces: "gcp" } : null;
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
 * `*.googleapis.com` seulement, ou `undefined`. Aucune clé n'existe nulle part :
 * la machine EST l'identité.
 *
 * Sans `portee`, c'est le jeton du serveur de métadonnées, avec les portées
 * données à la VM (`cloud-platform`). Avec une `portee`, il faut un jeton qui la
 * PORTE : certaines API n'acceptent que la leur (Play Integrity n'accepte que
 * `auth/playintegrity`, pas `cloud-platform`), et le serveur de métadonnées ne
 * rend que des portées déjà données à la VM (doc Compute Engine, « Obtain
 * specific OAuth2 access tokens »). Le compte de la VM s'emprunte donc lui-même
 * par IAM Credentials (`generateAccessToken`), sans arrêter la machine : il lui
 * faut le rôle « Créateur de jetons du compte de service » SUR LUI-MÊME
 * (infra/gcp/pilote.sh). Un jeton par portée, gardé jusqu'à deux minutes de sa fin.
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
  const chercher = deps.fetch ?? fetch;
  try {
    if (!portee) {
      const r = await chercher(JETON_DE_LA_MACHINE, {
        headers: METADONNEES,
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
    }
    const base = await jetonDeLaMachine(
      EMPRUNT,
      deps.maintenant ? { fetch: chercher, maintenant: deps.maintenant } : { fetch: chercher },
    );
    if (!base) return undefined;
    const e = await chercher(COURRIEL_DE_LA_MACHINE, {
      headers: METADONNEES,
      signal: AbortSignal.timeout(5_000),
    });
    if (!e.ok) return undefined;
    const courriel = (await e.text()).trim();
    if (!COURRIEL_DE_COMPTE.test(courriel)) return undefined;
    const r = await chercher(`${EMPRUNT}${encodeURIComponent(courriel)}:generateAccessToken`, {
      method: "POST",
      headers: { authorization: `Bearer ${base}`, "content-type": "application/json" },
      body: JSON.stringify({ scope: [portee], lifetime: "3600s" }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!r.ok) return undefined;
    const j = (await r.json()) as { accessToken?: unknown; expireTime?: unknown };
    const fin = typeof j.expireTime === "string" ? Date.parse(j.expireTime) : Number.NaN;
    if (typeof j.accessToken !== "string" || !Number.isFinite(fin)) return undefined;
    jetonsEnCache.set(portee, { valeur: j.accessToken, expireLe: fin });
    return j.accessToken;
  } catch {
    return undefined;
  }
}

/** Pour les épreuves : oublier le jeton gardé. */
export function oublierLeJeton(): void {
  jetonsEnCache.clear();
}
