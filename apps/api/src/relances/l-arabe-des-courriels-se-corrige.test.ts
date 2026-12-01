/**
 * L'arabe des gabarits se corrige par de NOUVELLES versions (1er décembre 2026).
 *
 * Les corrections viennent d'une recherche sur l'arabe : elles restent à relire par un locuteur
 * et, pour la paire HT/TTC, par l'expert-comptable. Ce que l'épreuve garde : la forme fautive a
 * disparu du texte en vigueur, la forme corrigée y est, le jeton d'accord suit la grammaire du
 * module du montant en lettres, et aucune migration ne réécrit un gabarit déjà parti.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts --test src/relances/l-arabe-des-courriels-se-corrige.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { nomCompteEnChiffres } from "@malica/socle/montant-ecrit-en-lettres";
import pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

after(async () => {
  await pool?.end();
});

/** Le texte arabe en vigueur d'un gabarit (tous champs), par code et canal. */
async function enVigueur(code: string, canal: string): Promise<string> {
  const { rows } = await pool!.query<{ t: string }>(
    `select coalesce(sujet, '') || ' | ' || titre || ' | ' || corps || ' | ' || coalesce(action_libelle, '') as t
       from notif.gabarits
      where code = $1 and canal = $2 and locale = 'ar' and effective_from <= current_date
      order by effective_from desc limit 1`,
    [code, canal],
  );
  assert.ok(rows[0], `${code}/${canal} : pas de gabarit arabe`);
  return rows[0].t;
}

async function libelleEnVigueur(cle: string): Promise<string> {
  const { rows } = await pool!.query<{ texte: string }>(
    `select texte from notif.libelles_courriel
      where cle = $1 and locale = 'ar' and effective_from <= current_date
      order by effective_from desc limit 1`,
    [cle],
  );
  assert.ok(rows[0], `${cle} : pas de libellé arabe`);
  return rows[0].texte;
}

const GABARITS: Array<[code: string, canal: string, fautif: string[], juste: string[]]> = [
  ["acces.propose", "email", ["تبقى القرار"], ["يبقى القرار"]],
  [
    "impaye.avis_de_suspension",
    "email",
    ["في {{date_suspension_longue}} أوقف", "إيقاف في"],
    ["إيقاف الخدمة يوم {{date_suspension_longue}}", "يوم {{date_suspension_longue}} سأوقف"],
  ],
  [
    "impaye.rappel",
    "email",
    ["كان أجلها {{echeance_longue}}", "أواصل القراءة"],
    ["كان أجلها يوم {{echeance_longue}}", "أواصل قراءة وثائقكم"],
  ],
  ["facture.emise.pme", "email", ["يُدفع قبل"], ["تُدفع قبل"]],
  ["facture.emise.cabinet", "email", ["اشتراك(ات)"], ["عدد الاشتراكات: {{abonnements}}"]],
  ["impaye.relance", "email", ["يومًا"], ["{{jours_compte}}"]],
  ["impaye.suspension", "email", ["وثيقة في الانتظار"], ["{{en_attente_compte}}"]],
];

describe("l'arabe corrigé des gabarits en vigueur", { skip: !ADMIN }, () => {
  for (const [code, canal, fautif, juste] of GABARITS) {
    it(`${code}/${canal} : la faute a disparu, la forme corrigée y est`, async () => {
      const t = await enVigueur(code, canal);
      for (const f of fautif) assert.ok(!t.includes(f), `${code} garde « ${f} »`);
      for (const j of juste) assert.ok(t.includes(j), `${code} n'a pas « ${j} »`);
    });
  }

  it("les libellés : payeePar, aperçu de la montée, paire HT/TTC", async () => {
    assert.equal(await libelleEnVigueur("donnee.payeePar"), "الجهة الدافعة");
    const monte = await libelleEnVigueur("apercu.acces.monte");
    assert.ok(
      monte.includes("{{offre_places_compte}}") && monte.includes("{{offre_societes_compte}}"),
    );
    assert.ok(!monte.includes("مقاعد و"));
    assert.ok((await libelleEnVigueur("unite.factureTtc")).includes("باعتبار كل الأداءات"));
    assert.ok((await libelleEnVigueur("valeur.offrePrixHt")).includes("دون اعتبار الأداءات"));
  });

  it("aucun gabarit ni libellé arabe en vigueur ne garde l'ancienne paire, عملاء ou فورا", async () => {
    const { rows } = await pool!.query<{ t: string; ou: string }>(
      `select code || '/' || canal as ou, coalesce(sujet,'') || titre || corps || coalesce(action_libelle,'') as t
         from (select distinct on (code, canal) * from notif.gabarits
                where locale = 'ar' and effective_from <= current_date
                order by code, canal, effective_from desc) g
       union all
       select cle, texte from (select distinct on (cle) * from notif.libelles_courriel
                where locale = 'ar' and effective_from <= current_date
                order by cle, effective_from desc) l`,
    );
    const fautes =
      /شامل الأداء|دون احتساب الأداء|دون أداء|بكل الأداءات|عميل|عملاء|العميل|فورا|فوراً|اشتراك\(ات\)/;
    assert.deepEqual(
      rows.filter((r) => fautes.test(r.t)).map((r) => r.ou),
      [],
    );
  });

  it("Flouci : une seule graphie en arabe (latine, la majoritaire)", async () => {
    const { rows } = await pool!.query<{ value: string }>(
      "select value from ref.labels where ns = 'prestataire_paiement' and key = 'flouci' and locale = 'ar'",
    );
    assert.deepEqual(rows, [{ value: "Flouci" }]);
  });
});

