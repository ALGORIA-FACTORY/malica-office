/**
 * Un collaborateur qui part ne lit plus rien (recette famille F, 3 décembre 2026, F-11).
 *
 * Le cabinet ne pouvait pas retirer un collaborateur : l'équipe n'était qu'une liste de noms,
 * le dépôt `collab` n'avait aucune méthode de retrait, et le compte restait membre pour
 * toujours. L'expert le retire désormais : l'adhésion part, ses affectations s'éteignent
 * (l'historique reste), et il ne lit plus aucun dossier du cabinet.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-collaborateur-qui-part-ne-lit-plus-rien.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { collab } from "./depots/collab.ts";
import { supervision } from "./depots/supervision.ts";
import { executerRpc } from "./rpc.ts";

describe("un collaborateur qui part ne lit plus rien", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let partant: Utilisateur;

  const par = (u: Utilisateur, methode: string, ...args: unknown[]) =>
    sousIdentiteDuServeur(u.id, (db) => executerRpc(db, { depot: "collab", methode, args }));

  before(async () => {
    const marque = `depart-${Date.now()}`;
    s = await monterUneSociete(marque);
    partant = (await creerCompte(`${marque}-partant@essai.local`, "MotDePasseTresLong2026!"))!;
    assert.ok(partant);
    await s.admin.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
      [s.cabinet, partant.id],
    );
    await sousIdentiteDuServeur(s.gens.expert.id, (db) =>
      collab.assign(db, {
        cabinetTenantId: s.cabinet,
        clientTenantId: s.pme,
        collaboratorId: partant.id,
      }),
    );
    const clients = await sousIdentiteDuServeur(partant.id, (db) =>
      supervision.listClients(db, s.cabinet),
    );
    assert.ok(
      clients.some((c) => c.tenantId === s.pme),
      "affecté, il lit le dossier",
    );
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("ni lui-même, ni un collègue non expert ne retire quelqu'un", async () => {
    await assert.rejects(
      par(partant, "retirerCollaborateur", s.cabinet, partant.id),
      /refus\.reserve\.expert/,
    );
  });

  it("l'expert ne se retire pas lui-même par ce geste", async () => {
    await assert.rejects(
      par(s.gens.expert, "retirerCollaborateur", s.cabinet, s.gens.expert.id),
      /refus\.equipe\.expert_non_retirable/,
    );
  });

  it("l'expert le retire : il ne lit plus rien, ses affectations s'éteignent, le journal le dit", async () => {
    const r = (await par(s.gens.expert, "retirerCollaborateur", s.cabinet, partant.id)) as {
      retire: boolean;
      affectations: number;
    };
    assert.deepEqual(r, { retire: true, affectations: 1 });

    const membres = await sousIdentiteDuServeur(s.gens.expert.id, (db) =>
      collab.members(db, s.cabinet),
    );
    assert.ok(!membres.some((m) => m.userId === partant.id));
    const affectations = await sousIdentiteDuServeur(s.gens.expert.id, (db) =>
      collab.assignments(db, s.cabinet),
    );
    assert.ok(affectations.every((a) => a.collaboratorId !== partant.id || !a.active));
    assert.ok(
      affectations.some((a) => a.collaboratorId === partant.id),
      "l'historique reste",
    );

    const lus = await sousIdentiteDuServeur(partant.id, async (db) => {
      const { rows } = await db.query<{ n: number }>(
        `select (select count(*) from pieces_v where tenant_id = $1)::int
              + (select count(*) from organizations_v where id in ($1, $2))::int as n`,
        [s.pme, s.cabinet],
      );
      return rows[0]!.n;
    });
    assert.equal(lus, 0, "plus rien du cabinet ni de ses clients");

    const journal = await s.admin.query<{ n: number }>(
      `select count(*)::int as n from audit.event_log
        where tenant_id = $1 and action = 'equipe.membre_retire' and object_id = $2`,
      [s.cabinet, partant.id],
    );
    assert.equal(journal.rows[0]!.n, 1);
    // Parti, il ne se retire pas deux fois.
    await assert.rejects(
      par(s.gens.expert, "retirerCollaborateur", s.cabinet, partant.id),
      /refus\.introuvable\.membre/,
    );
  });
});
