/**
 * Les frais bancaires du relevé se proposent (décision du dirigeant, 14 décembre 2026) : des frais
 * de tenue de compte et leur TVA, prouvée par un taux du pack, s'inscrivent en deux écritures au
 * journal de banque, chacune lettrée à sa ligne. Ce qui ne se prouve pas ne se propose pas.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-frais-bancaires-du-releve-se-proposent.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { FraisProposes } from "@malica/socle/ports/repositories";
import pg from "pg";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("les frais bancaires du relevé se proposent", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let compte: { id: string; accountCode: string };
  const lignes = new Map<string, string>();

  before(async () => {
    s = await monterUneSociete(`frais-${Date.now()}`);
    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      "2026-10-10",
    )) as Array<{ code: string; tresorerieAccount: string | null }>;
    const bancaire = moyens.find(
      (m) =>
        m.tresorerieAccount &&
        moyens.filter((x) => x.tresorerieAccount === m.tresorerieAccount).length > 1,
    )!;
    const id = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque essai",
      devise: "TND",
      accountCode: bancaire.tresorerieAccount,
    })) as string;
    compte = { id, accountCode: bancaire.tresorerieAccount! };
    const m = Date.now();
    await s.fait("expert", "banque.importLines", {
      tenantId: s.pme,
      compteId: id,
      batchId: `frais-${m}`,
      lines: [
        ["2026-10-31", "FRAIS TENUE DE COMPTE", "-22.000"],
        ["2026-10-31", "TVA SUR COMMISSIONS", "-4.180"],
        ["2026-10-30", "COMMISSION SMS", "-5.000"],
        ["2026-10-30", "TVA SUR COMMISSIONS", "-1.000"],
        ["2026-10-29", "AGIOS DEBITEURS", "-12.500"],
        ["2026-10-28", "FRAIS REMBOURSES", "22.000"],
      ].map(([at, label, montant], i) => ({
        at,
        label,
        montant,
        reference: null,
        idempotencyKey: `f-${m}-${i}`,
      })),
    });
    for (const l of (await s.fait("expert", "banque.lines", s.pme, id)) as Array<{
      id: string;
      at: string;
      label: string;
    }>)
      lignes.set(`${l.at} ${l.label}`, l.id);
  });
  after(async () => {
    await s.fermer();
    await pool?.end();
    await fermerLePool();
  });

  it("seuls les frais et la TVA que le taux prouve se proposent", async () => {
    const p = (await s.fait("expert", "banque.fraisProposes", s.pme, compte.id)) as FraisProposes[];
    const frais = lignes.get("2026-10-31 FRAIS TENUE DE COMPTE")!;
    const tva = lignes.get("2026-10-31 TVA SUR COMMISSIONS")!;
    assert.deepEqual(p.map((x) => x.ligneId).sort(), [frais, tva].sort());
    const f = p.find((x) => x.ligneId === frais)!;
    assert.equal(f.mariee, tva);
    assert.deepEqual(
      f.lignes.map((l) => [l.debit, l.credit, l.tax_code]),
      [
        ["22.000", "0", "TVA19"],
        ["0", "22.000", null],
      ],
    );
    assert.equal(f.lignes[1]!.account_code, compte.accountCode);
  });

  it("la PME ne lit rien d'un dossier confié", async () => {
    const p = (await s.fait("amel", "banque.fraisProposes", s.pme, compte.id)) as FraisProposes[];
    assert.deepEqual(p, []);
  });

  it("la société d'un dossier confié n'inscrit pas de frais", async () => {
    await assert.rejects(
      s.fait("amel", "banque.inscrireLesFrais", lignes.get("2026-10-31 FRAIS TENUE DE COMPTE")!),
      /frais_non_proposes|42501|reserves/,
    );
  });

  it("l'expert inscrit les frais et leur TVA en un geste : deux écritures de banque, lettrées", async () => {
    const frais = lignes.get("2026-10-31 FRAIS TENUE DE COMPTE")!;
    const tva = lignes.get("2026-10-31 TVA SUR COMMISSIONS")!;
    const [e1, e2] = (await s.fait("expert", "banque.inscrireLesFrais", frais)) as string[];
    const db = await pool!.connect();
    try {
      const { rows } = await db.query<{ journal: string; status: string; n: number }>(
        `select e.journal, e.status, count(l.*)::int as n
           from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
          where e.id = any($1::uuid[]) group by e.id, e.journal, e.status`,
        [[e1, e2]],
      );
      assert.deepEqual(
        rows.map((r) => [r.journal, r.status, r.n]),
        [
          ["BQ", "booked", 2],
          ["BQ", "booked", 2],
        ],
      );
      const { rows: lettrees } = await db.query<{ n: number }>(
        `select count(*)::int as n from banque.lettrage_etat
          where active and ligne_id = any($1::uuid[])`,
        [[frais, tva]],
      );
      assert.equal(lettrees[0]!.n, 2);
    } finally {
      db.release();
    }
    // Rien ne se propose deux fois.
    const p = (await s.fait("expert", "banque.fraisProposes", s.pme, compte.id)) as FraisProposes[];
    assert.deepEqual(p, []);
    await assert.rejects(s.fait("expert", "banque.inscrireLesFrais", frais), /frais_non_proposes/);
  });

  it("une ligne qui n'est pas un frais prouvé ne s'inscrit pas", async () => {
    await assert.rejects(
      s.fait("expert", "banque.inscrireLesFrais", lignes.get("2026-10-29 AGIOS DEBITEURS")!),
      /frais_non_proposes/,
    );
  });

  it("la porte refuse une écriture qui ne solde pas la sortie sur le compte de la banque", async () => {
    const ligne = lignes.get("2026-10-29 AGIOS DEBITEURS")!;
    const db = await pool!.connect();
    try {
      await db.query("begin");
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [s.gens.expert.id]);
      await assert.rejects(
        db.query(`select public.banque_frais_inscrire($1, 'agios', $2::jsonb, $3)`, [
          ligne,
          JSON.stringify([
            { account_code: "651", debit: "12.500", credit: "0" },
            { account_code: "401", debit: "0", credit: "12.500" },
          ]),
          s.pack,
        ]),
        /refus\.banque\.frais_lignes/,
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
