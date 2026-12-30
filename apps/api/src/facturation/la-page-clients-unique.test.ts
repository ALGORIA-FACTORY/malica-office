/**
 * La page Clients unique de la comptabilité (8 novembre 2026).
 *
 * Les décisions du dirigeant d'ALGORIA, rejouées sur une vraie base :
 *  - un dossier ouvert par la comptabilité ne coûte rien avant l'arrivée du
 *    dirigeant (A2), et l'offre choisie démarre d'elle-même à son arrivée ;
 *  - la comptabilité qui paie monte l'offre seule (le dirigeant est prévenu),
 *    une descente attend son accord ;
 *  - quand elle arrête de payer, l'abonnement revient au dirigeant, prévenu ;
 *  - elle donne les places quand elle paie, elle les suggère sinon ;
 *  - les sociétés d'un même dirigeant se regroupent sous sa licence, dans la
 *    limite de ce que son offre inclut.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { type Utilisateur } from "../auth.ts";
import { compteDEssai } from "../compte-d-essai.ts";
import { fermerLePool, sousIdentite } from "../db.ts";
import { facturation } from "../depots/facturation.ts";
import { lireInvitationParLien } from "../depots/envoi-d-invitation.ts";
import { identite } from "../depots/identite.ts";
import { ADRESSE_D_ESSAI, matriculeDEssai } from "../matricule-d-essai.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { leTempsDUnEmetteur } from "./decor-d-avance.ts";
import { payerEnLigne } from "./decor-de-facture.ts";

/** Au-delà des places incluses dans l'offre de la comptabilité, restant dans celles de l'offre de la descente. */
const PLACES_AU_DIRIGEANT = 6;

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("la page Clients unique de la comptabilité", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `clients-${Date.now()}`;
  const mf1 = matriculeDEssai();
  const mf2 = matriculeDEssai();
  let expert: Utilisateur;
  let dirigeant: Utilisateur;
  let cabinet = "";
  let pme = "";
  let pme2 = "";
  let perimetreOuvert = false;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  // Les portes `acces_*` datent leurs effets du jour de la plateforme : un émetteur existe le temps de l'appel.
  const commeExpert = <T>(f: Parameters<typeof sousIdentite<T>>[1]) =>
    cabinet
      ? leTempsDUnEmetteur(admin, cabinet, () => sousIdentite(expert.id, f))
      : sousIdentite(expert.id, f);
  const commeDirigeant = <T>(f: Parameters<typeof sousIdentite<T>>[1]) =>
    cabinet
      ? leTempsDUnEmetteur(admin, cabinet, () => sousIdentite(dirigeant.id, f))
      : sousIdentite(dirigeant.id, f);

  /**
   * Le monde réel : un émetteur en vigueur, une transaction validée sous un opérateur de la plateforme. Une descente
   * ne « prend effet à la frontière » que s'il existe une période payée, donc un émetteur et un périmètre PME ouvert.
   */
  const dansLeMondeReel = <T>(corps: (db: pg.PoolClient, operateur: string) => Promise<T>) =>
    leTempsDUnEmetteur(admin, cabinet, async () => {
      const db = await admin.connect();
      try {
        const { rows } = await db.query<{ operateur: string }>(
          "select user_id as operateur from app.platform_operators limit 1",
        );
        await db.query("begin");
        const r = await corps(db, rows[0]!.operateur);
        await db.query("commit");
        return r;
      } catch (erreur) {
        await db.query("rollback");
        throw erreur;
      } finally {
        db.release();
      }
    });

  const perimetrePme = (actif: boolean) =>
    dansLeMondeReel(async (db, operateur) => {
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [operateur]);
      await db.query("select plateforme.facturation_auto_regler('pme', $1, 1, $2)", [
        actif,
        "Essai : la page Clients juge une descente à la frontière d'une période payée",
      ]);
    });

  const forfait = async (tenant: string) =>
    (
      await admin.query<{ offre_code: string }>(
        `select f.offre_code from facturation.forfait_courant_v f
           join facturation.licence_organisations lo on lo.licence_id = f.licence_id
          where lo.tenant_id = $1`,
        [tenant],
      )
    ).rows[0]?.offre_code;

  const etat = async (tenant: string) =>
    (await commeExpert((db) => identite.etatDesClients(db, cabinet))).find(
      (c) => c.tenantId === tenant,
    )!;

  const ouvrir = (nom: string, mf: string) =>
    commeExpert(async (db) => {
      const { rows } = await db.query<{ r: { id: string } }>(
        `select public.cabinet_ouvrir_dossier($1, $2, $3, null) as r`,
        [cabinet, nom, mf],
      );
      return rows[0]!.r.id;
    });

  const inviterEtRejoindre = async (tenant: string) => {
    const jeton = await commeExpert(async (db) => {
      const { rows } = await db.query<{ r: { jeton: string } }>(
        `select public.dossier_inviter_contact($1, $2) as r`,
        [tenant, dirigeant.email],
      );
      return rows[0]!.r.jeton;
    });
    await commeDirigeant((db) =>
      db.query(`select public.invitation_par_lien_accepter($1)`, [jeton]),
    );
  };

  before(async () => {
    const e = await compteDEssai(`expert-${marque}@essai.local`, "MotDePasseTresLong2026!");
    const d = await compteDEssai(`dirigeant-${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(e && d);
    expert = e;
    dirigeant = d;
    cabinet = await commeExpert(async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('cabinet', $1, 'autonome', null, 'TN', 'TND') as id`,
        [`COMPTA ${marque}`],
      );
      return rows[0]!.id;
    });
    pme = await ouvrir(`Épicerie ${marque}`, mf1);
  });

  after(async () => {
    try {
      if (perimetreOuvert) await perimetrePme(false);
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[pme, pme2, cabinet].filter(Boolean)],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("A2 : un dossier ouvert sans dirigeant porte une offre proposée, rien n'est facturé", async () => {
    const { id } = await commeExpert((db) =>
      facturation.proposerAbonnement(db, cabinet, pme, "solo"),
    );
    const e = await etat(pme);
    assert.equal(e.dirigeantPresent, false);
    assert.equal(e.accesStatut, "propose");
    assert.equal(e.accesOffre, "solo");
    assert.equal(e.licenceId, null);
    const r = await commeExpert((db) => facturation.changerOffreAbonnement(db, id, "team"));
    assert.equal(r.effet, "proposition");
    const apres = await etat(pme);
    assert.equal(apres.accesOffre, "team");
    assert.equal(apres.accesStatut, "propose");
  });

  it("la comptabilité retire sa proposition avant l'arrivée, puis en refait une", async () => {
    const e = await etat(pme);
    const r = await commeExpert((db) => facturation.arreterAbonnement(db, e.accesId!));
    assert.equal(r.effet, "retiree");
    assert.equal((await etat(pme)).accesId, null);
    await commeExpert((db) => facturation.proposerAbonnement(db, cabinet, pme, "premium"));
  });

  it("le dirigeant rejoint par son invitation : l'offre de la comptabilité démarre d'elle-même", async () => {
    await inviterEtRejoindre(pme);
    const e = await etat(pme);
    assert.equal(e.dirigeantPresent, true);
    assert.equal(e.accesStatut, "actif");
    assert.equal(await forfait(pme), "premium");
    assert.ok(e.licenceId);
  });

  it("les sociétés d'un même dirigeant se regroupent sous sa licence", async () => {
    pme2 = await ouvrir(`Librairie ${marque}`, mf2);
    await commeExpert((db) => facturation.proposerAbonnement(db, cabinet, pme2, "premium"));
    // Cette fois par l'invitation reçue dans l'application, pas par le lien.
    await commeExpert((db) =>
      db.query(`select public.dossier_inviter_contact($1, $2)`, [pme2, dirigeant.email]),
    );
    const { rows } = await admin.query<{ id: string }>(
      `select id from identity.invitations where tenant_id = $1 and accepted_at is null
          and revoked_at is null order by created_at desc limit 1`,
      [pme2],
    );
    await commeDirigeant((db) =>
      db.query(`select public.invitation_repondre($1, true)`, [rows[0]!.id]),
    );
    const a = await etat(pme);
    const b = await etat(pme2);
    assert.equal(b.licenceId, a.licenceId);
    assert.equal(b.organisations, 2);
  });

  it("des places au-delà de l'offre sont au dirigeant : sa licence paie sa période, la frontière existe", async () => {
    // La comptabilité couvre l'offre ; les places en plus sont au dirigeant. Une période payée s'ouvre, donc les
    // descentes de la suite prennent effet à sa frontière (R3, D4), non sur l'instant (monde réel : périmètre
    // PME ouvert, émetteur en vigueur, période payée).
    await perimetrePme(true);
    perimetreOuvert = true;
    const licence = (await etat(pme)).licenceId!;
    // Une facture porte l'adresse de la société et le nom de la personne qui la paie : la base refuse sans eux.
    await admin.query("update identity.organizations set adresse = $2 where id = $1", [
      pme,
      ADRESSE_D_ESSAI,
    ]);
    await admin.query(
      `insert into identity.profiles (user_id, display_name) values ($1, 'Selim Ben Amor')
       on conflict (user_id) do update set display_name = excluded.display_name`,
      [dirigeant.id],
    );
    for (let i = 0; i < PLACES_AU_DIRIGEANT; i++) {
      const qui = randomUUID();
      await personnesDEssai(admin, qui);
      await admin.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
        [pme, qui],
      );
    }
    await dansLeMondeReel(async (db, operateur) => {
      await db.query("select facturation.du_a_payer($1, plateforme.jour_de_la_plateforme(), $2)", [
        licence,
        operateur,
      ]);
      const { rows } = await db.query<{ paiement: string }>(
        "select paiement_id as paiement from facturation.demande_ouverte($1)",
        [licence],
      );
      assert.ok(rows[0], "la première période, celle des places en plus, est à payer");
      await payerEnLigne(db, dirigeant.id, rows[0].paiement);
    });
    // Lue au jour de la plateforme, donc avec son émetteur : sans lui, le jour retombe sur celui de la session.
    const { rows } = await leTempsDUnEmetteur(admin, cabinet, () =>
      admin.query(
        "select 1 from facturation.periode_payee_d_avance($1, plateforme.jour_de_la_plateforme()) p where p.fin is not null",
        [licence],
      ),
    );
    assert.equal(rows.length, 1, "une période payée est en cours");
  });

  it("une société couverte par la licence partagée ne reçoit pas un second abonnement", async () => {
    await assert.rejects(
      commeExpert((db) => facturation.proposerAbonnement(db, cabinet, pme2, "solo")),
      /refus\.abonnement\.couvert_par_la_licence$/,
    );
    // Sa proposition d'avant l'arrivée s'est retirée : pas de double facture.
    const b = await etat(pme2);
    assert.equal(b.accesId, null);
  });

  it("une proposition tranchée ne reste pas à traiter", async () => {
    const { rows } = await admin.query(
      `select 1 from notif.envois e
        where e.tenant_id = $1 and e.canal = 'app' and e.code = 'acces.propose'
          and not exists (select 1 from notif.suites s where s.envoi_id = e.id)`,
      [pme],
    );
    assert.equal(rows.length, 0);
  });

  it("une descente qui ne tient pas dans ce qui est utilisé est refusée", async () => {
    const e = await etat(pme);
    await assert.rejects(
      commeExpert((db) => facturation.changerOffreAbonnement(db, e.accesId!, "solo")),
      /refus\.forfait\.empeche/,
    );
  });

  it("une descente attend l'accord du dirigeant", async () => {
    // Libère la deuxième société de la licence pour que la descente tienne.
    await admin.query(
      `update identity.organizations set archived_at = now(), archived_reason = 'test'
        where id = $1`,
      [pme2],
    );
    await admin.query(`delete from facturation.licence_organisations where tenant_id = $1`, [pme2]);
    const e = await etat(pme);
    const r = await commeExpert((db) => facturation.changerOffreAbonnement(db, e.accesId!, "team"));
    assert.equal(r.effet, "accord_attendu");
    assert.equal(await forfait(pme), "premium");
    assert.equal((await etat(pme)).descenteOffre, "team");
    const d = await commeDirigeant((db) => facturation.descentePourMoi(db, pme));
    assert.equal(d?.offre_code, "team");
    await assert.rejects(
      commeExpert((db) => facturation.repondreDescente(db, d!.descente_id, true)),
      /refus\.reserve\.dirigeant$/,
    );
    await commeDirigeant((db) => facturation.repondreDescente(db, d!.descente_id, true));
    // D4 : la descente de la part du comptable prend effet à la frontière ; d'ici là la comptabilité
    // paie encore Premium et le forfait de la société ne bouge pas.
    assert.equal(await forfait(pme), "premium");
    const apres = await etat(pme);
    assert.equal(apres.accesOffre, "premium");
    assert.equal(apres.descenteOffre, null);
    const attente = await admin.query<{ offre_code: string }>(
      `select offre_code from facturation.acces where tenant_id = $1 and statut = 'accepte'`,
      [pme],
    );
    assert.deepEqual(
      attente.rows.map((x) => x.offre_code),
      ["team"],
    );
  });

  it("quand la comptabilité paie, elle donne la place", async () => {
    const r = await commeExpert((db) =>
      identite.placePourLeClient(db, cabinet, pme, `caisse-${marque}@essai.local`),
    );
    assert.equal(r.mode, "donnee");
  });

  it("la place donnée part comme toute invitation d'équipe : le lien ouvre, et l'écran sait si le courriel est parti", async () => {
    const email = `magasin-${marque}@essai.local`;
    const donner = () =>
      commeExpert((db) => identite.placePourLeClient(db, cabinet, pme, email.toUpperCase()));
    const lire = (jeton: string) => commeExpert((db) => lireInvitationParLien(db, jeton));
    const premiere = await donner();
    assert.ok(premiere.mode === "donnee");
    assert.equal(premiere.email, email);
    assert.equal(premiere.courriel, "non_configure", "aucun envoi n'est annoncé");
    const lue = await lire(premiere.jeton);
    assert.equal(lue?.valable, true);
    assert.equal(lue?.pourUneEquipe, true);

    // Donnée une seconde fois : un lien neuf, l'ancien ne sert plus, une seule place attendue.
    const seconde = await donner();
    assert.ok(seconde.mode === "donnee");
    assert.equal(seconde.deja, true);
    assert.equal((await lire(premiere.jeton))?.valable, false);
    assert.equal((await lire(seconde.jeton))?.valable, true);
  });

  it("l'invitation que la société a posée à un autre rôle n'est ni remplacée ni passée sous silence", async () => {
    const email = `associe-${marque}@essai.local`;
    await admin.query(
      `insert into identity.invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
       values ($1, $2, 'dirigeant', $2, $3, now() + interval '7 days')`,
      [pme, email, dirigeant.id],
    );
    await assert.rejects(
      commeExpert((db) => identite.placePourLeClient(db, cabinet, pme, email)),
      /refus\.invitation\.autre_role$/,
    );
    const { rows } = await admin.query(
      `select role from identity.invitations where tenant_id = $1 and email = $2 and revoked_at is null`,
      [pme, email],
    );
    assert.deepEqual(rows, [{ role: "dirigeant" }]);
  });

  it("elle arrête de payer : l'abonnement revient au dirigeant, prévenu, et la place se suggère", async () => {
    const e = await etat(pme);
    const r = await commeExpert((db) => facturation.arreterAbonnement(db, e.accesId!));
    // Déjà en partance à la frontière (descente acceptée) : l'arrêt annule le remplacement et le
    // départ reste à la frontière ; la société garde son forfait.
    assert.equal(r.effet, "frontiere");
    assert.equal(await forfait(pme), "premium");
    const notes = await admin.query(
      `select 1 from notif.envois where tenant_id = $1 and canal = 'app' and code = 'acces.arrete'`,
      [pme],
    );
    assert.ok(notes.rowCount! >= 1, "le dirigeant est prévenu");
    const p = await commeExpert((db) =>
      identite.placePourLeClient(db, cabinet, pme, `compta-${marque}@essai.local`),
    );
    // Elle paie encore jusqu'à la frontière : la place reste donnée jusque-là, puis se suggère.
    assert.equal(p.mode, "donnee");
  });

  it("la comptabilité corrige le nom et l'adresse ; un matricule faux est refusé", async () => {
    const r = await commeExpert((db) =>
      identite.modifierDossier(db, {
        cabinetId: cabinet,
        pmeId: pme,
        nom: `Épicerie Fine ${marque}`,
        legalId: mf1,
        adresse: "Rue de Rome, Tunis",
      }),
    );
    assert.equal(r.adresse, "Rue de Rome, Tunis");
    await assert.rejects(
      commeExpert((db) =>
        identite.modifierDossier(db, {
          cabinetId: cabinet,
          pmeId: pme,
          nom: "X",
          legalId: "123",
          adresse: null,
        }),
      ),
      /refus\./,
    );
    await assert.rejects(
      commeDirigeant((db) =>
        identite.modifierDossier(db, {
          cabinetId: cabinet,
          pmeId: pme,
          nom: "X",
          legalId: mf1,
          adresse: null,
        }),
      ),
      /refus\.reserve\.expert_mandate$/,
    );
  });

  it("une liste à importer se vérifie ligne par ligne, sans rien créer", async () => {
    const neuf = matriculeDEssai();
    const lignes = await commeExpert((db) =>
      identite.verifierDossiers(db, cabinet, [
        { matricule: neuf, raison_sociale: "Neuve SARL", email: "neuve@essai.local" },
        { matricule: mf1, raison_sociale: "", email: "" },
        { matricule: "123", raison_sociale: "Faux", email: "faux@essai.local" },
        { matricule: neuf, raison_sociale: "Doublon", email: "d@essai.local" },
        { matricule: matriculeDEssai(), raison_sociale: "Sans mail", email: "" },
      ]),
    );
    assert.deepEqual(
      lignes.map((l) => l.statut),
      ["pret", "deja_client", "a_corriger", "a_corriger", "a_corriger"],
    );
    assert.equal(lignes[3]!.motif, "refus.import.matricule_en_double");
    assert.equal(lignes[4]!.motif, "refus.invitation.adresse");
  });
});
