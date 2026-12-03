/**
 * Une licence est couverte par UNE comptabilité à la fois (règle de facturation simple du 28 novembre
 * 2026 ; revue R-08 / T2) : un accès par société, sur la licence de cette société, et jamais deux accès
 * vivants sur la même licence — sans quoi `periodes_v` additionne leurs bases et la comptabilité paie deux
 * fois ce que la licence ne coûte qu'une.
 *
 * La contrainte par SOCIÉTÉ existait déjà (`acces_sans_chevauchement`, `acces_un_seul_vivant`) ; la garde de
 * `acces_proposer` ne voit que les accès déjà acceptés. Deux propositions de deux comptabilités sur deux
 * sociétés d'une même licence s'acceptaient donc toutes deux. La base le refuse maintenant, par la porte
 * (`acces_repondre`, refus nommé) comme par l'écriture directe (index et exclusion de la licence).
 *
 * Les transitions légitimes passent : l'accès qui s'en va (fin demandée) ne retient pas la licence, un
 * changement d'offre (sortant + entrant sur la même société) non plus, et une licence libérée par la fin d'un
 * accès se laisse reprendre par une autre comptabilité.
 *
 * Le dernier bloc éprouve le cabinet qui REPREND un dossier (revue R-14), de bout en bout par les portes du
 * produit, ancien mandat révoqué ou fin d'accès demandée.
 *
 * Tout se joue dans une transaction annulée, sous l'identité de qui fait chaque geste.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-licence-n-a-qu-une-comptabilite.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { inviteeParLaComptabilite, personnesDEssai } from "../personne-d-essai.ts";
import {
  couvreDepuisLeDebutDuMois,
  decor,
  enPersonne,
  jourParJour,
  laFactureDeBase,
  millimes,
  prix,
  uneComptabilite,
  uneOrganisation,
  type Comptabilite,
  type Decor,
} from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

async function aBlanc<T>(corps: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    return await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

/** Une licence « premium » (deux sociétés incluses) et sa seconde société, dirigée par le même titulaire. */
async function deuxSocietes(db: pg.PoolClient): Promise<{ d: Decor; s2: string }> {
  const d = await decor(db, "premium");
  const s2 = await uneOrganisation(db, "pme", "Seconde société d'essai");
  // Le titulaire dirige la seconde société : la base ne la rattache qu'à la licence de son dirigeant.
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [s2, d.titulaire],
  );
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [d.licence, s2],
  );
  return { d, s2 };
}

/** … avec une comptabilité par société. */
async function deuxSocietesDeuxComptabilites(db: pg.PoolClient): Promise<{
  d: Decor;
  s2: string;
  a: Comptabilite;
  b: Comptabilite;
}> {
  const { d, s2 } = await deuxSocietes(db);
  const a = await uneComptabilite(db, d);
  const b = await uneComptabilite(db, { ...d, tenant: s2 });
  return { d, s2, a, b };
}

const proposer = (db: pg.PoolClient, c: Comptabilite, client: string, offre = "solo") =>
  enPersonne(db, c.expert, async () => {
    const { rows } = await db.query<{ id: string }>(
      "select public.acces_proposer($1, $2, $3) as id",
      [c.cabinet, client, offre],
    );
    return rows[0]!.id;
  });

const repondre = (db: pg.PoolClient, dirigeant: string, acces: string, accepte = true) =>
  enPersonne(db, dirigeant, async () => {
    const { rows } = await db.query<{ r: { statut: string } }>(
      "select public.acces_repondre($1, $2) as r",
      [acces, accepte],
    );
    return rows[0]!.r;
  });

/** Ce que la comptabilité doit aujourd'hui pour la licence, d'après `periodes_v`, et les lignes qu'elle compte. */
async function partDuCabinet(db: pg.PoolClient, licence: string): Promise<number> {
  const { rows } = await db.query<{ part: string }>(
    `select part_cabinet_ht::text as part from facturation.periodes_v
      where licence_id = $1 and du <= current_date and (au_exclu is null or au_exclu > current_date)`,
    [licence],
  );
  assert.equal(rows.length, 1, "une seule période couvre aujourd'hui");
  return Number(rows[0]!.part);
}

async function accesVivants(db: pg.PoolClient, licence: string): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `select count(*)::text as n from facturation.acces
      where licence_id = $1 and statut in ('accepte', 'actif', 'suspendu') and fin_demandee_le is null`,
    [licence],
  );
  return Number(rows[0]!.n);
}

after(async () => {
  await pool?.end();
});

