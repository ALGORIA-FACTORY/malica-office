/**
 * L'essai gratuit (décision du 25 novembre 2026 — 20261231350000).
 *
 *   - la tour règle le nombre de jours ; 0 = pas d'essai ; il ne touche que les NOUVELLES entrées ;
 *   - pendant l'essai, aucune facture ne naît : la société s'ouvre sans payer ;
 *   - passer à l'abonnement se paie d'abord ; au paiement, l'essai se clôt et la première base
 *     naît réglée, datée du jour (la date anniversaire) ;
 *   - un essai échu et non payé ferme le dossier et ne fabrique aucune dette ;
 *   - une société amenée par une comptabilité n'a pas d'essai ; une prise en charge le clôt ;
 *   - acceptée après la fin de l'essai, une prise en charge ouvre le dossier le jour même ;
 *   - la fin proche et la fin se disent une fois chacune au titulaire ;
 *   - l'écran entre dans le préavis (`mon_essai.preavis`) au seuil de l'avis « fin proche ».
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/l-essai-gratuit-ouvre-sans-payer.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { facturation } from "../depots/facturation.ts";
import { inviteeParLaComptabilite, personnesDEssai } from "../personne-d-essai.ts";

import {
  ADMIN,
  aBlanc,
  auJourDeLaPlateforme,
  demander,
  enPersonne,
  facturesDuTitulaire,
  jourDe,
  passer,
  payer,
  pool,
  regler,
  resteDu,
  socle,
  type Pme,
  type Socle,
} from "./decor-d-avance.ts";
import { uneOrganisation } from "./decor-de-facture.ts";

/** La tour règle l'essai à `jours` (le reste de l'abonnement tel quel). */
async function reglerLEssai(db: pg.PoolClient, s: Socle, jours: number) {
  await enPersonne(db, s.operateur);
  await db.query(
    "select plateforme.abonnement_regler(1::smallint, true, 2::smallint, $1::smallint, 14::smallint, 14::smallint, 30::smallint, 'Essai gratuit')",
    [jours],
  );
  await db.query("reset role");
}

/** Une PME qui s'inscrit seule, née le `le` par la porte de naissance. */
async function uneEntree(db: pg.PoolClient, le: string, ameneePar?: string): Promise<Pme> {
  const titulaire = randomUUID();
  await personnesDEssai(db, titulaire);
  // La facture nomme son destinataire : le titulaire a un nom.
  await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
    titulaire,
    "Amira Trabelsi",
  ]);
  const tenant = await uneOrganisation(db, "pme", "Nouvelle entrée");
  // Le dossier ouvert par une comptabilité : le fait de l'arrivée (20261231600400).
  if (ameneePar) {
    await db.query("update identity.organizations set amenee_par = $1 where id = $2", [
      ameneePar,
      tenant,
    ]);
  }
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, titulaire],
  );
  const { rows } = await db.query<{ l: string }>(
    "select facturation.licence_naitre($1, $2, null, $3::date) as l",
    [tenant, titulaire, le],
  );
  return { titulaire, tenant, licence: rows[0]!.l };
}

async function essai(db: pg.PoolClient, licence: string) {
  await db.query("reset role");
  const { rows } = await db.query<{
    jours: number;
    converti_le: string | null;
    motif_fin: string | null;
  }>("select jours, converti_le::text, motif_fin from facturation.essais where licence_id = $1", [
    licence,
  ]);
  return rows[0] ?? null;
}

async function active(db: pg.PoolClient, tenant: string): Promise<boolean> {
  await db.query("reset role");
  const { rows } = await db.query<{ a: boolean }>("select app.licence_active($1) as a", [tenant]);
  return rows[0]!.a;
}

