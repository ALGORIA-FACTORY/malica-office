/**
 * Dans une société, chaque rôle garde son périmètre, côté serveur.
 *
 * Les droits viennent de la matrice (`ref.droits_des_roles`). Trois règles :
 *   - le mandat d'une comptabilité s'accepte ou se refuse par le dirigeant ;
 *   - ce qui appartient à la société entière (banque, stock, biens, tiers, fiche fiscale, plan de
 *     comptes, cours de change) demande un droit que le collaborateur et l'assistant n'ont pas ;
 *   - une table ouverte à tout membre est inscrite, avec sa raison, dans
 *     `verrous/ouvert-a-tout-membre.json`.
 *
 * Chaque geste passe par la porte du serveur, sous la vraie identité, puis se défait.
 *
 *   node --experimental-strip-types --test src/chaque-role-garde-son-perimetre-dans-la-societe.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import type { Utilisateur } from "./auth.ts";
import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur, type Requete } from "./db.ts";
import { banque } from "./depots/banque.ts";
import { executerRpc } from "./rpc.ts";

const ROLES = ["dirigeant", "comptable", "collaborateur", "assistant"] as const;
type Role = (typeof ROLES)[number];
const SANS_TOUT_VOIR: readonly Role[] = ["collaborateur", "assistant"];

const OUVERT = JSON.parse(
  readFileSync(new URL("./verrous/ouvert-a-tout-membre.json", import.meta.url), "utf8"),
) as { raisons: Record<string, string[]>; fonctions: Record<string, string[]> };

const JOUR = "2026-06-15";
const FAIT = Symbol("geste accompli, à défaire");

describe("chaque rôle garde son périmètre dans la société", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  const gens = {} as Record<Role, Utilisateur>;
  let compte: string;
  let ligne: string;
  const marque = `perimetre-${Date.now()}`;

  /** Le geste, sous l'identité du rôle, puis défait. Rend « accepté » ou le refus. */
  const essayer = async (role: Role, geste: (db: Requete) => Promise<unknown>): Promise<string> => {
    try {
      await sousIdentiteDuServeur(gens[role].id, async (db) => {
        await geste(db);
        throw FAIT;
      });
    } catch (e) {
      if (e === FAIT) return "accepté";
      return (e as Error).message;
    }
    return "accepté";
  };

  const rpc =
    (depot: string, methode: string, ...args: unknown[]) =>
    (db: Requete) =>
      executerRpc(db, { depot, methode, args });
  const REFUS = /^refus\.|row-level security/;

  /** Accepté pour les uns, refusé pour les autres. */
  const partage = async (
    nom: string,
    geste: (db: Requete) => Promise<unknown>,
    admis: readonly Role[],
    roles: readonly Role[] = ROLES,
  ) => {
    for (const role of roles) {
      const issue = await essayer(role, geste);
      if (admis.includes(role)) assert.equal(issue, "accepté", `${nom}, ${role}`);
      else assert.match(issue, REFUS, `${nom}, ${role}`);
    }
  };

  before(async () => {
    s = await monterUneSociete(marque);
    gens.dirigeant = s.gens.amel;
    gens.collaborateur = s.gens.sami;
    for (const role of ["comptable", "assistant"] as const) {
      const u = await compteDEssai(`${marque}-${role}@essai.local`, "MotDePasseTresLong2026!");
      assert.ok(u);
      gens[role] = u;
      await s.admin.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, $3)",
        [s.pme, u.id, role],
      );
    }
    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      JOUR,
    )) as Array<{ tresorerieAccount: string | null }>;
    const tresorerie = moyens.find(
      (m) =>
        m.tresorerieAccount &&
        moyens.filter((x) => x.tresorerieAccount === m.tresorerieAccount).length > 1,
    )!.tresorerieAccount!;
    compte = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque d'essai",
      iban: null,
      devise: "TND",
      accountCode: tresorerie,
    })) as string;
    await s.fait("expert", "banque.importLines", {
      tenantId: s.pme,
      compteId: compte,
      batchId: marque,
      lines: [{ at: JOUR, label: "VIREMENT D'ESSAI", montant: "-40.000", reference: null }],
    });
    ligne = (
      await sousIdentiteDuServeur(s.gens.expert.id, (db) => banque.lines(db, s.pme, compte))
    )[0]!.id as string;
  });

  after(async () => {
    await s?.fermer();
    await fermerLePool();
  });

  it("la banque se lit par qui voit toute la société", async () => {
    for (const role of ROLES) {
      const [comptes, lignes] = await sousIdentiteDuServeur(gens[role].id, async (db) => [
        await banque.listAccounts(db, s.pme),
        await banque.lines(db, s.pme, compte),
      ]);
      const attendu = SANS_TOUT_VOIR.includes(role) ? 0 : 1;
      assert.equal(comptes!.length, attendu, `comptes, ${role}`);
      assert.equal(lignes!.length, attendu, `lignes, ${role}`);
    }
  });

  it("la banque se modifie par qui voit toute la société", async () => {
    const admis: Role[] = ["dirigeant", "comptable"];
    await partage(
      "importer",
      rpc("banque", "importLines", {
        tenantId: s.pme,
        compteId: compte,
        batchId: `${marque}-2`,
        lines: [{ at: JOUR, label: "AUTRE LIGNE", montant: "-1.000", reference: null }],
      }),
      admis,
    );
  });

  it("le stock, les biens, les tiers et le plan demandent un droit", async () => {
    const admis: Role[] = ["dirigeant", "comptable"];
    const [stock] = (await s.fait("expert", "stocks.categories", s.pack, "fr")) as Array<
      Record<string, string>
    >;
    const [bien] = (await s.fait("expert", "immo.categories", s.pack, "fr")) as Array<
      Record<string, string>
    >;
    await partage(
      "article de stock",
      (db) =>
        db.query(
          `select public.stocks_article_creer($1, null, $2, 'ART-P', 'Article', 'u', 'cump', $3, $4, 'TND', $5)`,
          [s.pme, stock!["id"], stock!["accountStock"], stock!["accountVariation"], s.pack],
        ),
      admis,
    );
    await partage(
      "bien",
      (db) =>
        db.query(
          `select public.immo_bien_creer($1, null, 'partage', null, c.id, 'Bien', $3::date, 1000, 0,
                                         c.method, c.duree_annees, c.coefficient, 'TND', c.pack_version_id)
             from ref.immo_categories c where c.id = $2`,
          [s.pme, bien!["id"], JOUR],
        ),
      admis,
    );
    const { rows: collectifs } = await s.admin.query<{ code: string }>(
      "select account_code as code from ref.accounts where is_collective and account_code like '401%' limit 1",
    );
    await partage(
      "tiers",
      rpc("tiers", "creer", {
        tenantId: s.pme,
        nature: "fournisseur",
        code: "PERIM",
        raisonSociale: "Fournisseur",
        compteCollectif: collectifs[0]!.code,
      }),
      admis,
    );
    const { rows: parents } = await s.admin.query<{ code: string; sens: string }>(
      `select account_code as code, normal_side as sens from ref.accounts
        where account_code like '606%' order by length(account_code) desc limit 1`,
    );
    await partage(
      "compte du plan",
      (db) =>
        db.query("select public.compte_cabinet_ouvrir($1, $2, 'Compte', $3, $4, 'essai')", [
          s.pme,
          `${parents[0]!.code}97`,
          parents[0]!.code,
          parents[0]!.sens,
        ]),
      admis,
    );
  });

  it("la fiche fiscale s'arrête par qui voit toute la société", async () => {
    await partage(
      "fiche fiscale",
      (db) =>
        db.query(
          `select public.fiche_fiscale_etablir($1, '{"regime_tva":"assujetti"}', 'saisie', null, $2::date)`,
          [s.pme, JOUR],
        ),
      ["dirigeant", "comptable"],
    );
  });

  it("chacun répond sur une charge, à la suite des réponses qu'il ne lit pas", async () => {
    const repondre = (role: Role) =>
      sousIdentiteDuServeur(gens[role].id, (db) =>
        executerRpc(db, {
          depot: "charges",
          methode: "answer",
          args: [
            {
              tenantId: s.pme,
              period: "2026-06",
              familleCode: "essai",
              observed: "200.000",
              baseline: "100.000",
              deviationRatio: "1.0000",
              thresholdCode: "ecart_charge",
              packVersionId: s.pack,
              answer: "exceptionnel",
            },
          ],
        }),
      );
    for (const role of ROLES) await repondre(role);
    const { rows } = await s.admin.query<{ seq: number; qui: string }>(
      `select seq, answered_by as qui from collab.charge_questions
        where tenant_id = $1 and famille_code = 'essai' order by seq`,
      [s.pme],
    );
    assert.deepEqual(
      rows,
      ROLES.map((role, i) => ({ seq: i + 1, qui: gens[role].id })),
    );
    // Le collaborateur lit la sienne, et elle seule.
    const vues = await sousIdentiteDuServeur(gens.collaborateur.id, (db) =>
      db.query("select seq from public.charge_questions_v where tenant_id = $1", [s.pme]),
    );
    assert.deepEqual(vues.rows, [{ seq: 3 }]);
  });

  it("le mandat d'une comptabilité s'accepte ou se refuse par le dirigeant", async () => {
    const { rows } = await s.admin.query<{ id: string }>(
      `update identity.engagements set status = 'propose' where pme_org_id = $1 returning id`,
      [s.pme],
    );
    const mandat = rows[0]!.id;
    try {
      for (const reponse of [true, false])
        for (const role of ROLES) {
          const issue = await essayer(role, rpc("identite", "repondreAuMandat", mandat, reponse));
          assert.equal(
            issue,
            role === "dirigeant" ? "accepté" : "refus.reserve.dirigeant",
            `${reponse ? "accepter" : "refuser"}, ${role}`,
          );
        }
    } finally {
      await s.admin.query("update identity.engagements set status = 'actif' where id = $1", [
        mandat,
      ]);
    }
  });

  it("sans comptabilité, les livres reviennent à qui voit toute la société", async () => {
    await s.admin.query(
      "update identity.engagements set status = 'termine' where pme_org_id = $1",
      [s.pme],
    );
    const admis: Role[] = ["dirigeant", "comptable"];
    const [motif] = (await s.fait("expert", "supervision.motifs", "fr", "ligne_ignoree")) as {
      id: string;
    }[];
    await partage(
      "ignorer une ligne",
      rpc("banque", "setLineStatus", ligne, "ignoree", { motifId: motif!.id }),
      admis,
    );
    await partage(
      "état de rapprochement",
      (db) => db.query("select public.banque_etat_lire($1, $2, $2, 0, 0)", [compte, JOUR]),
      admis,
    );
    for (const role of ROLES) {
      const { rows } = await sousIdentiteDuServeur(gens[role].id, (db) =>
        db.query<{ tient: boolean }>("select app.tient_les_livres($1) as tient", [s.pme]),
      );
      assert.equal(rows[0]!.tient, admis.includes(role), role);
    }
    // Le comptable de la société supervise : le cours est à lui, et le dirigeant le lui demande.
    const cours = (db: Requete) =>
      db.query(
        `select public.cours_de_change_saisir($1, 'EUR', 'TND', $2::date, 3.4, 1, 'BCT', null, null, 3.4)`,
        [s.pme, JOUR],
      );
    await partage("cours de change, avec un comptable", cours, ["comptable"]);
    // Le comptable de la société parti, le dirigeant supervise lui-même.
    await s.admin.query("delete from identity.memberships where tenant_id = $1 and user_id = $2", [
      s.pme,
      gens.comptable.id,
    ]);
    await partage(
      "cours de change",
      cours,
      ["dirigeant"],
      ["dirigeant", "collaborateur", "assistant"],
    );
  });

  it("une table ouverte à tout membre est inscrite, avec sa raison", async () => {
    const { rows } = await s.admin.query<{ objet: string }>(
      `select distinct x.schemaname || '.' || x.tablename as objet
         from pg_policies x
        where x.cmd in ('SELECT', 'ALL') and x.permissive = 'PERMISSIVE'
          and x.roles && array['authenticated', 'public']::name[]
          and x.qual ~ 'app\\.(member_orgs|mes_dossiers_sans_cabinet)\\('
          and x.qual !~ 'piece_lisible|has_org_role|orgs_avec_droit'
        order by 1`,
    );
    const inscrites = Object.values(OUVERT.raisons).flat().sort();
    assert.equal(new Set(inscrites).size, inscrites.length, "une table inscrite deux fois");
    assert.deepEqual(
      rows.map((r) => r.objet),
      inscrites,
      "une table ouverte à tout membre s'inscrit dans verrous/ouvert-a-tout-membre.json, avec sa raison ; " +
        "sinon sa politique demande un droit (`app.orgs_avec_droit`)",
    );
  });

  it("une fonction qui rend un montant à tout membre est inscrite, avec sa raison", async () => {
    // Une fonction dont le propriétaire ne passe par aucune politique porte elle-même la règle.
    const { rows } = await s.admin.query<{ objet: string }>(
      `select n.nspname || '.' || p.proname as objet
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         join pg_roles r on r.oid = p.proowner
        where p.prosecdef and (r.rolsuper or r.rolbypassrls)
          and has_function_privilege('authenticated', p.oid, 'execute')
          and pg_get_function_result(p.oid) ~ 'numeric|bigint|money|jsonb'
          and p.prosrc ~ 'app\\.(member_orgs|mes_dossiers_sans_cabinet|dossier_ouvert)\\('
          and p.prosrc !~ 'pieces?_lisibles?|has_org_role|orgs_avec_droit|mes_livres_sans_cabinet'
        order by 1`,
    );
    assert.deepEqual(
      rows.map((r) => r.objet),
      Object.values(OUVERT.fonctions).flat().sort(),
      "une fonction qui rend un montant à tout membre s'inscrit dans verrous/ouvert-a-tout-membre.json, " +
        "avec sa raison ; sinon elle demande un droit, ou suit la pièce que la personne lit",
    );
  });
});
