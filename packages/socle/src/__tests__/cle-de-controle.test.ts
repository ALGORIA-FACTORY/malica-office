/**
 * La clé de contrôle d'un IBAN et d'un RIB : un chiffre changé ne passe jamais.
 */
import { describe, expect, it } from "vitest";

import { cleDeControle } from "../cle-de-controle.ts";

const IBAN = { algorithme: "iso7064_mod97_10", modulo: 97 } as const;
const RIB = { algorithme: "cle_rib_mod97", modulo: 97 } as const;

/** La clé d'un corps de RIB fictif, par la règle elle-même, écrite autrement (BigInt). */
function cleAttendue(corps: string): string {
  const r = Number((BigInt(corps) * 100n) % 97n);
  return String(97 - r).padStart(2, "0");
}

describe("la clé de contrôle d'un identifiant bancaire", () => {
  it("l'IBAN d'exemple de la norme passe, espaces compris", () => {
    expect(cleDeControle("GB82 WEST 1234 5698 7654 32", IBAN)).toBe("conforme");
  });

  it("un chiffre changé ou deux chiffres échangés ne passent pas", () => {
    expect(cleDeControle("GB82 WEST 1234 5698 7654 33", IBAN)).toBe("discordante");
    expect(cleDeControle("GB82 WEST 1234 5698 7645 32", IBAN)).toBe("discordante");
  });

  it("ce qui n'a pas la forme d'un IBAN n'est pas jugé", () => {
    expect(cleDeControle("12345", IBAN)).toBeNull();
  });

  it("la clé d'un RIB fictif passe, et chaque chiffre changé la casse", () => {
    const corps = "990010000012345678";
    const rib = corps + cleAttendue(corps);
    expect(cleDeControle(rib, RIB)).toBe("conforme");
    for (let i = 0; i < corps.length; i++) {
      const autre = corps.slice(0, i) + String((Number(corps[i]) + 1) % 10) + corps.slice(i + 1);
      expect(cleDeControle(autre + cleAttendue(corps), RIB)).toBe("discordante");
    }
  });

  it("la clé du RIB tient exactement quand les 20 chiffres valent 0 modulo 97", () => {
    // K = 97 − ((N18 × 100) mod 97) ⇔ N20 mod 97 = 0, clés 01 à 97.
    for (const corps of ["990010000012345678", "082040000000000001", "010000000000000000"]) {
      for (let k = 0; k <= 99; k++) {
        const rib = corps + String(k).padStart(2, "0");
        const zero = BigInt(rib) % 97n === 0n;
        expect(cleDeControle(rib, RIB)).toBe(zero ? "conforme" : "discordante");
      }
    }
  });

  it("un RIB fictif tunisien devient un IBAN qui passe", () => {
    const corps = "990010000012345678";
    const rib = corps + cleAttendue(corps);
    // TN + clé + RIB : la clé de l'IBAN se calcule par la même norme.
    const chiffres = rib + "2923" + "00"; // T = 29, N = 23
    let r = 0;
    for (const c of chiffres) r = (r * 10 + Number(c)) % 97;
    const cle = String(98 - r).padStart(2, "0");
    expect(cleDeControle(`TN${cle}${rib}`, IBAN)).toBe("conforme");
  });
});
