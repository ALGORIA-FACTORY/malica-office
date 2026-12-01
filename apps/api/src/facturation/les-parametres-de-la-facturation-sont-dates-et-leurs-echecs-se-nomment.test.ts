/**
 * Les paramètres de la facturation sont datés, leurs gardes passent avant leurs lectures, leurs échecs se
 * nomment (migrations 20261231398197 et 20261231398198 ; I2, I3, I5).
 *
 *   - l'échéance de paiement d'une facture d'abonnement est la colonne `jours_echeance` du réglage daté des
 *     factures, lue au jour de la facture (plus de « 15 jours » écrit dans `periode_ouvrir`) ;
 *   - les fenêtres de dédoublonnage des notifications (400 jours, 24 heures) se lisent au paramètre daté ;
 *   - `prix_ttc` arrondit à l'exposant de la devise ;
 *   - un appelant sans droit reçoit son refus nommé, même sans émetteur (le jour ne se lit plus au DECLARE) ;
 *   - le refus d'une descente se range par sa clé, une reprise d'annonce nomme ses échecs.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/les-parametres-de-la-facturation-sont-dates-et-leurs-echecs-se-nomment.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import {
  ADMIN,
  aBlanc,
  enPersonne,
  facturesDuTitulaire,
  jourDe,
  passerEtPayer,
  regler,
  socle,
  unePme,
} from "./decor-d-avance.ts";
import { enPersonne as enPersonneAvec } from "./decor-de-facture.ts";

describe(
  "les paramètres de la facturation sont datés, leurs échecs se nomment",
  { skip: !ADMIN },
  () => {
    after(async () => {
      const { pool } = await import("./decor-d-avance.ts");
      await pool?.end();
    });

    async function reglage(
      db: Parameters<typeof aBlanc>[0] extends (db: infer D) => unknown ? D : never,
    ) {
      const { rows } = await db.query<{ serie: string; chiffres: number; jours_echeance: number }>(
        "select serie, chiffres, jours_echeance from plateforme.reglages_factures order by valide_des desc, rang desc limit 1",
      );
      return rows[0]!;
    }

    it("l'échéance d'une facture suit le réglage daté : 15 jours repris, puis 30 dits par la tour", async () => {
      await aBlanc(async (db) => {
        const s = await socle(db);
        await regler(db, s, "pme", true);
        const jour = await jourDe(db, 0);
        const courant = await reglage(db);
        assert.equal(courant.jours_echeance, 15, "la valeur en vigueur est reprise telle quelle");

        const p = await unePme(db, jour);
        await passerEtPayer(db, jour);
        const [premiere] = await facturesDuTitulaire(db, p.licence);
        const { rows: e1 } = await db.query<{ n: number }>(
          "select (echeance_le - emise_le)::int as n from facturation.factures where id = $1",
          [premiere!.id],
        );
        assert.equal(e1[0]!.n, courant.jours_echeance);

        // La tour dit 30 jours à compter du lendemain : la facture née ce jour-là porte 30 jours.
        await enPersonne(db, s.operateur);
        await db.query(
          "select plateforme.factures_regler($1::jsonb, $2::date + 1, 'échéance à trente jours')",
          [
            JSON.stringify({
              serie: courant.serie,
              chiffres: courant.chiffres,
              jours_echeance: 30,
            }),
            jour,
          ],
        );
        await db.query("reset role");
        const { rows: apres } = await db.query<{ j: number }>(
          "select facturation.jours_d_echeance($1::date + 1)::int as j",
          [jour],
        );
        assert.equal(apres[0]!.j, 30);
        const { rows: avant } = await db.query<{ j: number }>(
          "select facturation.jours_d_echeance($1::date)::int as j",
          [jour],
        );
        assert.equal(avant[0]!.j, 15, "la décision ne réécrit pas le passé");
      });
    });

    it("une décision sans échéance reprend celle en vigueur ; une échéance hors bornes se refuse", async () => {
      await aBlanc(async (db) => {
        const s = await socle(db);
        const jour = await jourDe(db, 0);
        const courant = await reglage(db);
        await enPersonne(db, s.operateur);
        await db.query(
          "select plateforme.factures_regler($1::jsonb, $2::date + 2, 'sans échéance dite')",
          [JSON.stringify({ serie: courant.serie, chiffres: courant.chiffres }), jour],
        );
        await db.query("savepoint essai");
        await assert.rejects(
          () =>
            db.query("select plateforme.factures_regler($1::jsonb, $2::date + 3, 'trop long')", [
              JSON.stringify({
                serie: courant.serie,
                chiffres: courant.chiffres,
                jours_echeance: 366,
              }),
              jour,
            ]),
          /refus\.facturation\.echeance_invalide/,
        );
        await db.query("rollback to savepoint essai");
        await db.query("reset role");
        const { rows } = await db.query<{ j: number }>(
          "select facturation.jours_d_echeance($1::date + 2)::int as j",
          [jour],
        );
        assert.equal(rows[0]!.j, courant.jours_echeance);
      });
    });

    it("les fenêtres de notification se lisent au paramètre daté, plus dans les corps", async () => {
      await aBlanc(async (db) => {
        const { rows } = await db.query<{ annee: string; jour: string }>(
          `select notif.fenetre_de('rappel_annuel')::text as annee, notif.fenetre_de('reprise_quotidienne')::text as jour`,
        );
        assert.equal(rows[0]!.annee, "9600:00:00");
        assert.equal(rows[0]!.jour, "24:00:00");
        await db.query("savepoint inconnue");
        await assert.rejects(
          () => db.query("select notif.fenetre_de('inconnue')"),
          /refus\.referentiel\.manquant/,
        );
        await db.query("rollback to savepoint inconnue");
        const { rows: defs } = await db.query<{ f: string }>(
          `select p.oid::regprocedure::text as f
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname in ('facturation', 'plateforme', 'public', 'notif')
            and p.prokind = 'f' and p.prosrc ~ 'interval ''(400 days|24 hours)'''`,
        );
        assert.deepEqual(
          defs,
          [],
          "aucune fenêtre de 400 jours ni de 24 heures écrite dans un corps",
        );
      });
    });

    it("prix_ttc arrondit à l'exposant de la devise de l'émetteur", async () => {
      await aBlanc(async (db) => {
        await socle(db);
        const { rows } = await db.query<{
          r: { ht: number; tva: number; ttc: number; devise: string } | null;
        }>("select public.prix_ttc(10.12345) as r");
        const r = rows[0]!.r!;
        const { rows: e } = await db.query<{ x: number }>(
          "select facturation.exposant_de_la_devise($1)::int as x",
          [r.devise],
        );
        const exposant = e[0]!.x;
        assert.equal(r.ht, Math.round(10.12345 * 10 ** exposant) / 10 ** exposant);
        const { rows: d } = await db.query<{ def: string }>(
          "select pg_get_functiondef('public.prix_ttc(numeric,date)'::regprocedure) as def",
        );
        assert.ok(!/round\([^)]*, 3\)/.test(d[0]!.def), "aucun arrondi au millime écrit en dur");
        assert.ok(!/current_date/i.test(d[0]!.def));
      });
    });

    it("sans émetteur, un appelant sans droit reçoit son refus nommé, pas « référentiel manquant »", async () => {
      await aBlanc(async (db) => {
        const s = await socle(db);
        await db.query("set local session_replication_role = replica");
        await db.query("delete from facturation.emetteurs");
        await db.query("set local session_replication_role = origin");
        await assert.rejects(
          () =>
            enPersonneAvec(db, s.intrus, () =>
              db.query("select plateforme.annonce_de_prix_reprendre(gen_random_uuid())"),
            ),
          /refus\.reserve\.plateforme/,
        );
        await assert.rejects(
          () =>
            enPersonneAvec(db, s.intrus, () =>
              db.query(
                "select plateforme.grille_trous(date '2030-01-01', '[]'::jsonb, '[]'::jsonb)",
              ),
            ),
          /refus\.reserve\.plateforme/,
        );
      });
    });

    it("le refus d'une descente se range par sa clé ; la reprise d'une annonce nomme ses échecs", async () => {
      await aBlanc(async (db) => {
        const { rows } = await db.query<{ a: string; b: string }>(
          `select pg_get_functiondef('facturation.descentes_dues_appliquer(uuid,date)'::regprocedure) as a,
                pg_get_functiondef('plateforme.annonce_de_prix_reprendre(uuid)'::regprocedure) as b`,
        );
        assert.ok(!/motif_fin = sqlerrm/.test(rows[0]!.a), "plus de texte de base dans motif_fin");
        assert.ok(rows[0]!.a.includes("cle_du_refus(sqlerrm)"));
        assert.ok(
          rows[0]!.b.includes("detail_erreurs") && rows[0]!.b.includes("annonce_de_prix.echec"),
        );
      });
    });
  },
);
