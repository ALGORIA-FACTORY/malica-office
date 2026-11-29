/**
 * Une facture émise ne change JAMAIS (décision du CEO, 28 novembre 2026).
 *
 * Ni une colonne (statut compris), ni une ligne, ni un encaissement : aucun UPDATE, aucun
 * DELETE, aucun TRUNCATE, même pour le propriétaire de la base. Une erreur ne se corrige que par
 * un AVOIR manuel (`une-avoir-se-fait-a-la-tour.test.ts`).
 *
 * Reprise adaptée du lot E (`une-facture-emise-ne-change-jamais.test.ts`, fix/loi-de-finances) :
 * la garde porte sur TOUTES les colonnes (E tolérait `statut`), et la partie fiscale (le taux du
 * jour d'émission) est laissée au lot P2.
 *
 *   1. La naissance : une facture naît d'UN INSERT, ses lignes dans la même transaction, ses
 *      encaissements ensuite. Le flux ordinaire passe, et prouve que rien ne réécrit une facture.
 *   2. La garde : chaque colonne de chaque table de ce qui est émis refuse de changer, y compris
 *      une colonne ajoutée demain (l'épreuve lit les colonnes dans la base).
 *   3. L'audit : aucune migration (hors rattrapages historiques nommés), aucune fonction de la
 *      base, aucun code de l'application n'écrit ces tables ; aucune migration future ne lève la
 *      garde.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import type pg from "pg";

import { ADMIN, aBlanc, pool } from "./decor-d-avance.ts";
import { refus, uneFactureEmise } from "./decor-d-un-avoir.ts";

const ICI = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = join(ICI, "../../../../db/migrations");
const CETTE_MIGRATION = "20261231394500";
const RESTRICT = "23001";

const TABLES_DE_LA_FACTURE = ["factures", "facture_lignes", "encaissements"] as const;

/** Une valeur DIFFÉRENTE de la valeur courante, selon le type de la colonne. */
const AUTRE: Record<string, string> = {
  numeric: "coalesce(%I + 1, 1)",
  integer: "coalesce(%I + 1, 1)",
  smallint: "coalesce(%I + 1, 1)",
  bigint: "coalesce(%I + 1, 1)",
  date: "coalesce(%I + 1, current_date)",
  "timestamp with time zone": "coalesce(%I + interval '1 day', now())",
  text: "coalesce(%I || 'x', 'x')",
  uuid: "gen_random_uuid()",
  boolean: "not coalesce(%I, false)",
  jsonb: "'{\"x\":1}'::jsonb",
};

