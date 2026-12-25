/**
 * Les contrôles d'écriture s'exécutent, et un barème se lit dans ses tranches (revue du moteur de
 * lecture, 25 décembre 2026, lot 2 ; migration 20261231674500).
 *
 * ================================================================== POURQUOI
 *
 * `ref.entry_controls` portait cinq contrôles normatifs que rien n'appliquait, et
 * `ref.fiscal_scale_brackets` huit tranches que rien ne lisait : Malica recevait la graphie brute
 * du barème (« 5000.001:10000:15;… »), dont aucun chiffre n'était reconnu ensuite.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/ce-qui-est-ecrit-se-lit.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import { corpus } from "./depots/corpus.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL_ADMIN"]);

describe("ce qui est écrit se lit", { skip: !BASE_CONFIGUREE }, () => {
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  after(() => admin.end());

  /** Joue un geste dans une transaction toujours annulée ; rend le refus, ou `null`. */
  const essayer = async (sql: string): Promise<string | null> => {
    const client = await admin.connect();
    try {
      await client.query("begin");
      await client.query(sql);
      return null;
    } catch (e) {
      return (e as Error).message;
    } finally {
      await client.query("rollback");
      client.release();
    }
  };
  const ligne = (modele: string, role: string, sens: string) =>
    `insert into ref.entry_template_lines (template_code, ordre, role_code, sens, grandeur)
     values ('${modele}', 99, '${role}', '${sens}', 'essai')`;

  it("une redevance de location-financement ne débite pas une charge, sauf les intérêts", async () => {
    const { rows } = await admin.query<{ code: string }>(
      `select r.code from ref.account_roles r, ref.entry_controls k
        where k.code = 'LOCATION_FINANCEMENT_SANS_CHARGE_DE_LOYER'
          and r.famille = 'charge' and not (r.code = any(k.roles_admis))
        order by r.code limit 1`,
    );
    const charge = rows[0]!.code;
    assert.match(
      (await essayer(ligne("LEASING_REDEVANCE", charge, "debit"))) ?? "",
      /refus\.plan\.controle_du_modele/u,
    );
    assert.equal(await essayer(ligne("LEASING_REDEVANCE", charge, "credit")), null);
    assert.equal(await essayer(ligne("LEASING_REDEVANCE", "INTERETS_EMPRUNTS", "debit")), null);
  });

  it("une correction d'erreur ne touche ni produit ni charge, dans aucun sens", async () => {
    for (const sens of ["debit", "credit", "debit_ou_credit"])
      assert.match(
        (await essayer(ligne("MODIFICATION_COMPTABLE", "INTERETS_EMPRUNTS", sens))) ?? "",
        /refus\.plan\.controle_du_modele/u,
        sens,
      );
  });

  it("un modèle qui prend un contrôle que ses lignes enfreignent est refusé", async () => {
    assert.match(
      (await essayer(
        `update ref.entry_templates set controle = 'CORRECTION_HORS_RESULTAT'
          where code = 'AVOIR_CLIENT_RRR'`,
      )) ?? "",
      /refus\.plan\.controle_du_modele/u,
    );
    assert.match(
      (await essayer(
        `update ref.entry_templates set controle = 'INCONNU' where code = 'AVOIR_CLIENT_RRR'`,
      )) ?? "",
      /entry_templates_controle_fkey/u,
    );
  });

  it("une taxe collectée n'admet que la classe des tiers", async () => {
    for (const role of ["TVA_COLLECTEE", "TIMBRE_COLLECTE", "RETENUE_SOURCE_OPEREE"])
      assert.match(
        (await essayer(
          `update ref.account_roles set classes_admises = '{4,7}' where code = '${role}'`,
        )) ?? "",
        /refus\.plan\.controle_du_role/u,
        role,
      );
  });

  it("chaque rôle et chaque famille qu'un contrôle nomme existe", async () => {
    const { rows } = await admin.query<{ code: string; inconnu: string }>(
      `select k.code, x as inconnu
         from ref.entry_controls k,
              unnest(coalesce(k.roles_admis, '{}') || coalesce(k.roles_vises, '{}')) x
        where not exists (select 1 from ref.account_roles r where r.code = x)
       union all
       select k.code, x from ref.entry_controls k, unnest(k.familles_interdites) x
        where not exists (select 1 from ref.account_roles r where r.famille = x)`,
    );
    assert.deepEqual(rows, []);
  });

  it("Malica reçoit le barème par ses tranches, et reconnaît chacun de ses chiffres", async () => {
    const client = await admin.connect();
    try {
      const recus = await corpus.parametresPour(client, {
        jurisdiction: "TN",
        mots: ["irpp", "bareme"],
        jour: "2026-07-01",
      });
      const bareme = recus.find((p) => p.code === "IRPP_BAREME");
      assert.ok(bareme);
      const { rows } = await client.query<{ taux: string; max: string | null }>(
        `select (taux * 100)::float8::text as taux, borne_max::float8::text as max
           from ref.fiscal_scale_brackets
          where jurisdiction = 'TN' and parameter_code = 'IRPP_BAREME' order by ordre`,
      );
      assert.ok(rows.length > 0);
      const morceaux = bareme.valeur.split(" ; ");
      assert.equal(morceaux.length, rows.length);
      rows.forEach((r, i) => {
        assert.ok(morceaux[i]!.endsWith(` : ${r.taux} %`), morceaux[i]);
        assert.ok(bareme.nombres?.includes(r.taux));
        if (r.max !== null) assert.ok(bareme.nombres?.includes(r.max));
      });
      assert.ok(!bareme.valeur.includes(".001"), "la borne basse se dit sans le millime de saisie");
      // Un paramètre simple garde sa graphie, sans liste de nombres.
      const taux = recus.find((p) => p.forme === "taux");
      assert.ok(taux && !("nombres" in taux));
    } finally {
      client.release();
    }
  });

  it("la graphie du barème et ses tranches disent la même chose", async () => {
    const { rows } = await admin.query<{ code: string; brute: string; tranches: string }>(
      `select p.code, p.valeur_brute as brute,
              string_agg(b.borne_min::float8 || ':' || coalesce(b.borne_max::float8::text, 'null')
                         || ':' || (b.taux * 100)::float8, ';' order by b.ordre) as tranches
         from ref.fiscal_parameters p
         left join ref.fiscal_scale_brackets b
           on b.jurisdiction = p.jurisdiction and b.parameter_code = p.code
          and b.valid_from = p.valid_from
        where p.forme = 'bareme' group by p.id, p.code, p.valeur_brute`,
    );
    assert.ok(rows.length > 0);
    for (const r of rows) assert.equal(r.tranches, r.brute, r.code);
  });
});
