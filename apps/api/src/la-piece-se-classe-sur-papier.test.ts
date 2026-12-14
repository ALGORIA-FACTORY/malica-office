/**
 * La pièce comptabilisée se classe sur papier (14 décembre 2026, maquette de la bibliothèque).
 *
 * Une pièce dont l'écriture a été acceptée à l'import est « à classer » ; une impression pour
 * classer la fait « imprimée », d'une sortie du cabinet ; le comptable la marque « classée ».
 * Rien ne se marque à moitié, rien ne s'imprime pour classer qui ne soit comptabilisé, et un
 * étranger au cabinet ne marque rien.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-piece-se-classe-sur-papier.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { DocumentComptable, LotDEcritures } from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentite } from "./db.ts";

describe("la pièce comptabilisée se classe sur papier", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let comptabilisee = "";
  let enAttente = "";

  before(async () => {
    s = await monterUneSociete(`papier-${Date.now()}`);
    const inscrire = async () => {
      const piece = await s.deposer("amel", "entite");
      await s.lire("amel", piece);
      await s.fait("amel", "collab.envoyer", piece);
      return { piece, ecriture: await s.priseEnCharge(piece) };
    };
    const un = await inscrire();
    const deux = await inscrire();
    comptabilisee = un.piece;
    enAttente = deux.piece;
    await s.fait(
      "expert",
      "exports.genererLot",
      s.cabinet,
      s.pme,
      "2026-01-01",
      "2026-12-31",
      "fec",
      [un.ecriture],
    );
    const [lot] = (await s.fait("expert", "exports.lots", s.cabinet, s.pme)) as LotDEcritures[];
    await s.fait("expert", "exports.confirmerImport", lot!.id, [], null);
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  const papier = async () => {
    const docs = (await s.fait(
      "expert",
      "supervision.documents",
      s.cabinet,
      s.pme,
      null,
    )) as DocumentComptable[];
    return Object.fromEntries(docs.map((d) => [d.id, d.papier ?? null]));
  };
  /** Une sortie d'impression du cabinet, comme `POST /impressions` la prend. */
  const sortie = (pieces: string[]) =>
    sousIdentite(s.gens.expert.id, async (db) => {
      const { rows } = await db.query<{ s: { id: string } }>(
        `select public.sortie_inscrire($1, 'impression', $2::uuid[], 1, 1) as s`,
        [s.cabinet, pieces],
      );
      return rows[0]!.s.id;
    });
  const imprimerPourClasser = (pieces: string[], id: string, qui = s.gens.expert.id) =>
    sousIdentite(qui, (db) =>
      db.query(`select public.papier_inscrire($1, $2::uuid[], 'imprimee', $3)`, [
        s.cabinet,
        pieces,
        id,
      ]),
    );

  it("dit « à classer » la seule pièce comptabilisée", async () => {
    const etat = await papier();
    assert.equal(etat[comptabilisee], "a_classer");
    assert.equal(etat[enAttente], null, "pas comptabilisée : rien à classer");
  });

  it("n'imprime pour classer que ce qui est comptabilisé, et ne marque classé que l'imprimé", async () => {
    await assert.rejects(
      s.fait("expert", "supervision.marquerClasseesSurPapier", s.cabinet, [comptabilisee]),
      /refus\.papier\.pas_imprimee/,
    );
    const melee = await sortie([comptabilisee, enAttente]);
    await assert.rejects(
      imprimerPourClasser([comptabilisee, enAttente], melee),
      /refus\.papier\.non_comptabilisee/,
      "une seule pièce hors règle refuse le tout",
    );
    assert.equal((await papier())[comptabilisee], "a_classer", "rien marqué à moitié");
    await assert.rejects(
      imprimerPourClasser([comptabilisee], await sortie([enAttente])),
      /refus\.saisie\.mal_formee/,
      "la sortie doit porter la pièce",
    );
  });

  it("passe « imprimée » puis « classée », une seule fois chacune", async () => {
    await imprimerPourClasser([comptabilisee], await sortie([comptabilisee]));
    assert.equal((await papier())[comptabilisee], "imprimee");
    await assert.rejects(
      imprimerPourClasser([comptabilisee], await sortie([comptabilisee])),
      /refus\.papier\.deja_imprimee/,
    );
    await assert.rejects(
      s.fait("sami", "supervision.marquerClasseesSurPapier", s.cabinet, [comptabilisee]),
      /refus\.introuvable\.dossier/,
      "un membre de la société ne marque rien au nom du cabinet",
    );
    const r = (await s.fait("expert", "supervision.marquerClasseesSurPapier", s.cabinet, [
      comptabilisee,
    ])) as { n: number };
    assert.equal(r.n, 1);
    assert.equal((await papier())[comptabilisee], "classee");
    await assert.rejects(
      s.fait("expert", "supervision.marquerClasseesSurPapier", s.cabinet, [comptabilisee]),
      /refus\.papier\.pas_imprimee/,
    );
    const { rows } = await s.admin.query<{ n: number }>(
      `select count(*)::int as n from collab.classements_papier where piece_id = $1`,
      [comptabilisee],
    );
    assert.equal(rows[0]!.n, 2, "deux faits, en ajout seul");
  });
});
