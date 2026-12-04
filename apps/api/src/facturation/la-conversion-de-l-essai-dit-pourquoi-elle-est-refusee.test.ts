/**
 * B-15 (recette du 3 décembre 2026) — en essai, « Passer à l'abonnement » dit la vraie cause d'un
 * refus.
 *
 * Constaté : périmètre « PME » coupé dans la Tour, émetteur en vigueur ; en essai, la demande
 * répondait « Le paiement en ligne n'est pas encore ouvert » (`refus.forfait.paiement_indisponible`),
 * alors que hors essai le même cas répond `refus.forfait.perimetre_coupe`. Les deux causes se disent
 * désormais comme hors essai : sans émetteur, le paiement est indisponible ; périmètre coupé, il est
 * coupé. Aucune règle ne change : la demande est refusée dans les deux cas.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/la-conversion-de-l-essai-dit-pourquoi-elle-est-refusee.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import { personnesDEssai } from "../personne-d-essai.ts";

import {
  ADMIN,
  aBlanc,
  demander,
  enPersonne,
  jourDe,
  pool,
  regler,
  socle,
} from "./decor-d-avance.ts";
import { uneOrganisation } from "./decor-de-facture.ts";

describe("B-15 : la conversion de l'essai dit pourquoi elle est refusée", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("périmètre « PME » coupé : refus « périmètre coupé », pas « paiement indisponible »", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      await regler(db, s, "pme", false);
      await enPersonne(db, s.operateur);
      await db.query(
        "select plateforme.abonnement_regler(1::smallint, true, 2::smallint, 14::smallint, 14::smallint, 14::smallint, 30::smallint, 'Essai gratuit')",
      );
      await db.query("reset role");

      const titulaire = randomUUID();
      await personnesDEssai(db, titulaire);
      await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
        titulaire,
        "Amira Trabelsi",
      ]);
      const tenant = await uneOrganisation(db, "pme", "Périmètre coupé");
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [tenant, titulaire],
      );
      const { rows: nee } = await db.query<{ l: string }>(
        "select facturation.licence_naitre($1, $2, null, $3::date) as l",
        [tenant, titulaire, await jourDe(db)],
      );
      await db.query("savepoint refus");
      await assert.rejects(
        demander(db, { titulaire, tenant, licence: nee[0]!.l }, "solo"),
        /refus\.forfait\.perimetre_coupe/,
      );
      await db.query("rollback to savepoint refus");
    });
  });
});
