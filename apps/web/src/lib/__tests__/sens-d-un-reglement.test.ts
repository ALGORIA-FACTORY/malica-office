/**
 * Le sens d'une ligne de règlement : dette payée, créance réglée, argent qui entre ou qui sort.
 */
import { expect, it } from "vitest";

import { sensDUneLigneDeReglement as sens } from "../sens-d-un-reglement";

it("payer un fournisseur : la dette au débit, l'argent qui sort au crédit", () => {
  expect(sens({ role: "fournisseur", debit: "179.500" })).toBe("cab.reglement.dettePayee");
  expect(sens({ role: "tresorerie", debit: "0" })).toBe("cab.reglement.argentSort");
});

it("être payé par un client : l'inverse ; une retenue garde son libellé", () => {
  expect(sens({ role: "tresorerie", debit: "100.000" })).toBe("cab.reglement.argentEntre");
  expect(sens({ role: "client", debit: "0" })).toBe("cab.reglement.creanceReglee");
  expect(sens({ role: null, debit: "0" })).toBeNull();
});
