/**
 * ONB-01 (recette v29) — l'inscription d'une PME ouvre un essai qui tient ce qu'il promet.
 *
 * Attendu : « essai ouvert (durée réglée en Tour), AUCUNE facture, société active, licence née,
 * titulaire = la personne », et rien d'autre ne part vers elle à l'ouverture : ni facture, ni courriel
 * de facture ou d'essai en file (le seul courriel de l'inscription est le lien de confirmation de
 * l'adresse, qui ne passe pas par `notif.envois`).
 *
 * Les épreuves voisines gardent la durée réglée (`l-essai-gratuit-ouvre-sans-payer.test.ts`) et le
 * libellé (« à régler », jamais « à renouveler »). Ici, ce qu'elles n'assertaient pas :
 *   - le TITULAIRE de la licence née est la personne qui s'inscrit, et la société lui est rattachée ;
 *   - l'ouverture n'écrit aucune facture, aucun paiement dû, aucun courriel en file ;
 *   - le robot des jours suivants, tant que l'essai court, n'en écrit pas non plus.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test --test-concurrency=1 src/facturation/l-ouverture-de-l-essai-tient-ce-qu-elle-promet.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import { personnesDEssai } from "../personne-d-essai.ts";

import {
  ADMIN,
  aBlanc,
  enPersonne,
  facturesDuTitulaire,
  jourDe,
  passer,
  pool,
  regler,
  socle,
} from "./decor-d-avance.ts";
import { uneOrganisation } from "./decor-de-facture.ts";

const JOURS_D_ESSAI = 14;

describe("ONB-01 : l'ouverture de l'essai tient ce qu'elle promet", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("licence née au nom de la personne, société active, essai de la durée réglée, rien à payer, aucun courriel en file", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", true);
      await enPersonne(db, s.operateur);
      await db.query(
        "select plateforme.abonnement_regler(1::smallint, true, 2::smallint, $1::smallint, 14::smallint, 14::smallint, 30::smallint, 'Essai gratuit')",
        [JOURS_D_ESSAI],
      );
      await db.query("reset role");

      const personne = randomUUID();
      await personnesDEssai(db, personne);
      await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
        personne,
        "Amira Trabelsi",
      ]);
      const tenant = await uneOrganisation(db, "pme", "Nouvelle entrée");
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [tenant, personne],
      );
      const jour = await jourDe(db, -3);
      const { rows: nee } = await db.query<{ l: string }>(
        "select facturation.licence_naitre($1, $2, null, $3::date) as l",
        [tenant, personne, jour],
      );
      const licence = nee[0]!.l;

      // Licence née : son titulaire est la personne, la société lui est rattachée, une seule fois.
      const { rows: l } = await db.query<{ titulaire: string }>(
        "select titulaire from facturation.licences where id = $1",
        [licence],
      );
      assert.equal(l[0]?.titulaire, personne, "le titulaire est la personne qui s'inscrit");
      const { rows: rattachees } = await db.query<{ tenant_id: string }>(
        "select tenant_id from facturation.licence_organisations where licence_id = $1",
        [licence],
      );
      assert.deepEqual(
        rattachees.map((r) => r.tenant_id),
        [tenant],
        "la société est rattachée à cette licence, et à elle seule",
      );

      // Société active, essai ouvert de la durée réglée en Tour.
      const { rows: a } = await db.query<{ a: boolean }>("select app.licence_active($1) as a", [
        tenant,
      ]);
      assert.equal(a[0]!.a, true, "la société est active dès l'inscription");
      const { rows: e } = await db.query<{ jours: number; converti_le: string | null }>(
        "select jours, converti_le::text from facturation.essais where licence_id = $1",
        [licence],
      );
      assert.equal(e[0]?.jours, JOURS_D_ESSAI, "la durée est celle que la Tour a réglée");
      assert.equal(e[0]?.converti_le, null, "l'essai n'est pas converti : rien n'a été payé");

      // Aucune facture, aucun courriel en file à l'ouverture, ni les jours suivants tant que l'essai court.
      const rien = async (quand: string) => {
        assert.deepEqual(await facturesDuTitulaire(db, licence), [], `aucune facture ${quand}`);
        const { rows: envois } = await db.query<{ code: string }>(
          "select code from notif.envois where tenant_id = $1 or destinataire = $2",
          [tenant, personne],
        );
        assert.deepEqual(envois, [], `aucun courriel en file ${quand}`);
      };
      await rien("à l'ouverture");
      for (let d = -3; d <= 0; d++) await passer(db, await jourDe(db, d));
      await rien("pendant l'essai");
    });
  });
});