describe("une licence n'a qu'une comptabilité", { skip: !ADMIN }, () => {
  it("deux comptabilités ne peuvent pas toutes deux faire accepter un accès sur deux sociétés d'une même licence", async () => {
    await aBlanc(async (db) => {
      const { d, s2, a, b } = await deuxSocietesDeuxComptabilites(db);
      // Les deux propositions partent avant toute acceptation : la garde de `acces_proposer` ne voit rien.
      const accesA = await proposer(db, a, d.tenant);
      const accesB = await proposer(db, b, s2);
      const premier = await repondre(db, d.titulaire, accesA);
      assert.ok(["actif", "accepte"].includes(premier.statut));
      const seul = await partDuCabinet(db, d.licence);

      await assert.rejects(
        repondre(db, d.titulaire, accesB),
        /refus\.abonnement\.couvert_par_la_licence\.deja_une_comptabilite/,
        "la seconde acceptation est refusée, par un refus nommé",
      );
      assert.equal(await accesVivants(db, d.licence), 1, "un seul accès vivant sur la licence");
      assert.equal(
        await partDuCabinet(db, d.licence),
        seul,
        "periodes_v ne compte qu'une base de comptabilité pour la licence",
      );
      const { rows } = await db.query<{ statut: string }>(
        "select statut from facturation.acces where id = $1",
        [accesB],
      );
      assert.equal(
        rows[0]!.statut,
        "propose",
        "la proposition refusée reste en attente de réponse",
      );
    });
  });

  it("la même comptabilité, sur deux sociétés d'une licence, ne se fait pas payer deux fois non plus", async () => {
    await aBlanc(async (db) => {
      const { d, s2 } = await deuxSocietes(db);
      // La même comptabilité tient les deux sociétés : un mandat actif sur chacune.
      const a = await uneComptabilite(db, d);
      await db.query(
        `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
         values ($1, $2, 'actif', $3::date)`,
        [s2, a.cabinet, d.mois],
      );
      await inviteeParLaComptabilite(db, s2, a.expert);
      const accesA1 = await proposer(db, a, d.tenant);
      const accesA2 = await proposer(db, a, s2);
      await repondre(db, d.titulaire, accesA1);
      await assert.rejects(
        repondre(db, d.titulaire, accesA2),
        /refus\.abonnement\.couvert_par_la_licence\.deja_une_comptabilite/,
      );
      assert.equal(await accesVivants(db, d.licence), 1);
    });
  });

  it("une réponse « non » à la seconde proposition passe : on ne refuse que ce qui ajouterait une comptabilité", async () => {
    await aBlanc(async (db) => {
      const { d, s2, a, b } = await deuxSocietesDeuxComptabilites(db);
      const accesA = await proposer(db, a, d.tenant);
      const accesB = await proposer(db, b, s2);
      await repondre(db, d.titulaire, accesA);
      const refus = await repondre(db, d.titulaire, accesB, false);
      assert.equal(refus.statut, "termine");
      assert.equal(await accesVivants(db, d.licence), 1);
    });
  });

  /** Un accès écrit directement, sans passer par la porte : les gardes de la base seules en jugent. */
  const ecrire = (
    db: pg.PoolClient,
    o: {
      tenant: string;
      licence: string;
      cabinet: string;
      expert: string;
      statut: "accepte" | "actif";
      du?: string;
      fin?: string;
    },
  ) =>
    db.query(
      `insert into facturation.acces
         (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
          propose_le, propose_par, repondu_le, repondu_par, effet_du, fin_demandee_le, fin_demandee_motif)
       select $1, $2, 'cabinet', $3, 'solo', x.effective_from, $4, current_date, $5,
              current_date, $5, $6::date, $7::date,
              case when $7::date is null then null else 'retrait_cabinet' end
         from ref.offre_a('solo', current_date) x`,
      [o.tenant, o.licence, o.cabinet, o.statut, o.expert, o.du ?? null, o.fin ?? null],
    );

  const refuse = async (db: pg.PoolClient, ecriture: () => Promise<unknown>) => {
    await db.query("savepoint essai");
    try {
      await ecriture();
    } catch (e) {
      await db.query("rollback to savepoint essai");
      return e as pg.DatabaseError;
    }
    await db.query("rollback to savepoint essai");
    return null;
  };

  it("un accès suspendu couvre encore la licence : la proposition sur l'autre société est refusée dès `acces_proposer`", async () => {
    await aBlanc(async (db) => {
      const { d, s2, a, b } = await deuxSocietesDeuxComptabilites(db);
      await db.query(
        `insert into facturation.acces
           (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
            propose_le, propose_par, repondu_le, repondu_par, effet_du)
         select $1, $2, 'cabinet', $3, 'solo', x.effective_from, 'suspendu', $4::date, $5, $4::date, $5,
                $4::date
           from ref.offre_a('solo', $4::date) x`,
        [d.tenant, d.licence, a.cabinet, d.mois, a.expert],
      );
      await assert.rejects(proposer(db, b, s2), /refus\.abonnement\.couvert_par_la_licence$/);
    });
  });

  it("écrit sans la porte, un second accès qui reste sur la licence est refusé par l'index de la licence", async () => {
    await aBlanc(async (db) => {
      const { d, s2, a, b } = await deuxSocietesDeuxComptabilites(db);
      await ecrire(db, {
        tenant: d.tenant,
        licence: d.licence,
        cabinet: a.cabinet,
        expert: a.expert,
        statut: "accepte",
      });
      const e = await refuse(db, () =>
        ecrire(db, {
          tenant: s2,
          licence: d.licence,
          cabinet: b.cabinet,
          expert: b.expert,
          statut: "accepte",
        }),
      );
      assert.equal(e?.constraint, "acces_une_comptabilite_par_licence");
    });
  });

  it("écrit sans la porte, deux accès qui couvrent le même jour sur une licence sont refusés par l'exclusion de la licence", async () => {
    await aBlanc(async (db) => {
      const { d, s2, a, b } = await deuxSocietesDeuxComptabilites(db);
      // L'accès de A s'en va (fin demandée) : l'index de la licence ne le compte plus, l'exclusion le voit.
      await ecrire(db, {
        tenant: d.tenant,
        licence: d.licence,
        cabinet: a.cabinet,
        expert: a.expert,
        statut: "actif",
        du: d.mois,
        fin: d.jour,
      });
      const e = await refuse(db, () =>
        ecrire(db, {
          tenant: s2,
          licence: d.licence,
          cabinet: b.cabinet,
          expert: b.expert,
          statut: "actif",
          du: d.mois,
        }),
      );
      assert.equal(e?.constraint, "acces_licence_sans_chevauchement");
    });
  });

  it("l'accès qui s'en va ne retient pas la licence : l'entrant attend sur la même société, sans chevauchement", async () => {
    await aBlanc(async (db) => {
      const { d, a, b } = await deuxSocietesDeuxComptabilites(db);
      // B a un mandat proposé sur cette société (un seul mandat actif à la fois : celui de A).
      await db.query(
        `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on, created_by)
         values ($1, $2, 'propose', $3::date, $4)`,
        [d.tenant, b.cabinet, d.mois, d.titulaire],
      );
      // Changement de comptabilité sur une même société : A part à la frontière, B attend (accepté).
      await ecrire(db, {
        tenant: d.tenant,
        licence: d.licence,
        cabinet: a.cabinet,
        expert: a.expert,
        statut: "actif",
        du: d.mois,
        fin: d.jour,
      });
      const e = await refuse(db, () =>
        ecrire(db, {
          tenant: d.tenant,
          licence: d.licence,
          cabinet: b.cabinet,
          expert: b.expert,
          statut: "accepte",
        }),
      );
      assert.equal(e, null, "le sortant et l'entrant d'une même société passent");
    });
  });

  it("deux périodes qui se suivent sur la licence passent : la fin est exclue", async () => {
    await aBlanc(async (db) => {
      const { d, s2, a, b } = await deuxSocietesDeuxComptabilites(db);
      await db.query(
        `insert into facturation.acces
           (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut, propose_le,
            propose_par, repondu_le, repondu_par, effet_du, effet_au, motif_fin)
         select $1, $2, 'cabinet', $3, 'solo', x.effective_from, 'termine', $4::date, $5, $4::date, $5,
                $4::date, $6::date, 'retrait_cabinet'
           from ref.offre_a('solo', $4::date) x`,
        [
          d.tenant,
          d.licence,
          a.cabinet,
          d.mois,
          a.expert,
          d.jour === d.mois ? d.moisSuivant : d.jour,
        ],
      );
      const frontiere = d.jour === d.mois ? d.moisSuivant : d.jour;
      const e = await refuse(db, () =>
        db.query(
          `insert into facturation.acces
             (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut, propose_le,
              propose_par, repondu_le, repondu_par, effet_du)
           select $1, $2, 'cabinet', $3, 'solo', x.effective_from, 'actif', $4::date, $5, $4::date, $5,
                  $4::date
             from ref.offre_a('solo', $4::date) x`,
          [s2, d.licence, b.cabinet, frontiere, b.expert],
        ),
      );
      assert.equal(e, null, "B prend la licence le jour où A la quitte");
    });
  });

  it("changer d'offre (sortant + entrant sur la même société) passe", async () => {
    await aBlanc(async (db) => {
      const { d, a } = await deuxSocietesDeuxComptabilites(db);
      const accesA = await proposer(db, a, d.tenant);
      await repondre(db, d.titulaire, accesA);
      const r = await enPersonne(db, a.expert, async () => {
        const { rows } = await db.query<{ r: { effet: string } }>(
          "select public.acces_changer_offre($1, 'team') as r",
          [accesA],
        );
        return rows[0]!.r;
      });
      assert.ok(r.effet);
      assert.equal(await accesVivants(db, d.licence), 1, "toujours un seul accès qui reste");
    });
  });

  it("la fin d'un accès libère la licence : une autre comptabilité peut la prendre, avec une seule base", async () => {
    await aBlanc(async (db) => {
      const { d, s2, a, b } = await deuxSocietesDeuxComptabilites(db);
      const accesA = await proposer(db, a, d.tenant);
      await repondre(db, d.titulaire, accesA);
      const seul = await partDuCabinet(db, d.licence);
      await enPersonne(db, a.expert, () => db.query("select public.acces_arreter($1)", [accesA]));
      const accesB = await proposer(db, b, s2);
      const r = await repondre(db, d.titulaire, accesB);
      assert.ok(["actif", "accepte"].includes(r.statut));
      assert.equal(await accesVivants(db, d.licence), 1);
      assert.equal(await partDuCabinet(db, d.licence), seul, "une seule base de comptabilité");
    });
  });

  it("changement de comptabilité d'une société à l'autre de la licence, à la frontière : jour par jour, une seule base", async () => {
    await aBlanc(async (db) => {
      const { d, s2, a, b } = await deuxSocietesDeuxComptabilites(db);
      // La période du mois est payée : les départs et les arrivées attendent sa frontière (D4).
      await laFactureDeBase(db, d, d.mois);
      // A paie la licence depuis le premier du mois, par la première société ; elle s'en va.
      const accesA = await couvreDepuisLeDebutDuMois(db, d, a, "solo");
      const arret = await enPersonne(db, a.expert, async () => {
        const { rows } = await db.query<{ r: { effet: string } }>(
          "select public.acces_arreter($1) as r",
          [accesA],
        );
        return rows[0]!.r;
      });
      assert.equal(arret.effet, "frontiere", "A paie jusqu'à la frontière");
      // B arrive par la seconde société : l'accès qui s'en va ne retient pas la licence.
      const accesB = await proposer(db, b, s2, "solo");
      assert.equal((await repondre(db, d.titulaire, accesB)).statut, "accepte");

      const { rows: fr } = await db.query<{ f: string }>(
        "select facturation.frontiere_apres($1, $2::date)::text as f",
        [d.licence, d.jour],
      );
      const frontiere = fr[0]!.f;
      await db.query("select facturation.acces_prendre_effet($1::date)", [frontiere]);

      const { rows: etats } = await db.query<{
        id: string;
        statut: string;
        du: string;
        au: string;
      }>(
        `select id, statut, effet_du::text as du, effet_au::text as au from facturation.acces
          where licence_id = $1 order by effet_du`,
        [d.licence],
      );
      assert.deepEqual(
        etats.map((e) => [e.id, e.statut, e.du, e.au]),
        [
          [accesA, "termine", d.mois, frontiere],
          [accesB, "actif", frontiere, null],
        ],
        "A part à la frontière, B arrive à la frontière",
      );

      const solo = await prix(db, "solo");
      const jours = await jourParJour(db, d.licence, d.mois, d.moisDApres);
      assert.ok(jours.some((j) => j.jour >= frontiere));
      for (const j of jours) {
        assert.equal(millimes(j.comptabilite), solo, `${j.jour} : une seule base de comptabilité`);
      }
    });
  });
});

