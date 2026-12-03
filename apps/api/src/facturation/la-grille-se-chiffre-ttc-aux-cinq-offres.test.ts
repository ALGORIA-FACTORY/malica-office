/**
 * PAY-27 (recette v29) — la grille tarifaire se chiffre, TTC, sur les cinq offres : TVA 19 % + timbre 1,000.
 *
 *   Basic   9,000 HT →  11,710 TTC
 *   Solo   19,000 HT →  23,610 TTC
 *   Team   34,000 HT →  41,460 TTC
 *   Premium 59,000 HT → 71,210 TTC
 *   Année  90,000 HT → 108,100 TTC   (10 mois payés, 2 offerts : 10 × 9,000 en Basic)
 *
 * Les cinq montants TTC sont NOMMÉS ici, un à un, comme chiffres d'un calcul fait à la main puis refait :
 * TVA = HT × 19 % arrondie au millime, plus le timbre de 1,000 ; ils ne sortent pas de ce qu'ils vérifient. On
 * les éprouve par les DEUX portes qui chiffrent :
 *
 *   1. `public.prix_ttc` — le chiffrage de la base, que l'écran affiche avant de payer ;
 *   2. la facture que la base émet réellement au paiement de la première période de chaque offre, et la
 *      proposition de l'année (`public.mon_annuel`) — ce que le client paie, pas ce que l'écran annonce.
 *
 * Aucun prix n'est écrit dans le code de production : les HT sont lus dans la grille du 19 octobre 2026
 * (`ref.offre_a`, date épinglée) ; s'ils changeaient, l'épreuve le dirait avant les TTC.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test --test-concurrency=1 src/facturation/la-grille-se-chiffre-ttc-aux-cinq-offres.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import {
  ADMIN,
  aBlanc,
  enPersonne,
  jourDe,
  payerLesDus,
  pool,
  regler,
  socle,
  unePme,
} from "./decor-d-avance.ts";

/** La grille du 19 octobre 2026 et ce qu'elle doit coûter TTC : calculs à la main, refaits un à un. */
const GRILLE = {
  basic: { ht: "9.000", tva: "1.710", ttc: "11.710" },
  solo: { ht: "19.000", tva: "3.610", ttc: "23.610" },
  team: { ht: "34.000", tva: "6.460", ttc: "41.460" },
  premium: { ht: "59.000", tva: "11.210", ttc: "71.210" },
} as const;
const ANNEE = { ht: "90.000", tva: "17.100", ttc: "108.100", mois: 10, offerts: 2 } as const;
const TIMBRE = "1.000";
const JOUR_DE_LA_GRILLE = "2026-10-19";
const OFFRES = Object.keys(GRILLE) as Array<keyof typeof GRILLE>;

