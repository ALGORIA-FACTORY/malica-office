/**
 * Une licence sans société vivante ne doit rien, et cela se voit (décision du CEO du 6 décembre 2026,
 * migration 20261231650200).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 *  - TOUTES ARCHIVÉES : le robot facturait encore au prix de base une licence dont la dernière société
 *    était archivée (la société facturée retombait sur une archivée, le devis ne comptait pas les
 *    sociétés vivantes, le garde laissait passer le robot). Désormais l'archivage de la dernière société
 *    vivante SUSPEND la licence — nommée (`sans_societe_vivante`), journalisée, dite au titulaire — et
 *    retire sa demande ouverte ; le rétablissement la reprend. Une autre licence du même titulaire n'est
 *    pas touchée.
 *  - DONNÉES D'AVANT : une licence déjà vide quand la règle arrive (archivée sans le déclencheur) est
 *    traitée par le robot lui-même, au même endroit.
 *  - SANS AUCUNE SOCIÉTÉ : le refus `licence_sans_societe` était levé AVANT le retrait, et la demande
 *    déjà ouverte restait « à payer » pour toujours. Elle se retire, le blocage nommé reste, la tour
 *    liste la licence même si le robot n'est pas passé.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-licence-sans-societe-vivante-ne-doit-rien.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, licencier, pool } from "./decor-d-avance.ts";
import {
  aBlanc,
  compter,
  enTour,
  jourDe,
  laFamille,
  passer,
  refus,
  regler,
  reglerLAbonnement,
  socle,
  unePme,
} from "./decor-des-silences.ts";
import { uneOrganisation } from "./decor-de-facture.ts";
import { demandeDue } from "./les-gestes-d-une-demande.ts";

/** Un titulaire, une licence Premium et une licence Basic, chacune avec sa société, toutes deux dues. */
async function deuxLicences(db: pg.PoolClient) {
  const s = await socle(db);
  await regler(db, s, "pme", true);
  await reglerLAbonnement(db, s);
  const ancre = await jourDe(db, -3);
  const premium = await unePme(db, ancre, "premium");
  const basic = await uneOrganisation(db, "pme", "Société Basic");
  const licenceBasic = await licencier(db, basic, premium.titulaire, ancre, "basic");
  await db.query("set constraints all immediate");
  const bilan = await passer(db, ancre);
  assert.equal(bilan.pme?.erreurs, 0, "le premier passage ne bute sur rien");
  const dPremium = await demandeDue(db, premium.licence);
  const dBasic = await demandeDue(db, licenceBasic);
  assert.ok(dPremium && dBasic, "chaque licence a sa demande ouverte");
  return { s, ancre, premium, basic, licenceBasic, dPremium, dBasic };
}

const etat = async (db: pg.PoolClient, paiement: string) =>
  (
    await db.query<{ etat: string }>(
      "select etat from facturation.paiements_en_ligne_v where paiement_id = $1",
      [paiement],
    )
  ).rows[0]!.etat;

const licence = async (db: pg.PoolClient, id: string) =>
  (
    await db.query<{ statut: string; motif_suspension: string | null }>(
      "select statut, motif_suspension from facturation.licences where id = $1",
      [id],
    )
  ).rows[0]!;

const demandesDe = (db: pg.PoolClient, id: string) =>
  compter(db, "select count(*) as n from facturation.montees_demandees where licence_id = $1", [
    id,
  ]);

const avis = (db: pg.PoolClient, qui: string, code: string) =>
  compter(
    db,
    "select count(*) as n from notif.envois where destinataire = $1 and code = $2 and canal = 'app'",
    [qui, code],
  );

const evenements = (db: pg.PoolClient, id: string, action: string) =>
  compter(db, "select count(*) as n from audit.event_log where object_id = $1 and action = $2", [
    id,
    action,
  ]);

const archiver = (db: pg.PoolClient, operateur: string, tenant: string) =>
  enTour(db, operateur, () =>
    db.query("select public.plateforme_organisation_archiver($1, 'société fermée')", [tenant]),
  );

