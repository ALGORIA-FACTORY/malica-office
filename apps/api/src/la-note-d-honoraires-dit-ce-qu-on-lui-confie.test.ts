/**
 * La note d'honoraires dit ce qu'on lui confie, et rien d'autre.
 *
 * Une quantité est un nombre, une ligne chiffrée ne disparaît pas, un
 * encaissement tient ses dates, une note émise garde l'identité de son client,
 * et la synthèse du mois compte juste. Tout passe par `/rpc` tel que le serveur
 * le résout (`executerRpc`), sous `authenticated`, dans une transaction ANNULÉE.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-note-d-honoraires-dit-ce-qu-on-lui-confie.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import { sommeDecimale } from "@malica/socle/somme-decimale";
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
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Note {
  id: string;
  totalHt: string;
  totalTtc: string;
  numero: string | null;
  emiseLe: string;
  cabinet: { legalId: string | null };
  mentions: Array<{ code: string; mandatory: boolean }>;
  clientName: string;
  client: { name: string; legalId: string | null };
  lignes: Array<{ libelle: string }>;
}

interface Synthese {
  nbFactures: number;
  encaisse: string;
  tauxEncaissement: string | null;
}

/** Le matricule (fictif) d'une organisation du décor, posé ou retiré sans porte. */
const identifier = async (db: pg.PoolClient, id: string, matricule: string | null) => {
  await db.query("reset role");
  await db.query("update identity.organizations set legal_id = $2 where id = $1", [id, matricule]);
};

/** Le monde des notes, allumées, chacun avec son matricule, l'expert en scène. Rien ne reste. */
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

/** Un brouillon dont on choisit les lignes. */
const brouillonAux = (
  m: MondeDesNotes,
  lignes: Array<{ libelle: string; quantite: string; prixUnitaire: string }>,
) => ({ ...brouillonDEssai(m), lignes });

/** Un brouillon créé puis émis par ses portes, et la note telle qu'elle se lit. */
async function emettre(db: pg.PoolClient, saisie: unknown): Promise<Note> {
  const { id } = await rpc<{ id: string }>(db, "honoraires", "creerBrouillon", [saisie]);
  await rpc(db, "honoraires", "emettre", [id]);
  return rpc<Note>(db, "honoraires", "facture", [id]);
}

const FORFAIT = { libelle: "Forfait mensuel", quantite: "1", prixUnitaire: "100" };

