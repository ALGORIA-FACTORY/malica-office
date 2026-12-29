/**
 * Les honoraires suivent le périmètre du dossier (recette du 3 décembre 2026, E-11).
 *
 * Une assistante limitée à un dossier ne voyait qu'un client dans la liste,
 * mais toute la facturation du cabinet : les notes, les encaissements et le
 * chiffre de tous les clients, et pouvait écrire un mandat ou une note pour
 * un client qui ne lui est pas confié. Le périmètre d'un membre de la
 * comptabilité est celui que la base tient déjà pour les mandats
 * (`app.mandats_visibles`) : l'expert voit tous les clients de sa
 * comptabilité, un collaborateur ou une assistante ceux qui lui sont confiés.
 * Les honoraires le suivent, en lecture comme en écriture.
 *
 * Tout passe par `/rpc` (`executerRpc`) sous `authenticated`, dans une
 * transaction ANNULÉE.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-honoraires-suivent-le-perimetre-du-dossier.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import {
  brouillonDEssai,
  enPersonne,
  identifierPourUneNote,
  monterLeMondeDesNotes,
  refusDuGeste,
  reglerLesNotes,
  rpc,
  type MondeDesNotes,
} from "./notes-d-honoraires-d-essai.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Monde extends MondeDesNotes {
  assistante: string;
  /** Le client confié à l'assistante est `client` ; celui-ci ne l'est pas. */
  autre: string;
  noteConfiee: string;
  noteHors: string;
}

