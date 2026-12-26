/**
 * Un dossier réglé à « Rien » n'envoie rien à un modèle, quel que soit le geste : l'assistant, le
 * conseil, le briefing et le procès-verbal. L'application réelle, la base réelle sous RLS ; les
 * fournisseurs sont simulés, et l'on compte ce qui sort.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, emettreJeton, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite } from "./db.ts";
import { collab } from "./depots/collab.ts";
import { identite } from "./depots/identite.ts";
import { creerAppelLocal } from "./malica/appel-local.ts";
import { verifierLeDossier } from "./malica/assistant/agent.ts";
import { simulerLesFournisseurs, type Simulation } from "./malica/conseil/fournisseurs-simules.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("un dossier fermé à l'envoi n'envoie rien", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `ferme-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  let sim: Simulation;
  let base = "";
  let arret: (() => Promise<void>) | null = null;
  let expert: Utilisateur;
  let dirigeant: Utilisateur;
  let cabinet = "";
  let pme = "";
  let autrePme = "";

  const poser = (route: string, u: Utilisateur, corps: unknown) =>
    fetch(`${base}/malica/${route}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${emettreJeton(u, new Date())}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(corps),
    }).then(async (r) => ({
      statut: r.status,
      corps: (await r.json()) as Record<string, unknown>,
    }));

  const regler = (tenant: string, niveau: string | null) =>
    admin.query(
      `insert into plateforme.reglages_envoi_lecture (tenant_id, niveau, motif, decide_par)
       values ($1, $2, 'épreuve', $3)`,
      [tenant, niveau, expert.id],
    );

  before(async () => {
    sim = simulerLesFournisseurs({});
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((r) => serveur.once("listening", r));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((r) => serveur.close(() => r()));
    const mdp = "MotDePasseTresLong2026!";
    const [x, d] = await Promise.all([
      creerCompte(`expert-${marque}@essai.local`, mdp),
      creerCompte(`dirigeant-${marque}@essai.local`, mdp),
    ]);
    assert.ok(x && d);
    expert = x;
    dirigeant = d;
    const creer = (u: Utilisateur, kind: string, nom: string, mf: string | null) =>
      sousIdentite(u.id, async (db) => {
        const { rows } = await db.query<{ id: string }>(
          `select public.create_organization($1, $2, 'autonome', $3, 'TN', 'TND') as id`,
          [kind, nom, mf],
        );
        return rows[0]!.id;
      });
    const legalId = matriculeDEssai();
    pme = await creer(dirigeant, "pme", `PME ${marque}`, legalId);
    // Sa seconde société, posée par l'administration : l'offre multi-sociétés n'est pas l'objet.
    const { rows } = await admin.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency)
       values ('pme', $1, 'TN', 'TND') returning id`,
      [`AUTRE ${marque}`],
    );
    autrePme = rows[0]!.id;
    await admin.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
      [autrePme, dirigeant.id],
    );
    cabinet = await creer(expert, "cabinet", `COMPTA ${marque}`, null);
    await sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, legalId));
    const [propose] = await sousIdentite(dirigeant.id, (db) => identite.mandatsProposes(db, pme));
    await sousIdentite(dirigeant.id, (db) => identite.repondreAuMandat(db, propose!.id, true));
  });

  after(async () => {
    sim.restaurer();
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[pme, autrePme, cabinet].filter(Boolean)],
      );
    } finally {
      await admin.end();
      await arret?.();
      await fermerLePool();
    }
  });

  it("l'assistant, le conseil et le briefing refusent en clair ; rien ne sort", async () => {
    await regler(pme, "aucun");
    const question = { tenantId: pme, question: "Quel est mon crédit de TVA ?", locale: "fr" };
    const gestes: Array<[string, Utilisateur, unknown]> = [
      ["assistant", dirigeant, question],
      ["demander", dirigeant, question],
      ["conseil", dirigeant, question],
      ["conseil-cite", dirigeant, question],
      // La comptabilité n'est pas fermée, son client l'est : c'est de lui qu'on parlerait.
      [
        "briefing",
        expert,
        { cabinetId: cabinet, clientId: pme, collaborateur: "a@essai.local", langue: "fr" },
      ],
    ];
    for (const [route, u, corps] of gestes) {
      const r = await poser(route, u, corps);
      assert.equal(r.statut, 400, `${route} : ${JSON.stringify(r.corps)}`);
      assert.deepEqual(r.corps, { erreur: "refus.ia.envoi_ferme" }, route);
    }
    assert.equal(sim.sortants.length, 0);
  });

  it("le procès-verbal garde ses chiffres et s'écrit à la main", async () => {
    const pvId = await sousIdentite(expert.id, (db) =>
      collab.addPv(db, {
        cabinetTenantId: cabinet,
        clientTenantId: pme,
        at: new Date().toISOString().slice(0, 10),
        titre: "Point mensuel",
      }),
    );
    const r = await poser("pv", expert, { pvId, locale: "fr" });
    assert.equal(r.statut, 200, JSON.stringify(r.corps));
    assert.equal(r.corps["ok"], false);
    assert.equal(r.corps["raison"], "envoi_ferme");
    const garde = r.corps["pv"] as { chiffres: unknown[]; sections: unknown[] };
    assert.ok(garde.chiffres.length > 0);
    assert.deepEqual(garde.sections, []);
    assert.equal(sim.sortants.length, 0);
  });

  it("« Texte seulement » ne ferme aucun de ces gestes", async () => {
    await regler(pme, "texte");
    const r = await poser("demander", dirigeant, {
      tenantId: pme,
      question: "Quel est mon crédit de TVA ?",
      locale: "fr",
    });
    assert.equal(r.statut, 200, JSON.stringify(r.corps));
    assert.ok(sim.auModele().length > 0);
  });

  it("une société fermée reste hors de la comparaison, et cela se sait", async () => {
    await regler(autrePme, "aucun");
    const dossier = await verifierLeDossier(
      creerAppelLocal((travail) => sousIdentite(dirigeant.id, travail)),
      pme,
    );
    assert.deepEqual(
      dossier.societes?.map((s) => s.id),
      [pme],
    );
    assert.equal(dossier.societesFermees, 1);
  });

  it("la porte est réservée au serveur", async () => {
    await assert.rejects(
      sousIdentite(dirigeant.id, (db) =>
        db.query("select public.envoi_de_texte_exiger($1::uuid[], '{}')", [[pme]]),
      ),
      /refus\.reserve\.serveur/,
    );
  });
});
