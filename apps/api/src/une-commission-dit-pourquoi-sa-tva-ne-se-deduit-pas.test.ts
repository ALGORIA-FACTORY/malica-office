/**
 * Une commission prise sur le compte est un achat : sa TVA peut rester au coût, et le motif se dit
 * alors comme pour une facture. Une entrée d'argent ne reçoit jamais un code réservé aux achats.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-commission-dit-pourquoi-sa-tva-ne-se-deduit-pas.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { EcritureAInscrire, EcritureDeLigne } from "@malica/socle/ports/repositories";
import pg from "pg";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

const RELEVE = {
  sms: ["2026-10-30", "COMMISSION SMS", "-15.000"],
  coffre: ["2026-10-29", "FRAIS LOCATION COFFRE", "-60.000"],
  rembourses: ["2026-10-28", "FRAIS REMBOURSES", "22.000"],
  coffreSuivant: ["2026-10-20", "FRAIS LOCATION COFFRE", "-61.000"],
} as const;
type Cle = keyof typeof RELEVE;
const AU_COUT = "TVAND";
const SANS_TVA = "SANSTVA";
const MOTIF = "HORS_EXPLOITATION";
const AUTRE_MOTIF = "PIECE_NON_CONFORME";

describe("une commission dit pourquoi sa TVA ne se déduit pas", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  const lignes = new Map<string, string>();
  const id = (cle: Cle) => lignes.get(`${RELEVE[cle][0]} ${RELEVE[cle][1]}`)!;
  const lire = async (cle: Cle) =>
    (await s.fait("expert", "banque.ecritureDeLigne", id(cle), null)) as EcritureDeLigne;
  const inscrire = async (
    cle: Cle,
    changer: Partial<EcritureAInscrire["lignes"][number]>,
    reste: { corriger?: boolean; retenir?: boolean } = {},
  ) => {
    const e = await lire(cle);
    const nature = e.nature!;
    const depart = nature.variantes.find((v) => v.code === changer.tax_code)?.lignes;
    return (await s.fait(
      "expert",
      reste.corriger ? "banque.corrigerLaLigne" : "banque.inscrireLaLigne",
      {
        ligneId: e.ligneId,
        nature: nature.code,
        operation: null,
        lignes: (depart ?? nature.lignes).map((l) => ({ ...l, ...changer })),
        retenir: reste.retenir ?? false,
      } satisfies EcritureAInscrire,
    )) as string[];
  };
  /** Ce que la comptabilité relit du coût d'une écriture, à travers ses propres droits. */
  const auCout = async (ecriture: string) => {
    const c = await pool!.connect();
    try {
      await c.query("begin");
      await c.query(
        `select set_config('request.jwt.claims', json_build_object('sub',
           (select booked_by from socle.ecritures where id = $1), 'role', 'authenticated')::text, true)`,
        [ecriture],
      );
      const { rows } = await c.query<{ ordinal: number; motif: string; taxe: boolean }>(
        "select ordinal, motif, taxe from app.tva_au_cout_des_ecritures(array[$1::uuid])",
        [ecriture],
      );
      return rows;
    } finally {
      await c.query("rollback");
      c.release();
    }
  };

  before(async () => {
    s = await monterUneSociete(`commission-${Date.now()}`);
    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      "2026-10-10",
    )) as Array<{ code: string; tresorerieAccount: string | null }>;
    const compteId = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque essai",
      devise: "TND",
      accountCode: moyens.find((m) => m.code === "virement")!.tresorerieAccount!,
    })) as string;
    const m = Date.now();
    await s.fait("expert", "banque.importLines", {
      tenantId: s.pme,
      compteId,
      batchId: `commission-${m}`,
      lines: Object.values(RELEVE).map(([at, label, montant], i) => ({
        at,
        label,
        montant,
        reference: null,
        idempotencyKey: `c-${m}-${i}`,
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

  it("offre les codes d'achat à une commission, jamais à de l'argent qui entre", async () => {
    const codes = async (cle: Cle) => (await lire(cle)).nature!.variantes.map((v) => v.code);
    for (const code of [AU_COUT, SANS_TVA])
      assert.ok((await codes("sms")).includes(code), `${code} manque à la commission`);
    const entree = await codes("rembourses");
    assert.ok(entree.length > 0);
    assert.ok(!entree.includes(AU_COUT) && !entree.includes(SANS_TVA));
    await assert.rejects(
      inscrire("rembourses", { tax_code: SANS_TVA }),
      /refus\.ecriture\.taxe_sens/,
    );
  });

  it("exige le motif, un motif connu, et jamais au compte de la TVA", async () => {
    await assert.rejects(inscrire("sms", { tax_code: AU_COUT }), /refus\.ecriture\.taxe_motif/);
    await assert.rejects(
      inscrire("sms", { tax_code: AU_COUT, motif_tva: "INCONNU" }),
      /refus\.ecriture\.taxe_motif/,
    );
    const { compteDeTva } = await lire("sms");
    await assert.rejects(
      inscrire("sms", { tax_code: AU_COUT, motif_tva: MOTIF, account_code: compteDeTva! }),
      /refus\.ecriture\.taxe_tva/,
    );
  });

  it("garde le motif avec l'écriture, et le rend à qui la corrige", async () => {
    const [ecriture] = await inscrire("sms", { tax_code: AU_COUT, motif_tva: MOTIF });
    assert.deepEqual(await auCout(ecriture!), [{ ordinal: 1, motif: MOTIF, taxe: false }]);
    const relue = (await lire("sms")).nature!.lignes;
    assert.deepEqual(
      relue.map((l) => [l.debit, l.tax_code, l.motif_tva]),
      [["15.000", AU_COUT, MOTIF]],
    );
    const [corrigee] = await inscrire(
      "sms",
      { tax_code: AU_COUT, motif_tva: AUTRE_MOTIF },
      { corriger: true },
    );
    assert.deepEqual(await auCout(corrigee!), [{ ordinal: 1, motif: AUTRE_MOTIF, taxe: false }]);
  });

  it("un achat sans TVA s'inscrit sans motif", async () => {
    const [ecriture] = await inscrire("coffreSuivant", { tax_code: SANS_TVA });
    assert.deepEqual(await auCout(ecriture!), []);
  });

  it("retient le choix, et redemande la taxe quand elle attend un motif", async () => {
    const e = await lire("coffre");
    await inscrire("coffre", { tax_code: AU_COUT, motif_tva: MOTIF }, { retenir: true });
    const { rows } = await pool!.query<{ nature_code: string; tax_code: string | null }>(
      "select nature_code, tax_code from banque.choix_retenus where tenant_id = $1",
      [s.pme],
    );
    assert.deepEqual(rows, [{ nature_code: e.nature!.code, tax_code: null }]);
  });
});
