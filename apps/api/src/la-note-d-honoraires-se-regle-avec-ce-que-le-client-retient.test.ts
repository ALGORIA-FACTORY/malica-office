/**
 * Une note d'honoraires se règle avec ce que le client retient, et se rend quand elle s'annule.
 *
 * Le client qui retient l'impôt verse moins que le total : l'argent et la retenue s'inscrivent à
 * part, la note est soldée par les deux, le certificat peut venir plus tard. Une note réglée puis
 * annulée doit son argent au client. Et la note porte l'identité que les deux parties avaient le
 * jour de l'émission. Tout passe par `/rpc` (`executerRpc`), sous `authenticated`, dans une
 * transaction ANNULÉE.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-note-d-honoraires-se-regle-avec-ce-que-le-client-retient.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type {
  FactureHonorairesDossier,
  ReglementHonoraires,
  SyntheseHonoraires,
} from "@malica/socle/ports/repositories";
import pg from "pg";

import {
  brouillonDEssai,
  enPersonne,
  monterLeMondeDesNotes,
  refusDuGeste,
  reglerLesNotes,
  rpc,
  type MondeDesNotes,
} from "./notes-d-honoraires-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

const REEL = "RAS_HONORAIRES_REEL";
const TVA_PUBLIQUE = "rs_tva_publique";

async function chezLExpert(
  corps: (db: pg.PoolClient, m: MondeDesNotes) => Promise<void>,
): Promise<void> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    const m = await monterLeMondeDesNotes(db);
    await reglerLesNotes(db, m, true);
    await enPersonne(db, m.expert);
    await corps(db, m);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

const h = <T>(db: pg.PoolClient, methode: string, ...args: unknown[]) =>
  rpc<T>(db, "honoraires", methode, args);
const lire = (db: pg.PoolClient, id: string) => h<FactureHonorairesDossier>(db, "facture", id);

const qualifier = (db: pg.PoolClient, m: MondeDesNotes, statut: string) =>
  h(db, "qualifierLeClient", {
    cabinetTenantId: m.cabinet,
    clientTenantId: m.client,
    statut,
  });

async function emettre(db: pg.PoolClient, m: MondeDesNotes, prixUnitaire: string) {
  const { id } = await h<{ id: string }>(db, "creerBrouillon", {
    ...brouillonDEssai(m),
    lignes: [{ libelle: "Honoraires", quantite: "1", prixUnitaire }],
  });
  await h(db, "emettre", id);
  return lire(db, id);
}

const calculer = (
  db: pg.PoolClient,
  note: FactureHonorairesDossier,
  codes: string[],
  regle: string | null = null,
) =>
  h<ReglementHonoraires>(db, "calculerReglement", {
    factureId: note.id,
    encaisseLe: note.emiseLe,
    regle,
    retenues: codes.map((code) => ({ code, assiette: null })),
    locale: "fr",
  });

const encaisser = (
  db: pg.PoolClient,
  note: FactureHonorairesDossier,
  montant: string,
  retenues: Array<{ code: string; assiette: string }> = [],
) =>
  h<{ id: string; soldee: boolean }>(db, "encaisser", {
    factureId: note.id,
    montant,
    encaisseLe: note.emiseLe,
    moyen: "virement",
    reference: null,
    retenues,
  });

/** Écrire une fiche hors des portes, puis reprendre la main de l'expert. */
async function ecrire(db: pg.PoolClient, m: MondeDesNotes, sql: string, valeurs: unknown[]) {
  await db.query("reset role");
  await db.query(sql, valeurs);
  await enPersonne(db, m.expert);
}

after(async () => {
  await pool?.end();
});

