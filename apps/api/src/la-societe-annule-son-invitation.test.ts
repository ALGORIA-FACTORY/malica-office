/**
 * La société qui a invité une adresse par erreur annule son invitation elle-même : l'adresse ne peut
 * plus rejoindre, la liste ne la dit plus en attente, et la place revient. Seul qui peut inviter peut
 * annuler.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { type Utilisateur } from "./auth.ts";
import { BASE_CONFIGUREE } from "./circuit-d-essai.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { executerRpc } from "./rpc.ts";

describe("la société annule son invitation", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `annule-invitation-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  let dirigeant: Utilisateur;
  let collegue: Utilisateur;
  let etranger: Utilisateur;
  let invitee: Utilisateur;
  let pme = "";

  const fait = (u: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentiteDuServeur(u.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };
  const enAttente = async (id: string) => {
    const { rows } = await admin.query<{ n: number }>(
      `select count(*)::int as n from identity.invitations
        where id = $1 and accepted_at is null and revoked_at is null and expires_at > now()`,
      [id],
    );
    return rows[0]!.n;
  };
  const inviter = async (methode: "inviterSiege" | "inviterProprietaire", email: string) => {
    await fait(dirigeant, `facturation.${methode}`, email, pme);
    const liste = (await fait(dirigeant, "collab.invitations", pme)) as {
      id: string;
      email: string;
    }[];
    const posee = liste.find((i) => i.email.toLowerCase() === email.toLowerCase());
    assert.ok(posee, "l'invitation est dans la liste de la société");
    return posee.id;
  };

  before(async () => {
    const compte = async (qui: string) => {
      const u = await compteDEssai(`${marque}-${qui}@essai.local`, "MotDePasseTresLong2026!");
      assert.ok(u, qui);
      return u;
    };
    dirigeant = await compte("dirigeant");
    collegue = await compte("collegue");
    etranger = await compte("etranger");
    invitee = await compte("invitee");
    // Team : deux places incluses, celle du propriétaire et celle du collègue ; une troisième s'offre.
    const { rows } = await admin.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency)
       values ('pme', $1, 'TN', 'TND') returning id`,
      [`SOCIETE ${marque}`],
    );
    pme = rows[0]!.id;
    await admin.query(
      `insert into identity.memberships (tenant_id, user_id, role)
       values ($1, $2, 'dirigeant'), ($1, $3, 'collaborateur')`,
      [pme, dirigeant.id, collegue.id],
    );
    await admin.query(
      `with l as (
         insert into facturation.licences (titulaire, offre_code, offre_depuis)
         values ($1, 'team', current_date) returning id)
       insert into facturation.licence_organisations (licence_id, tenant_id) select id, $2 from l`,
      [dirigeant.id, pme],
    );
  });

  after(async () => {
    await admin.query(
      `update identity.organizations
          set archived_at = now(), archived_reason = 'fixture de test automatisé'
        where id = $1 and archived_at is null`,
      [pme],
    );
    await admin.end();
    await fermerLePool();
  });

  for (const methode of ["inviterSiege", "inviterProprietaire"] as const)
    it(`${methode} : annulée, l'adresse ne peut plus rejoindre et la place revient`, async () => {
      const id = await inviter(methode, invitee.email!);
      assert.equal(await enAttente(id), 1);
      const pourElle = (await fait(invitee, "collab.invitationsPourMoi")) as { id: string }[];
      assert.ok(pourElle.some((i) => i.id === id));

      await fait(dirigeant, "identite.revoquerInvitation", id);

      assert.equal(await enAttente(id), 0, "la place revient");
      const apres = (await fait(invitee, "collab.invitationsPourMoi")) as { id: string }[];
      assert.ok(!apres.some((i) => i.id === id), "elle n'est plus proposée");
      await assert.rejects(
        fait(invitee, "collab.repondreAInvitation", id, true),
        /refus\.invitation\.expiree$/,
      );
      // La liste de la société : absente, ou dite annulée — jamais encore « en attente ».
      const liste = (await fait(dirigeant, "collab.invitations", pme)) as Record<string, unknown>[];
      const relue = liste.find((i) => i["id"] === id);
      assert.ok(!relue || relue["revokedAt"], "la liste ne la dit plus en attente");
    });

  it("ni un collègue sans ce droit, ni une personne d'ailleurs ne l'annule", async () => {
    const id = await inviter("inviterSiege", `${marque}-autre@essai.local`);
    for (const qui of [collegue, etranger])
      await assert.rejects(fait(qui, "identite.revoquerInvitation", id), /refus\./);
    assert.equal(await enAttente(id), 1);
  });
});