describe("le jeton d'accord `{{<jeton>_compte}}`", { skip: !ADMIN }, () => {
  it("la base accorde comme le module du montant en lettres, de 0 à 2500 et au-delà", async () => {
    const { rows: noms } = await pool!.query<{
      singulier: string;
      duel: string;
      pluriel: string;
      accusatif: string;
    }>(
      "select singulier, duel, pluriel, accusatif from notif.noms_comptes where jeton = 'jours' and locale = 'ar'",
    );
    const nom = noms[0]!;
    const { rows } = await pool!.query<{ n: string; t: string }>(
      `select n::text, notif.nom_compte(n, $1, $2, $3, $4) as t
         from (select generate_series(0, 2500)::bigint as n
               union select unnest(array[99999, 100000, 100002, 100003, 100011, 1000000, 123456789])) s
        order by n`,
      [nom.singulier, nom.duel, nom.pluriel, nom.accusatif],
    );
    assert.ok(rows.length > 2500);
    for (const r of rows) assert.equal(r.t, nomCompteEnChiffres(BigInt(r.n), nom), `n = ${r.n}`);
  });

  it("jetons_lisibles : 1, 2, 3 à 10, 11 à 99, 100 et plus, zéro — arabe seulement", async () => {
    const attendu: Record<number, string> = {
      0: "0 أيام",
      1: "يوم واحد",
      2: "يومان",
      3: "3 أيام",
      10: "10 أيام",
      11: "11 يومًا",
      99: "99 يومًا",
      100: "100 يوم",
    };
    for (const [n, t] of Object.entries(attendu)) {
      const { rows } = await pool!.query<{ j: Record<string, string> }>(
        "select notif.jetons_lisibles(jsonb_build_object('jours', $1::int), null, 'ar') as j",
        [Number(n)],
      );
      assert.equal(rows[0]!.j["jours_compte"], t);
    }
    const { rows } = await pool!.query<{ j: Record<string, string> }>(
      "select notif.jetons_lisibles(jsonb_build_object('jours', 3), null, 'fr') as j",
    );
    assert.equal(rows[0]!.j["jours_compte"], undefined);
  });

  it("le gabarit rendu en arabe porte le nombre accordé (E34, E36)", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const titulaire = randomUUID();
      await personnesDEssai(db, titulaire);
      const o = await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency)
         values ('pme', 'Essai accord', 'TN', 'TND') returning id`,
      );
      const tenant = o.rows[0]!.id;
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [tenant, titulaire],
      );
      await db.query(
        "insert into identity.profiles (user_id, display_name, locale) values ($1, 'Essai', 'ar')",
        [titulaire],
      );
      const donnees = {
        numero: "MO-1",
        reste: "10.000",
        devise: "TND",
        jours: 3,
        en_attente: 12,
        date_suspension: "30/12/2026",
        echeance: "01/12/2026",
      };
      for (const code of ["impaye.relance", "impaye.suspension"]) {
        await db.query("select notif.emettre($1, $2, $3::jsonb, $4)", [
          tenant,
          code,
          JSON.stringify(donnees),
          titulaire,
        ]);
      }
      const { rows } = await db.query<{ code: string; titre_rendu: string; corps_rendu: string }>(
        "select code, titre_rendu, corps_rendu from notif.envois where destinataire = $1 and canal = 'email'",
        [titulaire],
      );
      const relance = rows.find((r) => r.code === "impaye.relance")!;
      assert.ok(relance.titre_rendu.startsWith("3 أيام"), relance.titre_rendu);
      const susp = rows.find((r) => r.code === "impaye.suspension")!;
      assert.ok(susp.corps_rendu.includes("12 وثيقةً في الانتظار"), susp.corps_rendu);
      for (const r of rows) assert.ok(!/\{\{/.test(r.titre_rendu + r.corps_rendu), r.code);
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});

describe("un gabarit déjà parti ne se réécrit pas", () => {
  const dossier = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  /** Les migrations qui touchaient le TEXTE d'un gabarit ou d'un libellé en place, avant la règle. */
  const ANTERIEURES = new Set<string>();

  it("aucune migration ne modifie le texte d'un gabarit ou d'un libellé de courriel existant", () => {
    const fautives: string[] = [];
    for (const f of readdirSync(dossier)
      .filter((x) => x.endsWith(".sql"))
      .sort()) {
      const sql = readFileSync(dossier + f, "utf8").replace(/--.*$/gm, "");
      const m = sql.match(/update\s+notif\.(gabarits|libelles_courriel)\s+set\s+([^;]*)/gi) ?? [];
      for (const u of m) {
        // `ton` seul est un réglage, pas un texte envoyé (20261227110000).
        const colonnes = u.replace(/\s+where[\s\S]*$/i, "");
        if (/\b(sujet|titre|corps|action_libelle|action_route|texte)\s*=/i.test(colonnes)) {
          if (!ANTERIEURES.has(f)) fautives.push(f);
        }
      }
    }
    assert.deepEqual(fautives, [], "créez une version datée au lieu de réécrire");
  });

  it("la garde sait voir une réécriture", () => {
    const sql = "update notif.gabarits set corps = 'x' where code = 'a';";
    assert.ok(/\b(sujet|titre|corps|action_libelle|action_route|texte)\s*=/i.test(sql));
  });
});