async function monter(db: pg.PoolClient): Promise<Monde> {
  const m = await monterLeMondeDesNotes(db);
  const assistante = randomUUID();
  await personnesDEssai(db, assistante);
  const { rows } = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency)
     select 'pme', 'Autre cliente du cabinet', jurisdiction, currency
       from identity.organizations where id = $1
     returning id`,
    [m.client],
  );
  const autre = rows[0]!.id;
  await identifierPourUneNote(db, autre);
  await db.query(
    `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
     values ($1, $2, 'actif', current_date)`,
    [autre, m.cabinet],
  );
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'assistant')",
    [m.cabinet, assistante],
  );
  await db.query(
    `insert into collab.assignments (cabinet_tenant_id, client_tenant_id, collaborator_id, decided_by)
     values ($1, $2, $3, $4)`,
    [m.cabinet, m.client, assistante, m.expert],
  );
  await reglerLesNotes(db, m, true);
  await enPersonne(db, m.expert);
  const note = async (client: string) => {
    const { id } = await rpc<{ id: string }>(db, "honoraires", "creerBrouillon", [
      { ...brouillonDEssai(m), clientTenantId: client },
    ]);
    await rpc(db, "honoraires", "emettre", [id]);
    return id;
  };
  const mandat = (client: string) =>
    rpc(db, "honoraires", "definirMandat", [
      {
        cabinetTenantId: m.cabinet,
        clientTenantId: client,
        mode: "forfait",
        frequence: "mensuelle",
        jourFacturation: 1,
        forfait: "250",
        tauxHoraire: null,
        delaiPaiementJours: 30,
        couverture: ["Tenue comptable"],
      },
    ]);
  await mandat(m.client);
  await mandat(autre);
  return {
    ...m,
    assistante,
    autre,
    noteConfiee: await note(m.client),
    noteHors: await note(autre),
  };
}

async function aBlanc(corps: (db: pg.PoolClient, m: Monde) => Promise<void>): Promise<void> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    await corps(db, await monter(db));
  } finally {
    await db.query("rollback");
    db.release();
  }
}

const MOIS = () => new Date().toISOString().slice(0, 7);

describe("les honoraires suivent le périmètre du dossier", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("l'expert voit les notes et les mandats de tous ses clients", async () => {
    await aBlanc(async (db, m) => {
      await enPersonne(db, m.expert);
      const notes = await rpc<Array<{ id: string }>>(db, "honoraires", "factures", [m.cabinet]);
      assert.deepEqual(notes.map((n) => n.id).sort(), [m.noteConfiee, m.noteHors].sort());
      const mandats = await rpc<Array<{ clientTenantId: string }>>(db, "honoraires", "mandats", [
        m.cabinet,
      ]);
      assert.equal(mandats.length, 2);
    });
  });

  it("l'assistante ne lit que les notes, les mandats et le chiffre du client qui lui est confié", async () => {
    await aBlanc(async (db, m) => {
      await enPersonne(db, m.expert);
      const toutLeCabinet = await rpc<{ nbFactures: number; nbOuvertes: number }>(
        db,
        "honoraires",
        "synthese",
        [m.cabinet, MOIS()],
      );

      await enPersonne(db, m.assistante);
      const notes = await rpc<Array<{ id: string }>>(db, "honoraires", "factures", [m.cabinet]);
      assert.deepEqual(
        notes.map((n) => n.id),
        [m.noteConfiee],
      );
      assert.equal(await rpc(db, "honoraires", "facture", [m.noteHors]), null);
      const mandats = await rpc<Array<{ clientTenantId: string }>>(db, "honoraires", "mandats", [
        m.cabinet,
      ]);
      assert.deepEqual(
        mandats.map((x) => x.clientTenantId),
        [m.client],
      );
      const sienne = await rpc<{ nbFactures: number; nbOuvertes: number }>(
        db,
        "honoraires",
        "synthese",
        [m.cabinet, MOIS()],
      );
      assert.equal(sienne.nbOuvertes, toutLeCabinet.nbOuvertes - 1);
    });
  });

  it("l'assistante n'écrit ni note, ni encaissement, ni avoir, ni mandat pour un client qui ne lui est pas confié", async () => {
    await aBlanc(async (db, m) => {
      await enPersonne(db, m.assistante);
      const gestes: Array<[string, unknown[], string]> = [
        [
          "creerBrouillon",
          [{ ...brouillonDEssai(m), clientTenantId: m.autre }],
          "refus.geste.non_permis",
        ],
        [
          "encaisser",
          [
            {
              factureId: m.noteHors,
              montant: "1",
              encaisseLe: "2026-12-03",
              moyen: "virement",
              reference: null,
            },
          ],
          "refus.introuvable.facture",
        ],
        ["avoir", [m.noteHors], "refus.introuvable.facture"],
        [
          "calculerReglement",
          [
            {
              factureId: m.noteHors,
              encaisseLe: "2026-12-03",
              regle: null,
              retenues: [],
              locale: "fr",
            },
          ],
          "refus.introuvable.facture",
        ],
        [
          "recevoirCertificat",
          [{ encaissementId: m.noteHors, reference: "C-1", le: "2026-12-03" }],
          "refus.introuvable.facture",
        ],
        [
          "rendre",
          [
            {
              factureId: m.noteHors,
              montant: "1",
              renduLe: "2026-12-03",
              moyen: "virement",
              reference: null,
            },
          ],
          "refus.introuvable.facture",
        ],
        [
          "qualifierLeClient",
          [{ cabinetTenantId: m.cabinet, clientTenantId: m.autre, statut: "particulier" }],
          "refus.geste.non_permis",
        ],
        [
          "definirMandat",
          [
            {
              cabinetTenantId: m.cabinet,
              clientTenantId: m.autre,
              mode: "forfait",
              frequence: "mensuelle",
              jourFacturation: 1,
              forfait: "1",
              tauxHoraire: null,
              delaiPaiementJours: 30,
              couverture: ["Tenue comptable"],
            },
          ],
          "refus.geste.non_permis",
        ],
      ];
      for (const [methode, args, attendu] of gestes) {
        assert.equal(
          await refusDuGeste(db, () => rpc(db, "honoraires", methode, args)),
          attendu,
          methode,
        );
      }
      // Sur le client qui lui est confié, le geste reste permis.
      assert.equal(
        await refusDuGeste(db, () => rpc(db, "honoraires", "creerBrouillon", [brouillonDEssai(m)])),
        null,
      );
    });
  });
});
