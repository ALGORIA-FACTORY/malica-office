/**
 * Une ligne du relevé s'écrit et se lettre en un geste (décision du dirigeant, 24 décembre 2026).
 * Une ligne sans vis-à-vis s'inscrit au journal de banque selon sa nature, et se lettre ; une commission et sa TVA, prouvée par un taux du pack, s'inscrivent ensemble. Ce que
 * Malica ne sait pas (la part d'intérêts, la taxe d'une commission seule, le compte d'un impôt)
 * reste au comptable. Depuis le 28 décembre 2026 : une entrée s'inscrit aussi, une ligne inscrite
 * se corrige, et un choix se retient pour les prochaines lignes du même libellé.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-ligne-du-releve-s-ecrit-et-se-lettre.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { LigneDEcritureBancaire } from "@malica/socle/engines/banque/ecriture-de-ligne";
import type {
  EcritureAInscrire,
  EcritureDeLigne,
  FamilleBancaire,
  LigneInscrite,
} from "@malica/socle/ports/repositories";
import { reconnaitre } from "@malica/socle/engines/banque/frais-de-ligne";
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
  loyer: ["2026-10-19", "PRLV IMMOBILIERE NORVALINE 10/2026", "-900.000"],
  loyerSuivant: ["2026-10-18", "PRLV IMMOBILIERE NORVALINE 11/2026", "-900.000"],
  general: ["2026-10-17", "VIR RECU", "500.000"],
  effets: ["2026-10-21", "COMMISSION SUR EFFETS REMIS", "-9.000"],
  tvaDuMois: ["2026-10-16", "TVA SEPTEMBRE 2026 RECETTE DES FINANCES", "-12450.000"],
  tvaDuTrimestre: ["2026-10-15", "TVA T3 2026", "-5120.000"],
  commissionDuJour: ["2026-10-14", "COMMISSION VIREMENT", "-10.000"],
  tvaDuJour: ["2026-10-14", "TVA 19%", "-1.900"],
  coffre: ["2026-10-20", "FRAIS LOCATION COFFRE", "-60.000"],
} as const;
type Cle = keyof typeof RELEVE;

describe("une ligne du relevé s'écrit et se lettre", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let banque: string;
  let periode: { compteId: string; from: string; to: string };
  const lignes = new Map<string, string>();
  const id = (cle: Cle) => lignes.get(`${RELEVE[cle][0]} ${RELEVE[cle][1]}`)!;
  const lire = async (cle: Cle, code: string | null = null, qui: "expert" | "amel" = "expert") =>
    (await s.fait(qui, "banque.ecritureDeLigne", id(cle), code)) as EcritureDeLigne | null;
  const inscrire = (
    cle: Cle,
    code: string,
    l: LigneDEcritureBancaire[],
    {
      qui = "expert",
      geste = "inscrireLaLigne",
      ...reste
    }: Partial<EcritureAInscrire> & {
      qui?: "expert" | "amel";
      geste?: "inscrireLaLigne" | "corrigerLaLigne";
    } = {},
  ) =>
    s.fait(qui, `banque.${geste}`, {
      ligneId: id(cle),
      nature: code,
      operation: null,
      lignes: l,
      retenir: false,
      ...reste,
    } satisfies EcritureAInscrire) as Promise<string[]>;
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
    periode = { compteId, from: "2026-10-01", to: "2026-10-31" };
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
      ["frais", "frais_tenue_de_compte"],
      ["sms", "frais_banque_a_distance"],
      ["tvaSeule", "frais_taxe_seule"],
      ["rembourses", "frais_remise"],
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
      assert.equal(e!.nature?.code ?? null, code, cle);
      assert.equal(e!.banque.compte, banque);
    }
    const e = await lire("impot");
    assert.equal(e!.nature!.lignes[0]!.account_code, "");
    assert.deepEqual(
      (await lire("pret"))!.nature!.lignes.map((l) => l.debit),
      ["", "", ""],
    );
  });

  it("la TVA payée à la recette des finances n'est pas une TVA sur commissions", async () => {
    const familles = (await s.fait("expert", "banque.familles", "fr")) as FamilleBancaire[];
    const familleDe = async (cle: Cle) => {
      const code = (await lire(cle))!.nature?.code;
      return familles.find((f) => f.axe === "motif" && f.choix.some((c) => c.code === code))?.code;
    };
    assert.equal(await familleDe("tvaSeule"), await familleDe("frais"));
    assert.notEqual(await familleDe("tvaDuMois"), await familleDe("frais"));
    const e = await lire("tvaDuMois");
    assert.equal(
      e!.nature?.lignes.some((l) => l.account_code === e!.compteDeTva) ?? false,
      false,
      "la TVA due à l'État ne se porte pas en TVA déductible",
    );
  });

  it("aucune forme d'un paiement de TVA à l'État n'est un frais, même un jour de commission", async () => {
    const { rows: libelles } = await pool!.query<{ motif: string }>(
      `select motif from ref.libelles_de_frais_bancaires order by rang`,
    );
    const reconnus = [
      "TVA T3 2026",
      "TVA 3T 2026",
      "TVA 112026",
      "T.V.A. 10 2026",
      "TVA 2026/11",
      "TVA 11/2026",
      "T.V.A. SEPTEMBRE 2026",
      "TVA RECETTE TUNIS",
      "TVA A PAYER",
      "TVA DGI",
      "TVA NOV26",
      "TVA T32026",
      "TVA/11/2026",
      "TVA 11 26",
      "TVA 1126",
      "TVA 3T2026",
      "TVA 2026",
      "TVA 19%",
      "TVA 19.00 %",
      "TVA 7.00%",
      "TVA 19 % S/OPERATION 0142",
      "TVA/COMMISSIONS",
      "T.V.A. SUR COMMISSION 10 2026",
    ].filter((label) => reconnaitre({ label, reference: null }, libelles));
    assert.deepEqual(reconnus, [
      "TVA 19%",
      "TVA 19.00 %",
      "TVA 7.00%",
      "TVA 19 % S/OPERATION 0142",
      "TVA/COMMISSIONS",
      "T.V.A. SUR COMMISSION 10 2026",
    ]);
    assert.equal((await lire("tvaDuTrimestre"))!.nature, null, "la ligne reste une question");
    assert.equal((await lire("commissionDuJour"))!.mariee?.ligneId, id("tvaDuJour"));
  });

  it("le compte suit la nature du frais", async () => {
    const compteDe = async (role: string) =>
      (
        await pool!.query<{ account_code: string }>(
          `select account_code from ref.role_bindings where role_code = $1 and pack_version_id = $2`,
          [role, s.pack],
        )
      ).rows[0]!.account_code;
    const compteLu = async (cle: Cle) => (await lire(cle))!.nature!.lignes[0]!.account_code;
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
      (await lire("effets", "interets"))!.nature!.lignes[0]!.account_code,
      await compteDe("INTERETS_BANCAIRES"),
    );
  });

  it("la PME d'un dossier confié : rien ne s'écrit d'ici", async () => {
    assert.equal(await lire("agios", null, "amel"), null);
    assert.deepEqual(await s.fait("amel", "banque.propositions", periode), []);
    const lignesDesAgios = (await lire("agios"))!.nature!.lignes;
    await assert.rejects(
      inscrire("agios", "interets", lignesDesAgios, { qui: "amel" }),
      /ecriture_impossible/,
    );
  });

  it("la TVA mariée s'ouvre sur ses frais, et les deux s'inscrivent en un geste", async () => {
    const e = await lire("tva");
    assert.equal(e!.ligneId, id("frais"));
    assert.deepEqual(e!.mariee, { ligneId: id("tva"), montant: "4.180" });
    const n = e!.nature!;
    assert.deepEqual(n.variantes, []);
    const [compteFrais, compteTva] = n.lignes.map((l) => l.account_code);
    assert.equal(compteTva, e!.compteDeTva);
    // La TVA ne s'inscrit pas sur le montant des frais : chaque ligne du relevé a son équilibre.
    await assert.rejects(
      inscrire("frais", "frais_tenue_de_compte", [
        { ...n.lignes[0]!, debit: "23.000" },
        { ...n.lignes[1]!, debit: "3.180" },
      ]),
      /desequilibre/,
    );
    assert.equal(await lettrees("frais", "tva"), 0);
    const ids = await inscrire("frais", "frais_tenue_de_compte", n.lignes);
    assert.deepEqual(await enBase(ids), [
      `BQ booked ${compteFrais} 22.000/0.000 TVA19 · ${banque} 0.000/22.000`,
      `BQ booked ${compteTva} 4.180/0.000 TVA19 · ${banque} 0.000/4.180`,
    ]);
    assert.equal(await lettrees("frais", "tva"), 2);
    // Rien ne s'inscrit deux fois.
    await assert.rejects(
      inscrire("frais", "frais_tenue_de_compte", n.lignes),
      /ligne_deja_lettree/,
    );
  });

  it("une commission sans sa TVA attend la taxe, puis se partage au taux du pack", async () => {
    const n = (await lire("sms"))!.nature!;
    assert.equal(n.taxe, null);
    assert.deepEqual(
      n.variantes.map((v) => v.code),
      ["TVA19", "EXO", "SANSTVA", "TVAND"],
    );
    await assert.rejects(inscrire("sms", "frais_banque_a_distance", n.lignes), /taxe_tva/);
    await assert.rejects(
      inscrire("sms", "frais_banque_a_distance", [{ ...n.lignes[0]!, tax_code: "INCONNU" }]),
      /refus\.ecriture\.taxe$/,
    );
    const ids = await inscrire("sms", "frais_banque_a_distance", n.variantes[0]!.lignes);
    assert.match((await enBase(ids))[0]!, /12\.605\/0\.000 TVA19 · .* 2\.395\/0\.000 TVA19 · /);
    assert.equal(await lettrees("sms"), 1);
  });

  it("une échéance se répartit en principal et intérêts, à l'équilibre exact", async () => {
    // La part reclassée à la clôture, le principal de l'année, les intérêts : ici tout est reclassé,
    // la ligne sans objet se retire.
    const [principal, , interets] = (await lire("pret"))!.nature!.lignes;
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
      const ids = await inscrire(cle, e!.nature!.code, e!.nature!.lignes);
      assert.equal(ids.length, 1, cle);
      assert.equal(await lettrees(cle), 1, cle);
    }
  });

  it("un impôt attend son compte ; un compte hors du plan est refusé et rien ne reste", async () => {
    const [l] = (await lire("impot"))!.nature!.lignes;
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

  it("les familles se lisent dans la langue, et couvrent les deux axes", async () => {
    const familles = (await s.fait("expert", "banque.familles", "ar")) as FamilleBancaire[];
    const axes = (axe: FamilleBancaire["axe"]) => familles.filter((f) => f.axe === axe);
    assert.equal(axes("motif").length, 24);
    assert.equal(axes("operation").length, 24);
    for (const f of familles)
      for (const x of [f, ...f.choix]) assert.match(x.libelle, /\p{Script=Arabic}/u, x.code);
    assert.ok(axes("motif").some((f) => f.choix.some((c) => c.frequentePour === "credit")));
  });

  it("une entrée s'inscrit, au débit de la banque", async () => {
    const e = await lire("rembourses");
    assert.equal(e!.sens, "credit");
    const exonere = e!.nature!.variantes.find((v) => v.code === "EXO")!.lignes;
    const ids = await inscrire("rembourses", "frais_remise", exonere);
    assert.deepEqual(await enBase(ids), [
      `BQ booked ${exonere[0]!.account_code} 0.000/22.000 EXO · ${banque} 22.000/0.000`,
    ]);
    // Une sous-famille de sortie ne se choisit pas sur une entrée.
    assert.equal((await lire("general", "salaires"))!.nature, null);
    await assert.rejects(inscrire("general", "salaires", []), /ecriture_nature/);
  });

  it("un choix se retient au libellé, se propose à la ligne suivante, puis s'oublie", async () => {
    const e = await lire("loyer", "charges_loyer");
    const compte = e!.nature!.lignes[0]!.account_code;
    assert.ok(compte);
    assert.equal(e!.cle, "PRLV IMMOBILIERE NORVALINE");
    // Un compte plus précis que celui du rôle : c'est lui qui se retient.
    const { rows } = await pool!.query<{ code: string }>(
      `select account_code as code from plan_comptable_v
        where account_code <> $1 and account_code like left($1, 2) || '%' and not ferme
          and length(account_code) >= length($1)
        order by account_code limit 1`,
      [compte],
    );
    const choisi = rows[0]!.code;
    await inscrire(
      "loyer",
      "charges_loyer",
      e!.nature!.lignes.map((l) => ({ ...l, account_code: choisi })),
      { retenir: true, operation: "B05.01" },
    );
    const propositions = (await s.fait(
      "expert",
      "banque.propositions",
      periode,
    )) as EcritureDeLigne[];
    const suivante = propositions.find((p) => p.ligneId === id("loyerSuivant"))!;
    assert.ok(suivante.appris);
    assert.equal(suivante.nature!.code, "charges_loyer");
    assert.equal(suivante.operation, "B05.01");
    assert.equal(suivante.nature!.lignes[0]!.account_code, choisi);

    await s.fait("expert", "banque.oublierLeChoix", {
      tenantId: s.pme,
      sens: "debit",
      cle: suivante.cle,
    });
    const oubliee = await lire("loyerSuivant");
    assert.equal(oubliee!.appris, null);
    assert.equal(oubliee!.nature, null);
    // « VIR RECU » ne distingue personne.
    assert.equal((await lire("general"))!.cle, null);
  });

  it("une ligne inscrite se corrige : contre-passée, réinscrite, lettrée", async () => {
    const e = await lire("frais");
    assert.deepEqual(
      e!.nature!.lignes.map((l) => [l.ligneId, l.debit, l.tax_code]),
      [
        [id("frais"), "22.000", "TVA19"],
        [id("tva"), "4.180", "TVA19"],
      ],
    );
    // La nouvelle sous-famille ne porte pas de taxe : la ligne de TVA redevient une question.
    const nouvelle = await lire("frais", "interets");
    assert.equal(nouvelle!.mariee, null);
    const ids = await inscrire("frais", "interets", nouvelle!.nature!.lignes, {
      geste: "corrigerLaLigne",
    });
    assert.equal(ids.length, 1);
    assert.equal(await lettrees("frais"), 1);
    assert.equal(await lettrees("tva"), 0);
    assert.equal((await lire("tva"))!.nature!.code, "frais_taxe_seule");

    const inscrites = (
      (await s.fait("expert", "banque.inscrites", periode.compteId)) as LigneInscrite[]
    ).filter((i) => i.ligneId === id("frais"));
    assert.deepEqual(
      inscrites.map((i) => [i.nature, i.vivante]),
      [
        ["frais_tenue_de_compte", false],
        ["interets", true],
      ],
    );
    const { rows } = await pool!.query<{ remplace: string; reste: string }>(
      `select e.remplace_ecriture_id as remplace,
              (select sum(l.debit - l.credit)::text from socle.ecriture_lignes l
                 join socle.ecritures x on x.id = l.ecriture_id
                where e.remplace_ecriture_id in (x.id, x.reverses_id) and l.account_code = $2) as reste
         from banque.ecritures_de_ligne e where e.ecriture_id = $1`,
      [ids[0], banque],
    );
    assert.equal(rows[0]!.remplace, inscrites[0]!.ecritureId);
    assert.equal(Number(rows[0]!.reste), 0);
  });

  it("une correction refusée laisse l'ancienne écriture en place", async () => {
    await assert.rejects(
      inscrire("agios", "autre", [], { geste: "corrigerLaLigne" }),
      /refus\.ecriture/,
    );
    assert.equal(await lettrees("agios"), 1);
    await assert.rejects(
      inscrire("divers", "autre", [], { geste: "corrigerLaLigne" }),
      /rien_a_corriger/,
    );
  });

  it("une ligne d'une autre sortie ne se glisse pas dans l'écriture", async () => {
    const [l] = (await lire("divers", "autre"))!.nature!.lignes;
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
