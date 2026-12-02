/**
 * Le bandeau « abonnement à payer » ne dit pas « renouveler » (ONB-01, REV-25) : il s'affiche aussi pour un
 * abonnement jamais payé (société qui sort de l'essai, titulaire après une révocation), où « à renouveler »
 * est faux. Le bandeau dit ce qui est dû, le montant et le dernier jour — dans les trois langues, avec les
 * mêmes paramètres.
 */
import { describe, expect, it } from "vitest";

import { ar } from "@malica/socle/messages-ar";
import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";

const CLES = [
  "pme.abonnement.aPayer",
  "pme.abonnement.aPayer.credit",
  "pme.abonnement.aPayer.premiere",
  "pme.abonnement.aPayer.premiere.credit",
  "notif.kind.abonnement.a_payer",
] as const;
const RENOUVELLEMENT = { fr: /renouvel/i, en: /renew/i, ar: /تجديد/ };
const parametres = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const dict = { fr, en, ar } as Record<string, Record<string, string>>;

describe("le bandeau d'abonnement à payer", () => {
  for (const cle of CLES) {
    for (const langue of ["fr", "en", "ar"] as const) {
      it(`${cle} (${langue}) : ce qui est dû, sans parler de renouvellement`, () => {
        const phrase = dict[langue]![cle]!;
        expect(phrase.trim().length).toBeGreaterThan(0);
        expect(phrase).not.toMatch(RENOUVELLEMENT[langue]);
        expect(parametres(phrase)).toEqual(parametres(dict["fr"]![cle]!));
        if (cle.startsWith("pme."))
          expect(parametres(phrase)).toEqual(expect.arrayContaining(["montant", "date"]));
      });
    }
  }
});