describe("le client a retenu l'impôt", { skip: !pool }, () => {
  it("596 réglés à trois pour cent : 17,850 retenus, 578,150 reçus, note soldée, certificat à recevoir", async () => {
    await chezLExpert(async (db, m) => {
      const note = await emettre(db, m, "500");
      assert.equal(note.totalTtc, "596.000");
      const r = await calculer(db, note, [REEL]);
      assert.deepEqual(
        [r.regle, r.argent, r.retenues[0]?.assiette, r.retenues[0]?.montant],
        ["596.000", "578.150", "595.000", "17.850"],
      );
      assert.equal(r.possibles.find((p) => p.parDefaut)?.code, REEL);
      assert.ok(r.possibles.every((p) => p.famille === "ir" && p.libelle !== p.code));

      const e = await encaisser(db, note, r.argent, r.retenues);
      assert.equal(e.soldee, true);
      const soldee = await lire(db, note.id);
      assert.deepEqual(
        [soldee.statut, soldee.encaisse, soldee.retenu, soldee.reste, soldee.certificatAttendu],
        ["payee", "578.150", "17.850", "0.000", true],
      );
      const mois = await h<SyntheseHonoraires>(
        db,
        "synthese",
        m.cabinet,
        note.emiseLe!.slice(0, 7),
      );
      assert.deepEqual([mois.encaisse, mois.retenu, mois.resteDu], ["578.150", "17.850", "0.000"]);

      const certificat = { encaissementId: e.id, reference: "C-1", le: note.emiseLe };
      assert.equal(
        await refusDuGeste(db, () =>
          h(db, "recevoirCertificat", { ...certificat, reference: " " }),
        ),
        "refus.honoraires.certificat_incomplet",
      );
      await h(db, "recevoirCertificat", certificat);
      const prouvee = await lire(db, note.id);
      assert.equal(prouvee.certificatAttendu, false);
      assert.deepEqual(prouvee.encaissements[0]?.certificat, {
        reference: "C-1",
        le: note.emiseLe,
      });
      assert.equal(
        await refusDuGeste(db, () => h(db, "recevoirCertificat", certificat)),
        "refus.honoraires.certificat_sans_objet",
      );
    });
  });

  it("organisme public, 1 191 : 35,700 d'impôt et 47,500 de TVA retenus, 1 107,800 reçus", async () => {
    await chezLExpert(async (db, m) => {
      await qualifier(db, m, "public");
      const note = await emettre(db, m, "1000");
      const r = await calculer(db, note, [REEL, TVA_PUBLIQUE]);
      assert.deepEqual(
        [r.regle, r.argent, ...r.retenues.map((x) => x.montant)],
        ["1191.000", "1107.800", "35.700", "47.500"],
      );
      assert.equal((await encaisser(db, note, r.argent, r.retenues)).soldee, true);
      // Sous le seuil du référentiel, la TVA ne se retient pas.
      const petite = await emettre(db, m, "500");
      assert.ok((await calculer(db, petite, [])).possibles.every((p) => p.code !== TVA_PUBLIQUE));
    });
  });

  it("une entreprise ne retient pas la TVA ; un particulier ne retient rien", async () => {
    await chezLExpert(async (db, m) => {
      const note = await emettre(db, m, "1000");
      assert.equal(
        await refusDuGeste(db, () => calculer(db, note, [TVA_PUBLIQUE])),
        "refus.honoraires.retenue_inconnue",
      );
      await qualifier(db, m, "particulier");
      const chezLui = await emettre(db, m, "1000");
      assert.deepEqual((await calculer(db, chezLui, [])).possibles, []);
      // Le statut est celui du jour de l'émission : la première note garde le sien.
      assert.ok((await calculer(db, note, [])).possibles.length > 0);
    });
  });

  it("en deux règlements, l'assiette totale ne dépasse jamais celle de la note", async () => {
    await chezLExpert(async (db, m) => {
      const note = await emettre(db, m, "500");
      const premier = await calculer(db, note, [REEL], "298");
      assert.equal(premier.retenues[0]?.assiette, "297.500");
      await encaisser(db, note, premier.argent, premier.retenues);
      const refus = await refusDuGeste(db, () =>
        encaisser(db, note, "10", [{ code: REEL, assiette: "300" }]),
      );
      assert.match(refus ?? "accepté", /^refus\.honoraires\.assiette/);
      const second = await calculer(db, note, [REEL]);
      assert.deepEqual([second.regle, second.retenues[0]?.assiette], ["298.000", "297.500"]);
      assert.equal((await encaisser(db, note, second.argent, second.retenues)).soldee, true);
      assert.equal((await lire(db, note.id)).retenu, "17.850");
    });
  });
});

