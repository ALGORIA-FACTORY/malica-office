/**
 * Une proposition de mandat s'adresse au dirigeant, seul membre de la société à pouvoir y répondre.
 *
 *   - la carte et l'alerte ne se montrent qu'à lui, téléphone et courriel compris ;
 *   - les autres membres ne lisent le mandat qu'une fois accepté ;
 *   - un avis déjà émis suit le rôle du jour ;
 *   - la comptabilité en place est toujours prévenue.
 *
 *   node --experimental-strip-types --test src/une-proposition-de-mandat-s-adresse-au-dirigeant.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { Utilisateur } from "./auth.ts";
import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { identite } from "./depots/identite.ts";

type Avis = { kind: string; payload: Record<string, unknown> };

describe("une proposition de mandat s'adresse au dirigeant", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `mandat-dirigeant-${Date.now()}`;
  const autres: Utilisateur[] = [];
  let s: SocieteDEssai;
  let nouvelle: Utilisateur;
  /** Expert de la comptabilité en place et assistant de la société. */
  let double: Utilisateur;
  let engagement = "";

  const proposes = (u: Utilisateur) =>
    sousIdentiteDuServeur(u.id, (db) => identite.mandatsProposes(db, s.pme));
  const mandat = (u: Utilisateur) =>
    sousIdentiteDuServeur(u.id, (db) => identite.monMandat(db, s.pme));
  /** Les alertes de cette proposition dans la cloche de la personne. */
  const cloche = (u: Utilisateur, code = "mandat.propose") =>
    sousIdentiteDuServeur(u.id, async (db) => {
      const { rows } = await db.query<Avis>(
        "select kind, payload from notif.centre(array[$1]::uuid[])",
        [s.pme],
      );
      return rows.filter((a) => a.kind === code && a.payload["engagement_id"] === engagement);
    });
  /** Les canaux décidés pour la personne, sur cette proposition. */
  const canaux = async (u: Utilisateur) =>
    (
      await s.admin.query<{ canal: string }>(
        `select canal from notif.envois
          where destinataire = $1 and tenant_id = $2 and code = 'mandat.propose'
            and donnees ->> 'engagement_id' = $3 order by canal`,
        [u.id, s.pme, engagement],
      )
    ).rows.map((l) => l.canal);
  const role = (u: Utilisateur, r: string) =>
    s.admin.query(
      "update identity.memberships set role = $3 where tenant_id = $1 and user_id = $2",
      [s.pme, u.id, r],
    );

  before(async () => {
    s = await monterUneSociete(marque);
    autres.push(s.gens.sami);
    for (const r of ["comptable", "assistant"]) {
      const u = await compteDEssai(`${marque}-${r}@essai.local`, "MotDePasseTresLong2026!");
      assert.ok(u);
      autres.push(u);
      await s.admin.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, $3)",
        [s.pme, u.id, r],
      );
    }
    const d = await compteDEssai(`${marque}-double@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(d);
    double = d;
    await s.admin.query(
      `insert into identity.memberships (tenant_id, user_id, role)
       values ($1, $3, 'assistant'), ($2, $3, 'expert')`,
      [s.pme, s.cabinet, double.id],
    );
    const n = await compteDEssai(`${marque}-nouvelle@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(n);
    nouvelle = n;
    const { rows } = await s.admin.query<{ legal_id: string }>(
      "select legal_id from identity.organizations where id = $1",
      [s.pme],
    );
    engagement = await sousIdentiteDuServeur(nouvelle.id, async (db) => {
      const cree = await db.query<{ id: string }>(
        "select public.create_organization('cabinet', $1, 'autonome', null, 'TN', 'TND') as id",
        [`Comptabilité ${marque}`],
      );
      return (await identite.proposerMandat(db, cree.rows[0]!.id, rows[0]!.legal_id)).id;
    });
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  it("le dirigeant voit la proposition et son alerte", async () => {
    assert.deepEqual(
      (await proposes(s.gens.amel)).map((m) => m.id),
      [engagement],
    );
    assert.equal((await cloche(s.gens.amel)).length, 1);
    assert.ok((await canaux(s.gens.amel)).includes("email"));
  });

  it("aucun autre membre n'est sollicité", async () => {
    for (const u of autres) {
      assert.deepEqual(await proposes(u), []);
      assert.deepEqual(await cloche(u), []);
      assert.deepEqual(await canaux(u), []);
    }
  });

  it("la comptabilité en place est prévenue comme avant", async () => {
    assert.equal((await cloche(s.gens.expert)).length, 1);
  });

  it("l'expert en place, aussi simple membre de la société, est prévenu pour information", async () => {
    assert.deepEqual(await proposes(double), []);
    const [avis] = await cloche(double);
    assert.equal(avis?.payload["information"], true);
    assert.ok((await canaux(double)).includes("email"));
    assert.equal((await cloche(s.gens.amel))[0]?.payload["information"], undefined);
  });

  it("un avis déjà émis suit le rôle du jour", async () => {
    await role(autres[0]!, "dirigeant");
    try {
      await role(s.gens.amel, "collaborateur");
      assert.deepEqual(await cloche(s.gens.amel), []);
      assert.deepEqual(await proposes(s.gens.amel), []);
      assert.equal((await proposes(autres[0]!)).length, 1);
    } finally {
      await role(s.gens.amel, "dirigeant");
      await role(autres[0]!, "collaborateur");
    }
    assert.equal((await cloche(s.gens.amel)).length, 1);
  });

  it("sans mandat en cours, seul le dirigeant lit la proposition ; accepté, tous lisent le mandat", async () => {
    await sousIdentiteDuServeur(s.gens.amel.id, (db) =>
      identite.revoquerMandat(db, s.pme, "Nous changeons de comptabilité."),
    );
    assert.equal((await mandat(s.gens.amel))?.statut, "propose");
    for (const u of autres) assert.equal(await mandat(u), null);

    await sousIdentiteDuServeur(s.gens.amel.id, (db) =>
      identite.repondreAuMandat(db, engagement, true, null),
    );
    for (const u of autres) {
      assert.equal((await mandat(u))?.statut, "actif");
      assert.equal((await cloche(u, "mandat.accepte")).length, 1, "la réponse est dite à tous");
    }
  });
});
