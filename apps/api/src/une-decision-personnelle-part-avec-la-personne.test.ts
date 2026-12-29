/**
 * Une décision prise pour un membre vaut le temps de son passage dans l'équipe.
 *
 * Le responsable règle les droits d'un collaborateur, puis celui-ci part. S'il revient, il
 * revient avec les droits de son nouveau rôle : ni la page Équipe, ni les portes ne lui rendent
 * ce qui lui avait été accordé avant son départ. Ce qui est réglé depuis son retour vaut.
 * La règle tient quel que soit le geste qui a mis fin à l'adhésion, et pour les personnes
 * parties avant elle.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { DroitsDuCabinet, InvitationRecue, MonAcces } from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import type { Utilisateur } from "./auth.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { executerRpc } from "./rpc.ts";

describe("une décision personnelle part avec la personne", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `retour-${Date.now()}`;
  let s: SocieteDEssai;
  let u: Utilisateur;

  const par = <T>(qui: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentiteDuServeur(qui.id, (db) =>
      executerRpc(db, { depot, methode: nom, args }),
    ) as Promise<T>;
  };
  const entrer = async (role: string) => {
    await par(s.gens.expert, "collab.inviter", { tenantId: s.cabinet, email: u.email, role });
    const [i] = await par<InvitationRecue[]>(u, "collab.invitationsPourMoi");
    await par(u, "collab.repondreAInvitation", i!.id, true);
  };
  const regler = (droit: string, accorde: boolean | null) =>
    par(s.gens.expert, "acces.reglerUnDroit", s.cabinet, { membre: u.id }, droit, accorde);
  const droits = async () => (await par<MonAcces>(u, "acces.monAcces", s.cabinet)).droits;
  const affiches = async () =>
    (await par<DroitsDuCabinet>(s.gens.expert, "acces.droitsDuCabinet", s.cabinet)).membres.find(
      (m) => m.userId === u.id,
    )?.droits ?? {};

  before(async () => {
    s = await monterUneSociete(marque);
    u = (await compteDEssai(`${marque}@essai.local`, "MotDePasseTresLong2026!"))!;
    await entrer("collaborateur");
    await regler("cabinet.parametrer", true);
    await regler("cabinet.indicateurs", false);
    assert.ok((await droits()).includes("cabinet.parametrer"));
    assert.ok(!(await droits()).includes("cabinet.indicateurs"));
  });
  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("revenue assistante, elle n'a que les droits de son rôle, à la porte comme à l'écran", async () => {
    await par(s.gens.expert, "collab.retirerCollaborateur", s.cabinet, u.id);
    await entrer("assistant");
    assert.ok(!(await droits()).includes("cabinet.parametrer"));
    assert.deepEqual(await affiches(), {});
  });

  it("ce qui est réglé depuis son retour vaut, et l'historique d'avant reste écrit", async () => {
    await regler("cabinet.indicateurs", true);
    assert.ok((await droits()).includes("cabinet.indicateurs"));
    assert.deepEqual(await affiches(), { "cabinet.indicateurs": true });
    const { rows } = await s.admin.query<{ n: number }>(
      "select count(*)::int as n from identity.droits_regles where tenant_id = $1 and membre = $2",
      [s.cabinet, u.id],
    );
    assert.equal(rows[0]!.n, 3);
  });

  it("une adhésion retirée par un autre chemin se referme de la même façon", async () => {
    await s.admin.query("delete from identity.memberships where tenant_id = $1 and user_id = $2", [
      s.cabinet,
      u.id,
    ]);
    await entrer("collaborateur");
    // Le défaut du collaborateur, et non le refus décidé lors de son premier passage.
    assert.ok((await droits()).includes("cabinet.indicateurs"));
    assert.deepEqual(await affiches(), {});
  });
});
