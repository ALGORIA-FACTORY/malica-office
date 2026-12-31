/**
 * Le paiement à régler se dit dans la langue de l'écran (recette H, H-02).
 *
 * « Abonnement Basic — du 03/12/2026 au 02/01/2027 » et « Recharge 10 lectures » venaient tels
 * quels de la base, en français, sur les écrans arabe et anglais. La base rend les faits du
 * paiement (`detail`) ; l'écran compose la phrase par une clé du socle. Sans faits, le libellé
 * de la base reste — jamais un texte vide.
 */
import { MESSAGES, type MessageKey } from "@malica/socle/messages";
import { remplirLeGabarit } from "@malica/socle/gabarit";
import type { PaiementEnLigne } from "@malica/socle/ports/repositories";
import { describe, expect, it } from "vitest";

import { libelleDuPaiement } from "../paiement";

const tEn =
  (langue: "fr" | "en" | "ar") => (k: MessageKey, v?: Record<string, string | number>) => {
    const n = v?.["count"];
    const forme =
      typeof n === "number"
        ? (MESSAGES[langue][`${k}#${new Intl.PluralRules(langue).select(n)}` as MessageKey] ??
          MESSAGES[langue][`${k}#other` as MessageKey])
        : undefined;
    return remplirLeGabarit(forme ?? MESSAGES[langue][k] ?? k, v ?? {});
  };

type P = Pick<PaiementEnLigne, "objet" | "libelle" | "detail">;
const abonnement: P = {
  objet: "montee_demandee",
  libelle: "Abonnement Basic — du 03/12/2026 au 02/01/2027",
  detail: {
    nature: "abonnement",
    offre: "Basic",
    du: "2026-12-03",
    au: "2027-01-02",
    mois_offerts: null,
  },
};
const recharge: P = {
  objet: "recharge",
  libelle: "Recharge 10 lectures — 03/12/2026",
  detail: {
    nature: "recharge",
    unite: "lectures",
    lectures: 10,
    automatique: false,
    le: "2026-12-03",
  },
};
const releve: P = {
  objet: "releve",
  libelle: "Relevé 11/2026",
  detail: { nature: "releve", periode: "2026-11-01" },
};
const reglement: P = {
  objet: "reglement",
  libelle: "Abonnement Basic ; Recharge 10 lectures",
  detail: {
    nature: "reglement",
    membres: [
      {
        ...abonnement,
        paiement_id: "p-1",
        montant_ht: "19.000",
        detail: abonnement.detail ?? null,
      },
      { ...recharge, paiement_id: "p-2", montant_ht: "10.000", detail: recharge.detail ?? null },
    ],
  },
};
/** Les mots français que la base écrit dans ses libellés. */
const FRANCAIS = /Abonnement|Recharge|lectures|Relevé|\bdu\b|\bau\b/;

describe("le paiement se dit dans la langue de l'écran (H-02)", () => {
  it.each([abonnement, recharge, releve, reglement])(
    "$objet : aucun mot français en arabe ni en anglais",
    (p) => {
      for (const langue of ["ar", "en"] as const) {
        const texte = libelleDuPaiement(p, tEn(langue), langue);
        expect(texte, langue).not.toMatch(FRANCAIS);
        expect(texte, langue).not.toContain("{");
      }
    },
  );

  it("garde l'offre, la période et le nombre de lectures", () => {
    expect(libelleDuPaiement(abonnement, tEn("fr"), "fr")).toBe(
      "Abonnement Basic — du 03/12/2026 au 02/01/2027",
    );
    expect(libelleDuPaiement(recharge, tEn("en"), "en")).toContain("10");
    expect(libelleDuPaiement(reglement, tEn("fr"), "fr")).toBe("2 opérations réglées ensemble");
  });

  it("sans faits, garde le libellé de la base ; une facture se nomme par son numéro", () => {
    expect(
      libelleDuPaiement(
        { objet: "annuel", libelle: "Ancien libellé", detail: null },
        tEn("ar"),
        "ar",
      ),
    ).toBe("Ancien libellé");
    expect(
      libelleDuPaiement(
        { objet: "facture", libelle: "MO-2026-0001", detail: null },
        tEn("fr"),
        "fr",
      ),
    ).toBe("Facture MO-2026-0001");
  });
});