describe("PAY-27 : la grille se chiffre TTC aux cinq offres", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("les prix HT de la grille sont ceux qu'on chiffre (sinon l'épreuve le dit avant les TTC)", async () => {
    await aBlanc(async (db) => {
      for (const offre of OFFRES) {
        const { rows } = await db.query<{ ht: string }>(
          "select prix_mensuel_ht::text as ht from ref.offre_a($1, $2::date)",
          [offre, JOUR_DE_LA_GRILLE],
        );
        assert.equal(rows[0]?.ht, GRILLE[offre].ht, offre);
      }
    });
  });

  it("public.prix_ttc chiffre chaque offre : TVA 19 % au millime, timbre 1,000", async () => {
    await aBlanc(async (db) => {
      await socle(db);
      for (const offre of OFFRES) {
        const { rows } = await db.query<{ r: Record<string, unknown> }>(
          "select public.prix_ttc($1::numeric, $2::date) as r",
          [GRILLE[offre].ht, JOUR_DE_LA_GRILLE],
        );
        const r = rows[0]!.r;
        assert.equal(Number(r["taux"]), 0.19, `${offre} : le taux`);
        assert.deepEqual(
          [r["ht"], r["tva"], r["timbre"], r["ttc"], r["devise"]].map(String),
          [
            Number(GRILLE[offre].ht).toString(),
            Number(GRILLE[offre].tva).toString(),
            Number(TIMBRE).toString(),
            Number(GRILLE[offre].ttc).toString(),
            "TND",
          ],
          offre,
        );
      }
      // Le millime, pas le centime : 12,345 × 19 % = 2,34555 → 2,346 (demi supérieur) ; TTC 12,345 + 2,346 + 1,000.
      const millime = await db.query<{ r: Record<string, unknown> }>(
        "select public.prix_ttc($1::numeric, $2::date) as r",
        ["12.345", JOUR_DE_LA_GRILLE],
      );
      assert.equal(Number(millime.rows[0]!.r["tva"]), 2.346);
      assert.equal(Number(millime.rows[0]!.r["ttc"]), 15.691);
      // L'année : dix mois payés sur douze, soit dix fois le prix Basic.
      const { rows } = await db.query<{ r: Record<string, unknown> }>(
        "select public.prix_ttc($1::numeric, $2::date) as r",
        [ANNEE.ht, JOUR_DE_LA_GRILLE],
      );
      assert.equal(Number(rows[0]!.r["ttc"]), Number(ANNEE.ttc));
      assert.equal(Number(rows[0]!.r["tva"]), Number(ANNEE.tva));
      assert.equal(Number(ANNEE.ht), ANNEE.mois * Number(GRILLE.basic.ht));
      assert.equal(ANNEE.mois + ANNEE.offerts, 12);
    });
  });

  it("la facture émise au paiement de la première période porte ces TTC, offre par offre", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const jour = await jourDe(db, -3);
      const pmes = new Map<string, string>();
      for (const offre of OFFRES) pmes.set(offre, (await unePme(db, jour, offre)).licence);
      await db.query("set constraints all immediate");
      await payerLesDus(db);

      for (const offre of OFFRES) {
        const { rows } = await db.query<{
          ht: string;
          tva: string;
          timbre: string;
          ttc: string;
          taux: string;
          statut: string;
        }>(
          `select f.montant_ht::text as ht, f.montant_tva::text as tva, f.timbre::text as timbre,
                  f.montant_ttc::text as ttc, f.taux_tva::text as taux, f.statut
             from facturation.factures f
            where f.licence_id = $1 and f.payeur_type = 'titulaire' and f.avoir_de is null
              and f.nature = 'base'`,
          [pmes.get(offre)],
        );
        assert.equal(rows.length, 1, `${offre} : une facture de base`);
        const f = rows[0]!;
        assert.deepEqual(
          [f.ht, f.tva, f.timbre, f.ttc],
          [GRILLE[offre].ht, GRILLE[offre].tva, TIMBRE, GRILLE[offre].ttc],
          offre,
        );
        assert.equal(Number(f.taux), 0.19, `${offre} : le taux de la facture`);
      }
    });
  });

  it("l'année : 10 mois payés sur 12 (2 offerts), 90,000 HT, 108,100 TTC", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      const jour = await jourDe(db, -3);
      // Aucune période n'est payée : rien à déduire (D5), l'année entière au prix du jour. Une période déjà payée
      // se déduirait — c'est la règle de la montée, éprouvée ailleurs — et le HT ne vaudrait plus 90.
      const p = await unePme(db, jour, "basic");
      await enPersonne(db, p.titulaire);
      const { rows } = await db.query<{
        r: { proposition: { montant_ht: string; ttc: string; mois_offerts?: number } };
      }>("select public.mon_annuel($1) as r", [p.tenant]);
      await db.query("reset role");
      const proposition = rows[0]!.r.proposition;
      assert.equal(Number(proposition.montant_ht), Number(ANNEE.ht));
      assert.equal(Number(proposition.ttc), Number(ANNEE.ttc));
    });
  });
});
