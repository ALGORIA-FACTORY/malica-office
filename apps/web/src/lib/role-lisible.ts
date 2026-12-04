/** Le rôle d'une personne dans un dossier de PME, dit en mots ; un rôle inconnu garde son code. */
import type { MessageKey } from "@/i18n";

export function roleLisible(code: string, t: (k: MessageKey) => string): string {
  if (code === "dirigeant") return t("pme.membres.role.dirigeant");
  if (code === "collaborateur") return t("pme.membres.role.collaborateur");
  if (code === "comptable") return t("pme.membres.role.comptable");
  return code;
}

/**
 * Le rôle d'une personne dans une comptabilité, dit en mots (re-test F-16 : un collaborateur
 * se lisait « Utilisateur », libellé de la PME, et un assistant gardait son code). Les mots
 * sont ceux de l'invitation ; un rôle inconnu garde son code.
 */
export function roleDuCabinetLisible(code: string, t: (k: MessageKey) => string): string {
  if (code === "expert") return t("cab.onb.role.expert");
  if (code === "collaborateur") return t("cab.onb.role.collaborateur");
  if (code === "assistant") return t("cab.onb.role.assistant");
  return code;
}
