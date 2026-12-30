/**
 * Une pièce juste ne se fait pas reprendre : les 158 pièces composées d'`outils/jeu-algoria`, prises
 * avec leurs vraies valeurs, passent par les règles de leur grille. Une règle qui en contredit une
 * est mal traduite — sauf les pièces nommées ici, qui se contredisent vraiment : leur RIB est fictif.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import type { PieceLue } from "@malica/socle/engines/regles-de-grille/index";
import pg from "pg";

import { BASE_CONFIGUREE } from "../circuit-d-essai.ts";
import { lireLeCatalogue, type Catalogue } from "./catalogue.ts";
import { jugerLaPiece } from "./controler.ts";

const CAS = new URL("../../../../outils/jeu-algoria/cas/", import.meta.url);
const JOUR = "2026-10-01";

/** « pièce grille.règle » : ce que le jeu porte de vraiment contradictoire. */
const VRAIMENT_CONTRADICTOIRES = [
  // La clé d'un RIB fictif n'est pas la bonne.
  "130 virement.P01",
  "136 releve_bancaire.P09",
  "137 releve_bancaire.P09",
];

interface CasDuJeu {
  readonly id: string;
  readonly grille: string | null;
  readonly dossier: { readonly nom: string; readonly identifiantFiscal: string };
  readonly piece: { readonly exposant?: number };
  readonly attendu: {
    readonly concepts: Readonly<Record<string, unknown>>;
    readonly confondus?: Readonly<Record<string, string>>;
  };
}

const enUnites = (v: unknown, exposant: number): string => {
  const [entier, decimales = ""] = String(v).split(".") as [string, string?];
  return String(BigInt(entier + decimales.padEnd(exposant, "0")));
};

/** La valeur vraie, comme la base la garde : un montant en plus petites unités. */
function commeEnBase(v: unknown, type: string, exposant: number): string {
  if (type === "montant")
    return v !== null && typeof v === "object"
      ? JSON.stringify(
          Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enUnites(x, exposant)])),
        )
      : enUnites(v, exposant);
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

function pieceVraie(cas: CasDuJeu, grille: string, catalogue: Catalogue): PieceLue {
  const definitions = catalogue.definitions.get(grille)!;
  const exposant = cas.piece.exposant ?? 3;
  const { concepts, confondus = {} } = cas.attendu;
  const valeur = (champ: string, v: unknown, rang: number | null) => {
    const d = definitions.get(champ);
    return d && v !== null && v !== undefined
      ? [
          {
            champ,
            rang,
            instance: null,
            valeur: commeEnBase(v, d.type, exposant),
            statut: "prouve",
          },
        ]
      : [];
  };
  return {
    id: cas.id,
    grille,
    exposant,
    annonces: null,
    valeurs: [
      ...[...definitions.keys()]
        .filter((c) => c !== "lignes")
        .flatMap((c) => valeur(c, concepts[c] ?? concepts[confondus[c] ?? ""], null)),
      ...((concepts["lignes"] ?? []) as Record<string, unknown>[]).flatMap((l, i) =>
        Object.entries(l).flatMap(([c, v]) => valeur(c, v, i)),
      ),
    ],
  };
}

describe("une pièce juste ne contredit rien", { skip: !BASE_CONFIGUREE }, () => {
  let admin: pg.Pool;
  let catalogue: Catalogue;

  before(async () => {
    admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    const db = await admin.connect();
    try {
      const { rows } = await db.query<{ id: string }>(
        `select id from ref.jurisdiction_packs where jurisdiction = 'TN' and version = '2026.1'`,
      );
      catalogue = await lireLeCatalogue(db, rows[0]!.id, JOUR);
    } finally {
      db.release();
    }
  });
  after(() => admin?.end());

  it("les règles de sa grille la laissent passer, seule comme parmi les autres pièces du dossier", () => {
    const cas = readdirSync(CAS)
      .sort()
      .map((f) => JSON.parse(readFileSync(new URL(f, CAS), "utf8")) as CasDuJeu)
      .flatMap((c) =>
        c.grille && catalogue.definitions.has(c.grille)
          ? [{ cas: c, piece: pieceVraie(c, c.grille, catalogue) }]
          : [],
      );
    assert.ok(cas.length > 150, `${cas.length} pièces`);

    const contredites = new Set<string>();
    let respectees = 0;
    for (const { cas: c, piece } of cas) {
      const autres = new Map<string, PieceLue[]>();
      for (const { piece: p } of cas)
        if (p.id !== piece.id) autres.set(p.grille, [...(autres.get(p.grille) ?? []), p]);
      for (const pieces of [new Map<string, PieceLue[]>(), autres]) {
        const { comptes, constats } = jugerLaPiece(
          {
            piece,
            pieces,
            tronquees: new Set(),
            definitions: catalogue.definitions,
            relations: catalogue.relations,
            parametres: catalogue.parametres,
            formats: catalogue.formats,
            mois: catalogue.mois,
            glyphes: catalogue.glyphes,
            toleranceMineure: catalogue.toleranceMineure,
            faits: new Map([
              ["nom", c.dossier.nom],
              ["matricule", c.dossier.identifiantFiscal],
              ["recue_le", JOUR],
            ]),
          },
          catalogue,
        );
        respectees += comptes.regles["respectee"] ?? 0;
        for (const k of constats)
          if (k.issue === "contredite") contredites.add(`${piece.id} ${piece.grille}.${k.code}`);
      }
    }
    assert.deepEqual([...contredites].sort(), VRAIMENT_CONTRADICTOIRES);
    assert.ok(respectees > 300, `${respectees} règles vérifiées`);
  });
});
