/**
 * La file de la comptabilité s'ouvre avec beaucoup de pièces en attente (29 décembre 2026).
 *
 * Elle mettait 9 s à 300 pièces et dépassait le délai à 1 000 : chaque pièce rejugeait le droit de
 * lire, plusieurs fois, et chaque achat relisait tous les choix de nature déjà faits dans la société.
 * Le travail suivait le CARRÉ du nombre de pièces.
 *
 * Deux preuves, contre la vraie base et sous l'identité de chacun :
 *
 *   1. Le budget se mesure en DIFFÉRENCE : la file de `BEAUCOUP` pièces coûte, par pièce ajoutée,
 *      un nombre borné de pages lues, et autant de requêtes que celle de `PEU` pièces.
 *   2. Personne ne lit autre chose : ce que les politiques laissent voir de chaque table est
 *      exactement ce que `app.piece_lisible` accorde, pièce par pièce, et la lecture d'une liste
 *      est celle de chacune de ses pièces.
 *
 *   node --experimental-strip-types --test src/la-file-de-la-comptabilite-tient-la-charge.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { mesure, recopierLaPieceVecue } from "./banc-de-pieces-vecues.ts";
import {
  BASE_CONFIGUREE,
  monterUneSociete,
  type Personne,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { lireLaPieceDEssai } from "./lecture-d-essai.ts";

const PEU = 100;
const BEAUCOUP = 400;
/** Les pièces dont une personne a déjà choisi la nature : l'habitude du fournisseur en vient. */
const DEJA_CHOISIES = 60;
/**
 * Une cinquantaine de lectures par l'index de la pièce, deux ou trois pages chacune. Mesuré : 130, sur
 * une base de 13 000 pièces d'autres sociétés, dont les photos reprises se parcouraient toutes.
 */
const BUDGET_PAGES_PAR_PIECE = 170;

/** Les tables dont la lecture suit la pièce, et que la file lit. */
const TABLES = [
  "capture.extractions",
  "capture.analyses",
  "capture.precisions",
  "capture.piece_articles",
  "capture.familles_choisies",
  "capture.vues",
  "capture.circuit",
] as const;

interface PieceDeLaFile {
  pieceId: string;
  natureAChoisir: boolean;
}

