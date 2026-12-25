// @vitest-environment jsdom
/**
 * Un lot laissé en route se reprend, et ne dit que ce que la base dit (25 décembre 2026).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PieceLue } from "@malica/socle/ports/repositories";

import { cleDeConfirmation, etatAuBilan, peutPartir } from "@/lib/bilan-du-lot";
import {
  cleDesLots,
  lireLesLots,
  lotRetenu,
  oublierDesLots,
  reprisesDesLots,
  retenirLeLot,
  type LotEnCours,
} from "@/lib/lots-en-cours";

const [A, B, C] = [1, 2, 3].map((n) => `00000000-0000-4000-8000-00000000000${n}`) as [
  string,
  string,
  string,
];
const CLE = cleDesLots("personne", "societe");
const lot = (pieces: string[], plus: Partial<LotEnCours> = {}): LotEnCours => ({
  pieces,
  etape: 4,
  vue: null,
  confirmees: [],
  passees: [],
  ...plus,
});
const piece = (id: string, plus: Record<string, unknown> = {}): PieceLue =>
  ({
    id,
    status: "lue",
    vis: "entite",
    createdAt: "2026-12-25T10:00:00Z",
    dateDocument: "2026-12-20",
    total: "119.000",
    alerte: null,
    gardeeLe: null,
    ...plus,
  }) as unknown as PieceLue;
const nonLue = (id: string) =>
  piece(id, {
    status: "capturee",
    lecture: {
      etat: "epuise",
      demandeLe: "2026-12-25T10:00:00Z",
      code: "lecture.illisible",
      reessaieLe: null,
    },
  });

const dit = { destination: null, confirmees: new Set<string>(), restees: new Set<string>() };

describe("l'état d'une pièce au bilan", () => {
  it("un seul état, dans cet ordre : partie, gardée, restée, lecture, à vérifier, date", () => {
    expect(etatAuBilan(piece(A), dit)).toBe("prete");
    expect(etatAuBilan(piece(A, { dateDocument: null }), dit)).toBe("sans_date");
    expect(etatAuBilan(piece(A, { vis: "partage" }), dit)).toBe("envoyee");
    expect(etatAuBilan(piece(A, { vis: "partage", dateDocument: null }), dit)).toBe(
      "envoyee_sans_date",
    );
    expect(etatAuBilan(piece(A, { gardeeLe: "2026-12-25" }), dit)).toBe("gardee");
    expect(etatAuBilan(piece(A), { ...dit, restees: new Set([A]) })).toBe("restee");
    expect(etatAuBilan(nonLue(A), dit)).toBe("non_lue");
    expect(etatAuBilan(piece(A, { status: "capturee" }), dit)).toBe("a_lire");
    expect(etatAuBilan(piece(A, { alerte: { code: "total_absent", niveau: "bloque" } }), dit)).toBe(
      "a_verifier",
    );
  });

  it("rendue par la comptabilité ou le propriétaire : « Retour », jamais « Envoyée », et pas à reprendre ici", () => {
    const rendue = piece(A, { vis: "partage", status: "retournee" });
    const parLeProprietaire = piece(B, {
      circuit: { recoit: false, dernier: "retournee", retourPar: "Amel" },
    });
    expect(etatAuBilan(rendue, { ...dit, destination: "cabinet" })).toBe("retour");
    expect(etatAuBilan(parLeProprietaire, { ...dit, destination: "proprietaire" })).toBe("retour");
    expect(reprisesDesLots([lot([A])], [rendue], "cabinet")).toEqual([]);
    expect(reprisesDesLots([lot([A, C])], [rendue, piece(C)], "cabinet")[0]?.pieces).toEqual([C]);
  });

  it("une confirmation vaut pour l'alerte dite, pas pour la suivante", () => {
    const ecart = piece(A, { alerte: { code: "total_en_ecart", niveau: "confirmer" } });
    const confirmees = new Set([cleDeConfirmation(ecart)]);
    expect(peutPartir(ecart, new Set())).toBe(false);
    expect(peutPartir(ecart, confirmees)).toBe(true);
    const avoir = piece(A, { alerte: { code: "avoir", niveau: "confirmer" } });
    expect(peutPartir(avoir, confirmees)).toBe(false);
  });
});

describe("les lots laissés en route", () => {
  beforeEach(() => window.localStorage.clear());

  it("se rangent le dernier d'abord, et une pièce n'est que dans un lot", () => {
    retenirLeLot(CLE, lot([A, B]));
    retenirLeLot(CLE, lot([B, C]));
    expect(lireLesLots(CLE).map((l) => l.pieces)).toEqual([[B, C], [A]]);
    expect(lotRetenu(CLE, [A])?.pieces).toEqual([A]);
    oublierDesLots(CLE, [A, B]);
    expect(lireLesLots(CLE).map((l) => l.pieces)).toEqual([[C]]);
  });

  it("un stockage abîmé ou refusé ne casse rien", () => {
    window.localStorage.setItem(CLE, '[{"pieces":["x"],"etape":4},{"pieces":3},null]');
    expect(lireLesLots(CLE)).toEqual([]);
    window.localStorage.setItem(CLE, "{");
    expect(lireLesLots(CLE)).toEqual([]);
    const espion = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("plein");
    });
    expect(() => retenirLeLot(CLE, lot([A]))).not.toThrow();
    espion.mockRestore();
  });

  it("la reprise dit ce qui attend, et ne cache pas une pièce non lue", () => {
    const [r] = reprisesDesLots(
      [lot([A, B, C], { vue: B })],
      [piece(A), piece(B), nonLue(C)],
      null,
    );
    expect(r).toMatchObject({ attente: "a_verifier", nombre: 2, nonLues: 1, etape: 4, vue: B });
  });

  it("un lot dont tout est parti, gardé ou supprimé disparaît", () => {
    const parties = [piece(A, { vis: "partage" }), piece(B, { gardeeLe: "2026-12-25" })];
    expect(reprisesDesLots([lot([A, B, C])], parties, null)).toEqual([]);
  });

  it("rien n'est lu : on reprend à la lecture, ou avant elle", () => {
    expect(reprisesDesLots([lot([A])], [nonLue(A)], null)[0]).toMatchObject({
      attente: "non_lues",
      etape: 3,
    });
    expect(
      reprisesDesLots([lot([A], { etape: 1 })], [piece(A, { status: "capturee" })], null)[0],
    ).toMatchObject({ attente: "a_lire", etape: 1 });
  });
});
