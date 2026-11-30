/**
 * Un virement d'un autre montant que le relevé se constate : l'argent reçu n'est jamais dans les
 * limbes (lot S1a, audit des silences S09 ; règle R8).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * `virement_encaisser` refuse tout montant différent du relevé (`refus.virement.montant_inexact`) :
 * un cabinet qui vire un peu moins (frais bancaires) ou un peu plus voyait son virement en banque,
 * son relevé « à encaisser », puis son abonnement suspendu, sans aucune écriture possible. Le refus
 * reste nommé ; il n'est plus terminal : `plateforme.virement_constater` inscrit l'argent reçu.
 *   - moins que le dû : le virement est constaté, le relevé reste dû du reste (la tour le liste :
 *     famille `releve_partiel`), aucune facture ne naît (R1 : la facture naît au paiement complet) ;
 *   - le complément arrive : UNE facture naît, réglée, avec UN encaissement du dû ;
 *   - plus que le dû : la facture naît, l'excédent est un solde créditeur du cabinet, remboursable ;
 *   - un virement constaté sur un relevé que la facture règle autrement (en ligne, ou exact par
 *     l'autre porte) passe en solde créditeur : jamais perdu.
 * Ce que le code ne tranche PAS (INCERTAIN, expert-comptable) : un écart par retenue à la source ou
 * frais bancaires n'est pas passé en perte ; le relevé reste dû du reste.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-virement-d-un-autre-montant-se-constate.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool } from "./decor-d-avance.ts";
import {
  aBlanc,
  compter,
  enTour,
  jourDe,
  laFamille,
  porte,
  refus,
  unReleveAEncaisser,
  type UnReleve,
} from "./decor-des-silences.ts";

type Db = pg.PoolClient;

const SQL = "select plateforme.virement_constater($1, $2::numeric, $3::date, $4, $5) as r";
const MOTIF = "Virement reçu pour un montant différent du relevé";

/** TTC − n, avec les millimes du dinar. */
const moins = (ttc: string, n: number) => (Number(ttc) - n).toFixed(3);
const plus = (ttc: string, n: number) => (Number(ttc) + n).toFixed(3);

const constater = async (db: Db, r: UnReleve, montant: string, ref: string) =>
  porte<{ facture_id: string | null; reste: string }>(db, r.d.operateur, SQL, [
    r.releve,
    montant,
    await jourDe(db),
    ref,
    MOTIF,
  ]);

const factures = (db: Db, r: UnReleve) =>
  compter(db, "select count(*) as n from facturation.releve_factures where releve_id = $1", [
    r.releve,
  ]);

