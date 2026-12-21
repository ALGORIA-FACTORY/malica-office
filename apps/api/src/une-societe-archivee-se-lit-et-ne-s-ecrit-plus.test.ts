/**
 * Une société archivée se lit et ne s'écrit plus (recette famille F, 3 décembre 2026).
 *
 *   - F-03 : archivée par la Tour, elle restait modifiable par ses membres
 *     (`identite.poserAdresse` → 200). La base refuse désormais toute écriture d'un membre,
 *     à UN endroit : le déclencheur `une_societe_archivee_ne_s_ecrit_plus`, posé sur chaque
 *     table d'une organisation (`app.tables_qu_une_archive_fige`).
 *   - F-04 : son matricule, « libéré », laissait recréer la même société en silence (doublon,
 *     historique coupé). La création est refusée et dit qu'une société archivée le porte.
 *   - F-02 : son dirigeant ne la voyait plus du tout (« Créez-en une »). Il la voit, marquée
 *     archivée, et lit ses données conservées.
 *   - F-05 : la comptabilité qui y a inscrit ses écritures lisait un dossier vide (sans
 *     juridiction : « pack non trouvé »). Elle garde la lecture de son archive.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-societe-archivee-se-lit-et-ne-s-ecrit-plus.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { documentsAImprimer } from "./bibliotheque.ts";
import {
  BASE_CONFIGUREE,
  monterUneSociete,
  saisirLaClotureDEssai,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { compteDEssai } from "./compte-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { identite } from "./depots/identite.ts";
import { supervision } from "./depots/supervision.ts";
import { executerRpc } from "./rpc.ts";
import type { Utilisateur } from "./auth.ts";

describe("une société archivée se lit et ne s'écrit plus", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let operateur: Utilisateur;
  let traitee = "";
  let ecriture = "";
  let matricule = "";
  let bien = "";
  let dotation = "";

  const tour = (methode: string, ...args: unknown[]) =>
    sousIdentiteDuServeur(operateur.id, (db) => executerRpc(db, { depot: "tour", methode, args }));

  before(async () => {
    const marque = `archivee-${Date.now()}`;
    s = await monterUneSociete(marque);
    await saisirLaClotureDEssai(s.admin, s.pme, s.gens.amel.id, "12-31");
    operateur = (await compteDEssai(`${marque}-tour@essai.local`, "MotDePasseTresLong2026!"))!;
    assert.ok(operateur);
    await s.admin.query(`insert into app.platform_operators (user_id, note) values ($1, $2)`, [
      operateur.id,
      `épreuve ${marque}`,
    ]);
    traitee = await s.deposer("sami", "entite");
    await s.lire("sami", traitee);
    await s.fait("sami", "collab.envoyer", traitee);
    await s.fait("amel", "collab.envoyer", traitee);
    ecriture = await s.priseEnCharge(traitee);
    // Une immobilisation de la société, et sa dotation constatée par la comptabilité.
    const annee = new Date().getUTCFullYear();
    const categorie = (
      await s.admin.query<{ id: string }>(
        `select id from ref.immo_categories
          where pack_version_id = $1 and valid_to is null order by code limit 1`,
        [s.pack],
      )
    ).rows[0]!;
    bien = await sousIdentiteDuServeur(s.gens.amel.id, async (db) => {
      const r = await db.query<{ id: string }>(
        `select public.immo_bien_creer($1, null, 'partage', null, $2, 'Vitrine', $3::date,
                                       1000, 0, 'lineaire', 4::smallint, 1, 'TND', $4) as id`,
        [s.pme, categorie.id, `${annee}-01-01`, s.pack],
      );
      return r.rows[0]!.id;
    });
    dotation = (
      (await s.fait("expert", "immo.constaterDotation", {
        assetId: bien,
        exercice: annee,
        months: 12,
        dotation: "250.000",
        cumul: "250.000",
        vnc: "750.000",
        packVersionId: s.pack,
      })) as { ecritureId: string }
    ).ecritureId;
    matricule = (
      await s.admin.query<{ legal_id: string }>(
        `select legal_id from identity.organizations where id = $1`,
        [s.pme],
      )
    ).rows[0]!.legal_id;
    await tour("archiverOrganisation", s.pme, "Cessation d'activité");
  });

  after(async () => {
    try {
      await s.admin.query(`delete from app.platform_operators where user_id = $1`, [operateur.id]);
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("F-03 : ses membres ne la modifient plus, la base le dit par son nom", async () => {
    await assert.rejects(
      s.fait("amel", "identite.poserAdresse", s.pme, "1 rue modifiée après archivage"),
      /refus\.societe\.archivee/,
    );
    await assert.rejects(s.deposer("amel", "entite"), /refus\.societe\.archivee/);
    const { rows } = await s.admin.query<{ adresse: string | null }>(
      `select adresse from identity.organizations where id = $1`,
      [s.pme],
    );
    assert.notEqual(rows[0]!.adresse, "1 rue modifiée après archivage");
  });

  it("F-03 : chaque table d'une organisation porte le même garde", async () => {
    const { rows } = await s.admin.query<{ table: string }>(
      `select t::text as table from app.tables_qu_une_archive_fige() t
        where not exists (select 1 from pg_trigger g
                           where g.tgrelid = t and g.tgname = 'une_societe_archivee_ne_s_ecrit_plus')`,
    );
    assert.deepEqual(rows, []);
    const { rows: nb } = await s.admin.query<{ n: number }>(
      `select count(*)::int as n from app.tables_qu_une_archive_fige()`,
    );
    assert.ok(nb[0]!.n > 50, "les tables des sociétés sont couvertes");
  });

  it("F-04 : son matricule ne recrée pas la société, ni chez le dirigeant ni au cabinet", async () => {
    await assert.rejects(
      sousIdentiteDuServeur(s.gens.amel.id, (db) =>
        identite.createOrganization(db, {
          kind: "pme",
          name: "La même société",
          legalId: matricule,
          jurisdiction: "TN",
          telephone: { pays: "TN", saisie: "71 000 000" },
          currency: "TND",
        }),
      ),
      /refus\.societe\.matricule_archive/,
    );
    await assert.rejects(
      sousIdentiteDuServeur(s.gens.expert.id, (db) =>
        identite.ouvrirDossier(db, {
          cabinetTenantId: s.cabinet,
          name: "La même société",
          legalId: matricule,
          adresse: null,
        }),
      ),
      /refus\.societe\.matricule_archive/,
    );
    const vu = await sousIdentiteDuServeur(s.gens.expert.id, (db) =>
      identite.examinerMatricule(db, s.cabinet, matricule),
    );
    assert.ok(vu.complet);
    assert.equal(vu.societe, "archivee");
    const { rows } = await s.admin.query<{ n: number }>(
      `select count(*)::int as n from identity.organizations where upper(legal_id) = upper($1)`,
      [matricule],
    );
    assert.equal(rows[0]!.n, 1, "aucun doublon");
  });

  it("F-02 : son dirigeant la voit archivée et lit ce qu'elle conserve", async () => {
    const orgs = (await s.fait("amel", "identite.listMyOrganizations")) as Array<{
      id: string;
      archiveeLe: string | null;
    }>;
    const la = orgs.find((o) => o.id === s.pme);
    assert.ok(la, "la société archivée reste dans ses sociétés");
    assert.ok(la.archiveeLe && !Number.isNaN(new Date(la.archiveeLe).getTime()));
    const pieces = (await s.fait("amel", "capture.listAvecLecture", s.pme)) as Array<{
      id: string;
    }>;
    assert.ok(pieces.some((p) => p.id === traitee));
    const d = (await s.fait("amel", "capture.dossier", traitee)) as { piece: { id: string } };
    assert.equal(d.piece.id, traitee);
    const [societe] = await sousIdentiteDuServeur(s.gens.amel.id, (db) =>
      documentsAImprimer(db, null, [traitee]),
    );
    assert.deepEqual(
      societe?.documents.map((x) => x.id),
      [traitee],
    );
  });

  it("F-05 : la comptabilité lit son archive, juridiction et écriture comprises", async () => {
    const clients = await sousIdentiteDuServeur(s.gens.expert.id, (db) =>
      supervision.listClients(db, s.cabinet),
    );
    const client = clients.find((c) => c.tenantId === s.pme);
    assert.equal(client?.archive, true);
    assert.equal(client?.legalId, matricule);
    assert.equal(client?.jurisdiction, "TN");
    const ecritures = (await s.fait("expert", "office.ecrituresForPiece", traitee)) as Array<{
      id: string;
    }>;
    assert.deepEqual(
      ecritures.map((e) => e.id),
      [ecriture],
    );
  });

  it("F-05 : la comptabilité relit le registre des immobilisations qu'elle a tenu", async () => {
    const biens = (await s.fait("expert", "immo.listAssets", s.pme)) as Array<{ id: string }>;
    assert.deepEqual(
      biens.map((b) => b.id),
      [bien],
    );
    const dotations = (await s.fait("expert", "immo.dotations", s.pme)) as Array<{
      ecritureId: string | null;
    }>;
    assert.deepEqual(
      dotations.map((d) => d.ecritureId),
      [dotation],
    );
    // Lecture seule : rien ne s'y ajoute.
    await assert.rejects(
      sousIdentiteDuServeur(s.gens.expert.id, (db) =>
        db.query(`update immo.assets set label = 'Modifiée' where id = $1`, [bien]),
      ).then((r) => {
        throw new Error(r.rowCount ? "modifiée en archive" : "aucune ligne");
      }),
      /refus\.societe\.archivee|permission denied|aucune ligne/,
    );
  });

  it("réactivée par la Tour, elle se modifie de nouveau", async () => {
    await tour("reactiverOrganisation", s.pme, "Reprise d'activité");
    const r = (await s.fait("amel", "identite.poserAdresse", s.pme, "2 rue rouverte")) as {
      adresse: string;
    };
    assert.equal(r.adresse, "2 rue rouverte");
    const orgs = (await s.fait("amel", "identite.listMyOrganizations")) as Array<{
      id: string;
      archiveeLe: string | null;
    }>;
    assert.equal(orgs.find((o) => o.id === s.pme)?.archiveeLe, null);
  });
});
