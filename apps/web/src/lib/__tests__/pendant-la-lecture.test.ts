/**
 * L'étape montrée pendant la lecture d'une pièce — une par tranche de quatre secondes.
 *
 * Garantit que l'écran commence par le fournisseur, avance toutes les quatre secondes,
 * tient la dernière étape jusqu'à la fin, et retombe sur la première sans date lisible
 * ou avec une horloge en retard. L'attente ne montre jamais une étape inexistante.
 */
import { describe, expect, it } from "vitest";

import { ETAPES_DE_LECTURE, etapesDeLecture, etapeMontree } from "@/lib/pendant-la-lecture";

describe("l'étape montrée pendant la lecture", () => {
  const t0 = "2026-11-08T10:00:00.000Z";
  const plus = (ms: number) => Date.parse(t0) + ms;
  it("commence par le fournisseur", () => {
    expect(etapeMontree(t0, plus(0))).toBe(0);
    expect(etapeMontree(t0, plus(3_999))).toBe(0);
  });
  it("avance toutes les quatre secondes", () => {
    expect(etapeMontree(t0, plus(4_000))).toBe(1);
    expect(etapeMontree(t0, plus(12_500))).toBe(3);
  });
  it("tient la dernière étape jusqu'à la fin", () => {
    expect(etapeMontree(t0, plus(600_000))).toBe(4);
  });
  it("sans date lisible, ou une horloge en retard : la première", () => {
    expect(etapeMontree(null, plus(10_000))).toBe(0);
    expect(etapeMontree("pas une date", plus(10_000))).toBe(0);
    expect(etapeMontree(t0, plus(-5_000))).toBe(0);
  });
});

describe("les étapes d'une pièce qui n'est pas une facture (OCR-26)", () => {
  /** Ce qu'une facture lit : un fournisseur, son matricule, HT + TVA + timbre. Jamais un PV. */
  const DE_FACTURE = [
    "pme.lecture.pas.fournisseur",
    "pme.lecture.pas.matricule",
    "pme.lecture.pas.recompte",
    "pme.lecture.pas.lettres",
  ];

  it("une facture, ou un type inconnu, garde les étapes de la facture", () => {
    expect(etapesDeLecture("facture_achat")).toEqual(ETAPES_DE_LECTURE);
    expect(etapesDeLecture(null)).toEqual(ETAPES_DE_LECTURE);
    expect(etapesDeLecture("un_type_que_personne_ne_connait")).toEqual(ETAPES_DE_LECTURE);
  });

  it.each([
    "pv_ago",
    "releve_bancaire",
    "recu_de_paiement",
    "carte_identification_fiscale",
    "declaration_cnss",
  ])("%s dit ce qu'il lit : ni fournisseur, ni matricule, ni recomptage HT + TVA", (type) => {
    const etapes = etapesDeLecture(type);
    expect(etapes.length).toBeGreaterThanOrEqual(3);
    for (const cle of DE_FACTURE) expect(etapes).not.toContain(cle);
    expect(new Set(etapes).size).toBe(etapes.length);
  });

  it("l'étape montrée suit le nombre d'étapes du type, et tient la dernière", () => {
    const t0 = "2026-11-08T10:00:00.000Z";
    const n = etapesDeLecture("pv_ago").length;
    expect(etapeMontree(t0, Date.parse(t0) + 600_000, n)).toBe(n - 1);
    expect(etapeMontree(t0, Date.parse(t0) + 8_000, n)).toBe(Math.min(2, n - 1));
  });
});
