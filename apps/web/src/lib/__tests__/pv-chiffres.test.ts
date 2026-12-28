/** Un chiffre du PV sans son mot s'affichait sous son nom de code (« retourneesDuMois »). */
import { MESSAGES } from "@malica/socle/messages";
import { expect, it } from "vitest";

import { CHIFFRES_PV, SOURCES_PV } from "@/lib/pv-chiffres";

it("chaque chiffre et chaque source du PV a son mot à l'écran", () => {
  const cles = (prefixe: string) => Object.keys(MESSAGES.fr).filter((c) => c.startsWith(prefixe));
  expect(Object.values(CHIFFRES_PV).sort()).toEqual(cles("cab.pv.chiffre.").sort());
  expect(Object.values(SOURCES_PV).sort()).toEqual(cles("cab.pv.source.").sort());
});