describe("l'argent d'une note annulée", { skip: !pool }, () => {
  it("se rend, jamais au-delà de ce qui a été reçu, et le mois dit ce qui reste à rendre", async () => {
    await chezLExpert(async (db, m) => {
      const note = await emettre(db, m, "500");
      await encaisser(db, note, "300");
      const avoir = await h<{ id: string }>(db, "avoir", note.id);
      assert.equal((await lire(db, note.id)).aRendre, "300.000");
      assert.equal((await lire(db, avoir.id)).origine?.numero, note.numero);
      const mois = () =>
        h<SyntheseHonoraires>(db, "synthese", m.cabinet, note.emiseLe!.slice(0, 7));
      assert.deepEqual([(await mois()).aRendre, (await mois()).nbARendre], ["300.000", 1]);

      const rendre = (montant: string) =>
        h<{ aRendre: string }>(db, "rendre", {
          factureId: note.id,
          montant,
          renduLe: note.emiseLe,
          moyen: "virement",
          reference: null,
        });
      assert.equal((await rendre("100")).aRendre, "200.000");
      assert.match(
        (await refusDuGeste(db, () => rendre("200.001"))) ?? "accepté",
        /^refus\.honoraires\.trop_rendu/,
      );
      assert.equal(await refusDuGeste(db, () => rendre("NaN")), "refus.honoraires.montant_positif");
      await rendre("200");
      const rendue = await lire(db, note.id);
      assert.deepEqual([rendue.aRendre, rendue.remboursements.length], ["0.000", 2]);
      assert.equal((await mois()).nbARendre, 0);
    });
  });
});

describe("les deux parties d'une note", { skip: !pool }, () => {
  const manques = async (db: pg.PoolClient, id: string) =>
    (await lire(db, id)).manques.filter((x) => x.bloque).map((x) => x.cle);

  it("sans matricule, le client se dit particulier ou étranger ; son adresse, elle, est due", async () => {
    await chezLExpert(async (db, m) => {
      await ecrire(
        db,
        m,
        "update identity.organizations set legal_id = null, adresse = null where id = $1",
        [m.client],
      );
      const { id } = await h<{ id: string }>(db, "creerBrouillon", brouillonDEssai(m));
      assert.deepEqual(await manques(db, id), [
        "refus.honoraires.matricule_client",
        "refus.honoraires.adresse_client",
      ]);
      assert.equal(
        await refusDuGeste(db, () => h(db, "emettre", id)),
        "refus.honoraires.matricule_client",
      );
      await qualifier(db, m, "particulier");
      assert.equal(
        await refusDuGeste(db, () => h(db, "emettre", id)),
        "refus.honoraires.adresse_client",
      );
      await ecrire(db, m, "update identity.organizations set adresse = $2 where id = $1", [
        m.client,
        "2 rue de l'Essai",
      ]);
      await h(db, "emettre", id);
      const note = await lire(db, id);
      assert.deepEqual(
        [note.client.legalId, note.client.adresse, note.client.statut],
        [null, "2 rue de l'Essai", "particulier"],
      );
    });
  });

  it("une comptabilité non assujettie ne facture pas de TVA", async () => {
    await chezLExpert(async (db, m) => {
      const { id } = await h<{ id: string }>(db, "creerBrouillon", brouillonDEssai(m));
      await ecrire(
        db,
        m,
        `insert into identity.fiches_fiscales
           (tenant_id, valid_from, forme_juridique, regime_imposition, regime_tva, source)
         values ($1, date '2026-01-01', 'physique', 'reel', 'non_assujetti', 'saisie')`,
        [m.cabinet],
      );
      assert.equal(
        await refusDuGeste(db, () => h(db, "emettre", id)),
        "refus.honoraires.tva_non_assujetti",
      );
    });
  });

  it("une fiche corrigée après l'émission ne change ni la note, ni son avoir", async () => {
    await chezLExpert(async (db, m) => {
      const note = await emettre(db, m, "500");
      await ecrire(
        db,
        m,
        "update identity.organizations set name = 'Autre nom', adresse = 'Ailleurs' where id in ($1, $2)",
        [m.cabinet, m.client],
      );
      const parties = (n: FactureHonorairesDossier) => [n.cabinet, n.client];
      assert.deepEqual(parties(await lire(db, note.id)), parties(note));
      const avoir = await h<{ id: string }>(db, "avoir", note.id);
      assert.deepEqual(parties(await lire(db, avoir.id)), parties(note));
    });
  });
});
