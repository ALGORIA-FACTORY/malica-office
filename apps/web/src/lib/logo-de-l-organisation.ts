/**
 * Le logo d'une organisation, côté appareil. Comme la photo de profil, ses octets ne passent
 * pas par `/rpc` (voir `apps/api/src/logo-de-l-organisation.ts`) : ils se lisent avec la
 * session, puis se posent en `blob:`. Le serveur réduit et ré-encode ; ce fichier refuse
 * seulement tôt ce que le serveur refuserait (un fichier trop lourd).
 */
import { transport } from "@/lib/transport";
import { ErreurApi, refusDeLaReponse } from "@/lib/transport/erreurs";

/** La borne du serveur (8 Mo) : la même, côté appareil. */
const TAILLE_MAX_DU_LOGO = 8 * 1024 * 1024;

const adresse = (orgId: string) => `/organisations/${encodeURIComponent(orgId)}/logo`;

/** Poser le logo ; rend sa version. */
export async function poserLeLogo(orgId: string, fichier: Blob): Promise<string> {
  if (fichier.size > TAILLE_MAX_DU_LOGO) throw new ErreurApi("refus.logo.trop_gros", 413);
  const reponse = await transport().appeler(adresse(orgId), {
    method: "PUT",
    headers: fichier.type ? { "Content-Type": fichier.type } : {},
    body: fichier,
  });
  if (!reponse.ok) return refusDeLaReponse(reponse, "logo.depot_impossible");
  return ((await reponse.json()) as { version: string }).version;
}

/** Ôter le logo. */
export async function oterLeLogo(orgId: string): Promise<void> {
  const reponse = await transport().appeler(adresse(orgId), { method: "DELETE" });
  if (!reponse.ok) return refusDeLaReponse(reponse, "logo.retrait_impossible");
}

/** Les octets du logo ; `null` sans logo. */
export async function lireLeLogo(orgId: string): Promise<Blob | null> {
  const reponse = await transport().appeler(adresse(orgId));
  if (reponse.status === 404) return null;
  if (!reponse.ok) return refusDeLaReponse(reponse, "logo.lecture_impossible");
  return await reponse.blob();
}
