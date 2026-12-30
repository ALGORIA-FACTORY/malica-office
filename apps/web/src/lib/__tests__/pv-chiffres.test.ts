/** Un chiffre du PV sans son mot s'affichait sous son nom de code (« retourneesDuMois »). */
import { MESSAGES } from "@malica/socle/messages";
import { expect, it } from "vitest";

import { CHIFFRES_PV, sourceDuChiffre } from "@/lib/pv-chiffres";

it("chaque chiffre et chaque source du PV a son mot à l'écran", () => {
  const cles = (prefixe: string) => Object.keys(MESSAGES.fr).filter((c) => c.startsWith(prefixe));
  expect(Object.values(CHIFFRES_PV).sort()).toEqual(cles("cab.pv.chiffre.").sort());
  for (const cle of cles("cab.pv.source."))
    expect(sourceDuChiffre(cle.replace("cab.pv.source.", ""))).toBe(cle);
});

it("une source inconnue se dit en mots, jamais par son code", () => {
  expect(sourceDuChiffre("collab.stats")).toBe("cab.pv.source.dossier");
});
