/**
 * Une capture du guide d'export d'un logiciel comptable. Comme le logo d'une organisation, ses
 * octets ne passent pas par `/rpc` (voir `apps/api/src/captures-du-guide.ts`) : ils se lisent
 * avec la session. Les captures ne sont pas dans le dépôt, elles se déposent sur le serveur ;
 * une capture absente rend `null`, et le guide garde son texte.
 */
import { transport } from "@/lib/transport";
import { refusDeLaReponse } from "@/lib/transport/erreurs";

export async function lireUneCapture(logiciel: string, image: string): Promise<Blob | null> {
  const reponse = await transport().appeler(
    `/guides/${encodeURIComponent(logiciel)}/${encodeURIComponent(image)}`,
  );
  if (reponse.status === 404) return null;
  if (!reponse.ok) return refusDeLaReponse(reponse, "introuvable");
  return await reponse.blob();
}
