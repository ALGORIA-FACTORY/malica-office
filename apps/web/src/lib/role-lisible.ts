/** Le rôle d'une personne dans un dossier de PME, dit en mots ; un rôle inconnu garde son code. */
import type { MessageKey } from "@/i18n";

export function roleLisible(code: string, t: (k: MessageKey) => string): string {
  if (code === "dirigeant") return t("pme.membres.role.dirigeant");
  if (code === "collaborateur") return t("pme.membres.role.collaborateur");
  if (code === "comptable") return t("pme.membres.role.comptable");
  return code;
}

/**
 * Le rôle d'un membre du CABINET, dit en mots (recette H-03) : le cabinet a les siens
 * (`cab.rail.role.*`) — un collaborateur de cabinet n'est pas l'« utilisateur » d'une PME,
 * et un assistant ne se montre jamais par son code. Un rôle inconnu dit « sans rôle ici ».
 */
export function roleDuCabinet(code: string, t: (k: MessageKey) => string): string {
  const cle = `cab.rail.role.${code}` as MessageKey;
  const mot = t(cle);
  return mot === cle ? t("cab.rail.role.aucun") : mot;
}