/**
 * Le cabinet qui reprend un dossier (revue R-14), de bout en bout par les portes du produit : le nouveau
 * cabinet propose son mandat (`mandat_proposer`), la société l'accepte (`mandat_repondre`, qui révoque
 * l'ancien mandat et termine l'accès de l'ancienne comptabilité), puis le nouveau cabinet propose un accès.
 *
 * Verdict : il est refusé, nommément (`refus.abonnement.societe_inscrite_seule`). Ce n'est pas un défaut de
 * code : c'est la règle du 23 novembre 2026 appliquée à la lettre — seule la comptabilité qui a INVITÉ la
 * société peut lui attribuer un abonnement — et le produit n'offre au repreneur aucun moyen d'inviter une
 * société qui a déjà son dirigeant. Rien d'autre ne le retient : ni l'accès de l'ancienne, ni la garde de la
 * licence (preuve par le contrefactuel, où l'invitation est écrite en base).
 */
describe("le cabinet repreneur", { skip: !ADMIN }, () => {
  async function repriseParLesPortes(db: pg.PoolClient, depart: "revocation" | "fin_demandee") {
    const d = await decor(db, "team");
    const ancienne = await uneComptabilite(db, d);
    if (depart === "fin_demandee") await laFactureDeBase(db, d, d.mois);
    const accesAncien = await couvreDepuisLeDebutDuMois(db, d, ancienne, "team");
    if (depart === "fin_demandee") {
      // La période est payée : le départ de l'ancienne attend la frontière.
      const arret = await enPersonne(db, ancienne.expert, async () => {
        const { rows } = await db.query<{ r: { effet: string } }>(
          "select public.acces_arreter($1) as r",
          [accesAncien],
        );
        return rows[0]!.r;
      });
      assert.equal(arret.effet, "frontiere", "la fin de l'ancien accès est demandée, pas faite");
    }
    // Le nouveau cabinet : un expert, aucun mandat, aucune invitation.
    const expert = randomUUID();
    await personnesDEssai(db, expert);
    const cabinet = await uneOrganisation(db, "cabinet", "Comptabilité repreneuse d'essai");
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
      [cabinet, expert],
    );
    const nouvelle: Comptabilite = { cabinet, expert };
    const { rows: org } = await db.query<{ legal_id: string }>(
      "select legal_id from identity.organizations where id = $1",
      [d.tenant],
    );
    const mandat = await enPersonne(db, expert, async () => {
      const { rows } = await db.query<{ r: { id: string; status: string } }>(
        "select public.mandat_proposer($1, $2) as r",
        [cabinet, org[0]!.legal_id],
      );
      return rows[0]!.r;
    });
    assert.equal(mandat.status, "propose");
    await enPersonne(db, d.titulaire, () =>
      db.query("select public.mandat_repondre($1, true, 'changement de comptabilité')", [
        mandat.id,
      ]),
    );
    const { rows } = await db.query<{ cabinet: string; statut: string; motif_fin: string }>(
      `select cabinet_tenant_id as cabinet, statut, motif_fin from facturation.acces
        where tenant_id = $1`,
      [d.tenant],
    );
    assert.deepEqual(
      rows,
      [{ cabinet: ancienne.cabinet, statut: "termine", motif_fin: "revocation_client" }],
      "l'accès de l'ancienne comptabilité est terminé : rien ne reste sur la société",
    );
    return { d, nouvelle };
  }

  for (const depart of ["revocation", "fin_demandee"] as const) {
    it(`R-14 (${depart}) : le repreneur ne peut pas proposer d'accès, refusé par la règle du 23 novembre, nommément`, async () => {
      await aBlanc(async (db) => {
        const { d, nouvelle } = await repriseParLesPortes(db, depart);
        await assert.rejects(
          proposer(db, nouvelle, d.tenant, "team"),
          /refus\.abonnement\.societe_inscrite_seule/,
        );
        // Et le produit ne lui ouvre aucune invitation : la société a déjà son dirigeant.
        await assert.rejects(
          enPersonne(db, nouvelle.expert, () =>
            db.query("select public.dossier_inviter_contact($1, 'dirigeant@essai.local')", [
              d.tenant,
            ]),
          ),
          /refus\.dossier\.a_son_dirigeant/,
        );
      });
    });
  }

  it("contrefactuel : si le repreneur avait invité la société, ni l'ancien accès ni la garde de la licence ne le retiendraient", async () => {
    await aBlanc(async (db) => {
      const { d, nouvelle } = await repriseParLesPortes(db, "revocation");
      // Écrit en base : aucune porte du produit ne le permet (voir le test précédent).
      await inviteeParLaComptabilite(db, d.tenant, nouvelle.expert);
      const id = await proposer(db, nouvelle, d.tenant, "team");
      const r = await repondre(db, d.titulaire, id);
      assert.ok(["actif", "accepte"].includes(r.statut));
      assert.equal(await accesVivants(db, d.licence), 1);
    });
  });
});
