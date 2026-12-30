/**
 * La note d'honoraires s'éteint à la tour, sans rien supprimer (décision du
 * dirigeant, 12 novembre 2026 — recette du 11, point 7.4).
 *
 * L'interrupteur « Notes d'honoraires » est une table de la plateforme, datée,
 * motivée, en ajout seul, livrée ÉTEINTE. Éteint : l'écran lit « non » et les
 * portes qui créent, émettent, encaissent ou annulent une note refusent par
 * une clé (`refus.honoraires.notes_eteintes`). Le mandat et son forfait, eux,
 * se règlent toujours, et une note déjà émise reste lisible, numéro compris.
 *
 * Tout passe par `/rpc` tel que le serveur le résout (`executerRpc`), sous
 * `authenticated` avec le `sub` de la personne, sur une vraie base migrée,
 * dans une transaction ANNULÉE.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-note-d-honoraires-s-eteint-a-la-tour.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { MESSAGES } from "@malica/socle/messages";
import pg from "pg";

import { ClientEnFile } from "./client-en-file.ts";
import {
  brouillonDEssai as brouillon,
  enPersonne,
  FONCTION_NOTES as FONCTION,
  monterLeMondeDesNotes as monter,
  refusDuGeste as refuse,
  reglerLesNotes as regler,
  rpc,
} from "./notes-d-honoraires-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ Client: ClientEnFile, connectionString: ADMIN, max: 1 }) : null;

const REFUS = "refus.honoraires.notes_eteintes";

async function aBlanc<T>(corps: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    return await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

describe("la note d'honoraires s'éteint à la tour", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("est livrée éteinte, datée et motivée, sans auteur", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ actif: boolean; motif: string; decide_par: string | null }>(
        `select actif, motif, decide_par from plateforme.reglages_fonctions
          where fonction = $1 order by decide_le, rang limit 1`,
        [FONCTION],
      );
      assert.equal(rows[0]?.actif, false);
      assert.ok((rows[0]?.motif ?? "").length > 0);
      assert.equal(rows[0]?.decide_par, null);
    });
  });

  it("éteinte : l'écran lit « non », et le serveur refuse de créer par une clé dite en trois langues", async () => {
    await aBlanc(async (db) => {
      const m = await monter(db);
      await regler(db, m, false);
      await enPersonne(db, m.expert);
      assert.equal(await rpc(db, "honoraires", "notesOuvertes"), false);
      assert.equal(
        await refuse(db, () => rpc(db, "honoraires", "creerBrouillon", [brouillon(m)])),
        REFUS,
      );
      const { rows } = await db.query("select 1 from factures_honoraires_v where tenant_id = $1", [
        m.cabinet,
      ]);
      assert.equal(rows.length, 0, "aucune note n'a été créée");
      for (const dico of Object.values(MESSAGES)) {
        assert.ok((dico as Record<string, string>)[REFUS], "le refus a son message");
      }
      assert.equal(
        (MESSAGES.fr as Record<string, string>)[REFUS],
        "Les notes d’honoraires arrivent dans une prochaine version.",
      );
    });
  });

  it("éteinte : le mandat et son forfait se règlent toujours", async () => {
    await aBlanc(async (db) => {
      const m = await monter(db);
      await regler(db, m, false);
      await enPersonne(db, m.expert);
      const mandat = await rpc<{ id: string }>(db, "honoraires", "definirMandat", [
        {
          cabinetTenantId: m.cabinet,
          clientTenantId: m.client,
          mode: "forfait",
          frequence: "mensuelle",
          jourFacturation: 1,
          forfait: "250",
          tauxHoraire: null,
          delaiPaiementJours: 30,
          couverture: ["Tenue comptable"],
        },
      ]);
      assert.ok(mandat.id);
      const mandats = await rpc<Array<{ id: string }>>(db, "honoraires", "mandats", [m.cabinet]);
      assert.ok(mandats.some((x) => x.id === mandat.id));
    });
  });

  it("aucune porte n'écrit une note, un règlement ou un avoir sans demander l'interrupteur", async () => {
    await aBlanc(async (db) => {
      // Les tables des notes : toutes celles de `collab` qui en parlent, les mandats exceptés.
      const { rows: tables } = await db.query<{ nom: string; ecriture: boolean }>(
        `select c.relname as nom,
                has_table_privilege('authenticated', c.oid, 'insert, update, delete') as ecriture
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'collab' and c.relkind in ('r', 'p')
            and (c.relname like '%honoraires%' or c.relname = 'statuts_fiscaux_des_clients')
            and c.relname not like 'mandats%'`,
      );
      assert.ok(tables.length >= 7);
      assert.deepEqual(
        tables.filter((x) => x.ecriture).map((x) => x.nom),
        [],
        "une table s'écrit sans porte",
      );
      const { rows: portes } = await db.query<{ nom: string; garde: boolean }>(
        String.raw`select p.oid::regprocedure::text as nom,
                p.prosrc ~ 'app\.notes_d_honoraires_requises\(\)' as garde
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname not in ('pg_catalog', 'information_schema')
            and has_function_privilege('authenticated', p.oid, 'execute')
            and p.prosrc ~* ('(insert into|update|delete from)\s+collab\.(' || $1 || ')\M')`,
        [tables.map((x) => x.nom).join("|")],
      );
      assert.ok(portes.length >= 9, `${portes.length} portes`);
      assert.deepEqual(
        portes.filter((x) => !x.garde).map((x) => x.nom),
        [],
      );
    });
  });

  it("seul un opérateur règle l'interrupteur, avec un motif, pour une fonction qui existe", async () => {
    await aBlanc(async (db) => {
      const m = await monter(db);
      await enPersonne(db, m.intrus);
      assert.equal(
        await refuse(db, () => rpc(db, "tour", "reglerFonction", [FONCTION, true, "Je veux"])),
        "refus.reserve.plateforme",
      );
      assert.equal(
        await refuse(db, () => rpc(db, "tour", "fonctions")),
        "refus.reserve.plateforme",
      );
      // La porte de la base tient seule, même sans la garde de l'API.
      assert.equal(
        await refuse(db, () =>
          db.query("select plateforme.fonction_regler($1, true, 'Je veux')", [FONCTION]),
        ),
        "refus.reserve.plateforme",
      );
      await enPersonne(db, m.operateur);
      assert.equal(
        await refuse(db, () => rpc(db, "tour", "reglerFonction", [FONCTION, true, "  "])),
        "refus.saisie.incomplete",
      );
      assert.equal(
        await refuse(db, () => rpc(db, "tour", "reglerFonction", ["inconnue", true, "Motif"])),
        "refus.fonction.inconnue",
      );
    });
  });

  it("allumée puis éteinte : la note émise reste, avec son numéro, et plus rien ne s'y écrit", async () => {
    await aBlanc(async (db) => {
      const m = await monter(db);
      const allumee = (await regler(db, m, true)) as { actif: boolean; motif: string };
      assert.equal(allumee.actif, true);

      await enPersonne(db, m.expert);
      assert.equal(await rpc(db, "honoraires", "notesOuvertes"), true);
      const { id } = await rpc<{ id: string }>(db, "honoraires", "creerBrouillon", [brouillon(m)]);
      const emise = await rpc<{ numero: string }>(db, "honoraires", "emettre", [id]);
      assert.match(emise.numero, /^H-\d{4}-\d{4}$/);
      const second = await rpc<{ id: string }>(db, "honoraires", "creerBrouillon", [brouillon(m)]);

      await regler(db, m, false);
      const etat = await rpc<Record<string, { actif: boolean; motif: string }>>(
        db,
        "tour",
        "fonctions",
      );
      assert.equal(etat[FONCTION]?.actif, false);
      assert.equal(etat[FONCTION]?.motif, "Essai : extinction");

      await enPersonne(db, m.expert);
      assert.equal(await rpc(db, "honoraires", "notesOuvertes"), false);
      // Rien n'est supprimé : la note se lit toujours, numéro compris.
      const lue = await rpc<{ numero: string; statut: string }>(db, "honoraires", "facture", [id]);
      assert.equal(lue.numero, emise.numero);
      assert.equal(lue.statut, "emise");
      const gestes: Array<[string, unknown[]]> = [
        ["creerBrouillon", [brouillon(m)]],
        ["modifierBrouillon", [{ ...brouillon(m), id: second.id }]],
        ["supprimerBrouillon", [second.id]],
        ["emettre", [second.id]],
        [
          "encaisser",
          [
            {
              factureId: id,
              montant: "10",
              encaisseLe: "2026-11-12",
              moyen: "virement",
              reference: null,
            },
          ],
        ],
        ["avoir", [id]],
        [
          "calculerReglement",
          [{ factureId: id, encaisseLe: "2026-11-12", regle: null, retenues: [], locale: "fr" }],
        ],
        ["recevoirCertificat", [{ encaissementId: id, reference: "C-1", le: "2026-11-12" }]],
        [
          "rendre",
          [
            {
              factureId: id,
              montant: "10",
              renduLe: "2026-11-12",
              moyen: "virement",
              reference: null,
            },
          ],
        ],
        [
          "qualifierLeClient",
          [{ cabinetTenantId: m.cabinet, clientTenantId: m.client, statut: "particulier" }],
        ],
      ];
      for (const [methode, args] of gestes) {
        assert.equal(await refuse(db, () => rpc(db, "honoraires", methode, args)), REFUS, methode);
      }

      // En ajout seul : trois décisions (la livrée, l'allumage, l'extinction), aucune réécrite.
      await db.query("reset role");
      const { rows } = await db.query<{ n: number }>(
        "select count(*)::int as n from plateforme.reglages_fonctions where fonction = $1",
        [FONCTION],
      );
      assert.ok(rows[0]!.n >= 3);
      assert.equal(
        (await refuse(db, () =>
          db.query("update plateforme.reglages_fonctions set actif = true where fonction = $1", [
            FONCTION,
          ]),
        )) !== null,
        true,
        "une décision ne se réécrit pas",
      );
    });
  });
});
