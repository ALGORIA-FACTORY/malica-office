/**
 * Le rôle d'un membre du cabinet, dit en mots (recette H, H-03).
 *
 * « Testeur H 7 · assistant » (le code brut, même en arabe) et un collaborateur de cabinet
 * nommé « Utilisateur » (le libellé de la PME) : le cabinet a ses propres mots.
 */
import { MESSAGES, type MessageKey } from "@malica/socle/messages";
import { describe, expect, it } from "vitest";

import { roleDuCabinet } from "../role-lisible";

const tEn = (langue: "fr" | "en" | "ar") => (k: MessageKey) => MESSAGES[langue][k] ?? k;

describe("le rôle d'un membre du cabinet se dit en mots (H-03)", () => {
  it("collaborateur, assistant, expert : les mots du cabinet", () => {
    expect(roleDuCabinet("collaborateur", tEn("fr"))).toBe("Collaborateur");
    expect(roleDuCabinet("assistant", tEn("fr"))).toBe("Assistant");
    expect(roleDuCabinet("expert", tEn("fr"))).not.toBe("expert");
  });

  it.each(["collaborateur", "assistant", "expert"])("%s : jamais le code en arabe", (code) => {
    expect(roleDuCabinet(code, tEn("ar"))).not.toMatch(/[A-Za-z]/);
  });

  it("un rôle inconnu ne montre pas son code", () => {
    expect(roleDuCabinet("stagiaire", tEn("fr"))).toBe(MESSAGES.fr["cab.rail.role.aucun"]);
  });
});
