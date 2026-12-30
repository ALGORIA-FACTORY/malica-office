/**
 * Une capture du guide d'export d'un logiciel comptable. Comme le logo d'une organisation, ses
 * octets ne passent pas par `/rpc` (voir `apps/api/src/captures-du-guide.ts`) : ils se lisent
 * avec la session. Les captures ne sont pas dans le dépôt, elles se déposent sur le serveur ;
 * une capture absente rend `null`, et le guide garde son texte.
 */
import { transport } from "@/lib/transport";
import { ErreurApi, refusDeLaReponse } from "@/lib/transport/erreurs";

/** La borne du serveur (12 Mo) : la même, côté appareil. */
const TAILLE_MAX_DE_LA_CAPTURE = 12 * 1024 * 1024;

const adresse = (logiciel: string, image: string) =>
  `/guides/${encodeURIComponent(logiciel)}/${encodeURIComponent(image)}`;

export async function lireUneCapture(logiciel: string, image: string): Promise<Blob | null> {
  const reponse = await transport().appeler(adresse(logiciel, image));
  // 204 : pas encore déposée. 404 : la réponse d'un serveur d'avant, et d'un logiciel sans guide.
  if (reponse.status === 204 || reponse.status === 404) return null;
  if (!reponse.ok) return refusDeLaReponse(reponse, "introuvable");
  return await reponse.blob();
}

/** La tour dépose une capture (le serveur la ré-encode) ; rend son empreinte. */
export async function deposerUneCapture(
  logiciel: string,
  image: string,
  fichier: Blob,
): Promise<string> {
  if (fichier.size > TAILLE_MAX_DE_LA_CAPTURE)
    throw new ErreurApi("refus.capture.trop_grosse", 413);
  const reponse = await transport().appeler(adresse(logiciel, image), {
    method: "PUT",
    headers: fichier.type ? { "Content-Type": fichier.type } : {},
    body: fichier,
  });
  if (!reponse.ok) return refusDeLaReponse(reponse, "introuvable");
  return ((await reponse.json()) as { empreinte: string }).empreinte;
}