describe("une facture émise ne change jamais", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("la naissance : le flux ordinaire émet une facture, sa ligne et son encaissement", async () => {
    await aBlanc(async (db) => {
      const { facture } = await uneFactureEmise(db);
      for (const t of TABLES_DE_LA_FACTURE) {
        const { rows } = await db.query<{ n: string }>(
          `select count(*)::text as n from facturation.${t}
            ${t === "factures" ? "where id = $1" : "where facture_id = $1"}`,
          [facture.id],
        );
        assert.ok(Number(rows[0]!.n) >= 1, `${t} : au moins une ligne née du flux`);
      }
    });
  });

  it("UPDATE de CHAQUE colonne (statut compris) de factures, facture_lignes, encaissements : refusé, propriétaire compris", async () => {
    await aBlanc(async (db) => {
      await uneFactureEmise(db);
      const { rows: moi } = await db.query<{ s: boolean; u: string }>(
        "select usesuper as s, usename as u from pg_user where usename = current_user",
      );
      assert.ok(moi[0]!.s, "l'épreuve joue le propriétaire de la base (superutilisateur)");

      const trous: string[] = [];
      let essais = 0;
      for (const t of TABLES_DE_LA_FACTURE) {
        const { rows: cols } = await db.query<{ column_name: string; data_type: string }>(
          `select column_name, data_type from information_schema.columns
            where table_schema = 'facturation' and table_name = $1 order by ordinal_position`,
          [t],
        );
        for (const col of cols) {
          const modele = AUTRE[col.data_type];
          if (!modele) {
            trous.push(`${t}.${col.column_name} : type ${col.data_type} sans valeur d'essai`);
            continue;
          }
          essais++;
          const valeur = modele.replace(/%I/g, `"${col.column_name}"`);
          const r = await refus(db, `update facturation.${t} set "${col.column_name}" = ${valeur}`);
          if (r?.code !== RESTRICT)
            trous.push(`${t}.${col.column_name} : UPDATE ${r?.code ?? "accepté"}`);
        }
        essais++;
        const d = await refus(db, `delete from facturation.${t}`);
        if (d?.code !== RESTRICT) trous.push(`${t} : DELETE ${d?.code ?? "accepté"}`);
      }
      assert.deepEqual(trous, [], `${trous.length} trou(s) sur ${essais} essais`);
      assert.ok(essais > 40, `la garde a été éprouvée sur ${essais} essais`);
    });
  });

  it("le statut ne bouge pas, ni seul ni avec une autre colonne ; la raison dit comment corriger", async () => {
    await aBlanc(async (db) => {
      await uneFactureEmise(db);
      for (const sql of [
        "update facturation.factures set statut = 'annulee'",
        "update facturation.factures set statut = 'payee'",
        "update facturation.factures set statut = 'emise', montant_ht = montant_ht + 1",
      ]) {
        const r = await refus(db, sql);
        assert.equal(r?.code, RESTRICT, sql);
        assert.match(r!.message, /^refus\.facture\.figee$/);
      }
    });
  });

  it("TRUNCATE de factures et de facture_lignes : refusé", async () => {
    await aBlanc(async (db) => {
      await uneFactureEmise(db);
      for (const t of ["factures", "facture_lignes"]) {
        const r = await refus(db, `truncate facturation.${t} cascade`);
        assert.equal(r?.code, RESTRICT, t);
      }
    });
  });

  it("une ligne ne s'ajoute qu'à une facture née dans la même transaction", async () => {
    await aBlanc(async (db) => {
      const { facture } = await uneFactureEmise(db);
      // Née dans cette transaction : la ligne s'ajoute (c'est le chemin de l'émission).
      const ok = await refus(
        db,
        `insert into facturation.facture_lignes (facture_id, ordinal, libelle, prix_unitaire, montant_ht)
         values ($1, 99, 'ligne de naissance', 0, 0)`,
        [facture.id],
      );
      assert.equal(ok, null);
      // Née AVANT (une autre transaction l'a émise) : la ligne ne s'ajoute plus. Elle porte la
      // fiscalité réelle de la facture copiée (la garde de P2 refuse tout autre taux ou timbre).
      await db.query(
        `insert into facturation.factures
           (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations,
            sieges_payants, montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise,
            payeur_type, payeur_personne, destinataire_nom, nature, couvre_du, couvre_au,
            client_nom, created_at)
         select f.licence_id, 'ANCIENNE-1', f.periode, f.emise_le, f.echeance_le, f.offre_code,
                f.organisations, f.sieges_payants, 0, f.taux_tva, 0, f.timbre, f.timbre, f.devise,
                f.payeur_type,
                f.payeur_personne, f.destinataire_nom, 'recharge', f.couvre_du, f.couvre_au,
                f.client_nom, now() - interval '1 day'
           from facturation.factures f where f.id = $1`,
        [facture.id],
      );
      const tard = await refus(
        db,
        `insert into facturation.facture_lignes (facture_id, ordinal, libelle, prix_unitaire, montant_ht)
         select id, 1, 'ligne trop tard', 0, 0 from facturation.factures where numero = 'ANCIENNE-1'`,
      );
      assert.equal(tard?.code, RESTRICT);
    });
  });

  describe("l'audit : rien n'écrit ce qui est émis", () => {
    const TABLES =
      "factures|facture_lignes|encaissements|releves_cabinet|releve_lignes|releve_factures";
    const ECRIT = new RegExp(
      `\\b(update|delete\\s+from)\\s+(only\\s+)?(?:facturation\\.)?(${TABLES})\\b([^;]*);`,
      "gi",
    );
    /** Les seules colonnes que des rattrapages historiques ont posées, pour des colonnes neuves. */
    const RATTRAPAGES: Record<string, string[]> = {
      "20261020110000_un_forfait_se_change_et_quelqu_un_le_paie.sql": [
        "payeur_type",
        "payeur_personne",
        "destinataire_nom",
      ],
      "20261128090000_la_pme_paie_d_avance_a_sa_date_anniversaire.sql": ["couvre_du", "couvre_au"],
      "20261231340000_la_societe_facturee_se_dit_une_fois_et_se_fige.sql": [
        "client_nom",
        "client_adresse",
        "destinataire_legal_id",
        "destinataire_nom",
      ],
    };
    const sansCommentaires = (sql: string) =>
      sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
    const migrations = readdirSync(MIGRATIONS)
      .filter((n) => n.endsWith(".sql"))
      .sort();

    it("hors les rattrapages historiques de colonnes neuves, aucune migration ne fait UPDATE ou DELETE sur ces tables", () => {
      const fautes: string[] = [];
      for (const f of migrations) {
        const sql = sansCommentaires(readFileSync(join(MIGRATIONS, f), "utf8"));
        for (const m of sql.matchAll(ECRIT)) {
          const verbe = m[1]!.toLowerCase();
          const permises = RATTRAPAGES[f];
          if (verbe !== "update" || !permises) {
            fautes.push(`${f} : ${verbe} sur ${m[3]}`);
            continue;
          }
          const colonnes = [...m[0].matchAll(/(?:\bset\b|,)\s*(\w+)\s*=/gi)].map((x) => x[1]!);
          for (const c of colonnes)
            if (!permises.includes(c)) fautes.push(`${f} : update de ${m[3]}.${c}`);
        }
      }
      assert.deepEqual(fautes, []);
    });

    it("aucune migration ne lève ni ne retire la garde, le jour où elle existe", () => {
      const fautes: string[] = [];
      for (const f of migrations.filter((n) => n.slice(0, 14) > CETTE_MIGRATION)) {
        const sql = sansCommentaires(readFileSync(join(MIGRATIONS, f), "utf8"));
        if (
          /(disable|drop)\s+trigger[^;]*(une_facture_emise_ne_change_jamais|une_ligne_emise_ne_change_jamais|une_facture_ne_se_vide_jamais|une_ligne_ne_se_vide_jamais|une_ligne_nait_avec_sa_facture)/i.test(
            sql,
          ) ||
          /(replace|drop)\s+function\s+facturation\.une_facture_emise_ne_change_jamais/i.test(sql)
        )
          fautes.push(f);
      }
      assert.deepEqual(fautes, [], "une correction est un avoir manuel, décidé par le CEO");
    });

    it("aucune fonction de la base n'écrit ces tables (relevé dans pg_proc)", async () => {
      await aBlanc(async (db: pg.PoolClient) => {
        const { rows } = await db.query<{ f: string }>(
          `select n.nspname || '.' || p.proname as f
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname not in ('pg_catalog', 'information_schema')
              and p.prosrc ~* $1
            order by 1`,
          [`\\m(update|delete\\s+from)\\s+(only\\s+)?(facturation\\.)?(${TABLES})\\M`],
        );
        assert.deepEqual(
          rows.map((r) => r.f),
          [],
        );
      });
    });

    it("le code de l'application n'écrit ni n'efface ce qui est émis", () => {
      const fautes: string[] = [];
      const parcourir = (dir: string) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          const chemin = join(dir, e.name);
          // Le banc des invariants est du code d'épreuve : son observateur écrit en SQL pour jouer des fautes.
          if (e.isDirectory()) {
            if (e.name !== "les-invariants-de-facturation") parcourir(chemin);
          } else if (
            /\.ts$/.test(e.name) &&
            !/\.test\.ts$/.test(e.name) &&
            !/^decor-/.test(e.name)
          ) {
            for (const m of readFileSync(chemin, "utf8").matchAll(ECRIT))
              fautes.push(`${chemin} : ${m[1]} ${m[3]}`);
          }
        }
      };
      parcourir(join(ICI, ".."));
      assert.deepEqual(fautes, []);
    });
  });
});
