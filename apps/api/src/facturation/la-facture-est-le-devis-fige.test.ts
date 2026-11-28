/**
 * Une demande payée émet EXACTEMENT ce qu'elle a chiffré : la facture est son devis figé
 * (recette de facturation du 28 novembre 2026, T07 et T09).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * La demande à payer porte un montant, chiffré le jour où elle naît. Au paiement, les factures
 * étaient pourtant ré-émises au dû DU MOMENT. Deux écarts en sortaient, mesurés :
 *
 *  - T07 : le cabinet quitte entre la demande et le paiement. Le paiement de 20,834 émettait un
 *    complément de 35,906 ; il restait 15,072 dû sur la facture, et le paiement suivant, de
 *    16,074, devenait un solde créditeur : une facture non réglée ET un solde sur la même
 *    licence, la TVA d'une facture non encaissée que le CEO a justement voulu interdire.
 *  - T09 : le prorata d'une montée baisse d'un jour à l'autre (20,834, puis 19,841). Un paiement
 *    le lendemain du devis encaissait 0,993 de plus que la facture émise.
 *
 * Règle (CEO, par défaut) : la facture est égale au devis figé de la demande payée. Si le dû a
 * changé au point que le devis couvrirait un jour de plus que son prix, rien ne s'émet : l'argent
 * reste un solde créditeur et ce qui est dû se rechiffre avec lui.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-facture-est-le-devis-fige.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc, jourDe, socle } from "./decor-d-avance.ts";
import {
  decor,
  uneComptabilite,
  enPersonne,
  ouvrirLePerimetrePme,
  passerEtPayer,
} from "./decor-de-facture.ts";
import {
  demandeDue,
  demander,
  ouvrirLeLien,
  confirmer,
  payer,
} from "./les-gestes-d-une-demande.ts";
import { manquements, totaux } from "./les-invariants-d-une-demande.ts";

/**
 * Le cas hybride (PME + cabinet) émet deux compléments le même jour : le devis qui les rejoue
 * échoue tant qu'un second complément du même jour est avalé par la garde `deja` de
 * `emission_du_titulaire` et par l'index unique (nature, premier jour couvert). La décision du
 * 28 novembre 2026 abandonne ces compléments (une montée ouvre une période, le cabinet ne change
 * qu'à la frontière de période) : ces deux cas sont réécrits avec la période payée (lots P1 et
 * P4 de la spécification), pas rétablis ici. Mesuré : ils passent (4 sur 4) avec la migration des
 * compléments multiples du lot B ; ils échouent sans elle. Tant qu'ils sont `todo`, un échec ne
 * fait pas échouer la suite ; leur passage ne la fait pas échouer non plus.
 */
const SANS_COMPLEMENTS_MULTIPLES =
  "cas hybride réécrit par les lots P1 et P4 (spec-regle-simple.md, §2.2 et §3.7)";

/** Les ancres : le jour de l'événement tombe sur chaque jour de l'échéance (0 à 30 jours). */
const DEPUIS = Array.from({ length: 31 }, (_, i) => i);

/** Une PME Team dont un cabinet Solo paie une part, sa base payée : le cas hybride de T07. */
async function pmeHybride(db: pg.PoolClient, depuis: number) {
  await socle(db); // l'émetteur : le jour de la plateforme se lit dans son référentiel
  const ancre = await jourDe(db, -depuis);
  const d = await decor(db, "team", ancre);
  const c = await uneComptabilite(db, d);
  await db.query(
    `insert into facturation.acces
       (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
        propose_le, propose_par, repondu_le, repondu_par, effet_du)
     values ($1, $2, 'cabinet', $3, 'solo', $4::date, 'actif', $4::date, $5, $4::date, $6, $4::date)`,
    [d.tenant, d.licence, c.cabinet, d.mois, c.expert, d.titulaire],
  );
  await ouvrirLePerimetrePme(db, d);
  await passerEtPayer(db, ancre);
  return { d, c, jour: await jourDe(db) };
}

async function lecabinetArrete(db: pg.PoolClient, licence: string, expert: string) {
  await db.query("reset role");
  const { rows } = await db.query<{ id: string }>(
    "select id from facturation.acces where licence_id = $1",
    [licence],
  );
  await enPersonne(db, expert, () => db.query("select public.acces_arreter($1)", [rows[0]!.id]));
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
}

