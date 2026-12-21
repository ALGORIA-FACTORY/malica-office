import { coque, estNatif } from "@/capabilities/coque";
import { transport } from "@/lib/transport";

/**
 * L'attestation Play Integrity, côté application (voir
 * `apps/api/src/integrite-play.ts`) : au plus une fois par jour et par
 * appareil, après la connexion, dans l'application Android seulement.
 *
 * En observation : le serveur consigne le verdict et ne refuse rien. Ici, rien
 * n'attend la réponse et aucune erreur ne remonte à l'écran.
 */

const CLE = "malica.integrite.le";
const JOUR_MS = 24 * 60 * 60 * 1000;

/** Une attestation par jour suffit à mesurer ; Google en limite le nombre. */
export function faudraitIlAttester(derniere: number | null, maintenant: number): boolean {
  return derniere === null || maintenant - derniere >= JOUR_MS;
}

function derniereAttestation(): number | null {
  try {
    const brut = Number(window.localStorage.getItem(CLE));
    return Number.isFinite(brut) && brut > 0 ? brut : null;
  } catch {
    return null;
  }
}

export async function attesterSiLeMoment(maintenant = Date.now()): Promise<void> {
  if (!estNatif() || !faudraitIlAttester(derniereAttestation(), maintenant)) return;
  try {
    // Noté avant l'appel : un échec ne doit pas faire recommencer à chaque écran.
    window.localStorage.setItem(CLE, String(maintenant));
    const defi = await transport().json<{ etat: string; defi?: string; projet?: string }>(
      "/integrite/defi",
    );
    const projet = Number(defi.projet);
    if (defi.etat !== "ouvert" || !defi.defi || !Number.isSafeInteger(projet)) return;
    const jeton = await coque().integrite.jeton(defi.defi, projet);
    if (!jeton) return;
    await transport().appeler("/integrite/verdict", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jeton }),
    });
  } catch {
    // Réseau, Play absent, serveur fermé : l'attestation se tait, l'application continue.
  }
}
