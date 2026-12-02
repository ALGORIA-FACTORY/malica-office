/**
 * Un double clic sur « Accepter » (deux onglets, deux appareils) n'accepte l'invitation qu'une fois
 * (recette v28, ONB-18) : un seul mandat, un seul événement d'audit, une seule notification à la
 * société, et la seconde demande reçoit un refus nommé (`refus.…`), jamais une erreur brute.
 *
 * Les deux portes d'acceptation sont éprouvées : la comptabilité qui accepte le mandat d'une société, et
 * la personne qui rejoint un dossier par son lien.
 *
 * Le chevauchement est rendu certain, pas espéré : la première acceptation tient sa transaction
 * ouverte pendant que la seconde arrive, puis seulement elle s'achève. Sans verrou sur l'invitation,
 * la seconde lisait encore « en attente » et écrivait une seconde fois audit et notification.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { type Utilisateur } from "./auth.ts";
import { BASE_CONFIGUREE } from "./circuit-d-essai.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { organisationDEssai } from "./organisation-d-essai.ts";
import { executerRpc } from "./rpc.ts";

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("le double clic d'une invitation n'en accepte qu'une", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `double-clic-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  let dirigeant: Utilisateur;
  let expert: Utilisateur;
  let pme = "";
  let cabinet = "";
  let jeton = "";
  let contact: Utilisateur;
  let dossier = "";
  let jetonContact = "";

  const fait = (u: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentiteDuServeur(u.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };
  const creer = (u: Utilisateur, kind: string, nom: string, mf: string | null) =>
    sousIdentiteDuServeur(u.id, async (db) => {
      const { rows } = await organisationDEssai(db, `$1, $2, 'mandate', $3, 'TN', 'TND'`, [
        kind,
        nom,
        mf,
      ]);
      return rows[0]!.id;
    });

  before(async () => {
    const compte = async (qui: string) => {
      const u = await compteDEssai(`${marque}-${qui}@essai.local`, "MotDePasseTresLong2026!");
      assert.ok(u, qui);
      return u;
    };
    dirigeant = await compte("dirigeant");
    expert = await compte("expert");
    pme = await creer(dirigeant, "pme", `SOCIETE ${marque}`, matriculeDEssai());
    cabinet = await creer(expert, "cabinet", `COMPTA ${marque}`, null);
    const r = (await fait(dirigeant, "identite.inviterMaComptabilite", pme, expert.email)) as {
      jeton: string;
    };
    jeton = r.jeton;

    // L'autre porte : le cabinet ouvre le dossier d'une société et invite son contact par un lien.
    contact = await compte("contact");
    const ouvert = (await fait(expert, "identite.ouvrirDossier", {
      cabinetTenantId: cabinet,
      name: `DOSSIER ${marque}`,
      legalId: matriculeDEssai(),
      adresse: "Immeuble Le Cristal, Rue du Lac Turkana, Les Berges du Lac 1 — 1053 Tunis",
    })) as { id: string };
    dossier = ouvert.id;
    const inv = (await fait(expert, "identite.inviterContact", dossier, contact.email)) as {
      jeton: string;
    };
    jetonContact = inv.jeton;
  });

  after(async () => {
    await admin.end();
    await fermerLePool();
  });

  /**
   * Deux appels du même geste qui se chevauchent à coup sûr : le premier a écrit et tient sa transaction,
   * le second arrive, attend, puis le premier s'achève.
   */
  async function seChevauchent(
    qui: Utilisateur,
    appel: (db: Parameters<Parameters<typeof sousIdentiteDuServeur>[1]>[0]) => Promise<unknown>,
  ) {
    let premiereEcrite!: () => void;
    const ecrite = new Promise<void>((r) => (premiereEcrite = r));
    let relacher!: () => void;
    const tenue = new Promise<void>((r) => (relacher = r));
    const premiere = sousIdentiteDuServeur(qui.id, async (db) => {
      const r = await appel(db);
      premiereEcrite();
      await tenue;
      return r;
    });
    await ecrite;
    const seconde = sousIdentiteDuServeur(qui.id, appel);
    seconde.catch(() => undefined);
    await attendre(600);
    relacher();
    return Promise.allSettled([premiere, seconde]);
  }

  const raison = (r: PromiseSettledResult<unknown>) =>
    r.status === "rejected" ? String((r.reason as Error)?.message ?? r.reason) : "";

  const compter = async (sql: string, params: unknown[]) =>
    (await admin.query<{ n: number }>(sql, params)).rows[0]!.n;

  it("le mandat : deux acceptations qui se chevauchent donnent un mandat, un audit, une notification, un refus nommé", async () => {
    const [a, b] = await seChevauchent(expert, (db) =>
      executerRpc(db, {
        depot: "identite",
        methode: "accepterInvitationDeLaSociete",
        args: [{ jeton, invitationId: null, cabinetTenantId: cabinet }],
      }),
    );
    assert.equal(a.status, "fulfilled");
    assert.equal(b.status, "rejected");
    assert.match(raison(b), /refus\.invitation\.expiree$/, "un refus nommé, pas une erreur brute");
    assert.equal(
      await compter(
        `select count(*)::int as n from identity.engagements where pme_org_id = $1 and cabinet_org_id = $2`,
        [pme, cabinet],
      ),
      1,
      "un seul mandat",
    );
    assert.equal(
      await compter(
        `select count(*)::int as n from audit.event_log where tenant_id = $1 and action = 'engagement.accepte'`,
        [pme],
      ),
      1,
      "un seul événement d'audit",
    );
    // Une émission rend une ligne par destinataire et par canal : deux émissions en rendraient deux.
    const envois = await admin.query<{ lignes: number; distinctes: number }>(
      `select count(*)::int as lignes,
              count(distinct (destinataire, canal))::int as distinctes
         from notif.envois where tenant_id = $1 and code = 'mandat.accepte'`,
      [pme],
    );
    assert.ok(envois.rows[0]!.lignes > 0, "la société est notifiée");
    assert.equal(
      envois.rows[0]!.lignes,
      envois.rows[0]!.distinctes,
      "une seule notification à la société",
    );
  });

  it("le lien du contact : deux acceptations qui se chevauchent donnent un membre, un audit, un refus nommé", async () => {
    const [a, b] = await seChevauchent(contact, (db) =>
      executerRpc(db, {
        depot: "identite",
        methode: "accepterInvitationParLien",
        args: [jetonContact],
      }),
    );
    assert.equal(a.status, "fulfilled");
    assert.equal(b.status, "rejected");
    assert.match(raison(b), /refus\.invitation\.expiree$/, "un refus nommé, pas une erreur brute");
    assert.equal(
      await compter(
        `select count(*)::int as n from identity.memberships where tenant_id = $1 and user_id = $2`,
        [dossier, contact.id],
      ),
      1,
      "un seul membre",
    );
    assert.equal(
      await compter(
        `select count(*)::int as n from audit.event_log where tenant_id = $1 and action = 'membre.rejoint'`,
        [dossier],
      ),
      1,
      "un seul événement d'audit",
    );
  });
});