describe("la facture est le devis figé", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it(
    "T07 : le cabinet quitte entre la demande et le paiement — la facture vaut le devis, rien ne reste dû, aucun solde",
    { todo: SANS_COMPLEMENTS_MULTIPLES },
    async () => {
      const echecs: string[] = [];
      for (const n of DEPUIS) {
        await aBlanc(async (db) => {
          try {
            const { d, c, jour } = await pmeHybride(db, n);
            const premiere = await demander(db, d, "premium");
            // Le lien de la demande s'ouvre chez le prestataire AVANT que le cabinet ne parte : une
            // fois la demande remplacée, la base refuse d'en ouvrir un (un-lien-remplace-ne-se-paie-plus).
            await ouvrirLeLien(db, d, premiere.paiement_id, "REF-1");
            await lecabinetArrete(db, d.licence, c.expert);

            await confirmer(db, d, premiere.paiement_id, "REF-1");
            await db.query("reset role");
            const { rows: enc } = await db.query<{ ttc: string }>(
              `select coalesce(sum(f.montant_ttc), 0)::text as ttc
               from facturation.paiement_imputations i
               join facturation.encaissements en on en.id = i.encaissement_id
               join facturation.factures f on f.id = en.facture_id
              where i.paiement_id = $1`,
              [premiere.paiement_id],
            );
            assert.equal(
              Number(enc[0]!.ttc),
              Number(premiere.ttc),
              "les factures payées par ce paiement valent ce qu'il a encaissé",
            );

            // Ce qui reste dû après l'arrêt du cabinet se redemande, et se paie.
            const reste = await demandeDue(db, d.licence);
            assert.ok(reste, "la part que le cabinet ne paie plus se redemande");
            await payer(db, d, reste.paiement_id, "REF-2");

            assert.deepEqual(await manquements(db, d.licence, jour), []);
          } catch (e) {
            echecs.push(
              `[ancre il y a ${n} j] ${(e as Error).message.split("\n").slice(0, 12).join(" / ")}`,
            );
          }
        });
      }
      assert.deepEqual(echecs, [], `${echecs.length} ancre(s) en défaut sur ${DEPUIS.length}`);
    },
  );

  it(
    "T07 : l'ancien lien, ouvert avant le remplacement de la demande, payé ensuite — l'argent se retrouve en factures réglées",
    { todo: SANS_COMPLEMENTS_MULTIPLES },
    async () => {
      const echecs: string[] = [];
      let exercees = 0;
      for (const n of DEPUIS) {
        await aBlanc(async (db) => {
          try {
            const { d, c, jour } = await pmeHybride(db, n);
            const premiere = await demander(db, d, "premium");
            await ouvrirLeLien(db, d, premiere.paiement_id, "REF-1");
            await lecabinetArrete(db, d.licence, c.expert);
            // La demande que l'arrêt a fait naître : son lien est ouvert AVANT que la première ne soit payée.
            const seconde = await demandeDue(db, d.licence);
            if (!seconde) {
              // La base de cette ancre a commencé avant l'accord de la comptabilité : son départ
              // ne change rien à ce que la PME doit aujourd'hui, il n'y a rien à rejouer.
              await confirmer(db, d, premiere.paiement_id, "REF-1");
              const due = await demandeDue(db, d.licence);
              if (due) await payer(db, d, due.paiement_id, "REF-3");
              assert.deepEqual(await manquements(db, d.licence, jour), []);
              return;
            }
            exercees++;
            await ouvrirLeLien(db, d, seconde.paiement_id, "REF-2");

            await confirmer(db, d, premiere.paiement_id, "REF-1");
            await confirmer(db, d, seconde.paiement_id, "REF-2");
            const reste = await demandeDue(db, d.licence);
            if (reste) await payer(db, d, reste.paiement_id, "REF-3");

            assert.deepEqual(await manquements(db, d.licence, jour), []);
            const t = await totaux(db, d.licence);
            assert.equal(t.facture, t.encaisse, "tout ce qui est facturé est encaissé");
          } catch (e) {
            echecs.push(
              `[ancre il y a ${n} j] ${(e as Error).message.split("\n").slice(0, 12).join(" / ")}`,
            );
          }
        });
      }
      assert.deepEqual(echecs, [], `${echecs.length} ancre(s) en défaut sur ${DEPUIS.length}`);
      assert.ok(exercees >= 25, `le cas est joué sur ${exercees} ancres sur ${DEPUIS.length}`);
    },
  );

  it("T09 : un devis d'hier payé aujourd'hui donne une facture égale au devis, au millime", async () => {
    const echecs: string[] = [];
    for (const n of DEPUIS.filter((k) => k >= 1)) {
      await aBlanc(async (db) => {
        try {
          await socle(db);
          const ancre = await jourDe(db, -n);
          const hier = await jourDe(db, -1);
          const d = await decor(db, "basic", ancre);
          await ouvrirLePerimetrePme(db, d);
          await passerEtPayer(db, ancre);

          // Le devis de Basic → Team chiffré HIER, tel que `forfait_demander` l'aurait posé.
          await db.query("reset role");
          const { rows } = await db.query<{ r: Record<string, string> }>(
            "select facturation.facture_jouee($1, 'team', $2, $3::date, false) as r",
            [d.licence, d.tenant, hier],
          );
          const r = rows[0]!.r;
          const { rows: m } = await db.query<{ paiement_id: string }>(
            `select (facturation.montee_demandee_ouvrir($1, $2, 'team', $3::numeric, $4::numeric,
                       $5::numeric, $6::numeric, $7, 'Passage Basic → Team', $8, null, $9::date, 0)
                     -> 'paiement' ->> 'paiement_id') as paiement_id`,
            [
              d.licence,
              d.tenant,
              r["ht"],
              r["tva"],
              r["timbre"],
              r["ttc"],
              r["devise"],
              d.titulaire,
              hier,
            ],
          );
          await payer(db, d, m[0]!.paiement_id);

          const { rows: enc } = await db.query<{ ttc: string }>(
            `select coalesce(sum(f.montant_ttc), 0)::text as ttc
               from facturation.paiement_imputations i
               join facturation.encaissements en on en.id = i.encaissement_id
               join facturation.factures f on f.id = en.facture_id
              where i.paiement_id = $1`,
            [m[0]!.paiement_id],
          );
          assert.equal(Number(enc[0]!.ttc), Number(r["ttc"]), "la facture vaut le devis");
          assert.deepEqual(await manquements(db, d.licence, hier), []);
        } catch (e) {
          echecs.push(
            `[ancre il y a ${n} j] ${(e as Error).message.split("\n").slice(0, 12).join(" / ")}`,
          );
        }
      });
    }
    assert.deepEqual(echecs, [], `${echecs.length} ancre(s) en défaut`);
  });

  it("un devis périmé n'émet rien : l'argent d'un second lien reste un solde créditeur, jamais un jour payé deux fois", async () => {
    await aBlanc(async (db) => {
      await socle(db);
      const ancre = await jourDe(db, -10);
      const jour = await jourDe(db);
      const d = await decor(db, "basic", ancre);
      await ouvrirLePerimetrePme(db, d);
      await passerEtPayer(db, ancre);

      // Solo se demande, son lien s'ouvre ; puis Team se demande et remplace Solo.
      const solo = await demander(db, d, "solo");
      await ouvrirLeLien(db, d, solo.paiement_id, "REF-SOLO");
      const team = await demander(db, d, "team");
      await payer(db, d, team.paiement_id, "REF-TEAM");

      // L'ancien lien de Solo est payé quand même : son devis couvrirait un jour de plus que son prix.
      await confirmer(db, d, solo.paiement_id, "REF-SOLO");

      await db.query("reset role");
      const { rows: nature } = await db.query<{ n: string }>(
        `select count(*)::text as n from facturation.factures
          where licence_id = $1 and nature = 'complement'`,
        [d.licence],
      );
      assert.equal(nature[0]!.n, "1", "seul le complément de Team est émis");
      const { rows: o } = await db.query<{ offre_code: string }>(
        "select offre_code from facturation.forfait_courant_v where licence_id = $1",
        [d.licence],
      );
      assert.equal(o[0]!.offre_code, "team");
      const { rows: s } = await db.query<{ s: string }>(
        "select facturation.solde_crediteur($1)::text as s",
        [d.licence],
      );
      assert.equal(
        Number(s[0]!.s),
        Number(solo.ttc),
        "l'argent du second lien est un solde créditeur",
      );
      const { rows: refus } = await db.query<{ refus: string }>(
        `select o.refus from facturation.montees_ouvertes o
           join facturation.paiements_en_ligne p on p.montee_demandee_id = o.montee_id
          where p.id = $1`,
        [solo.paiement_id],
      );
      assert.equal(refus[0]!.refus, "demande_perimee");
      // Hors le paiement resté sans facture et son solde, rien ne manque : aucun jour payé
      // deux fois, aucun servi sans paiement.
      assert.deepEqual(
        (await manquements(db, d.licence, jour)).filter(
          (m) => !m.startsWith("solde") && !m.startsWith("paiement"),
        ),
        [],
      );
    });
  });
});
