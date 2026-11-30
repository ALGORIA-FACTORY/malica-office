/**
 * Une licence que la facturation ne peut pas servir se dit, avec sa porte (lot S1a, audit des silences
 * S10 ; règle R8). Le cas « sans tarif » est celui de `une-licence-sans-tarif-ne-se-tait-plus.test.ts`.
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 *  - SANS SOCIÉTÉ : une licence dont la société a disparu n'avait aucune demande, et son échec au
 *    passage portait une clé générique (`cause_inconnue`, une violation de contrainte), avec pour seule
 *    porte « rejouer », qui ne répare rien. L'échec est nommé (`refus.facturation.licence_sans_societe`),
 *    la tour liste la licence (famille `licence_sans_societe`) et sa porte désigne la société
 *    (`plateforme.licence_rattacher`, sous la règle de légitimité du rattachement).
 *  - SANS TITULAIRE : le titulaire de licence est obligatoire (la base refuse un titulaire nul : prouvé
 *    ici), mais un titulaire dont le profil a disparu ne peut être nommé sur aucune facture : l'échec
 *    du passage se répétait chaque jour sans autre porte que « rejouer ». La tour liste la licence
 *    (famille `licence_sans_titulaire`) ; sa porte (`plateforme.licence_designer_titulaire`) désigne un
 *    nouveau titulaire parmi les dirigeants de la société, par la même trace qu'une transmission.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-licence-sans-societe-ni-titulaire-nommable-ne-se-tait-plus.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";
import { ADMIN, pool } from "./decor-d-avance.ts";
import {
  aBlanc,
  compter,
  enTour,
  jourDe,
  laFamille,
  laTour,
  passer,
  porte,
  refus,
  regler,
  reglerLAbonnement,
  socle,
  unePme,
} from "./decor-des-silences.ts";
import { uneOrganisation } from "./decor-de-facture.ts";
import { demandeDue } from "./les-gestes-d-une-demande.ts";

/** Une PME dont la première période est due, périmètre ouvert. */
async function uneLicenceDue(db: pg.PoolClient, offre = "solo") {
  const s = await socle(db);
  await regler(db, s, "pme", true);
  await reglerLAbonnement(db, s);
  const ancre = await jourDe(db, -3);
  const pme = await unePme(db, ancre, offre);
  return { s, pme, ancre };
}

const cleDuPassage = async (db: pg.PoolClient, licence: string) =>
  (
    await db.query<{ cle: string }>(
      `select cle from facturation.blocages_ouverts_v
        where famille = 'passage_en_erreur' and objet = $1`,
      [licence],
    )
  ).rows.map((r) => r.cle);

