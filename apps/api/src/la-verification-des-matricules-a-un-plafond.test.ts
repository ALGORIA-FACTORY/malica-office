/**
 * La vérification des matricules a un plafond par cabinet et par jour, et ne dit pas le nom d'une
 * société qui n'est pas sa cliente.
 *
 *   - les portes (à la frappe, par liste, proposer un mandat, ouvrir, modifier un dossier, corriger un
 *     matricule) partagent le compteur du cabinet, et celui de la personne tous cabinets réunis ;
 *   - sans cabinet (créer, définir ou corriger sa propre société), le compteur est celui de la personne ;
 *   - un matricule mal formé, un client du cabinet ou un matricule revu le même jour ne comptent pas ;
 *   - l'appel qui dépasserait un plafond est refusé en entier, avant toute réponse ;
 *   - la tour voit le dépassement et le règle par une décision datée.
 *
 * Les plafonds de l'épreuve viennent de la porte de la tour, jamais d'une écriture directe.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, purgerLesVerifications, sousIdentite } from "./db.ts";
import { identite } from "./depots/identite.ts";
import { tour } from "./depots/tour.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);
const PLAFOND = /refus\.verification\.plafond_du_jour$/;

describe("la vérification des matricules a un plafond", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `verif-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  const organisationsCreees: string[] = [];
  let expert: Utilisateur;
  let dirigeant: Utilisateur;
  let operateur: Utilisateur;
  let cabinet = "";

  const compte = async (nom: string) => {
    const u = await creerCompte(`${nom}-${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(u);
    return u;
  };
  const organisation = async (u: Utilisateur, kind: string, nom: string, mf: string | null) => {
    const id = await sousIdentite(u.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization($1, $2, 'autonome', $3, 'TN', 'TND') as id`,
        [kind, nom, mf],
      );
      return rows[0]!.id;
    });
    organisationsCreees.push(id);
    return id;
  };
  // Une personne ouvre une société : chacune a donc son dirigeant.
  let dirigeants = 0;
  const inscrite = async (nom: string) => {
    const mf = matriculeDEssai();
    await organisation(await compte(`dirigeant-${++dirigeants}`), "pme", `${nom} ${marque}`, mf);
    return mf;
  };
  const verifier = (matricules: string[], pour = cabinet) =>
    sousIdentite(expert.id, (db) =>
      identite.verifierDossiers(
        db,
        pour,
        matricules.map((matricule) => ({ matricule, raison_sociale: "Essai", email: "a@b.tn" })),
      ),
    );
  const examiner = (mf: string) =>
    sousIdentite(expert.id, (db) => identite.examinerMatricule(db, cabinet, mf));
  const regler = (parJour: number | null, decouvertes: number | null) =>
    sousIdentite(operateur.id, (db) =>
      tour.reglerVerifications(db, cabinet, parJour, decouvertes, "Réglage de l'épreuve"),
    );
  const comptes = async () =>
    (
      await admin.query<{ total: number; decouvertes: number }>(
        `select count(*)::int as total, count(*) filter (where decouverte)::int as decouvertes
           from plateforme.matricules_verifies where tenant_id = $1`,
        [cabinet],
      )
    ).rows[0]!;
  // La famille que « À traiter » réunit (`plateforme.a_traiter_suite`), lue seule : une base neuve n'a
  // pas encore l'émetteur que la liste entière exige.
  const aTraiter = async () =>
    (
      await admin.query<{ objet_id: string; cle_du_refus: string; porte: string }>(
        `select objet_id, cle_du_refus, porte from plateforme.a_traiter_des_verifications()
          where objet_id = $1`,
        [cabinet],
      )
    ).rows;

  before(async () => {
    [expert, dirigeant, operateur] = await Promise.all([
      compte("expert"),
      compte("dirigeant"),
      compte("operateur"),
    ]);
    await admin.query("insert into app.platform_operators (user_id) values ($1)", [operateur.id]);
    cabinet = await organisation(expert, "cabinet", `COMPTA ${marque}`, null);
  });

  after(async () => {
    try {
      await admin.query("delete from app.platform_operators where user_id = $1", [operateur.id]);
      await admin.query(
        `update identity.organizations set archived_at = now(),
                archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [organisationsCreees],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("le nom d'une société inscrite ne sort que pour un client du cabinet", async () => {
    const mf = await inscrite("Société discrète");
    const [avant] = await verifier([mf]);
    assert.equal(avant?.statut, "existant");
    assert.equal(avant?.organisation, null);
    // Demandée et sans réponse : elle n'est pas encore cliente.
    await sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, mf));
    const [demandee] = await verifier([mf]);
    assert.equal(demandee?.statut, "deja_client");
    assert.equal(demandee?.organisation, null);
    await admin.query(
      `update identity.engagements set status = 'actif'
        where cabinet_org_id = $1 and status = 'propose'`,
      [cabinet],
    );
    const [cliente] = await verifier([mf]);
    assert.equal(cliente?.organisation, `Société discrète ${marque}`);
  });

  it("les deux portes comptent ensemble, un matricule une fois, ni client ni saisie fausse", async () => {
    const avant = await comptes();
    const [libre, autre, connue] = [matriculeDEssai(), matriculeDEssai(), await inscrite("Connue")];
    await verifier([libre, "123", "", libre, connue]);
    assert.deepEqual(await comptes(), {
      total: avant.total + 2,
      decouvertes: avant.decouvertes + 1,
    });
    // Revus par l'autre porte, en minuscules : rien de plus.
    await examiner(libre.toLowerCase());
    await examiner(connue);
    await examiner("123");
    assert.equal((await comptes()).total, avant.total + 2);
    await examiner(autre);
    assert.equal((await comptes()).total, avant.total + 3);
  });

  const proposer = (mf: string) =>
    sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, mf));
  const ouvrir = (mf: string, u = expert) =>
    sousIdentite(u.id, async (db) => {
      const ouvert = await identite.ouvrirDossier(db, {
        cabinetTenantId: cabinet,
        name: `Ouverte ${marque}`,
        legalId: mf,
        adresse: null,
      });
      organisationsCreees.push(ouvert.id);
      return ouvert;
    });

  it("proposer un mandat ne nomme la société qu'une fois cliente", async () => {
    const mf = await inscrite("Société sollicitée");
    const proposition = await proposer(mf.toLowerCase());
    assert.deepEqual(
      [proposition.status, proposition.deja, proposition.pmeName],
      ["propose", false, ""],
    );
    assert.equal((await proposer(mf)).pmeName, "", "redemandée, toujours pas cliente");
    // Et le cabinet ne lit rien d'elle tant qu'elle n'a pas répondu.
    const lue = () =>
      sousIdentite(expert.id, async (db) => {
        const { rows } = await db.query("select name from identity.organizations where id = $1", [
          proposition.pmeTenantId,
        ]);
        return rows.length;
      });
    assert.equal(await lue(), 0);
    await admin.query("update identity.engagements set status = 'actif' where id = $1", [
      proposition.id,
    ]);
    assert.equal((await proposer(mf)).pmeName, `Société sollicitée ${marque}`);
  });

  it("vérifier puis proposer ou ouvrir coûte un ; un refus de ces portes compte aussi", async () => {
    const avant = await comptes();
    const [connue, libre] = [await inscrite("Suivie"), matriculeDEssai()];
    await examiner(connue);
    await proposer(connue);
    await examiner(libre);
    await ouvrir(libre);
    assert.deepEqual(await comptes(), {
      total: avant.total + 2,
      decouvertes: avant.decouvertes + 1,
    });
    // Sans vérification préalable : la réponse apprend la même chose, donc elle compte.
    const [tierce, inconnue] = [await inscrite("Tierce"), matriculeDEssai()];
    await assert.rejects(ouvrir(tierce), /refus\.dossier\.matricule_existant$/);
    await assert.rejects(proposer(inconnue), /refus\.mandat\.pme_inconnue$/);
    await assert.rejects(ouvrir("123"), /refus\.identifiant/);
    await assert.rejects(ouvrir(matriculeDEssai(), dirigeant), /refus\.reserve\.expert$/);
    assert.deepEqual(await comptes(), {
      total: avant.total + 4,
      decouvertes: avant.decouvertes + 2,
    });
  });

  it("au-delà du plafond, ces portes ne disent plus rien", async () => {
    const { total, decouvertes } = await comptes();
    const [une, autre] = [await inscrite("Une"), await inscrite("Autre")];
    await regler(total + 100, decouvertes + 1);
    await assert.rejects(ouvrir(une), /refus\.dossier\.matricule_existant$/);
    await assert.rejects(ouvrir(autre), PLAFOND);
    await assert.rejects(proposer(autre), PLAFOND);
    assert.equal((await proposer(une)).status, "propose", "celle déjà comptée se propose encore");
    assert.equal((await aTraiter()).length, 1, "la tour le voit");
    await regler(null, null);
  });

  const personne = async (u: Utilisateur) =>
    (
      await admin.query<{ total: number; decouvertes: number }>(
        `select count(*)::int as total, count(*) filter (where decouverte)::int as decouvertes
           from plateforme.matricules_verifies where personne_id = $1`,
        [u.id],
      )
    ).rows[0]!;

  it("modifier un dossier et corriger son matricule comptent pour le cabinet", async () => {
    const mf = matriculeDEssai();
    const { id } = await ouvrir(mf);
    const corriger = (matricule: string) =>
      sousIdentite(expert.id, (db) =>
        identite.corrigerMatricule(db, { tenantId: id, matricule, pieceId: null }),
      );
    const modifier = (legalId: string) =>
      sousIdentite(expert.id, (db) =>
        identite.modifierDossier(db, {
          cabinetId: cabinet,
          pmeId: id,
          nom: `Ouverte ${marque}`,
          legalId,
          adresse: null,
        }),
      );
    const avant = await comptes();
    await modifier(mf);
    await corriger(mf);
    assert.deepEqual(await comptes(), avant, "son propre client ne compte pas");
    const [une, autre, tierce] = [
      await inscrite("Lue"),
      await inscrite("Relue"),
      await inscrite("Tue"),
    ];
    await assert.rejects(corriger(une), /refus\.dossier\.matricule_existant$/);
    await assert.rejects(modifier(autre), /refus\.dossier\.matricule_existant$/);
    assert.equal((await comptes()).decouvertes, avant.decouvertes + 2);
    await regler(avant.total + 100, avant.decouvertes + 2);
    await assert.rejects(corriger(tierce), PLAFOND);
    await assert.rejects(modifier(tierce), PLAFOND);
    assert.equal((await aTraiter()).length, 1, "la tour le voit");
    await regler(null, null);
  });

  it("le plafond suit la personne d'un cabinet à l'autre, et sa collègue garde le sien", async () => {
    const autre = await compte("associee");
    const [premier, second] = [
      await organisation(autre, "cabinet", `PREMIER ${marque}`, null),
      await organisation(autre, "cabinet", `SECOND ${marque}`, null),
    ];
    const lire = (u: Utilisateur, chez: string, mf: string) =>
      sousIdentite(u.id, (db) => identite.examinerMatricule(db, chez, mf));
    const reglerPour = (chez: string, decouvertes: number | null) =>
      sousIdentite(operateur.id, (db) =>
        tour.reglerVerifications(
          db,
          chez,
          decouvertes && 1000,
          decouvertes,
          "Réglage de l'épreuve",
        ),
      );
    const [une, deux, trois] = [
      await inscrite("Partagée"),
      await inscrite("Suivante"),
      await inscrite("Dernière"),
    ];
    for (const chez of [premier, second]) await reglerPour(chez, 2);
    await lire(autre, premier, une);
    await lire(autre, second, une);
    assert.deepEqual(await personne(autre), { total: 1, decouvertes: 1 }, "revue : compte un");
    await lire(autre, second, deux);
    await assert.rejects(lire(autre, premier, trois), PLAFOND);
    await assert.rejects(lire(autre, second, trois), PLAFOND);
    // Une autre experte du premier cabinet, où une seule société a été rencontrée, continue.
    const collegue = await compte("collegue");
    await admin.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
      [premier, collegue.id],
    );
    await lire(collegue, premier, trois);
    // La tour relève le cabinet : la personne y reprend.
    await reglerPour(second, 3);
    await lire(autre, second, trois);
  });

  it("une personne ouvre un nombre limité de cabinets par jour, réglé en base", async () => {
    const { rows } = await admin.query<{ n: number }>(
      `select cabinets_par_jour as n from plateforme.reglages_verification_matricules
        where tenant_id is null order by decide_le desc, rang desc limit 1`,
    );
    const limite = rows[0]!.n;
    const ouvreur = await compte("ouvreur");
    for (let i = 0; i < limite; i++)
      await organisation(ouvreur, "cabinet", `CABINET ${i} ${marque}`, null);
    await assert.rejects(
      organisation(ouvreur, "cabinet", `CABINET DE TROP ${marque}`, null),
      /refus\.organisation\.cabinets_du_jour$/,
    );
    await admin.query(
      `update identity.organizations set created_at = created_at - interval '24 hours'
        where created_by = $1`,
      [ouvreur.id],
    );
    await organisation(ouvreur, "cabinet", `CABINET DU LENDEMAIN ${marque}`, null);
  });

  it("sans cabinet, créer, définir et corriger comptent pour la personne", async () => {
    const patron = await compte("patron");
    const creer = (legalId: string) =>
      sousIdentite(patron.id, (db) =>
        identite.createOrganization(db, {
          kind: "pme",
          name: `Neuve ${marque}`,
          validationMode: "autonome",
          legalId,
          jurisdiction: "TN",
          currency: "TND",
          telephone: { pays: "TN", saisie: "71234567" },
        }),
      );
    const prises: string[] = [];
    for (const nom of ["Prise", "Tenue", "Gardée"]) prises.push(await inscrite(nom));
    await assert.rejects(creer(prises[0]!), /refus\.societe\.matricule_existant$/);
    assert.deepEqual(await personne(patron), { total: 1, decouvertes: 1 });
    const mf = matriculeDEssai();
    const id = await creer(mf);
    organisationsCreees.push(id);
    assert.equal(await creer(mf), id, "reprendre son inscription ne compte pas");
    const corriger = (matricule: string) =>
      sousIdentite(patron.id, (db) =>
        identite.corrigerMatricule(db, { tenantId: id, matricule, pieceId: null }),
      );
    await corriger(mf);
    assert.equal((await personne(patron)).total, 2);
    await assert.rejects(corriger(prises[1]!), /refus\.societe\.matricule_existant$/);
    const sansMatricule = await organisation(await compte("vide"), "pme", `Vide ${marque}`, null);
    const { rows } = await admin.query<{ user_id: string }>(
      "select user_id from identity.memberships where tenant_id = $1",
      [sansMatricule],
    );
    const vide = { ...patron, id: rows[0]!.user_id };
    await assert.rejects(
      sousIdentite(vide.id, (db) =>
        identite.definirOrganisation(db, {
          tenantId: sansMatricule,
          name: `Vide ${marque}`,
          legalId: prises[1]!,
          jurisdiction: "TN",
        }),
      ),
      /refus\.societe\.matricule_existant$/,
    );
    assert.deepEqual(await personne(vide), { total: 1, decouvertes: 1 });
    // Le plafond livré, atteint : la porte ne dit plus rien, et la tour n'a pas de cabinet à régler.
    await admin.query(
      `insert into plateforme.matricules_verifies (personne_id, jour, empreinte, decouverte)
       select $1, plateforme.jour_de_la_plateforme(), int4send(n), true
         from app.plafonds_de_verification(null) p, generate_series(1, p.decouvertes_par_jour) n`,
      [patron.id],
    );
    await assert.rejects(corriger(prises[2]!), PLAFOND);
    await corriger(mf);
  });

  it("le compteur ne garde ni le matricule ni le nom", async () => {
    const mf = matriculeDEssai();
    await examiner(mf);
    const { rows } = await admin.query<{ ligne: string }>(
      "select to_jsonb(v)::text as ligne from plateforme.matricules_verifies v where tenant_id = $1",
      [cabinet],
    );
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => !r.ligne.includes(mf)));
    for (const table of ["matricules_verifies", "cle_des_empreintes", "verifications_depassees"]) {
      await assert.rejects(
        sousIdentite(expert.id, (db) => db.query(`select * from plateforme.${table}`)),
        /permission denied/,
      );
    }
  });

  it("au-delà du plafond, l'appel est refusé en entier et ne compte rien ; la tour relève la limite", async () => {
    const { total, decouvertes } = await comptes();
    await regler(total + 2, decouvertes + 50);
    const [un, deux, trois] = [matriculeDEssai(), matriculeDEssai(), matriculeDEssai()];
    await assert.rejects(verifier([un, deux, trois]), PLAFOND);
    assert.equal((await comptes()).total, total);
    assert.equal((await verifier([un, deux])).length, 2);
    await assert.rejects(examiner(trois), PLAFOND, "l'autre porte partage le compteur");
    assert.equal((await verifier([un, deux])).length, 2, "un renvoi du même fichier ne coûte rien");

    const [ligne] = await aTraiter();
    assert.match(ligne!.cle_du_refus, /^refus\.verification\.par_jour_depasse\?cabinet=/);
    assert.equal(ligne!.porte, "plateforme.verification_matricules_regler");
    await regler(total + 100, decouvertes + 50);
    assert.deepEqual(await aTraiter(), [], "la décision de la tour solde la ligne");
    await examiner(trois);
  });

  it("trop de sociétés inscrites : même refus pour la personne, la cause pour la tour", async () => {
    const { total, decouvertes } = await comptes();
    await regler(total + 100, decouvertes + 1);
    const [une, deux] = [await inscrite("Première"), await inscrite("Seconde")];
    await assert.rejects(verifier([une, deux]), PLAFOND);
    assert.equal((await comptes()).decouvertes, decouvertes);
    const [ligne] = await aTraiter();
    assert.match(ligne!.cle_du_refus, /^refus\.verification\.decouvertes_depassees\?cabinet=/);
    // Le compte n'est pas bloqué : une société inscrite de moins, et la liste passe.
    assert.equal((await verifier([une]))[0]?.statut, "existant");
    await regler(null, null);
    const { rows } = await admin.query<{ p: { par_jour: number; decouvertes_par_jour: number } }>(
      "select to_jsonb(p) as p from app.plafonds_de_verification($1) p",
      [cabinet],
    );
    assert.deepEqual(
      [rows[0]!.p.par_jour, rows[0]!.p.decouvertes_par_jour],
      [1000, 50],
      "le cabinet revient au défaut livré",
    );
  });

  it("deux appels simultanés ne passent pas ensemble sous le plafond", async () => {
    const { total, decouvertes } = await comptes();
    await regler(total + 3, decouvertes + 50);
    const lot = () => [matriculeDEssai(), matriculeDEssai()];
    const issues = await Promise.allSettled([verifier(lot()), verifier(lot()), verifier(lot())]);
    assert.equal(issues.filter((i) => i.status === "fulfilled").length, 1);
    assert.equal((await comptes()).total, total + 2);
  });

  it("le reste s'annonce à l'approche du plafond, à l'expert seul", async () => {
    const restantes = (u: Utilisateur) =>
      sousIdentite(u.id, (db) => identite.verificationsRestantes(db, cabinet));
    const { total, decouvertes } = await comptes();
    await regler(total + 201, decouvertes + 50);
    assert.equal(await restantes(expert), null);
    await examiner(matriculeDEssai());
    assert.equal(await restantes(expert), 200);
    await assert.rejects(restantes(dirigeant), /refus\.reserve\.expert$/);
  });

  it("seule la tour règle les plafonds, et la décision s'audite", async () => {
    await assert.rejects(
      sousIdentite(expert.id, (db) => tour.reglerVerifications(db, cabinet, 5000, 5000, "Moi")),
      /refus\.reserve\.plateforme$/,
    );
    await assert.rejects(
      sousIdentite(expert.id, (db) =>
        db.query("select plateforme.verification_depassee_inscrire($1, 'par_jour')", [cabinet]),
      ),
      /permission denied/,
    );
    const { rows } = await admin.query(
      `select 1 from audit.event_log
        where tenant_id = $1 and action = 'verification.plafonds_regles' and actor = $2`,
      [cabinet, operateur.id],
    );
    assert.ok(rows.length > 0);
  });

  it("le compteur se purge au-delà de sa conservation", async () => {
    await admin.query(
      `insert into plateforme.matricules_verifies (tenant_id, jour, empreinte, decouverte)
       values ($1, current_date - 91, '\\x01', false), ($1, current_date - 90, '\\x01', false)`,
      [cabinet],
    );
    assert.ok((await purgerLesVerifications()) >= 1);
    const { rows } = await admin.query<{ jour: string }>(
      `select (current_date - jour)::int as jour from plateforme.matricules_verifies
        where tenant_id = $1 and empreinte = '\\x01'`,
      [cabinet],
    );
    assert.deepEqual(rows, [{ jour: 90 }]);
  });
});