describe("la note d'honoraires dit ce qu'on lui confie", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une quantité ou un prix qui n'est pas un nombre est refusé, et la liste des notes se lit toujours", async () => {
    await chezLExpert(async (db, m) => {
      const saine = await rpc<{ id: string }>(db, "honoraires", "creerBrouillon", [
        brouillonDEssai(m),
      ]);
      for (const ligne of [
        { ...FORFAIT, quantite: "NaN" },
        { ...FORFAIT, prixUnitaire: "NaN" },
      ]) {
        const saisie = JSON.stringify(ligne);
        const creer = await refusDuGeste(db, () =>
          rpc(db, "honoraires", "creerBrouillon", [brouillonAux(m, [ligne])]),
        );
        assert.match(creer ?? "accepté", /^refus\./, `création : ${saisie}`);
        const modifier = await refusDuGeste(db, () =>
          rpc(db, "honoraires", "modifierBrouillon", [
            { ...brouillonAux(m, [ligne]), id: saine.id },
          ]),
        );
        assert.match(modifier ?? "accepté", /^refus\./, `modification : ${saisie}`);
      }
      const notes = await rpc<Note[]>(db, "honoraires", "factures", [m.cabinet]);
      assert.deepEqual(
        notes.map((n) => n.id),
        [saine.id],
      );
    });
  });

  it("un forfait ou un taux horaire qui n'est pas un nombre est refusé, et la liste des mandats se lit toujours", async () => {
    await chezLExpert(async (db, m) => {
      const mandat = (chiffres: {
        mode: string;
        forfait: string | null;
        tauxHoraire: string | null;
      }) =>
        rpc(db, "honoraires", "definirMandat", [
          {
            cabinetTenantId: m.cabinet,
            clientTenantId: m.client,
            frequence: "mensuelle",
            jourFacturation: 1,
            delaiPaiementJours: 30,
            couverture: ["Tenue comptable"],
            ...chiffres,
          },
        ]);
      await mandat({ mode: "forfait", forfait: "250", tauxHoraire: null });
      for (const chiffres of [
        { mode: "forfait", forfait: "NaN", tauxHoraire: null },
        { mode: "temps", forfait: null, tauxHoraire: "NaN" },
      ]) {
        assert.match(
          (await refusDuGeste(db, () => mandat(chiffres))) ?? "accepté",
          /^refus\./,
          chiffres.mode,
        );
      }
      const mandats = await rpc<unknown[]>(db, "honoraires", "mandats", [m.cabinet]);
      assert.equal(mandats.length, 1);
    });
  });

  it("une ligne chiffrée sans intitulé ne disparaît pas sans le dire", async () => {
    await chezLExpert(async (db, m) => {
      const saine = await rpc<{ id: string }>(db, "honoraires", "creerBrouillon", [
        brouillonAux(m, [FORFAIT]),
      ]);
      const lignes = [FORFAIT, { ...FORFAIT, libelle: "  ", prixUnitaire: "500" }];
      const totalAttendu = sommeDecimale(lignes.map((l) => l.prixUnitaire));
      for (const [methode, saisie] of [
        ["creerBrouillon", brouillonAux(m, lignes)],
        ["modifierBrouillon", { ...brouillonAux(m, lignes), id: saine.id }],
      ] as const) {
        let id = "";
        const refus = await refusDuGeste(db, async () => {
          ({ id } = await rpc<{ id: string }>(db, "honoraires", methode, [saisie]));
        });
        // Refusée, elle se dit ; acceptée, elle compte dans le total. Jamais ni l'un ni l'autre.
        if (refus !== null) {
          assert.match(refus, /^refus\./, methode);
          continue;
        }
        const note = await rpc<Note>(db, "honoraires", "facture", [id]);
        assert.equal(
          sommeDecimale([note.totalHt, `-${totalAttendu}`]),
          sommeDecimale(["0"]),
          `${methode} : ${note.lignes.length} ligne(s) gardée(s) sur ${lignes.length}, total HT ${note.totalHt}`,
        );
      }
    });
  });

  it("un encaissement se date entre le jour de l'émission et aujourd'hui", async () => {
    await chezLExpert(async (db, m) => {
      const note = await emettre(db, brouillonDEssai(m));
      // Émise aujourd'hui. Deux jours d'écart : le fuseau de la comptabilité n'y change rien.
      const { rows } = await db.query<{ avant: string; apres: string }>(
        "select ($1::date - 2)::text as avant, ($1::date + 2)::text as apres",
        [note.emiseLe],
      );
      const encaisser = (encaisseLe: string) =>
        refusDuGeste(db, () =>
          rpc(db, "honoraires", "encaisser", [
            { factureId: note.id, montant: "10", encaisseLe, moyen: "virement", reference: null },
          ]),
        );
      assert.equal(await encaisser(note.emiseLe), null, "le jour même est admis");
      assert.match((await encaisser(rows[0]!.apres)) ?? "accepté", /^refus\./, "après aujourd'hui");
      assert.match((await encaisser(rows[0]!.avant)) ?? "accepté", /^refus\./, "avant l'émission");
    });
  });

  it("le mandat terminé, une note émise garde le nom et le matricule de son client", async () => {
    await chezLExpert(async (db, m) => {
      const { id, emiseLe } = await emettre(db, brouillonDEssai(m));
      await rpc(db, "honoraires", "encaisser", [
        { factureId: id, montant: "10", encaisseLe: emiseLe, moyen: "virement", reference: null },
      ]);
      const lire = async () => {
        const note = await rpc<Note>(db, "honoraires", "facture", [id]);
        const [ligne] = await rpc<Note[]>(db, "honoraires", "factures", [m.cabinet]);
        const [recu] = await rpc<Array<{ clientName: string }>>(db, "honoraires", "encaissements", [
          m.cabinet,
          emiseLe.slice(0, 7),
        ]);
        return { client: note.client, liste: ligne?.clientName, recu: recu?.clientName };
      };
      const avant = await lire();
      assert.ok(avant.client.legalId);

      // Le dirigeant de la société met fin au mandat, par sa porte.
      const dirigeant = randomUUID();
      await db.query("reset role");
      await personnesDEssai(db, dirigeant);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [m.client, dirigeant],
      );
      await enPersonne(db, dirigeant);
      await rpc(db, "identite", "revoquerMandat", [m.client, "Je change de comptable"]);

      await enPersonne(db, m.expert);
      assert.deepEqual(await lire(), avant);
    });
  });

  it("le mandat terminé, la dernière note s'établit au nom du client, avec son matricule", async () => {
    await chezLExpert(async (db, m) => {
      const { id } = await rpc<{ id: string }>(db, "honoraires", "creerBrouillon", [
        brouillonDEssai(m),
      ]);
      await db.query("reset role");
      const { rows } = await db.query<{ name: string; legal_id: string }>(
        "select name, legal_id from identity.organizations where id = $1",
        [m.client],
      );
      await db.query(
        `update identity.engagements set status = 'termine', ends_on = current_date - 1,
                starts_on = current_date - 30
          where pme_org_id = $1 and cabinet_org_id = $2`,
        [m.client, m.cabinet],
      );
      await enPersonne(db, m.expert);
      await rpc(db, "honoraires", "emettre", [id]);
      const note = await rpc<Note>(db, "honoraires", "facture", [id]);
      assert.equal(note.client.name, rows[0]!.name);
      assert.equal(note.client.legalId, rows[0]!.legal_id);
    });
  });

  it("sans l'identifiant fiscal de l'émetteur, que le référentiel exige, la note ne prend pas de numéro", async () => {
    await chezLExpert(async (db, m) => {
      await identifier(db, m.cabinet, null);
      await enPersonne(db, m.expert);
      const { id } = await rpc<{ id: string }>(db, "honoraires", "creerBrouillon", [
        brouillonDEssai(m),
      ]);
      const brouillon = await rpc<Note>(db, "honoraires", "facture", [id]);
      assert.equal(brouillon.cabinet.legalId, null);
      // L'exigence est lue dans le pack que la note porte, elle ne s'écrit pas ici (R4).
      assert.equal(
        brouillon.mentions.find((x) => x.code === "IDENT_FISCAL_EMETTEUR")?.mandatory,
        true,
      );
      const refus = await refusDuGeste(db, () => rpc(db, "honoraires", "emettre", [id]));
      assert.match(refus ?? "émise", /^refus\./);
      assert.equal((await rpc<Note>(db, "honoraires", "facture", [id])).numero, null);

      // L'identifiant renseigné, la même note s'émet.
      await identifier(db, m.cabinet, "0000002B/A/M/000");
      await enPersonne(db, m.expert);
      assert.equal(await refusDuGeste(db, () => rpc(db, "honoraires", "emettre", [id])), null);
    });
  });

  it("le taux d'encaissement d'un mois ne dépasse pas ce qui a été facturé", async () => {
    await chezLExpert(async (db, m) => {
      const ancienne = await emettre(db, brouillonDEssai(m));
      // Une note du mois passé : la porte d'émission date du jour, la base seule peut l'antidater
      // (par la transition que ses propres portes emploient sur une note figée).
      await db.query("reset role");
      await db.query("select set_config('malica.honoraires_transition', $1, true)", [ancienne.id]);
      await db.query(
        `update collab.factures_honoraires
            set emise_le = (emise_le - interval '1 month')::date where id = $1`,
        [ancienne.id],
      );
      await db.query("select set_config('malica.honoraires_transition', '', true)");
      await enPersonne(db, m.expert);

      const { emiseLe } = await emettre(db, brouillonAux(m, [FORFAIT]));
      await rpc(db, "honoraires", "encaisser", [
        {
          factureId: ancienne.id,
          montant: ancienne.totalTtc,
          encaisseLe: emiseLe,
          moyen: "virement",
          reference: null,
        },
      ]);
      const synthese = await rpc<Synthese>(db, "honoraires", "synthese", [
        m.cabinet,
        emiseLe.slice(0, 7),
      ]);
      // L'argent reçu ce mois-ci reste entier ; c'est le rapport au facturé du mois qui se tient.
      assert.equal(synthese.encaisse, ancienne.totalTtc);
      assert.ok(
        synthese.tauxEncaissement === null || Number(synthese.tauxEncaissement) <= 1,
        `taux d'encaissement rendu : ${synthese.tauxEncaissement}`,
      );
    });
  });

  it("un avoir n'est pas compté comme une facture émise de plus", async () => {
    await chezLExpert(async (db, m) => {
      const { id, emiseLe } = await emettre(db, brouillonDEssai(m));
      const lire = () =>
        rpc<Synthese>(db, "honoraires", "synthese", [m.cabinet, emiseLe.slice(0, 7)]);
      const avant = await lire();
      assert.equal(avant.nbFactures, 1);
      await rpc(db, "honoraires", "avoir", [id]);
      const apres = await lire();
      assert.ok(
        apres.nbFactures <= avant.nbFactures,
        `${apres.nbFactures} factures comptées pour une note et son avoir`,
      );
    });
  });
});