describe("l'essai gratuit ouvre sans payer", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("la tour le règle ; il ne touche que les nouvelles entrées", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const jour = await jourDe(db);
      // Une base neuve porte l'essai décidé le 11 décembre 2026 (20261231667300) ; 0 = pas d'essai.
      await reglerLEssai(db, s, 0);
      const avant = await uneEntree(db, jour);
      assert.equal(await essai(db, avant.licence), null, "à 0 jour, pas d'essai");

      await reglerLEssai(db, s, 14);
      const apres = await uneEntree(db, jour);
      const e = await essai(db, apres.licence);
      assert.equal(e?.jours, 14);
      assert.equal(await essai(db, avant.licence), null, "l'ancienne licence ne change pas");

      // Un client ne règle pas l'essai.
      await enPersonne(db, apres.titulaire);
      await db.query("savepoint refus");
      await assert.rejects(
        db.query(
          "select plateforme.abonnement_regler(1::smallint, true, 2::smallint, 30::smallint, 14::smallint, 14::smallint, 30::smallint, 'x')",
        ),
        /refus\.reserve\.plateforme/,
      );
      await db.query("rollback to savepoint refus");
      await db.query("reset role");
    });
  });

  it("pendant l'essai, aucune facture ; le passage se paie d'abord et la première base naît réglée", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await reglerLEssai(db, s, 14);
      const jour = await jourDe(db);
      const p = await uneEntree(db, await jourDe(db, -5));
      for (let d = -5; d <= 0; d++) await passer(db, await jourDe(db, d));
      assert.deepEqual(await facturesDuTitulaire(db, p.licence), [], "rien n'est dû en essai");
      assert.equal(await active(db, p.tenant), true);

      // Interrompre l'essai : payer plus tôt, en un geste.
      const demande = await demander(db, p, "basic");
      assert.equal(demande.change, false);
      assert.ok(demande.paiement, "le passage se paie d'abord");
      assert.equal(
        (await essai(db, p.licence))?.converti_le,
        null,
        "rien n'a changé avant paiement",
      );

      await payer(db, p, demande.paiement!.paiement_id);
      const e = await essai(db, p.licence);
      assert.deepEqual([e?.converti_le, e?.motif_fin], [jour, "paiement"]);
      const factures = await facturesDuTitulaire(db, p.licence);
      assert.equal(factures.length, 1);
      assert.equal(factures[0]!.couvre_du, jour, "la date anniversaire est le jour du paiement");
      assert.equal(await resteDu(db, factures[0]!.id), 0, "la première base naît réglée");
      assert.equal(Number(demande.paiement!.montant_ttc) > 0, true);

      // Le robot du lendemain ne refacture rien.
      await passer(db, await jourDe(db, 1));
      assert.equal((await facturesDuTitulaire(db, p.licence)).length, 1);
    });
  });

  it("un essai échu et non payé ferme le dossier sans fabriquer de dette, et se dit une fois", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await reglerLEssai(db, s, 7);
      const p = await uneEntree(db, await jourDe(db, -10));
      for (let d = -10; d <= 0; d++) await passer(db, await jourDe(db, d));
      assert.deepEqual(await facturesDuTitulaire(db, p.licence), [], "aucune dette après l'essai");
      assert.equal(await active(db, p.tenant), false, "le dossier est fermé");

      await enPersonne(db, p.titulaire);
      const { rows } = await db.query<{ e: { etat: string; jours_restants: number } }>(
        "select public.mon_essai($1) as e",
        [p.tenant],
      );
      assert.deepEqual([rows[0]!.e.etat, rows[0]!.e.jours_restants], ["termine", 0]);
      await db.query("reset role");

      await db.query("set local role malica_api");
      const { rows: n1 } = await db.query<{ n: number }>(
        "select notif.prevenir_les_abonnements() as n",
      );
      const { rows: n2 } = await db.query<{ n: number }>(
        "select notif.prevenir_les_abonnements() as n",
      );
      await db.query("reset role");
      assert.equal(n2[0]!.n, 0, "l'avis ne se répète pas");
      const { rows: envois } = await db.query<{ code: string; canal: string }>(
        `select code, canal from notif.envois
          where sujet_cle = $1 and destinataire = $2 order by canal`,
        [`essai:${p.licence}:essai.termine`, p.titulaire],
      );
      assert.ok(n1[0]!.n >= 1);
      assert.deepEqual(
        envois.map((x) => x.canal),
        ["app", "email"],
      );

      // Le paiement rouvre le dossier.
      const demande = await demander(db, p, "basic");
      await payer(db, p, demande.paiement!.paiement_id);
      assert.equal(await active(db, p.tenant), true);
    });
  });

  it("une société amenée par une comptabilité n'a pas d'essai ; une prise en charge le clôt", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await reglerLEssai(db, s, 14);
      const jour = await jourDe(db);

      const expert = randomUUID();
      await personnesDEssai(db, expert);
      const cabinet = await uneOrganisation(db, "cabinet", "Cabinet d'essai");
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
        [cabinet, expert],
      );
      const amenee = await uneEntree(db, jour, cabinet);
      assert.equal(await essai(db, amenee.licence), null);

      const seule = await uneEntree(db, jour);
      assert.ok(await essai(db, seule.licence));
      await db.query(
        `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
         values ($1, $2, 'actif', $3::date)`,
        [seule.tenant, cabinet, jour],
      );
      await db.query(
        `insert into facturation.acces
           (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
            propose_le, propose_par, repondu_le, repondu_par, effet_du)
         values ($1, $2, 'cabinet', $3, 'solo', $4::date, 'actif', $4::date, $5, $4::date, $6,
                 $4::date)`,
        [seule.tenant, seule.licence, cabinet, jour, expert, seule.titulaire],
      );
      const e = await essai(db, seule.licence);
      assert.deepEqual([e?.converti_le, e?.motif_fin], [jour, "prise_en_charge"]);
    });
  });

  /** Une société dont l'essai est fini, dossier fermé, et la comptabilité qui l'a invitée. */
  async function essaiFiniEtSaComptabilite(db: pg.PoolClient) {
    const s = await socle(db);
    await regler(db, s, "pme", true);
    await reglerLEssai(db, s, 7);
    const p = await uneEntree(db, await jourDe(db, -10));
    for (let d = -10; d <= 0; d++) await passer(db, await jourDe(db, d));
    assert.equal(await active(db, p.tenant), false, "l'essai est fini, le dossier est fermé");
    const expert = randomUUID();
    await personnesDEssai(db, expert);
    const cabinet = await uneOrganisation(db, "cabinet", "Cabinet d'essai");
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
      [cabinet, expert],
    );
    await db.query(
      `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
       values ($1, $2, 'actif', $3::date)`,
      [p.tenant, cabinet, await jourDe(db)],
    );
    await inviteeParLaComptabilite(db, p.tenant, expert);
    return { p, expert, cabinet };
  }

  const lAcces = async (db: pg.PoolClient, licence: string) => {
    await db.query("reset role");
    const { rows } = await db.query<{ statut: string; effet_du: string | null }>(
      `select statut, effet_du::text from facturation.acces
        where licence_id = $1 order by created_at desc limit 1`,
      [licence],
    );
    return rows[0]!;
  };

  it("acceptée après la fin de l'essai, la prise en charge ouvre le dossier et compte dès ce jour", async () => {
    await aBlanc(async (db) => {
      const { p, expert, cabinet } = await essaiFiniEtSaComptabilite(db);
      const jour = await jourDe(db);
      await enPersonne(db, expert);
      const { rows: propose } = await db.query<{ id: string }>(
        "select public.acces_proposer($1, $2, 'solo') as id",
        [cabinet, p.tenant],
      );
      await enPersonne(db, p.titulaire);
      const { rows } = await db.query<{ r: { statut: string; effet: string } }>(
        "select public.acces_repondre($1, true) as r",
        [propose[0]!.id],
      );
      assert.deepEqual([rows[0]!.r.statut, rows[0]!.r.effet], ["actif", "immediat"]);
      assert.deepEqual(await lAcces(db, p.licence), { statut: "actif", effet_du: jour });
      assert.equal(await active(db, p.tenant), true, "le dossier est ouvert le jour même");
      const { rows: parts } = await db.query<{ du: string; cabinet: number; pme: number }>(
        `select du::text, part_cabinet_ht::float as cabinet, part_pme_ht::float as pme
           from facturation.periodes_v
          where licence_id = $1 and du <= $2::date and (au_exclu is null or au_exclu > $2::date)`,
        [p.licence, jour],
      );
      assert.equal(parts[0]!.du, jour, "rien n'est compté avant l'acceptation");
      assert.ok(parts[0]!.cabinet > 0, "la comptabilité paie");
      assert.equal(parts[0]!.pme, 0, "la société n'a rien à payer");
      assert.deepEqual(await facturesDuTitulaire(db, p.licence), []);
      // Les jours suivants, rien ne se referme.
      for (const d of [1, 2, 20, 40]) await passer(db, await jourDe(db, d));
      assert.equal(await active(db, p.tenant), true);
    });
  });

  it("une prise en charge déjà acceptée commence au premier passage où plus rien ne couvre le dossier", async () => {
    await aBlanc(async (db) => {
      const { p, expert, cabinet } = await essaiFiniEtSaComptabilite(db);
      await db.query(
        `insert into facturation.acces
           (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
            propose_le, propose_par, repondu_le, repondu_par)
         values ($1, $2, 'cabinet', $3, 'solo', $4::date, 'accepte', $4::date, $5, $4::date, $6)`,
        [p.tenant, p.licence, cabinet, await jourDe(db, -1), expert, p.titulaire],
      );
      await passer(db, await jourDe(db));
      assert.deepEqual(await lAcces(db, p.licence), {
        statut: "actif",
        effet_du: await jourDe(db),
      });
      assert.equal(await active(db, p.tenant), true);
    });
  });

  it("l'écran entre dans le préavis le jour où l'avis « fin proche » part (G2, 4 décembre 2026)", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await reglerLEssai(db, s, 7);
      const { rows: jours } = await db.query<{ loin: string; proche: string; preavis: number }>(
        `select to_char(plateforme.jour_de_la_plateforme(), 'YYYY-MM-DD') as loin,
                to_char(plateforme.jour_de_la_plateforme() - 5, 'YYYY-MM-DD') as proche,
                (select sp.value_num::integer from ref.socle_params sp
                  where sp.code = 'essai.preavis_jours' order by sp.valid_from desc limit 1) as preavis`,
      );
      const loin = await uneEntree(db, jours[0]!.loin);
      const proche = await uneEntree(db, jours[0]!.proche);
      const lire = async (p: Pme) => {
        await enPersonne(db, p.titulaire);
        const { rows } = await db.query<{ e: { jours_restants: number; preavis: boolean } }>(
          "select public.mon_essai($1) as e",
          [p.tenant],
        );
        await db.query("reset role");
        return rows[0]!.e;
      };
      const a = await lire(loin);
      const b = await lire(proche);
      assert.equal(a.jours_restants > jours[0]!.preavis, true);
      assert.equal(a.preavis, false, "loin de la fin : pas de préavis");
      assert.equal(b.jours_restants <= jours[0]!.preavis, true);
      assert.equal(b.preavis, true, "dans le préavis de l'avis « fin proche »");
    });
  });

  it("un essai ne se réécrit pas", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await reglerLEssai(db, s, 14);
      const p = await uneEntree(db, await jourDe(db));
      await db.query("savepoint refus");
      await assert.rejects(
        db.query("update facturation.essais set jours = 90 where licence_id = $1", [p.licence]),
        /refus\.essai\.fige/,
      );
      await db.query("rollback to savepoint refus");
    });
  });

  it("la tour prolonge l'essai d'une seule licence, écrit et signé ; rien d'autre ne l'allonge", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await reglerLEssai(db, s, 14);
      const p = await uneEntree(db, await jourDe(db));
      const autre = await uneEntree(db, await jourDe(db));
      const jusquAu = await jourDe(db, 30);
      const tropCourt = await jourDe(db, 7);
      const SQL = "select plateforme.essai_prolonger($1, $2::date, $3)";

      // Un client ne prolonge pas son essai.
      await enPersonne(db, p.titulaire);
      await db.query("savepoint refus");
      await assert.rejects(db.query(SQL, [p.licence, jusquAu, "m"]), /refus\.reserve\.plateforme/);
      await db.query("rollback to savepoint refus");
      await db.query("reset role");

      // Un terme qui n'allonge pas l'essai n'accorde rien.
      await enPersonne(db, s.operateur);
      await db.query("savepoint refus");
      await assert.rejects(
        db.query(SQL, [p.licence, tropCourt, "m"]),
        /refus\.essai\.prolongation_inutile/,
      );
      await db.query("rollback to savepoint refus");

      await db.query(SQL, [
        p.licence,
        jusquAu,
        "Compte de démonstration remis à l'examen du magasin",
      ]);
      await db.query("reset role");
      assert.equal((await essai(db, p.licence))?.jours, 30, "l'essai court 30 jours");
      assert.equal((await essai(db, autre.licence))?.jours, 14, "l'autre licence ne change pas");
      const { rows } = await db.query<{ accorde_par: string; n: number }>(
        `select p.accorde_par, (select count(*)::int from audit.event_log
                                 where object_id = $1 and action = 'abonnement.essai_prolonge') as n
           from facturation.essais_prolonges p where p.licence_id = $1`,
        [p.licence],
      );
      assert.deepEqual(
        [rows[0]?.accorde_par, rows[0]?.n],
        [s.operateur, 1],
        "signée et journalisée",
      );

      // Sans prolongation inscrite, l'essai reste figé.
      await db.query("savepoint refus");
      await assert.rejects(
        db.query("update facturation.essais set jours = 90 where licence_id = $1", [autre.licence]),
        /refus\.essai\.fige/,
      );
      await db.query("rollback to savepoint refus");
      await db.query("savepoint refus");
      await assert.rejects(
        db.query("update facturation.essais_prolonges set motif = 'x'"),
        /UPDATE interdit/,
      );
      await db.query("rollback to savepoint refus");
    });
  });

  it("payer sa demande après la fermeture ne facture aucun jour où le dossier était fermé", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await reglerLEssai(db, s, 7);
      const p = await uneEntree(db, await jourDe(db, -5));
      // Pendant l'essai, la société demande son offre ; elle ne paie que douze jours plus tard.
      const demande = await demander(db, p, "solo");
      const fermes: string[] = [];
      let paye = "";
      for (let n = 0; n <= 12; n++) {
        paye = await jourDe(db, n);
        await auJourDeLaPlateforme(db, paye, async () => {
          await passer(db, paye);
          if (!(await active(db, p.tenant))) fermes.push(paye);
          if (n === 12) await payer(db, p, demande.paiement!.paiement_id);
        });
      }
      assert.ok(fermes.length > 5, "l'essai fini sans paiement ferme le dossier");
      await auJourDeLaPlateforme(db, paye, async () => {
        assert.equal(await active(db, p.tenant), true, "le paiement rouvre le dossier");
      });
      const factures = await facturesDuTitulaire(db, p.licence);
      assert.equal(factures.length, 1);
      const { couvre_du, couvre_au } = factures[0]!;
      assert.deepEqual(
        fermes.filter((j) => j >= couvre_du && j < couvre_au && j < paye),
        [],
        `la facture couvre du ${couvre_du} au ${couvre_au} : aucun jour fermé`,
      );
    });
  });

  it("une prise en charge acceptée pendant l'essai donne, à sa fin, l'offre que la comptabilité paie", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await reglerLEssai(db, s, 7);
      const [jour, fin] = [await jourDe(db), await jourDe(db, 7)];
      const p = await uneEntree(db, jour);
      const expert = randomUUID();
      await personnesDEssai(db, expert);
      const cabinet = await uneOrganisation(db, "cabinet", "Cabinet d'essai");
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
        [cabinet, expert],
      );
      await db.query(
        `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
         values ($1, $2, 'actif', $3::date)`,
        [p.tenant, cabinet, jour],
      );
      await inviteeParLaComptabilite(db, p.tenant, expert);

      await enPersonne(db, expert);
      const { id } = await facturation.proposerAbonnement(db, cabinet, p.tenant, "team");
      await enPersonne(db, p.titulaire);
      const reponse = await facturation.repondreAbonnement(db, id, true);
      assert.equal(reponse.statut, "accepte", "elle attend la fin de l'essai");

      await auJourDeLaPlateforme(db, fin, async () => {
        await passer(db, fin);
        await enPersonne(db, p.titulaire);
        const [pris] = await facturation.abonnementsPourMoi(db, p.tenant);
        const forfait = await facturation.monForfait(db, p.tenant);
        await db.query("reset role");
        assert.deepEqual([pris!.statut, pris!.offre_code], ["actif", "team"], "l'accès dit Team");
        assert.equal(await active(db, p.tenant), true, "le dossier est ouvert");
        assert.equal(forfait.offre, "team", "le client a l'offre que sa comptabilité paie");
      });
    });
  });
});
