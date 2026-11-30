/**
 * Un courriel qui porte une pièce due au client (facture, reçu, dossier fermé) ne se perd plus en
 * silence quand la personne a fermé le courriel ou choisi la cadence « jamais » (lot S1a, audit des
 * silences S15 ; règle R8).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * `notif.poster` abandonnait ces courriels (`canal_absent`, `cadence`) : une ligne existait, mais rien ne la
 * comptait, la listait, ni ne protégeait la facture. Maintenant :
 *   - l'abandon se compte par code et motif (`notif.abandons_par_motif_v`) ;
 *   - la tour liste un courriel transactionnel abandonné (famille `courriel_transactionnel_abandonne`) et sa
 *     porte `plateforme.courriel_transmettre` l'envoie une fois, signé, motivé, audité ;
 *   - `plateforme.transactionnel_regler` pose la DÉCISION DU CEO, INCERTAINE (juridique) : passer outre la
 *     préférence « jamais » pour ces seuls codes, ou la respecter. Par catégorie : `avis_de_service` est posée à FAUX
 *     (la préférence se respecte) ; `facture_paiement` passe outre (décision du CEO du 30/11/2026).
 * Un code non transactionnel (une pièce, une invitation) respecte toujours la préférence.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-courriel-de-facture-ne-se-perd-pas-en-silence.test.ts
 */
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";
import { ADMIN, pool } from "./decor-d-avance.ts";
import { aBlanc, compter, laFamille, porte, refuser, socle } from "./decor-des-silences.ts";

const FAMILLE = "courriel_transactionnel_abandonne";
// Un avis de service : sa catégorie respecte les préférences (la facture et le paiement, depuis la décision du
// CEO du 30/11/2026, passent outre : `les-courriels-de-facture-et-de-paiement-passent-outre-les-preferences`).
const FACTURE = "impaye.rappel";
const SANS_FACTURE = "piece.validee";

/** Une personne qui a fermé le courriel et choisi la cadence « jamais ». */
async function uneProtegee(db: pg.PoolClient): Promise<string> {
  const id = randomUUID();
  await personnesDEssai(db, id);
  await db.query(
    `insert into notif.preferences (user_id, email_actif, cadence) values ($1, false, 'jamais')`,
    [id],
  );
  return id;
}

const poster = async (db: pg.PoolClient, qui: string, code: string, sujet: string) =>
  (
    await db.query<{ r: { poste: boolean; motif: string | null } }>(
      "select notif.poster($1, $2, $3, '{}'::jsonb, null, 'email') as r",
      [qui, code, sujet],
    )
  ).rows[0]!.r;

describe("un courriel transactionnel abandonné par une préférence", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("par défaut la préférence se respecte, mais l'abandon se compte et se liste, avec sa porte", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const elle = await uneProtegee(db);
      const f = await poster(db, elle, FACTURE, "F1");
      assert.equal(f.poste, false);
      const p = await poster(db, elle, SANS_FACTURE, "P1");
      assert.equal(p.poste, false);

      const lignes = await laFamille(db, s.operateur, FAMILLE);
      assert.equal(lignes.length, 1, "seul le courriel transactionnel est à traiter");
      assert.equal(lignes[0]!.porte, "plateforme.courriel_transmettre");
      assert.match(lignes[0]!.cle_du_refus ?? "", /^refus\.notification\.(canal_absent|cadence)$/);

      assert.equal(
        await compter(
          db,
          `select coalesce(sum(n), 0) as n from notif.abandons_par_motif_v
            where code = $1 and transactionnel`,
          [FACTURE],
        ),
        1,
        "l'abandon est compté par code et par motif",
      );
    });
  });

  it("la tour le transmet une fois, signé et motivé : la ligne s'en va, l'acte est audité", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const elle = await uneProtegee(db);
      await poster(db, elle, FACTURE, "F2");
      const [ligne] = await laFamille(db, s.operateur, FAMILLE);
      const SQL = "select plateforme.courriel_transmettre($1, $2) as r";

      await refuser(db, elle, SQL, [ligne!.objet_id, "essai"], /refus\.reserve\.plateforme/);
      await refuser(db, s.operateur, SQL, [ligne!.objet_id, "  "], /refus\.saisie\.incomplete/);
      // Un courriel non transactionnel ne se transmet pas malgré la préférence.
      const p = await db.query<{ r: { envoi_id: string } }>(
        "select notif.poster($1, $2, 'P2', '{}'::jsonb, null, 'email') as r",
        [elle, SANS_FACTURE],
      );
      await refuser(
        db,
        s.operateur,
        SQL,
        [p.rows[0]!.r.envoi_id, "essai"],
        /refus\.reprise\.rien_a_reprendre/,
      );

      await porte(db, s.operateur, SQL, [
        ligne!.objet_id,
        "La facture est due : le client doit la recevoir",
      ]);
      assert.equal((await laFamille(db, s.operateur, FAMILLE)).length, 0);
      assert.equal(
        await compter(
          db,
          `select count(*) as n from notif.envois
            where destinataire = $1 and code = $2 and canal = 'email' and decision = 'a_remettre'`,
          [elle, FACTURE],
        ),
        1,
        "le courriel part, une fois",
      );
      assert.equal(
        await compter(
          db,
          `select count(*) as n from audit.event_log
            where object_id = $1 and action = 'notification.transmise_malgre_preference'`,
          [ligne!.objet_id],
        ),
        1,
      );
    });
  });

  it("la décision du CEO : passer outre la préférence, pour ces seuls codes, par une porte signée", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const elle = await uneProtegee(db);
      const SQL = "select plateforme.transactionnel_regler('avis_de_service', $1, $2) as r";

      await refuser(db, elle, SQL, [true, "essai"], /refus\.reserve\.plateforme/);
      await refuser(db, s.operateur, SQL, [true, " "], /refus\.saisie\.incomplete/);
      assert.equal((await poster(db, elle, FACTURE, "F3")).poste, false, "l'état initial respecte");

      await porte(db, s.operateur, SQL, [true, "Décision du CEO : une facture se reçoit toujours"]);
      assert.equal(
        (await poster(db, elle, FACTURE, "F4")).poste,
        true,
        "la facture passe outre le canal fermé et la cadence « jamais »",
      );
      assert.equal(
        (await poster(db, elle, SANS_FACTURE, "P4")).poste,
        false,
        "une pièce non transactionnelle respecte toujours la préférence",
      );

      await porte(db, s.operateur, SQL, [false, "Retour : la préférence l'emporte"]);
      assert.equal((await poster(db, elle, FACTURE, "F5")).poste, false);
      assert.equal(
        await compter(
          db,
          "select count(*) as n from audit.event_log where action = 'notification.transactionnel_regle'",
        ),
        2,
      );
    });
  });
});
