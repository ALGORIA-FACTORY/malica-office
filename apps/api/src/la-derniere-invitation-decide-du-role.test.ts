/**
 * La dernière invitation décide du rôle, et une invitation d'équipe s'annule.
 *
 * Réinviter une adresse remplace l'invitation qui l'attendait : le rôle retenu est celui que
 * la personne vient de choisir, l'ancien lien ne sert plus, et une seule invitation reste en
 * attente. Annulée, une invitation ne fait entrer personne, et l'adresse se réinvite.
 * Le mandat proposé à une comptabilité externe est une autre demande : inviter un salarié à la
 * même adresse ne la retire pas.
 *
 * Tout passe par les vraies portes (`executerRpc`), sous l'identité de chacun.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { InvitationRecue } from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import type { Utilisateur } from "./auth.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { executerRpc } from "./rpc.ts";

interface Invitee {
  id: string;
  email: string;
  role: string;
  deja: boolean;
  jeton: string;
}

describe("la dernière invitation décide du rôle", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `invitation-${Date.now()}`;
  let s: SocieteDEssai;
  let n = 0;

  const personne = async (): Promise<Utilisateur> =>
    (await compteDEssai(`${marque}-${(n += 1)}@essai.local`, "MotDePasseTresLong2026!"))!;
  const par = <T>(u: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentiteDuServeur(u.id, (db) =>
      executerRpc(db, { depot, methode: nom, args }),
    ) as Promise<T>;
  };
  const inviter = (u: Utilisateur, role: string, par_ = s.gens.expert) =>
    par<Invitee>(par_, "collab.inviter", { tenantId: s.cabinet, email: u.email, role });
  const recues = (u: Utilisateur) => par<InvitationRecue[]>(u, "collab.invitationsPourMoi");
  const roleDe = async (u: Utilisateur) =>
    (
      await s.admin.query<{ role: string }>(
        "select role from identity.memberships where tenant_id = $1 and user_id = $2",
        [s.cabinet, u.id],
      )
    ).rows[0]?.role ?? null;

  before(async () => {
    s = await monterUneSociete(marque);
  });
  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  for (const [premier, second] of [
    ["expert", "assistant"],
    ["assistant", "expert"],
  ] as const) {
    it(`invitée ${premier} puis ${second}, la personne entre comme ${second}`, async () => {
      const u = await personne();
      const avant = await inviter(u, premier);
      const apres = await inviter(u, second);
      assert.equal(avant.deja, false);
      assert.equal(apres.deja, true, "l'écran sait qu'une invitation attendait");
      assert.equal(apres.role, second);

      const attendent = await recues(u);
      assert.deepEqual(
        attendent.map((i) => [i.id, i.role]),
        [[apres.id, second]],
        "une seule invitation attend, la dernière",
      );
      await assert.rejects(
        par(u, "identite.accepterInvitationParLien", avant.jeton),
        /refus\.invitation\.expiree/,
        "le lien d'avant ne sert plus",
      );
      await assert.rejects(
        par(u, "collab.repondreAInvitation", avant.id, true),
        /refus\.invitation\.expiree/,
      );
      await par(u, "identite.accepterInvitationParLien", apres.jeton);
      assert.equal(await roleDe(u), second);
    });
  }

  it("réinviter avec le même rôle rend un lien neuf, jamais deux invitations", async () => {
    const u = await personne();
    const a = await inviter(u, "collaborateur");
    const b = await inviter(u, "collaborateur");
    assert.notEqual(a.jeton, b.jeton);
    assert.match(b.jeton, /^[0-9a-f]{64}$/);
    assert.equal((await recues(u)).length, 1);
  });

  it("deux invitations au même instant n'en laissent qu'une en attente", async () => {
    const u = await personne();
    await Promise.all([inviter(u, "expert"), inviter(u, "assistant"), inviter(u, "expert")]);
    assert.equal((await recues(u)).length, 1);
  });

  it("qui n'est pas responsable n'invite pas, et ne change pas une invitation en attente", async () => {
    const [collegue, u] = [await personne(), await personne()];
    await inviter(collegue, "collaborateur");
    await par(collegue, "collab.repondreAInvitation", (await recues(collegue))[0]!.id, true);
    const i = await inviter(u, "assistant");
    await assert.rejects(inviter(u, "expert", collegue));
    await assert.rejects(
      par(collegue, "identite.revoquerInvitation", i.id),
      /refus\.introuvable\.invitation/,
    );
    assert.deepEqual(
      (await recues(u)).map((x) => [x.id, x.role]),
      [[i.id, "assistant"]],
    );
  });

  it("le responsable annule une invitation de son équipe : elle ne sert plus, et l'adresse se réinvite", async () => {
    const u = await personne();
    const i = await inviter(u, "expert");
    const r = await par<{ statut: string }>(s.gens.expert, "identite.revoquerInvitation", i.id);
    assert.equal(r.statut, "revoquee");
    assert.deepEqual(await recues(u), []);
    await assert.rejects(
      par(u, "identite.accepterInvitationParLien", i.jeton),
      /refus\.invitation\.expiree/,
    );
    const { rows } = await s.admin.query<{ action: string; payload: Record<string, string> }>(
      "select action, payload from audit.event_log where object_id = $1 and action like 'membre.invitation%'",
      [i.id],
    );
    assert.equal(rows[0]?.action, "membre.invitation_annulee");
    assert.equal(rows[0]?.payload["role"], "expert");
    const attendent = () =>
      par<Array<{ id: string; role: string }>>(s.gens.expert, "collab.invitations", s.cabinet);
    assert.ok(!(await attendent()).some((x) => x.id === i.id), "elle quitte la liste");

    const j = await inviter(u, "assistant");
    assert.equal(j.deja, false, "une invitation annulée n'attend plus personne");
    assert.deepEqual(
      (await recues(u)).map((x) => x.id),
      [j.id],
    );
    assert.equal((await attendent()).find((x) => x.id === j.id)?.role, "assistant");
  });

  it("un autre cabinet n'annule pas l'invitation", async () => {
    const u = await personne();
    const i = await inviter(u, "assistant");
    const ailleurs = await personne();
    await par(ailleurs, "identite.createOrganization", {
      kind: "cabinet",
      name: `AILLEURS ${marque}`,
      validationMode: "autonome",
      legalId: null,
      jurisdiction: "TN",
      telephone: { pays: "TN", saisie: "71 000 000" },
    });
    await assert.rejects(
      par(ailleurs, "identite.revoquerInvitation", i.id),
      /refus\.introuvable\.invitation/,
    );
  });

  it("dans une société, un salarié change de rôle avant d'arriver, sur la place qu'il lui faut", async () => {
    const u = await personne();
    await par(s.gens.amel, "facturation.inviterComptableInterne", u.email, s.pme);
    const place = () => par<{ engagees: number }>(s.gens.amel, "facturation.placeComptable", s.pme);
    assert.equal((await place()).engagees, 1);
    // Team est pleine (Bilel, Sami, Sonia) : la place payante manque, l'invitation reste.
    const { rows } = await s.admin.query<{ libres: number }>(
      `select (d.sieges_max - facturation.places_occupees(d.licence_id))::int as libres
         from facturation.droits_v d
         join facturation.licence_organisations lo on lo.licence_id = d.licence_id
        where lo.tenant_id = $1`,
      [s.pme],
    );
    const geste = par(s.gens.amel, "facturation.inviterSiege", u.email, s.pme);
    if ((rows[0]?.libres ?? 1) <= 0) {
      await assert.rejects(geste, /refus\.place\.offre_pleine/);
      assert.equal((await place()).engagees, 1);
    } else {
      await geste;
      assert.deepEqual(
        (await recues(u)).map((i) => i.role),
        ["collaborateur"],
      );
      assert.equal((await place()).engagees, 0, "la place comprise se libère");
    }
  });

  it("inviter un salarié ne retire pas le mandat proposé à la même adresse", async () => {
    const u = await personne();
    // Une société sans comptabilité : elle propose son mandat, puis invite la même adresse.
    const pme = await par<string>(u, "identite.createOrganization", {
      kind: "pme",
      name: `SEULE ${marque}`,
      validationMode: "autonome",
      legalId: null,
      jurisdiction: "TN",
      telephone: { pays: "TN", saisie: "71 000 000" },
    });
    const invite = await personne();
    await par(u, "identite.inviterMaComptabilite", pme, invite.email);
    await par(u, "facturation.inviterComptableInterne", invite.email, pme);
    assert.deepEqual((await recues(invite)).map((i) => i.role).sort(), ["comptable", "expert"]);
  });
});
