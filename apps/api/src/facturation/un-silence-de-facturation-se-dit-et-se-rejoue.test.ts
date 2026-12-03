/**
 * Un échec de facturation se dit, se lit dans la tour et se rejoue (lot S1, audit des silences S05, S06,
 * S23 ; règle R8 : aucun silence, aucun repli).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 *  - `facturer_sur_le_champ` attrapait TOUTE exception, écrivait un « warning » de journal serveur et
 *    rendait `null` : l'écran disait « rien à payer » alors que la demande n'avait pas pu se poser.
 *    Elle lève maintenant ; seul le déclencheur d'un changement (qui ne doit pas échouer parce que la
 *    facturation est en panne) l'enveloppe, et il écrit un blocage nommé, audité, lu par la tour.
 *  - Le passage du jour comptait l'erreur, puis ne la rejouait pas : le même jour, après la réparation,
 *    la licence attendait le lendemain. Une licence en erreur se rejoue maintenant le jour même, par le
 *    robot ou par la porte de la tour (`facturation_rejouer`), et se lève toute seule quand elle passe.
 *  - Aucun jour ne se devine : sans émetteur, ni fuseau ni jour (`refus.referentiel.manquant`), jamais
 *    un repli sur UTC ou sur la date de la session.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-silence-de-facturation-se-dit-et-se-rejoue.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";
import { ADMIN, pool, aBlanc, jourDe, passer } from "./decor-d-avance.ts";
import { decor, enPersonne, ouvrirLePerimetrePme } from "./decor-de-facture.ts";

interface DeLaTour {
  famille: string;
  objet_id: string;
  porte: string;
  cle_du_refus: string;
}
const SANS_NOM = "refus.facturation.destinataire_sans_nom";

const laTour = (db: pg.PoolClient, operateur: string) =>
  enPersonne(
    db,
    operateur,
    async () => (await db.query<DeLaTour>("select * from plateforme.a_traiter()")).rows,
  );

/** Une PME dont la première période est due aujourd'hui, périmètre ouvert, titulaire sans nom. */
async function unePmeCassee(db: pg.PoolClient, offre = "solo") {
  const d = await decor(db, offre);
  await ouvrirLePerimetrePme(db, d);
  await db.query("update identity.profiles set display_name = '' where user_id = $1", [
    d.titulaire,
  ]);
  return d;
}
const reparer = (db: pg.PoolClient, titulaire: string) =>
  db.query("update identity.profiles set display_name = 'Samia Ben Salah' where user_id = $1", [
    titulaire,
  ]);

const demandeDue = async (db: pg.PoolClient, licence: string) =>
  (
    await db.query<{ paiement_id: string }>(
      "select paiement_id from facturation.demande_due_ouverte($1)",
      [licence],
    )
  ).rows.length;