describe("la file de la comptabilité tient la charge", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let voisine: SocieteDEssai;
  let aClasser: string;

  /** Un achat lu, d'un fournisseur connu par son matricule, que rien ne range. */
  const achat = async (qui: Personne, vis: "personnel" | "entite" = "entite") => {
    const id = await s.deposer(qui, vis);
    await sousIdentiteDuServeur(s.gens[qui].id, (db) =>
      lireLaPieceDEssai(db, id, {
        document_kind: "facture_achat",
        issuer: "Fournisseur de la charge",
        document_date: "2026-10-01",
        references: { matricule_fiscal: "7654321B/A/M/000" },
      }),
    );
    return id;
  };

  before(async () => {
    const marque = `file-${Date.now()}`;
    s = await monterUneSociete(marque);
    voisine = await monterUneSociete(`${marque}-voisine`);

    const choisie = await achat("amel");
    await s.fait("amel", "collab.envoyer", choisie);
    await s.fait("expert", "charges.classer", choisie, 0, "HONORAIRES", {
      pourLeFournisseur: true,
    });
    await recopierLaPieceVecue(s, choisie, [s.pme], `${marque}-choisie`, DEJA_CHOISIES);

    aClasser = await achat("amel");
    await s.fait("amel", "collab.envoyer", aClasser);
    await recopierLaPieceVecue(s, aClasser, [s.pme], `${marque}-peu`, PEU);

    // Chacun a de quoi être refusé : une pièce privée, une pièce de société, une société voisine.
    await achat("amel", "personnel");
    await achat("bilel");
    await achat("sami", "personnel");
    await voisine.lire("amel", await voisine.deposer("amel", "entite"));
    await s.admin.query("analyze");
  });

  after(async () => {
    try {
      await voisine?.fermer();
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("l'habitude du fournisseur vaut pour toute la file", async () => {
    const file = (await s.fait("expert", "supervision.queue", s.cabinet)) as PieceDeLaFile[];
    assert.equal(file.length, PEU + DEJA_CHOISIES + 2);
    assert.deepEqual(
      file.filter((p) => p.natureAChoisir),
      [],
      "la nature retenue pour ce fournisseur se propose à ses autres factures",
    );
  });

  it("l'ordre de la file ne change pas d'un appel à l'autre", async () => {
    const ordre = async () =>
      ((await s.fait("expert", "supervision.queue", s.cabinet)) as PieceDeLaFile[]).map(
        (p) => p.pieceId,
      );
    assert.deepEqual(await ordre(), await ordre());
  });

  it("chacun lit dans chaque table les pièces qu'il lit, et rien d'autre", async () => {
    const personnes = [
      ...(Object.keys(s.gens) as Personne[]).map((p) => s.gens[p].id),
      voisine.gens.amel.id,
      voisine.gens.expert.id,
    ];
    const { rows: toutes } = await s.admin.query<{ id: string }>(
      "select id from capture.pieces where tenant_id = any($1::uuid[])",
      [[s.pme, voisine.pme]],
    );
    const ids = toutes.map((r) => r.id);
    const lus = new Set<number>();
    for (const personne of personnes) {
      await sousIdentiteDuServeur(personne, async (db) => {
        const lire = async (sql: string) =>
          (await db.query<{ id: string }>(sql, [ids])).rows.map((r) => r.id);
        const uneParUne = await lire(
          "select u.id from unnest($1::uuid[]) u (id) where app.piece_lisible(u.id) order by 1",
        );
        lus.add(uneParUne.length);
        assert.deepEqual(
          await lire("select l.id from app.pieces_lisibles($1::uuid[]) l (id) order by 1"),
          uneParUne,
          "la liste accorde ce que chaque pièce accorde",
        );
        assert.deepEqual(
          await lire("select p.id from capture.pieces p where p.id = any($1::uuid[]) order by 1"),
          uneParUne,
          "la politique de la pièce et la règle disent la même chose",
        );
        for (const table of TABLES) {
          const { rows: presentes } = await s.admin.query<{ id: string }>(
            `select distinct x.piece_id as id from ${table} x where x.piece_id = any($1::uuid[]) order by 1`,
            [uneParUne],
          );
          assert.deepEqual(
            await lire(
              `select distinct x.piece_id as id from ${table} x where x.piece_id = any($1::uuid[]) order by 1`,
            ),
            presentes.map((r) => r.id),
            `${table} suit la pièce`,
          );
        }
      });
    }
    assert.ok(lus.size > 2, "les personnes de ce banc ne lisent pas toutes la même chose");
  });

  it(`au plus ${BUDGET_PAGES_PAR_PIECE} pages par pièce ajoutée, et pas une requête de plus`, async () => {
    const ouvrir = async () => {
      await mesure(s, "expert", "supervision.queue", s.cabinet);
      const { rendu, travail } = await mesure(s, "expert", "supervision.queue", s.cabinet);
      return { pieces: (rendu as PieceDeLaFile[]).length, ...travail };
    };
    const peu = await ouvrir();
    await recopierLaPieceVecue(s, aClasser, [s.pme], `file-beaucoup-${Date.now()}`, BEAUCOUP - PEU);
    await s.admin.query("analyze");
    const beaucoup = await ouvrir();
    const parPiece = (beaucoup.pages - peu.pages) / (beaucoup.pieces - peu.pieces);
    console.log(
      `  ${peu.pieces} pièces : ${peu.pages} pages ; ${beaucoup.pieces} pièces : ${beaucoup.pages} pages, ${parPiece.toFixed(1)} par pièce ajoutée`,
    );
    assert.equal(beaucoup.pieces - peu.pieces, BEAUCOUP - PEU);
    assert.equal(beaucoup.requetes, peu.requetes, "pas une requête par pièce");
    assert.ok(
      parPiece <= BUDGET_PAGES_PAR_PIECE,
      `${parPiece.toFixed(1)} pages par pièce, budget ${BUDGET_PAGES_PAR_PIECE}`,
    );
  });
});
