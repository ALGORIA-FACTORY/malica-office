/** Le rôle d'une personne dans un dossier de PME, dit en mots ; un rôle inconnu garde son code. */
import type { MessageKey } from "@/i18n";

/**
 * `principal` : la personne est le titulaire de la licence (`licence_sieges_de.titulaire`).
 * Ce n'est pas un rôle d'adhésion, mais c'est ce que la liste doit dire d'elle.
 */
export function roleLisible(code: string, t: (k: MessageKey) => string, principal = false): string {
  if (principal) return t("pme.reglages.org.principal");
  if (code === "dirigeant") return t("pme.membres.role.dirigeant");
  if (code === "collaborateur") return t("pme.membres.role.collaborateur");
  if (code === "comptable") return t("pme.membres.role.comptable");
  return code;
}

/**
 * Le rôle d'un membre du CABINET, dit en mots (recette H-03) : le cabinet a les siens
 * (`cab.rail.role.*`) — un collaborateur de cabinet n'est pas l'« utilisateur » d'une PME,
 * et un assistant ne se montre jamais par son code. Un rôle inconnu dit « sans rôle ici ».
 * Seule table des rôles du cabinet : le rail (`cabinet.tsx`) et la liste de l'équipe la lisent.
 */
const ROLES_DU_CABINET: Readonly<Record<string, MessageKey>> = {
  expert: "cab.rail.role.expert",
  dirigeant: "cab.rail.role.dirigeant",
  collaborateur: "cab.rail.role.collaborateur",
  comptable: "cab.rail.role.comptable",
  assistant: "cab.rail.role.assistant",
};

export function roleDuCabinet(
  code: string | null | undefined,
  t: (k: MessageKey) => string,
): string {
  const cle = code ? ROLES_DU_CABINET[code] : undefined;
  return t(cle ?? "cab.rail.role.aucun");
}