describe("un échec de facturation", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("facturer_sur_le_champ ne se tait plus : il lève sa cause nommée", async () => {
    await aBlanc(async (db) => {
      const d = await unePmeCassee(db);
      await assert.rejects(
        () => db.query("select facturation.facturer_sur_le_champ($1, null)", [d.licence]),
        new RegExp(SANS_NOM.replaceAll(".", "\\.")),
      );
    });
  });

  it("une demande à payer qui ne se pose pas laisse un blocage nommé, audité, lu par la tour, puis se repose", async () => {
    await aBlanc(async (db) => {
      const d = await unePmeCassee(db, "team");
      // Un changement (une personne de plus dans la société) rend une période due : le déclencheur
      // facture sur-le-champ. Son échec ne défait pas le changement, il se dit.
      const nouvelle = randomUUID();
      await personnesDEssai(db, nouvelle);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
        [d.tenant, nouvelle],
      );
      // Le déclencheur est différé à la validation : on la provoque ici, sans valider la transaction.
      await db.query("set constraints all immediate");
      const tour = await laTour(db, d.operateur);
      const ligne = tour.find((t) => t.famille === "demande_non_posee");
      assert.ok(ligne, "la tour voit la demande qui n'a pas pu se poser");
      assert.equal(ligne.objet_id, d.licence);
      assert.equal(ligne.cle_du_refus, SANS_NOM);
      assert.equal(ligne.porte, "plateforme.demande_reposer");
      const audit = await db.query(
        "select 1 from audit.event_log where object_id = $1 and action = 'facturation.demande_non_posee'",
        [d.licence],
      );
      assert.equal(audit.rowCount, 1, "l'échec est écrit à l'audit");
      assert.equal(await demandeDue(db, d.licence), 0, "aucune demande n'est née");

      const reposer = (qui: string, motif: string) =>
        enPersonne(db, qui, async () => {
          await db.query("select plateforme.demande_reposer($1, $2)", [d.licence, motif]);
        });
      await assert.rejects(() => reposer(d.titulaire, "x"), /refus\.reserve\.plateforme/);
      await assert.rejects(() => reposer(d.operateur, " "), /refus\.saisie\.incomplete/);
      await assert.rejects(
        () => reposer(d.operateur, "cause encore là"),
        new RegExp(SANS_NOM.replaceAll(".", "\\.")),
        "tant que la cause demeure, la porte lève la même clé et ne change rien",
      );
      assert.ok((await laTour(db, d.operateur)).find((t) => t.famille === "demande_non_posee"));

      await reparer(db, d.titulaire);
      await reposer(d.operateur, "Nom du titulaire rétabli");
      assert.equal(await demandeDue(db, d.licence), 1, "UNE demande à payer est née");
      assert.equal(
        (await laTour(db, d.operateur)).filter(
          (t) => t.famille === "demande_non_posee" && t.objet_id === d.licence,
        ).length,
        0,
        "le blocage est levé",
      );
      await assert.rejects(
        () => reposer(d.operateur, "encore"),
        /refus\.reprise\.rien_a_reprendre/,
        "rejouée, la porte ne fait rien de plus",
      );
      assert.equal(await demandeDue(db, d.licence), 1, "toujours UNE demande");
    });
  });

  it("une préparation de paiement ne dit plus « rien à payer » quand la demande n'a pas pu se poser", async () => {
    await aBlanc(async (db) => {
      const d = await unePmeCassee(db);
      await assert.rejects(
        () =>
          enPersonne(db, d.titulaire, async () => {
            await db.query("select public.paiement_montee_preparer($1)", [d.tenant]);
          }),
        new RegExp(SANS_NOM.replaceAll(".", "\\.")),
      );
    });
  });

  it("le passage du jour met la licence en erreur dans la tour, et la rejoue le MÊME jour une fois réparée", async () => {
    await aBlanc(async (db) => {
      const d = await unePmeCassee(db);
      const jour = await jourDe(db, 0);
      const un = await passer(db, jour);
      // La base de l'épreuve peut porter d'autres licences validées par d'autres épreuves : on lit la
      // licence de CE décor, jamais le total.
      assert.ok((un.pme?.erreurs ?? 0) >= 1, "le passage compte l'erreur");
      const ligne = (await laTour(db, d.operateur)).find(
        (t) => t.famille === "passage_en_erreur" && t.objet_id === d.licence,
      );
      assert.ok(ligne, "la tour liste la licence en erreur, pas seulement le dernier passage");
      assert.equal(ligne.objet_id, d.licence);
      assert.equal(ligne.cle_du_refus, SANS_NOM);
      assert.equal(ligne.porte, "plateforme.facturation_rejouer");

      // Le même jour, la cause toujours là : le passage la redit, il ne l'oublie pas.
      const encore = await passer(db, jour);
      assert.ok((encore.pme?.erreurs ?? 0) >= 1, "une erreur qui demeure reste comptée");
      assert.equal(
        (await laTour(db, d.operateur)).filter(
          (t) => t.famille === "passage_en_erreur" && t.objet_id === d.licence,
        ).length,
        1,
        "une seule ligne, jamais deux pour la même cause",
      );

      await reparer(db, d.titulaire);
      const apres = await passer(db, jour);
      assert.ok(apres.pme, "le passage a eu lieu");
      assert.equal(await demandeDue(db, d.licence), 1, "la demande à payer est née");
      assert.equal(
        (await laTour(db, d.operateur)).filter(
          (t) => t.famille === "passage_en_erreur" && t.objet_id === d.licence,
        ).length,
        0,
        "la ligne se lève toute seule",
      );
    });
  });

  it("la porte de la tour rejoue une licence en erreur, nominativement, une seule fois", async () => {
    await aBlanc(async (db) => {
      const d = await unePmeCassee(db);
      const jour = await jourDe(db, 0);
      await passer(db, jour);
      const rejouer = (qui: string, motif: string) =>
        enPersonne(db, qui, async () => {
          await db.query("select plateforme.facturation_rejouer('pme', $1, $2)", [
            d.licence,
            motif,
          ]);
        });
      await assert.rejects(() => rejouer(d.titulaire, "x"), /refus\.reserve\.plateforme/);
      await assert.rejects(() => rejouer(d.operateur, " "), /refus\.saisie\.incomplete/);
      await reparer(db, d.titulaire);
      await rejouer(d.operateur, "Nom rétabli");
      assert.equal(await demandeDue(db, d.licence), 1);
      // La base de l'épreuve peut porter des levées d'autres épreuves : on lit celle de CE décor.
      const lever = await db.query<{ leve_par: string; issue: string }>(
        `select l.leve_par, l.issue
           from facturation.blocages_leves l
           join facturation.blocages b on b.id = l.blocage_id
          where b.objet = $1`,
        [d.licence],
      );
      assert.equal(lever.rows.length, 1, "une levée, pour cette licence");
      assert.equal(lever.rows[0]!.leve_par, d.operateur, "l'acte porte son auteur");
      assert.equal(lever.rows[0]!.issue, "rejoue");
      await assert.rejects(
        () => rejouer(d.operateur, "encore"),
        /refus\.reprise\.rien_a_reprendre/,
      );
      assert.equal(await demandeDue(db, d.licence), 1);
    });
  });

  it("aucun jour ne se devine : sans émetteur, ni fuseau ni jour de la plateforme", async () => {
    await aBlanc(async (db) => {
      await decor(db, "solo");
      await db.query("set local session_replication_role = replica");
      await db.query("delete from facturation.emetteurs");
      await db.query("set local session_replication_role = origin");
      for (const f of ["facturation.jour_de_la_plateforme()"]) {
        await db.query("savepoint s");
        await assert.rejects(
          () => db.query(`select ${f}`),
          /refus\.referentiel\.manquant/,
          `${f} ne replie pas sur UTC`,
        );
        await db.query("rollback to savepoint s");
      }
    });
  });

  it("suspendre une licence ne dépend pas de l'émetteur : le service se date, sans passer par la facturation", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await db.query("set local session_replication_role = replica");
      await db.query("delete from facturation.emetteurs");
      await db.query("set local session_replication_role = origin");
      await db.query(
        "update facturation.licences set statut = 'suspendue', suspendue_le = now() where id = $1",
        [d.licence],
      );
      const { rows } = await db.query<{ servie: boolean; cause: string }>(
        "select servie, cause from facturation.service_de_licence where licence_id = $1 order by le desc, servie limit 1",
        [d.licence],
      );
      assert.equal(rows[0]?.servie, false);
      assert.equal(rows[0]?.cause, "suspension");
    });
  });
});
