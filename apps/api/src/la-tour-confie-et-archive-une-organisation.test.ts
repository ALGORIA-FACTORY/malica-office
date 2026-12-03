/**
 * La Tour confie une société sans dirigeant, et archive une organisation
 * (recette du 4 novembre 2026 : la vraie société d'ALGORIA n'avait aucun
 * membre, le dirigeant travaillait dans un doublon d'essai), puis la
 * rétablit : le geste « Réactiver », miroir d'« Archiver » (SOC-05).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-tour-confie-et-archive-une-organisation.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { identite } from "./depots/identite.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("la Tour confie et archive une organisation", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `confier-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  let plateforme: Utilisateur;
  let dirigeant: Utilisateur;
  let intrus: Utilisateur;
  let expert: Utilisateur;
  const crees: string[] = [];

  const fait = (u: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentiteDuServeur(u.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };
  const orgSansMembre = async (mf: string, archivee = false) => {
    const { rows } = await admin.query<{ id: string }>(
      `insert into identity.organizations (kind, name, legal_id, jurisdiction, currency, archived_at)
       values ('pme', $1, $2, 'TN', 'TND', case when $3 then now() end) returning id`,
      [`SOCIETE ${marque} ${crees.length}`, mf, archivee],
    );
    crees.push(rows[0]!.id);
    return rows[0]!.id;
  };

  before(async () => {
    const mdp = "MotDePasseTresLong2026!";
    plateforme = (await compteDEssai(`p-${marque}@essai.local`, mdp))!;
    dirigeant = (await compteDEssai(`d-${marque}@essai.local`, mdp))!;
    intrus = (await compteDEssai(`i-${marque}@essai.local`, mdp))!;
    expert = (await compteDEssai(`e-${marque}@essai.local`, mdp))!;
    assert.ok(plateforme && dirigeant && intrus && expert);
    await admin.query(`insert into app.platform_operators (user_id, note) values ($1, $2)`, [
      plateforme.id,
      `épreuve ${marque}`,
    ]);
  });

  after(async () => {
    try {
      await admin.query(`delete from app.platform_operators where user_id = $1`, [plateforme.id]);
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [crees],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("une adresse seulement déclarée ne reçoit pas de société (contre-audit du 23 novembre 2026)", async () => {
    const declaree = await creerCompte(`declaree-${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(declaree);
    const org = await orgSansMembre(matriculeDEssai());
    await assert.rejects(
      fait(plateforme, "tour.confierOrganisation", org, declaree.email),
      /refus\.compte\.adresse_non_confirmee/,
    );
  });

  it("une société sans membre reçoit son premier dirigeant, et sa licence", async () => {
    const org = await orgSansMembre(matriculeDEssai());
    const r = (await fait(plateforme, "tour.confierOrganisation", org, dirigeant.email)) as {
      dirigeant: string;
      licence: string | null;
    };
    assert.equal(r.dirigeant, dirigeant.id);
    assert.ok(r.licence, "la licence naît");
    const orgs = (await fait(dirigeant, "identite.listMyOrganizations")) as Array<{
      id: string;
      role: string;
    }>;
    assert.equal(orgs.find((o) => o.id === org)?.role, "dirigeant");
    // La Tour voit qui la dirige, et qui paie sa licence ; personne d'autre.
    const membres = (await fait(plateforme, "tour.membresDeLOrganisation", org)) as Array<{
      email: string;
      role: string;
      titulaire_licence: boolean;
    }>;
    assert.deepEqual(
      membres.map((m) => [m.email, m.role, m.titulaire_licence]),
      [[dirigeant.email, "dirigeant", true]],
    );
    await assert.rejects(
      fait(intrus, "tour.membresDeLOrganisation", org),
      /refus\.reserve\.plateforme/,
    );
    await assert.rejects(
      sousIdentiteDuServeur(intrus.id, (db) =>
        db.query(`select * from public.plateforme_organisation_membres($1)`, [org]),
      ),
      /reserve\.plateforme/,
    );
    // Une société qui a un membre ne se confie plus.
    await assert.rejects(
      fait(plateforme, "tour.confierOrganisation", org, intrus.email),
      /deja_dirigee/,
    );
  });

  it("seule la plateforme confie et archive", async () => {
    const org = await orgSansMembre(matriculeDEssai());
    // La Tour refuse d'abord, puis la base : les deux portes tiennent.
    await assert.rejects(
      fait(intrus, "tour.confierOrganisation", org, intrus.email),
      /refus\.reserve\.plateforme/,
    );
    await assert.rejects(
      fait(intrus, "tour.archiverOrganisation", org, "essai"),
      /refus\.reserve\.plateforme/,
    );
    const base = (sql: string, args: unknown[]) =>
      sousIdentiteDuServeur(intrus.id, (db) => db.query(sql, args));
    await assert.rejects(
      base(`select public.plateforme_organisation_confier($1, $2)`, [org, intrus.email]),
      /reserve\.plateforme/,
    );
    await assert.rejects(
      base(`select public.plateforme_organisation_archiver($1, $2)`, [org, "essai"]),
      /reserve\.plateforme/,
    );
  });

  it("archiver termine le mandat et garde le matricule, sans rien effacer", async () => {
    const mf = matriculeDEssai();
    const org = await orgSansMembre(mf);
    await fait(plateforme, "tour.confierOrganisation", org, dirigeant.email);
    const cabinet = await sousIdentiteDuServeur(expert.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('cabinet', $1, 'mandate', null, 'TN', 'TND') as id`,
        [`CABINET ${marque}`],
      );
      return rows[0]!.id;
    });
    crees.push(cabinet);
    await sousIdentiteDuServeur(expert.id, (db) => identite.proposerMandat(db, cabinet, mf));
    const [propose] = await sousIdentiteDuServeur(dirigeant.id, (db) =>
      identite.mandatsProposes(db, org),
    );
    await sousIdentiteDuServeur(dirigeant.id, (db) =>
      identite.repondreAuMandat(db, propose!.id, true),
    );

    await assert.rejects(fait(plateforme, "tour.archiverOrganisation", org, "  "), /motif_requis/);
    await fait(plateforme, "tour.archiverOrganisation", org, "Doublon d'essai");

    const { rows } = await admin.query<{ archivee: boolean; mandat: string }>(
      `select o.archived_at is not null as archivee,
              (select e.status from identity.engagements e where e.pme_org_id = o.id
                order by e.created_at desc limit 1) as mandat
         from identity.organizations o where o.id = $1`,
      [org],
    );
    assert.deepEqual(rows[0], { archivee: true, mandat: "termine" });
    // Le matricule reste à la société archivée (F-04) : la recréer est refusé, nommément ;
    // elle se réactive par la Tour, avec son historique.
    await assert.rejects(orgSansMembre(mf), /refus\.societe\.matricule_archive/);
    // Un cabinet ne s'archive pas par ce geste : ses mandats le lient.
    await assert.rejects(
      fait(plateforme, "tour.archiverOrganisation", cabinet, "essai"),
      /pas_une_societe/,
    );
    // Archivée, elle ne s'archive pas deux fois.
    await assert.rejects(
      fait(plateforme, "tour.archiverOrganisation", org, "encore"),
      /introuvable\.organisation/,
    );
  });

  it("la plateforme liste les sociétés archivées, et seule elle", async () => {
    const org = await orgSansMembre(matriculeDEssai());
    await fait(plateforme, "tour.archiverOrganisation", org, "Doublon à lister");

    const archivees = (await fait(plateforme, "tour.societesArchivees")) as Array<{
      id: string;
      nom: string;
      matricule: string | null;
      archivee_le: string;
      motif: string | null;
    }>;
    const ligne = archivees.find((a) => a.id === org);
    assert.ok(ligne, "la société archivée est listée");
    assert.equal(ligne.motif, "Doublon à lister");
    assert.ok(!Number.isNaN(new Date(ligne.archivee_le).getTime()), "l'instant de l'archivage");
    assert.ok(
      archivees.every((a) => a.id !== dirigeant.id),
      "la liste ne porte que des sociétés",
    );
    // La Tour refuse d'abord (la garde de la tour), la base ensuite (la lecture rend zéro ligne).
    await assert.rejects(fait(intrus, "tour.societesArchivees"), /refus\.reserve\.plateforme/);
    const base = await sousIdentiteDuServeur(intrus.id, (db) =>
      db.query(
        `select o.id from identity.organizations o
          where o.archived_at is not null and (select app.is_platform())`,
      ),
    );
    assert.equal(base.rows.length, 0);
  });

  it("seule la plateforme réactive, motif à l'appui, une société seulement", async () => {
    const org = await orgSansMembre(matriculeDEssai());
    await fait(plateforme, "tour.archiverOrganisation", org, "À rétablir");
    await assert.rejects(
      fait(intrus, "tour.reactiverOrganisation", org, "essai"),
      /refus\.reserve\.plateforme/,
    );
    await assert.rejects(
      sousIdentiteDuServeur(intrus.id, (db) =>
        db.query(`select public.plateforme_organisation_reactiver($1, $2)`, [org, "essai"]),
      ),
      /reserve\.plateforme/,
    );
    await assert.rejects(fait(plateforme, "tour.reactiverOrganisation", org, "  "), /motif_requis/);
    const cabinet = await sousIdentiteDuServeur(expert.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('cabinet', $1, 'mandate', null, 'TN', 'TND') as id`,
        [`CABINET RETABLI ${marque}`],
      );
      return rows[0]!.id;
    });
    crees.push(cabinet);
    await assert.rejects(
      fait(plateforme, "tour.reactiverOrganisation", cabinet, "essai"),
      /pas_une_societe/,
    );
    const { rows } = await admin.query<{ archivee: boolean }>(
      "select archived_at is not null as archivee from identity.organizations where id = $1",
      [org],
    );
    assert.equal(rows[0]!.archivee, true, "aucun refus n'a rétabli la société");
  });

  it("réactiver rend la société à son dirigeant, sans rendre le mandat, et se journalise", async () => {
    const mf = matriculeDEssai();
    const org = await orgSansMembre(mf);
    await fait(plateforme, "tour.confierOrganisation", org, dirigeant.email);
    const cabinet = await sousIdentiteDuServeur(expert.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('cabinet', $1, 'mandate', null, 'TN', 'TND') as id`,
        [`CABINET RENDU ${marque}`],
      );
      return rows[0]!.id;
    });
    crees.push(cabinet);
    await sousIdentiteDuServeur(expert.id, (db) => identite.proposerMandat(db, cabinet, mf));
    const [propose] = await sousIdentiteDuServeur(dirigeant.id, (db) =>
      identite.mandatsProposes(db, org),
    );
    await sousIdentiteDuServeur(dirigeant.id, (db) =>
      identite.repondreAuMandat(db, propose!.id, true),
    );
    await fait(plateforme, "tour.archiverOrganisation", org, "Archivée par erreur");

    const r = (await fait(plateforme, "tour.reactiverOrganisation", org, "Erreur d'archivage")) as {
      organisation_id: string;
      reactivee_le: string | null;
      deja_active: boolean;
    };
    assert.equal(r.organisation_id, org);
    assert.equal(r.deja_active, false);
    assert.ok(r.reactivee_le);

    const { rows } = await admin.query<{ archivee: boolean; motif: string | null; mandat: string }>(
      `select o.archived_at is not null as archivee, o.archived_reason as motif,
              (select e.status from identity.engagements e where e.pme_org_id = o.id
                order by e.created_at desc limit 1) as mandat
         from identity.organizations o where o.id = $1`,
      [org],
    );
    assert.deepEqual(rows[0], { archivee: false, motif: null, mandat: "termine" });
    // Le dirigeant retrouve sa société ; elle ne figure plus parmi les archivées.
    const siennes = (await fait(dirigeant, "identite.listMyOrganizations")) as Array<{
      id: string;
    }>;
    assert.ok(siennes.some((o) => o.id === org));
    const archivees = (await fait(plateforme, "tour.societesArchivees")) as Array<{ id: string }>;
    assert.ok(!archivees.some((a) => a.id === org));
    // Le journal dit qui, quand, pourquoi.
    const journal = await admin.query<{ payload: { motif: string }; actor: string }>(
      `select payload, actor from audit.event_log
        where object_id = $1 and action = 'organisation.reactivee'`,
      [org],
    );
    assert.equal(journal.rows.length, 1);
    assert.equal(journal.rows[0]!.payload.motif, "Erreur d'archivage");
    assert.equal(journal.rows[0]!.actor, plateforme.id);
    // Idempotent : le second geste ne change rien et ne se journalise pas.
    const encore = (await fait(plateforme, "tour.reactiverOrganisation", org, "Encore")) as {
      deja_active: boolean;
    };
    assert.equal(encore.deja_active, true);
    const apres = await admin.query<{ n: number }>(
      `select count(*)::int as n from audit.event_log
        where object_id = $1 and action = 'organisation.reactivee'`,
      [org],
    );
    assert.equal(apres.rows[0]!.n, 1);
  });

  it("le matricule repris pendant l'archivage refuse la réactivation", async () => {
    const mf = matriculeDEssai();
    const org = await orgSansMembre(mf);
    await fait(plateforme, "tour.archiverOrganisation", org, "Matricule libéré");
    // Un doublon d'avant la règle du 3 décembre 2026 (F-04), qu'aucune création ne produit
    // plus : il naît archivé, puis revit, comme ceux que les bases anciennes portent encore.
    const reprise = await orgSansMembre(mf, true);
    await admin.query("update identity.organizations set archived_at = null where id = $1", [
      reprise,
    ]);
    await assert.rejects(
      fait(plateforme, "tour.reactiverOrganisation", org, "Trop tard"),
      /refus\.societe\.matricule_existant/,
    );
    const { rows } = await admin.query<{ archivee: boolean }>(
      "select archived_at is not null as archivee from identity.organizations where id = $1",
      [org],
    );
    assert.equal(rows[0]!.archivee, true);
  });
});
