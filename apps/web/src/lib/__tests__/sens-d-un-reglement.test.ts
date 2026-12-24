import { expect, it } from "vitest";

import { sensDUneLigneDeReglement as sens } from "../sens-d-un-reglement";

it("payer un fournisseur : la dette au débit, l'argent qui sort au crédit", () => {
  expect(sens({ account_code: "401", debit: "179.500" })).toBe("cab.reglement.dettePayee");
  expect(sens({ account_code: "532", debit: "0" })).toBe("cab.reglement.argentSort");
});

it("être payé par un client : l'inverse ; une retenue garde son libellé", () => {
  expect(sens({ account_code: "532", debit: "100.000" })).toBe("cab.reglement.argentEntre");
  expect(sens({ account_code: "411", debit: "0" })).toBe("cab.reglement.creanceReglee");
  expect(sens({ account_code: "432", debit: "0" })).toBeNull();
});
