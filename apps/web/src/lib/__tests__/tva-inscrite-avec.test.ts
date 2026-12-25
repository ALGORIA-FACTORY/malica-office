/**
 * La TVA mariée à une sortie du relevé (`tva-inscrite-avec.ts`) s'inscrit avec elle seulement
 * quand la nature choisie porte cette ligne : sans nature, ou avec une nature qui ne la porte pas,
 * elle reste une ligne du relevé à rapprocher à part. Un faux « oui » inscrirait la TVA deux fois.
 */
import type { EcritureDeLigne, NatureDEcriture } from "@malica/socle/ports/repositories";
import { describe, expect, it } from "vitest";

import { tvaInscriteAvec } from "../tva-inscrite-avec";

const mariee = { ligneId: "l-tva", montant: "1.900" };
const ecriture = (m: EcritureDeLigne["mariee"]) => ({ mariee: m }) as unknown as EcritureDeLigne;
const nature = (...ids: string[]) =>
  ({ lignes: ids.map((ligneId) => ({ ligneId })) }) as unknown as NatureDEcriture;

describe("la TVA mariée à une ligne du relevé", () => {
  it("s'inscrit avec la ligne quand la nature la porte", () => {
    expect(tvaInscriteAvec(ecriture(mariee), nature("l-com", "l-tva"))).toBe(mariee);
  });
  it("reste à part quand la nature ne la porte pas, ou qu'aucune n'est choisie", () => {
    expect(tvaInscriteAvec(ecriture(mariee), nature("l-com"))).toBeNull();
    expect(tvaInscriteAvec(ecriture(mariee), null)).toBeNull();
  });
  it("n'invente rien quand le relevé n'imprime aucune TVA mariée", () => {
    expect(tvaInscriteAvec(ecriture(null), nature("l-tva"))).toBeNull();
  });
});