describe("un virement d'un autre montant que le relevé", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le refus de l'ancienne porte reste nommé, et la nouvelle porte a ses refus", async () => {
    await aBlanc(async (db) => {
      const r = await unReleveAEncaisser(db);
      const jour = await jourDe(db);
      const ancien = await enTour(db, r.d.operateur, () =>
        refus(db, "select plateforme.virement_encaisser($1, $2::numeric, $3::date, 'VIR-X')", [
          r.releve,
          moins(r.ttc, 0.5),
          jour,
        ]),
      );
      assert.match(ancien?.message ?? "", /refus\.virement\.montant_inexact/);

      const essayer = async (qui: string, v: unknown[]) =>
        (await enTour(db, qui, () => refus(db, SQL, v)))?.message ?? "(accepté)";
      const bon = [r.releve, moins(r.ttc, 1), jour, "VIR-1", MOTIF];
      assert.match(await essayer(r.d.titulaire, bon), /refus\.reserve\.plateforme/);
      assert.match(
        await essayer(r.d.operateur, [r.releve, "0", jour, "VIR-1", MOTIF]),
        /refus\.virement\.montant_illisible/,
      );
      assert.match(
        await essayer(r.d.operateur, [r.releve, "-5.000", jour, "VIR-1", MOTIF]),
        /refus\.virement\.montant_illisible/,
      );
      assert.match(
        await essayer(r.d.operateur, [r.releve, "1.0005", jour, "VIR-1", MOTIF]),
        /refus\.virement\.montant_illisible/,
      );
      assert.match(
        await essayer(r.d.operateur, [r.releve, "1.000", "2099-01-01", "VIR-1", MOTIF]),
        /refus\.virement\.date/,
      );
      assert.match(
        await essayer(r.d.operateur, [r.releve, "1.000", jour, " ", MOTIF]),
        /refus\.virement\.reference/,
      );
      assert.match(
        await essayer(r.d.operateur, [r.releve, "1.000", jour, "VIR-1", " "]),
        /refus\.saisie\.incomplete/,
      );
      assert.equal(
        await compter(db, "select count(*) as n from facturation.virements_de_releve"),
        0,
        "aucun refus n'a rien écrit",
      );
    });
  });

  it("moins que le dû : constaté, le relevé reste dû du reste, la tour le liste ; le complément fait naître UNE facture", async () => {
    await aBlanc(async (db) => {
      const r = await unReleveAEncaisser(db);
      const reste = moins(r.ttc, 1);

      const a = await constater(db, r, "1.000", "VIR-A");
      assert.equal(a.facture_id, null, "aucune facture avant le paiement complet");
      assert.equal(Number(a.reste), Number(reste));
      assert.equal(await factures(db, r), 0);
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.virements_de_releve where releve_id = $1",
          [r.releve],
        ),
        1,
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1 and action = 'virement.constate'",
          [r.releve],
        ),
        1,
        "l'acte est audité, au nom de la personne",
      );
      const lignes = await laFamille(db, r.d.operateur, "releve_partiel");
      assert.equal(lignes.length, 1, "la tour liste le relevé partiellement réglé");
      assert.equal(lignes[0]!.objet_id, r.releve);
      assert.equal(lignes[0]!.societe, r.c.cabinet);
      assert.equal(Number(lignes[0]!.montant), Number(reste), "le reste dû");
      assert.equal(lignes[0]!.porte, "plateforme.virement_constater");
      const aEncaisser = await enTour(
        db,
        r.d.operateur,
        async () =>
          (
            await db.query<{ n: string }>(
              "select count(*) as n from plateforme.releves_a_encaisser() where releve_id = $1",
              [r.releve],
            )
          ).rows[0]!.n,
      );
      assert.equal(Number(aEncaisser), 1, "le relevé reste à encaisser");

      // Une référence ne se constate qu'une fois.
      const jour = await jourDe(db);
      const deja = await enTour(db, r.d.operateur, () =>
        refus(db, SQL, [r.releve, "1.000", jour, "VIR-A", MOTIF]),
      );
      assert.match(deja?.message ?? "", /refus\.virement\.reference_deja_utilisee/);

      const b = await constater(db, r, reste, "VIR-B");
      assert.ok(b.facture_id, "le complément fait naître la facture");
      assert.equal(await factures(db, r), 1, "UNE facture");
      const enc = await db.query<{ montant: string; moyen: string; reference: string }>(
        "select montant::text, moyen, reference from facturation.encaissements where facture_id = $1",
        [b.facture_id],
      );
      assert.equal(enc.rowCount, 1, "UN encaissement du dû");
      assert.equal(Number(enc.rows[0]!.montant), Number(r.ttc));
      assert.equal(enc.rows[0]!.moyen, "virement");
      assert.match(enc.rows[0]!.reference, /VIR-A/);
      assert.match(enc.rows[0]!.reference, /VIR-B/);
      assert.equal((await laFamille(db, r.d.operateur, "releve_partiel")).length, 0);
      assert.equal(
        (await laFamille(db, r.d.operateur, "solde_crediteur")).length,
        0,
        "aucun excédent",
      );

      const rejeu = await enTour(db, r.d.operateur, () =>
        refus(db, SQL, [r.releve, "1.000", jour, "VIR-C", MOTIF]),
      );
      assert.match(
        rejeu?.message ?? "",
        /refus\.releve\.deja_regle/,
        "un relevé réglé ne reçoit plus rien",
      );
    });
  });

  it("plus que le dû : la facture naît, l'excédent est un solde créditeur du cabinet", async () => {
    await aBlanc(async (db) => {
      const r = await unReleveAEncaisser(db);
      const x = await constater(db, r, plus(r.ttc, 2), "VIR-PLUS");
      assert.ok(x.facture_id);
      assert.equal(await factures(db, r), 1);
      const solde = (await laFamille(db, r.d.operateur, "solde_crediteur")).filter(
        (l) => l.societe === r.c.cabinet,
      );
      assert.equal(solde.length, 1, "l'excédent attend à la tour");
      assert.equal(Number(solde[0]!.montant), 2, "2,000 TND à rendre");
    });
  });

  it("le montant exact passe par la même porte et fait naître la facture", async () => {
    await aBlanc(async (db) => {
      const r = await unReleveAEncaisser(db);
      const x = await constater(db, r, r.ttc, "VIR-EXACT");
      assert.ok(x.facture_id);
      assert.equal((await laFamille(db, r.d.operateur, "solde_crediteur")).length, 0);
    });
  });

  it("un virement partiel sur un relevé que la facture règle autrement passe en solde : jamais perdu", async () => {
    await aBlanc(async (db) => {
      const r = await unReleveAEncaisser(db);
      await constater(db, r, "1.000", "VIR-PARTIEL");
      await porte(
        db,
        r.d.operateur,
        "select plateforme.virement_encaisser($1, $2::numeric, $3::date, 'VIR-EXACT-AILLEURS') as r",
        [r.releve, r.ttc, await jourDe(db)],
      );
      assert.equal(await factures(db, r), 1);
      const solde = (await laFamille(db, r.d.operateur, "solde_crediteur")).filter(
        (l) => l.societe === r.c.cabinet,
      );
      assert.equal(solde.length, 1, "le virement partiel n'est pas resté sans emploi");
      assert.equal(Number(solde[0]!.montant), 1);
      assert.equal((await laFamille(db, r.d.operateur, "releve_partiel")).length, 0);
    });
  });
});
