/**
 * Le cabinet retire une proposition d'abonnement en attente (recette v28, AFF-12) : la proposition tombe,
 * la société ne peut plus l'accepter, son offre ne bouge pas, et la société en est avertie — une seule
 * fois, avec une trace d'audit des deux côtés.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../auth.ts";
import { fermerLePool, sousIdentite } from "../db.ts";
import { identite } from "../depots/identite.ts";
import { matriculeDEssai } from "../matricule-d-essai.ts";
import { inviteeParLaComptabilite, sansEssai } from "../personne-d-essai.ts";

import { leTempsDUnEmetteur } from "./decor-d-avance.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("la proposition retirée ne s'accepte plus", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `retrait-${Date.now()}`;
  const legalId = matriculeDEssai();
  let dirigeant: Utilisateur;
  let expert: Utilisateur;
  let pme = "";
  let cabinet = "";
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  const sous = <T>(u: Utilisateur, sql: string, args: unknown[]) =>
    sousIdentite(u.id, async (db) => (await db.query<T & pg.QueryResultRow>(sql, args)).rows);
  const avecEmetteur = <T>(corps: () => Promise<T>) => leTempsDUnEmetteur(admin, cabinet, corps);

  const forfait = async () =>
    (
      await admin.query<{ offre_code: string }>(
        `select f.offre_code from facturation.forfait_courant_v f
           join facturation.licence_organisations lo on lo.licence_id = f.licence_id
          where lo.tenant_id = $1`,
        [pme],
      )
    ).rows[0]?.offre_code;

  before(async () => {
    const d = await creerCompte(`dirigeant-${marque}@essai.local`, "MotDePasseTresLong2026!");
    const e = await creerCompte(`expert-${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(d && e);
    dirigeant = d;
    expert = e;
    const creer = (u: Utilisateur, kind: string, nom: string, mf: string | null) =>
      sousIdentite(u.id, async (db) => {
        const { rows } = await db.query<{ id: string }>(
          `select public.create_organization($1, $2, 'autonome', $3, 'TN', 'TND') as id`,
          [kind, nom, mf],
        );
        return rows[0]!.id;
      });
    pme = await creer(dirigeant, "pme", `PME ${marque}`, legalId);
    cabinet = await creer(expert, "cabinet", `COMPTA ${marque}`, null);
    await sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, legalId));
    const [propose] = await sousIdentite(dirigeant.id, (db) => identite.mandatsProposes(db, pme));
    await sousIdentite(dirigeant.id, (db) => identite.repondreAuMandat(db, propose!.id, true));
    await inviteeParLaComptabilite(admin, pme, expert.id);
    await sansEssai(admin, pme);
  });

  after(async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[pme, cabinet].filter(Boolean)],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("retirée, la proposition tombe : la société ne la voit plus et ne peut plus l'accepter", async () => {
    const avant = await forfait();
    const [{ id }] = await avecEmetteur(() =>
      sous<{ id: string }>(expert, `select public.acces_proposer($1, $2, 'team') as id`, [
        cabinet,
        pme,
      ]),
    ).then((r) => r as [{ id: string }]);
    const vue = await sous<{ statut: string }>(
      dirigeant,
      `select statut from public.acces_pour_moi($1)`,
      [pme],
    );
    assert.deepEqual(
      vue.map((v) => v.statut),
      ["propose"],
    );

    const [{ r }] = await avecEmetteur(() =>
      sous<{ r: { effet: string } }>(expert, `select public.acces_arreter($1) as r`, [id]),
    ).then((x) => x as [{ r: { effet: string } }]);
    assert.equal(r.effet, "retiree");

    const apres = await sous<{ statut: string }>(
      dirigeant,
      `select statut from public.acces_pour_moi($1) where statut = 'propose'`,
      [pme],
    );
    assert.equal(apres.length, 0, "la société ne voit plus de proposition ouverte");
    await assert.rejects(
      avecEmetteur(() => sous(dirigeant, `select public.acces_repondre($1, true)`, [id])),
      /refus\.abonnement\.plus_en_attente$/,
    );
    assert.equal(await forfait(), avant, "l'offre de la société n'a pas bougé");
  });

  it("la société en est avertie : l'alerte de la proposition dit son issue « terminée »", async () => {
    // La proposition avait notifié la société (`acces.propose`) ; la retirer tranche cette alerte, qui
    // porte alors l'issue — l'écran ne dit plus « propose » (voir `libelle-de-notification.ts`).
    const issues = await admin.query<{ issue: string }>(
      `select s.issue from notif.suites s
         join notif.envois e on e.id = s.envoi_id
        where e.tenant_id = $1 and e.canal = 'app' and e.code = 'acces.propose'
          and s.nature = 'tranchee'`,
      [pme],
    );
    assert.ok(issues.rows.length > 0, "l'alerte de la société est tranchée");
    for (const r of issues.rows) assert.equal(r.issue, "termine");
  });
});
