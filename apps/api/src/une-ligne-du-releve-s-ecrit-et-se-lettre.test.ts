/**
 * Une ligne du relevé s'écrit et se lettre en un geste (décision du dirigeant, 24 décembre 2026).
 * Une sortie sans vis-à-vis s'inscrit au journal de banque selon sa nature, et se lettre à sa
 * ligne ; une commission et sa TVA, prouvée par un taux du pack, s'inscrivent ensemble. Ce que
 * Malica ne sait pas (la part d'intérêts, la taxe d'une commission seule, le compte d'un impôt)
 * reste au comptable.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-ligne-du-releve-s-ecrit-et-se-lettre.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { LigneDEcritureBancaire } from "@malica/socle/engines/banque/ecriture-de-ligne";
import type { EcritureDeLigne } from "@malica/socle/ports/repositories";
import pg from "pg";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

const RELEVE = {
  frais: ["2026-10-31", "FRAIS TENUE DE COMPTE", "-22.000"],
  tva: ["2026-10-31", "TVA SUR COMMISSIONS", "-4.180"],
  sms: ["2026-10-30", "COMMISSION SMS", "-15.000"],
  tvaSeule: ["2026-10-30", "TVA SUR COMMISSIONS", "-1.000"],
  agios: ["2026-10-29", "AGIOS DEBITEURS", "-12.500"],
  rembourses: ["2026-10-28", "FRAIS REMBOURSES", "22.000"],
  pret: ["2026-10-27", "PRLV ECHEANCE PRET 04/36", "-1850.000"],
  cnss: ["2026-10-26", "PRLV CNSS TRIMESTRE 3", "-1326.400"],
  salaires: ["2026-10-25", "VIR SALAIRES OCTOBRE", "-6240.000"],
  interne: ["2026-10-24", "VIR INTERNE VERS COMPTE EPARGNE", "-3000.000"],
  impot: ["2026-10-23", "PRLV TELEDECLARATION", "-310.000"],
  divers: ["2026-10-22", "PRLV DIVERS", "-40.000"],
  effets: ["2026-10-21", "COMMISSION SUR EFFETS REMIS", "-9.000"],
  coffre: ["2026-10-20", "FRAIS LOCATION COFFRE", "-60.000"],
} as const;
type Cle = keyof typeof RELEVE;

describe("une ligne du relevé s'écrit et se lettre", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let banque: string;
  const lignes = new Map<string, string>();
  const id = (cle: Cle) => lignes.get(`${RELEVE[cle][0]} ${RELEVE[cle][1]}`)!;
  const lire = async (cle: Cle, qui: "expert" | "amel" = "expert") =>
    (await s.fait(qui, "banque.ecritureDeLigne", id(cle), "fr")) as EcritureDeLigne | null;
  const nature = (e: EcritureDeLigne | null, code = e!.reconnue) =>
    e!.natures.find((n) => n.code === code)!;
  const inscrire = (
    cle: Cle,
    code: string,
    l: LigneDEcritureBancaire[],
    qui: "expert" | "amel" = "expert",
  ) =>
    s.fait(qui, "banque.inscrireLaLigne", {
      ligneId: id(cle),
      nature: code,
      lignes: l,
    }) as Promise<string[]>;
  /** Les écritures telles que la base les garde : journal, statut, lignes. */
  const enBase = async (ids: string[]) => {
    const { rows } = await pool!.query<{ dit: string }>(
      `select e.journal || ' ' || e.status || ' ' || string_agg(l.account_code || ' ' || l.debit
                || '/' || l.credit || coalesce(' ' || l.tax_code, ''), ' · ' order by l.ordinal) as dit
         from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
        where e.id = any($1::uuid[]) group by e.id, e.journal, e.status
        order by array_position($1::uuid[], e.id)`,
      [ids],
    );
    return rows.map((r) => r.dit);
  };
  const lettrees = async (...cles: Cle[]) => {
    const { rows } = await pool!.query<{ n: number }>(
      `select count(*)::int as n from banque.lettrage_etat t
         join banque.releve_lignes l on l.id = t.ligne_id and l.status = 'rapprochee'
        where t.active and t.ligne_id = any($1::uuid[])`,
      [cles.map(id)],
    );
    return rows[0]!.n;
  };

  before(async () => {
    s = await monterUneSociete(`banque-${Date.now()}`);
    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      "2026-10-10",
    )) as Array<{ code: string; tresorerieAccount: string | null }>;
    banque = moyens.find(
      (m) =>
        m.tresorerieAccount &&
        moyens.filter((x) => x.tresorerieAccount === m.tresorerieAccount).length > 1,
    )!.tresorerieAccount!;
    const compteId = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque essai",
      devise: "TND",
      accountCode: banque,
    })) as string;
    const m = Date.now();
    await s.fait("expert", "banque.importLines", {
      tenantId: s.pme,
      compteId,
      batchId: `banque-${m}`,
      lines: Object.values(RELEVE).map(([at, label, montant], i) => ({
        at,
        label,
        montant,
        reference: null,
        idempotencyKey: `b-${m}-${i}`,
      })),
    });
    for (const l of (await s.fait("expert", "banque.lines", s.pme, compteId)) as Array<{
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

  it("chaque libellé présélectionne sa nature ; ce qu'on ne sait pas reste à dire", async () => {
    const attendu: Array<[Cle, string | null]> = [
      ["frais", "frais"],
      ["sms", "frais"],
      ["tvaSeule", "frais"],
      ["agios", "interets"],
      ["pret", "pret"],
      ["cnss", "cotisations"],
      ["salaires", "salaires"],
      ["interne", "interne"],
      ["impot", "impots"],
      ["divers", null],
    ];
    for (const [cle, code] of attendu) {
      const e = await lire(cle);
      assert.equal(e!.reconnue, code, cle);
      assert.deepEqual(
        e!.natures.map((n) => n.code),
        ["frais", "interets", "pret", "cotisations", "impots", "salaires", "interne", "autre"],
      );
      assert.equal(e!.banque.compte, banque);
    }
    const e = await lire("impot");
    assert.equal(nature(e).lignes[0]!.account_code, "");
    assert.deepEqual(
      nature(await lire("pret")).lignes.map((l) => l.debit),
      ["", "", ""],
    );
  });

  it("le compte suit la nature du frais", async () => {
    const compteDe = async (role: string) =>
      (
        await pool!.query<{ account_code: string }>(
          `select account_code from ref.role_bindings where role_code = $1 and pack_version_id = $2`,
          [role, s.pack],
        )
      ).rows[0]!.account_code;
    const compteLu = async (cle: Cle) => nature(await lire(cle)).lignes[0]!.account_code;
    for (const [cle, role] of [
      ["frais", "AUTRES_FRAIS_BANCAIRES"],
      ["effets", "FRAIS_SUR_EFFETS"],
      ["coffre", "LOCATION_DE_COFFRES"],
      ["agios", "INTERETS_BANCAIRES"],
      ["pret", "EMPRUNT_COURANT"],
    ] as const)
      assert.equal(await compteLu(cle), await compteDe(role), cle);
    // Les autres natures gardent le compte du modèle, même quand le libellé est précis.
    assert.equal(
      nature(await lire("effets"), "interets").lignes[0]!.account_code,
      await compteDe("INTERETS_BANCAIRES"),
    );
  });

  it("une entrée, ou la PME d'un dossier confié : rien ne s'écrit d'ici", async () => {
    assert.equal(await lire("rembourses"), null);
    assert.equal(await lire("agios", "amel"), null);
    const lignesDesAgios = nature(await lire("agios")).lignes;
    await assert.rejects(
      inscrire("agios", "interets", lignesDesAgios, "amel"),
      /ecriture_impossible/,
    );
  });

  it("la TVA mariée s'ouvre sur ses frais, et les deux s'inscrivent en un geste", async () => {
    const e = await lire("tva");
    assert.equal(e!.ligneId, id("frais"));
    assert.deepEqual(e!.mariee, { ligneId: id("tva"), montant: "4.180" });
    const n = nature(e);
    assert.deepEqual(n.variantes, []);
    const [compteFrais, compteTva] = n.lignes.map((l) => l.account_code);
    assert.equal(compteTva, e!.compteDeTva);
    // La TVA ne s'inscrit pas sur le montant des frais : chaque ligne du relevé a son équilibre.
    await assert.rejects(
      inscrire("frais", "frais", [
        { ...n.lignes[0]!, debit: "23.000" },
        { ...n.lignes[1]!, debit: "3.180" },
      ]),
      /desequilibre/,
    );
    assert.equal(await lettrees("frais", "tva"), 0);
    const ids = await inscrire("frais", "frais", n.lignes);
    assert.deepEqual(await enBase(ids), [
      `BQ booked ${compteFrais} 22.000/0.000 TVA19 · ${banque} 0.000/22.000`,
      `BQ booked ${compteTva} 4.180/0.000 TVA19 · ${banque} 0.000/4.180`,
    ]);
    assert.equal(await lettrees("frais", "tva"), 2);
    // Rien ne s'inscrit deux fois.
    assert.equal(await lire("frais"), null);
    await assert.rejects(inscrire("frais", "frais", n.lignes), /ecriture_impossible/);
  });

  it("une commission sans sa TVA attend la taxe, puis se partage au taux du pack", async () => {
    const n = nature(await lire("sms"));
    assert.equal(n.taxe, null);
    assert.deepEqual(
      n.variantes.map((v) => v.code),
      ["TVA19", "EXO"],
    );
    await assert.rejects(inscrire("sms", "frais", n.lignes), /taxe_tva/);
    await assert.rejects(
      inscrire("sms", "frais", [{ ...n.lignes[0]!, tax_code: "INCONNU" }]),
      /refus\.ecriture\.taxe$/,
    );
    const ids = await inscrire("sms", "frais", n.variantes[0]!.lignes);
    assert.match((await enBase(ids))[0]!, /12\.605\/0\.000 TVA19 · .* 2\.395\/0\.000 TVA19 · /);
    assert.equal(await lettrees("sms"), 1);
  });

  it("une échéance se répartit en principal et intérêts, à l'équilibre exact", async () => {
    // La part reclassée à la clôture, le principal de l'année, les intérêts : ici tout est reclassé,
    // la ligne sans objet se retire.
    const [principal, , interets] = nature(await lire("pret")).lignes;
    await assert.rejects(
      inscrire("pret", "pret", [principal!, interets!]),
      /refus\.ecriture\.sens/,
    );
    const ids = await inscrire("pret", "pret", [
      { ...principal!, debit: "1 640,500" },
      { ...interets!, debit: "209.500" },
    ]);
    assert.deepEqual(await enBase(ids), [
      `BQ booked ${principal!.account_code} 1640.500/0.000 · ${interets!.account_code} 209.500/0.000 · ${banque} 0.000/1850.000`,
    ]);
  });

  it("cotisations, salaires, virement interne, intérêts : une ligne, lettrée", async () => {
    for (const cle of ["cnss", "salaires", "interne", "agios"] as const) {
      const e = await lire(cle);
      const ids = await inscrire(cle, e!.reconnue!, nature(e).lignes);
      assert.equal(ids.length, 1, cle);
      assert.equal(await lettrees(cle), 1, cle);
    }
  });

  it("un impôt attend son compte ; un compte hors du plan est refusé et rien ne reste", async () => {
    const [l] = nature(await lire("impot")).lignes;
    await assert.rejects(inscrire("impot", "impots", [l!]), /refus\.ecriture\.compte/);
    await assert.rejects(
      inscrire("impot", "impots", [{ ...l!, account_code: "999999" }]),
      /compte_hors_plan/,
    );
    assert.equal(await lettrees("impot"), 0);
    const compteDeTva = (await lire("impot"))!.compteDeTva!;
    await assert.rejects(
      inscrire("divers", "autre", [
        { ...l!, ligneId: id("divers"), account_code: compteDeTva, debit: "40.000" },
      ]),
      /taxe_tva/,
    );
    await assert.rejects(inscrire("divers", "inconnue", []), /ecriture_nature/);
  });

  it("une ligne d'une autre sortie ne se glisse pas dans l'écriture", async () => {
    const [l] = nature(await lire("divers"), "autre").lignes;
    await assert.rejects(
      inscrire("divers", "autre", [{ ...l!, account_code: "651", ligneId: id("impot") }]),
      /refus\.ecriture\.saisie/,
    );
  });

  it("la porte refuse une écriture qui ne solde pas la sortie sur le compte de la banque", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [s.gens.expert.id]);
      await assert.rejects(
        db.query(`select public.banque_ecriture_inscrire($1, 'autre', $2::jsonb, $3)`, [
          id("divers"),
          JSON.stringify([
            { account_code: "651", debit: "40.000", credit: "0" },
            { account_code: "401", debit: "0", credit: "40.000" },
          ]),
          s.pack,
        ]),
        /refus\.banque\.ecriture_lignes/,
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