describe("une licence que la facturation ne peut pas servir", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le titulaire nul est impossible par le schéma : aucune licence sans titulaire ne naît", async () => {
    await aBlanc(async (db) => {
      const r = await refus(
        db,
        `insert into facturation.licences (titulaire, offre_code, offre_depuis)
         values (null, 'solo', current_date)`,
      );
      assert.equal(r?.code, "23502", "violation de non-nullité : la base refuse");
    });
  });

  it("sans société : l'échec est nommé, la tour liste la licence, la porte désigne la société", async () => {
    await aBlanc(async (db) => {
      const { s, pme, ancre } = await uneLicenceDue(db);
      await db.query("delete from facturation.licence_organisations where licence_id = $1", [
        pme.licence,
      ]);
      const bilan = await passer(db, ancre);
      assert.equal(bilan.pme?.erreurs, 1, "le passage compte l'erreur");
      assert.deepEqual(await cleDuPassage(db, pme.licence), [
        "refus.facturation.licence_sans_societe",
      ]);

      const lignes = await laFamille(db, s.operateur, "licence_sans_societe");
      assert.equal(lignes.length, 1);
      assert.equal(lignes[0]!.objet_id, pme.licence);
      assert.equal(lignes[0]!.cle_du_refus, "refus.facturation.licence_sans_societe");
      assert.equal(lignes[0]!.porte, "plateforme.licence_rattacher");

      const SQL = "select plateforme.licence_rattacher($1, $2, $3) as r";
      const essayer = async (qui: string, societe: string, motif: string) =>
        (await enTour(db, qui, () => refus(db, SQL, [pme.licence, societe, motif])))?.message ??
        "(accepté)";
      assert.match(await essayer(pme.titulaire, pme.tenant, "m"), /refus\.reserve\.plateforme/);
      assert.match(await essayer(s.operateur, pme.tenant, " "), /refus\.saisie\.incomplete/);
      // Une société que le titulaire ne dirige pas : la règle de légitimité du rattachement s'applique.
      const etrangere = await uneOrganisation(db, "pme", "Société étrangère");
      assert.match(
        await essayer(s.operateur, etrangere, "m"),
        /refus\.licence\.rattachement_illegitime/,
      );

      await porte(db, s.operateur, SQL, [
        pme.licence,
        pme.tenant,
        "Société retrouvée après fusion",
      ]);
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1 and action = 'licence.societe_designee'",
          [pme.licence],
        ),
        1,
        "l'acte est audité, au nom de la personne",
      );
      await db.query("set constraints all immediate");
      assert.equal((await laFamille(db, s.operateur, "licence_sans_societe")).length, 0);
      assert.ok(await demandeDue(db, pme.licence), "la demande à payer est posée");
      assert.match(
        await essayer(s.operateur, pme.tenant, "encore"),
        /refus\.reprise\.rien_a_reprendre/,
      );
    });
  });

  it("sans titulaire nommable : la tour liste la licence, la porte désigne un autre dirigeant", async () => {
    await aBlanc(async (db) => {
      const { s, pme, ancre } = await uneLicenceDue(db, "team");
      const autre = randomUUID();
      await personnesDEssai(db, autre);
      await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
        autre,
        "Wafa Trabelsi",
      ]);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [pme.tenant, autre],
      );
      const SQL = "select plateforme.licence_designer_titulaire($1, $2, $3) as r";
      const essayer = async (qui: string, nouveau: string, motif: string) =>
        (await enTour(db, qui, () => refus(db, SQL, [pme.licence, nouveau, motif])))?.message ??
        "(accepté)";
      // Le titulaire se nomme : rien à désigner.
      assert.match(await essayer(s.operateur, autre, "m"), /refus\.reprise\.rien_a_reprendre/);

      await db.query("delete from identity.profiles where user_id = $1", [pme.titulaire]);
      const bilan = await passer(db, ancre);
      assert.equal(bilan.pme?.erreurs, 1);
      const lignes = await laFamille(db, s.operateur, "licence_sans_titulaire");
      assert.equal(lignes.length, 1);
      assert.equal(lignes[0]!.objet_id, pme.licence);
      assert.equal(lignes[0]!.societe, pme.tenant);
      assert.equal(lignes[0]!.cle_du_refus, "refus.facturation.destinataire_sans_nom");
      assert.equal(lignes[0]!.porte, "plateforme.licence_designer_titulaire");

      assert.match(await essayer(pme.titulaire, autre, "m"), /refus\.reserve\.plateforme/);
      assert.match(await essayer(s.operateur, autre, " "), /refus\.saisie\.incomplete/);
      const etranger = randomUUID();
      await personnesDEssai(db, etranger);
      await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
        etranger,
        "Karim Jlassi",
      ]);
      assert.match(
        await essayer(s.operateur, etranger, "m"),
        /refus\.licence\.a_un_proprietaire/,
        "le nouveau titulaire dirige une société de la licence",
      );

      await porte(db, s.operateur, SQL, [
        pme.licence,
        autre,
        "Le dirigeant d'origine a quitté Malica",
      ]);
      const l = await db.query<{ titulaire: string }>(
        "select titulaire from facturation.licences where id = $1",
        [pme.licence],
      );
      assert.equal(l.rows[0]!.titulaire, autre);
      assert.equal(
        await compter(
          db,
          "select count(*) as n from facturation.transmissions where licence_id = $1 and a = $2",
          [pme.licence, autre],
        ),
        1,
        "la même trace qu'une transmission",
      );
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where object_id = $1 and action = 'licence.titulaire_designe'",
          [pme.licence],
        ),
        1,
      );
      assert.equal((await laFamille(db, s.operateur, "licence_sans_titulaire")).length, 0);
      await db.query("set constraints all immediate");
      assert.ok(
        await demandeDue(db, pme.licence),
        "la demande à payer est posée au nouveau titulaire",
      );
      assert.equal(
        (await laTour(db, s.operateur)).filter((t) => t.famille === "passage_en_erreur").length,
        0,
        "le blocage du passage est levé",
      );
    });
  });
});