const retablir = (db: pg.PoolClient, operateur: string, tenant: string) =>
  enTour(db, operateur, () =>
    db.query("select public.plateforme_organisation_reactiver($1, 'archivée par erreur')", [
      tenant,
    ]),
  );

describe("une licence sans société vivante ne doit rien", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("toutes archivées : la licence se suspend, sa demande se retire, le robot ne la facture plus ; le rétablissement la reprend ; l'autre licence ne bouge pas", async () => {
    await aBlanc(async (db) => {
      const d = await deuxLicences(db);

      await archiver(db, d.s.operateur, d.basic);
      assert.deepEqual(await licence(db, d.licenceBasic), {
        statut: "suspendue",
        motif_suspension: "sans_societe_vivante",
      });
      assert.equal(
        await etat(db, d.dBasic.paiement_id),
        "remplace",
        "la demande ouverte se retire",
      );
      assert.equal(
        await compter(
          db,
          `select count(*) as n from facturation.demandes_retirees r
             join facturation.paiements_en_ligne p on p.montee_demandee_id = r.demande_id
            where p.id = $1 and r.motif = 'aucune_societe_vivante'`,
          [d.dBasic.paiement_id],
        ),
        1,
        "retirée sous son motif nommé",
      );
      assert.equal(await evenements(db, d.licenceBasic, "licence.suspendue_sans_societe"), 1);
      assert.equal(
        await compter(
          db,
          `select count(*) as n from plateforme.interventions
            where licence_id = $1 and acte = 'suspension' and valeur_text = 'sans_societe_vivante'`,
          [d.licenceBasic],
        ),
        1,
        "le journal de la tour porte la suspension",
      );
      assert.equal(await avis(db, d.premium.titulaire, "licence.suspendue_sans_societe"), 1);

      // La carte « Licences » de la tour : le titulaire et le motif, nommés.
      const carte = await enTour(
        db,
        d.s.operateur,
        async () =>
          (
            await db.query<{
              motif_suspension: string;
              titulaire_nom: string;
              organisations: number;
            }>(
              `select x.motif_suspension, plateforme.nom_du_titulaire(l.licence_id) as titulaire_nom,
                      l.organisations
                 from plateforme.licences_v l join facturation.licences x on x.id = l.licence_id
                where l.licence_id = $1`,
              [d.licenceBasic],
            )
          ).rows[0]!,
      );
      assert.equal(carte.motif_suspension, "sans_societe_vivante");
      assert.equal(carte.organisations, 0);
      assert.ok(carte.titulaire_nom, "la licence se rattache à son titulaire");

      // Le robot du lendemain : rien de neuf pour la Basic, la Premium garde sa demande.
      const avant = await demandesDe(db, d.licenceBasic);
      const bilan = await passer(db, await jourDe(db, -2));
      assert.equal(bilan.pme?.erreurs, 0);
      assert.equal(await demandesDe(db, d.licenceBasic), avant, "aucune demande neuve");
      assert.equal(await demandeDue(db, d.licenceBasic), undefined);
      assert.deepEqual(await demandeDue(db, d.premium.licence), d.dPremium, "la Premium intacte");
      assert.equal(await etat(db, d.dPremium.paiement_id), "a_payer");
      assert.deepEqual(await licence(db, d.premium.licence), {
        statut: "active",
        motif_suspension: null,
      });

      // Le garde : même sans personne derrière l'appel, rien ne naît pour une licence sans société vivante.
      const r = await refus(
        db,
        `insert into facturation.montees_demandees
           (licence_id, par_societe, offre_code, le, demande_par, due_depuis, devis)
         select licence_id, par_societe, offre_code, le, demande_par, due_depuis, devis
           from facturation.montees_demandees where licence_id = $1 limit 1`,
        [d.licenceBasic],
      );
      assert.match(r?.message ?? "(accepté)", /refus\.societe\.archivee/);

      await retablir(db, d.s.operateur, d.basic);
      assert.deepEqual(await licence(db, d.licenceBasic), {
        statut: "active",
        motif_suspension: null,
      });
      assert.equal(await evenements(db, d.licenceBasic, "licence.reprise_societe_retablie"), 1);
      assert.equal(await avis(db, d.premium.titulaire, "licence.reprise_societe_retablie"), 1);
      assert.equal(
        await etat(db, d.dPremium.paiement_id),
        "a_payer",
        "la Premium toujours intacte",
      );
    });
  });

  it("une licence déjà vide quand la règle arrive : le robot retire sa demande et la suspend, en le disant", async () => {
    await aBlanc(async (db) => {
      const d = await deuxLicences(db);
      // L'état laissé avant la règle : la société archivée sans que la licence le sache.
      await db.query(
        "alter table identity.organizations disable trigger organizations_archivees_suivent_leur_licence",
      );
      await archiver(db, d.s.operateur, d.basic);
      await db.query(
        "alter table identity.organizations enable trigger organizations_archivees_suivent_leur_licence",
      );
      assert.equal((await licence(db, d.licenceBasic)).statut, "active");
      assert.equal(await etat(db, d.dBasic.paiement_id), "a_payer");

      const avant = await demandesDe(db, d.licenceBasic);
      const bilan = await passer(db, await jourDe(db, -2));
      assert.equal(bilan.pme?.erreurs, 0);
      assert.equal(await demandesDe(db, d.licenceBasic), avant, "aucune demande neuve");
      assert.equal(await etat(db, d.dBasic.paiement_id), "remplace");
      assert.deepEqual(await licence(db, d.licenceBasic), {
        statut: "suspendue",
        motif_suspension: "sans_societe_vivante",
      });
      assert.equal(await evenements(db, d.licenceBasic, "licence.suspendue_sans_societe"), 1);
      assert.equal(await avis(db, d.premium.titulaire, "licence.suspendue_sans_societe"), 1);
      assert.equal(await etat(db, d.dPremium.paiement_id), "a_payer", "la Premium intacte");
    });
  });

  it("sans aucune société : la demande ouverte se retire au passage, le blocage nommé reste, la tour la liste même sans passage", async () => {
    await aBlanc(async (db) => {
      const d = await deuxLicences(db);
      await db.query("delete from facturation.licence_organisations where licence_id = $1", [
        d.licenceBasic,
      ]);
      // Avant tout passage : l'état suffit à la dire.
      const avantPassage = await laFamille(db, d.s.operateur, "licence_sans_societe");
      assert.deepEqual(
        avantPassage.map((l) => [l.objet_id, l.porte]),
        [[d.licenceBasic, "plateforme.licence_rattacher"]],
      );

      const bilan = await passer(db, await jourDe(db, -2));
      assert.equal(bilan.pme?.erreurs, 1, "le passage compte l'erreur");
      assert.equal(await etat(db, d.dBasic.paiement_id), "remplace", "la demande ne reste pas due");
      assert.equal(
        await compter(
          db,
          `select count(*) as n from facturation.blocages_ouverts_v
            where famille = 'passage_en_erreur' and objet = $1
              and cle = 'refus.facturation.licence_sans_societe'`,
          [d.licenceBasic],
        ),
        1,
        "le blocage nommé reste ouvert",
      );
      const lignes = await laFamille(db, d.s.operateur, "licence_sans_societe");
      assert.equal(lignes.length, 1, "une ligne, pas deux");
      assert.equal(await etat(db, d.dPremium.paiement_id), "a_payer", "la Premium intacte");

      // La porte « rejouer » garde son refus : rien n'est levé en silence.
      const r = await enTour(db, d.s.operateur, () =>
        refus(db, "select plateforme.facturation_rejouer('pme', $1, 'essai')", [d.licenceBasic]),
      );
      assert.match(r?.message ?? "(accepté)", /refus\.facturation\.licence_sans_societe/);
    });
  });
});
