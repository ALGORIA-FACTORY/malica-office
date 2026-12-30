/**
 * Une invitation d'équipe part par courriel, et la réponse dit si elle est partie.
 *
 * Un collègue du cabinet, un comptable interne, un utilisateur ou un propriétaire de plus : la
 * personne invitée reçoit un lien, au texte de qui rejoint une équipe. `courriel` vaut
 * « envoye » seulement quand le fournisseur l'a pris ; sinon le lien se transmet à la main.
 *
 * Le fournisseur de courriel est intercepté : rien ne sort du poste.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { InvitationEnvoyee, InvitationParLien } from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import type { Utilisateur } from "./auth.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { courrielInvitation } from "./courriel/invitation.ts";
import { libellesDEssai } from "./courriel/libelles-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { executerRpc } from "./rpc.ts";

const ENVIRONNEMENT = {
  BREVO_API_KEY: "cle-d-essai",
  MALICA_COURRIEL_EXPEDITEUR: "envoi@essai.local",
  MALICA_URL_PUBLIQUE: "http://localhost:8080",
};

interface Courriel {
  to: { email: string }[];
  subject: string;
  htmlContent: string;
}

/** Joue `corps` avec un fournisseur de courriel qui répond `statut`, et rend ce qu'il a reçu. */
async function avecBrevo<T>(statut: number, corps: () => Promise<T>) {
  const avant = { ...process.env };
  const fetchReel = globalThis.fetch;
  const recus: Courriel[] = [];
  Object.assign(process.env, ENVIRONNEMENT);
  globalThis.fetch = (async (_u: string | URL | Request, init?: RequestInit) => {
    recus.push(JSON.parse(String(init?.body)) as Courriel);
    return new Response("{}", { status: statut });
  }) as typeof fetch;
  try {
    return { r: await corps(), recus };
  } finally {
    globalThis.fetch = fetchReel;
    for (const k of Object.keys(ENVIRONNEMENT)) {
      if (avant[k] === undefined) delete process.env[k];
      else process.env[k] = avant[k];
    }
  }
}

describe("une invitation d'équipe part par courriel", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `courriel-equipe-${Date.now()}`;
  let s: SocieteDEssai;
  let invitee: Utilisateur;

  const auCabinet = (email = invitee.email) =>
    s.fait("expert", "collab.inviter", {
      tenantId: s.cabinet,
      email,
      role: "assistant",
    }) as Promise<InvitationEnvoyee>;

  before(async () => {
    s = await monterUneSociete(marque);
    invitee = (await compteDEssai(`${marque}-i@essai.local`, "MotDePasseTresLong2026!"))!;
  });
  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("un collègue du cabinet reçoit le lien, au nom de qui l'invite et de son équipe", async () => {
    const { r, recus } = await avecBrevo(201, () => auCabinet());
    assert.equal(r.courriel, "envoye");
    assert.equal(r.lien, `http://localhost:8080/invitation#${r.jeton}`);
    assert.equal(recus.length, 1);
    assert.deepEqual(recus[0]!.to, [{ email: invitee.email }]);
    assert.ok(recus[0]!.subject.startsWith(s.nomDuCabinet), recus[0]!.subject);
    assert.ok(recus[0]!.htmlContent.includes(r.lien!));
    assert.match(
      recus[0]!.htmlContent,
      /Kamel Essai<\/strong> vous invite à rejoindre l&#39;équipe/,
    );
  });

  for (const [titre, methode] of [
    ["un comptable interne", "facturation.inviterComptableInterne"],
    ["un utilisateur", "facturation.inviterSiege"],
    ["un propriétaire de plus", "facturation.inviterProprietaire"],
  ] as const) {
    it(`${titre} de la société le reçoit aussi`, async () => {
      // Une place libre : Sonia rend la sienne.
      await s.admin.query(
        "delete from identity.memberships where tenant_id = $1 and user_id = $2",
        [s.pme, s.gens.sonia.id],
      );
      const { r, recus } = await avecBrevo(
        201,
        () => s.fait("amel", methode, invitee.email, s.pme) as Promise<InvitationEnvoyee>,
      );
      assert.equal(r.courriel, "envoye");
      assert.deepEqual(
        recus.map((c) => c.to[0]!.email),
        [invitee.email],
      );
      assert.match(recus[0]!.subject, /^SOCIETE .* vous invite à rejoindre son équipe/);
    });
  }

  it("refusé par le fournisseur : l'invitation vaut, la réponse dit l'échec et rend le lien", async () => {
    const { r } = await avecBrevo(500, () => auCabinet());
    assert.equal(r.courriel, "echec");
    assert.equal(r.lien, `http://localhost:8080/invitation#${r.jeton}`);
  });

  it("sans fournisseur : rien ne part, et le jeton permet de composer le lien", async () => {
    const r = await auCabinet();
    assert.deepEqual([r.courriel, r.lien], ["non_configure", null]);
    assert.match(r.jeton, /^[0-9a-f]{64}$/);
    // La page du lien dit qui invite et dans quelle équipe.
    const lue = (await sousIdentiteDuServeur(invitee.id, (db) =>
      executerRpc(db, { depot: "identite", methode: "lireInvitationParLien", args: [r.jeton] }),
    )) as InvitationParLien;
    assert.equal(lue.pme, s.nomDuCabinet);
    assert.equal(lue.cabinet, "Kamel Essai");
    assert.equal(lue.pourUneEquipe, true);
    assert.equal(lue.pourLaComptabilite, false);
  });

  it("le jeton n'entre pas dans le journal", async () => {
    const r = await auCabinet();
    const { rows } = await s.admin.query<{ n: number }>(
      "select count(*)::int as n from audit.event_log where tenant_id = $1 and payload::text like '%' || $2 || '%'",
      [s.cabinet, r.jeton],
    );
    assert.equal(rows[0]!.n, 0);
  });
});

describe("le courriel d'un membre d'équipe", () => {
  const INVITATION = {
    cabinet: "",
    pme: "Société Essai",
    lien: "http://localhost:8080/invitation#" + "a".repeat(64),
    expireLe: new Date("2026-10-18T10:00:00Z"),
    pour: "membre" as const,
  };
  const CARTE = {
    matricule: null,
    offre: "Team",
    payeur: "societe" as const,
    invitant: null,
    comptabiliteInvitee: null,
  };

  for (const locale of ["fr", "en", "ar"] as const) {
    it(`se compose en ${locale}, avec ou sans le nom de qui invite`, () => {
      const textes = [{ locale, libelles: libellesDEssai(locale) }] as const;
      for (const invitant of [null, "Personne Essai"]) {
        const c = courrielInvitation({ ...INVITATION, textes, carte: { ...CARTE, invitant } });
        assert.ok(c.sujet.includes("Société Essai"));
        assert.equal(c.texte.includes("Personne Essai"), invitant !== null);
        // L'offre et son payeur ne regardent pas la personne invitée.
        assert.ok(!c.html.includes("Team") && !c.texte.includes("Team"));
      }
    });
  }
});
