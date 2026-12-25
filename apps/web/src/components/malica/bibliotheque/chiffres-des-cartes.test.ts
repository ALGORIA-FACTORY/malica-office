/**
 * Les chiffres d'une carte de la bibliothèque du cabinet (`chiffres-des-cartes.ts`) : douze mois
 * glissants, le compte des pièces par statut, et l'état qu'en déduit la carte. Ces chiffres
 * décident de la couleur et du tri des clients à l'écran : une erreur ici trompe le comptable.
 */
import { describe, expect, it } from "vitest";

import type { ClientSummary } from "@malica/socle/ports/repositories";
import { chiffresDeLaCarte, douzeMois, garde } from "./chiffres-des-cartes";

const client = (parStatut: Partial<ClientSummary["parStatut"]>, archive = false) =>
  ({ tenantId: "c", name: "C", parStatut, archive }) as unknown as ClientSummary;

describe("les chiffres d'une carte de la bibliothèque", () => {
  const mois = douzeMois(new Date(Date.UTC(2026, 11, 14)));

  it("compte douze mois finissant par le mois courant", () => {
    expect(mois[0]).toBe("2026-01");
    expect(mois[11]).toBe("2026-12");
  });

  it("additionne les types d'un même mois et range les pièces par statut", () => {
    const c = chiffresDeLaCarte(
      client({ recue: 2, vue: 1, retournee: 1, validee: 3, classee: 1 }),
      [
        { mois: "2026-12", n: 4 },
        { mois: "2026-12", n: 2 },
        { mois: "2025-11", n: 5 },
      ],
      mois,
    );
    expect(c.total).toBe(11);
    expect(c.parMois[11]).toBe(6);
    expect(c.aValider).toBe(3);
    expect(c.aCompleter).toBe(1);
    expect(c.validees).toBe(4);
    expect(c.etat).toBe("aCompleter");
  });

  it("signale un trou quand les derniers mois sont vides après des envois", () => {
    const c = chiffresDeLaCarte(client({}), [{ mois: "2026-08", n: 3 }], mois);
    expect(c.trou).toBe(4);
    expect(c.etat).toBe("trou");
    expect(garde("aTraiter", c.etat)).toBe(true);
    expect(garde("aJour", c.etat)).toBe(false);
  });

  it("une archive reste une archive, quels que soient ses comptes", () => {
    const c = chiffresDeLaCarte(client({ retournee: 2 }, true), [], mois);
    expect(c.etat).toBe("archive");
    expect(garde("archives", c.etat)).toBe(true);
    expect(garde("aTraiter", c.etat)).toBe(false);
  });
});
