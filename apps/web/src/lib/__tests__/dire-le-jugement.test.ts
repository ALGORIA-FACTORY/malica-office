import { arJugement } from "@malica/socle/messages-jugement-ar";
import type { Dit } from "@malica/socle/phrase";
import { describe, expect, it } from "vitest";

import type { MessageKey } from "@/i18n";

import { direLeJugement } from "../dire-le-jugement";

/** Le dictionnaire arabe du jugement ; une clé qu'il n'a pas se rend telle quelle, comme `useI18n`. */
const t = (cle: MessageKey, valeurs: Record<string, string | number> = {}) =>
  Object.entries(valeurs).reduce(
    (s, [k, v]) => s.replaceAll(`{${k}}`, String(v)),
    (arJugement as Record<string, string>)[cle] ?? cle,
  );
const ar = { t, locale: "ar" as const };

describe("direLeJugement", () => {
  it("dit les clés dans la langue de la personne, jusque dans une raison", () => {
    const dites: Dit[] = [
      { cle: "jugement.rien", valeurs: { raison: [{ cle: "jugement.r.base_non_lue" }] } },
    ];
    expect(direLeJugement(dites, "Aucune écriture ne se propose.", ar)).toBe(
      arJugement["jugement.rien"].replace("{raison}", arJugement["jugement.r.base_non_lue"]),
    );
  });

  it("nomme les champs à compléter", () => {
    const dites: Dit[] = [
      { cle: "jugement.r.a_completer", valeurs: { champs: { champs: ["lignes", "totaux"] } } },
    ];
    const dit = direLeJugement(dites, "", ar);
    expect(dit).toContain(arJugement["jugement.champ.lignes"]);
    expect(dit).toContain(arJugement["jugement.champ.totaux"]);
  });

  it("rend la phrase rangée pour un jugement d'avant les clés, ou d'une clé inconnue", () => {
    expect(direLeJugement(undefined, "À saisir.", ar)).toBe("À saisir.");
    const inconnue = [
      { cle: "jugement.rien", valeurs: { raison: [{ cle: "jugement.c.pas_encore_la" }] } },
    ] as unknown as Dit[];
    expect(direLeJugement(inconnue, "À saisir.", ar)).toBe("À saisir.");
  });
});
