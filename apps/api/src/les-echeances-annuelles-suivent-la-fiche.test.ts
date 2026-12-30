/**
 * Les échéances annuelles suivent la fiche du dossier : comptées depuis la clôture ou fixées au
 * calendrier civil, une seule déclaration de revenus par personne, et « à préciser » quand la fiche
 * ne sait pas répondre. Le calendrier de la comptabilité compte les mêmes dossiers.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-echeances-annuelles-suivent-la-fiche.test.ts
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import type { ObligationDuCalendrier } from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentite } from "./db.ts";

interface Ligne {
  kind: string;
  period: string;
  legale: string;
  retenue: string;
  retard_des: string | null;
  status: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Le jour voulu, `n` mois après le mois de `date` ; son dernier jour s'il est plus court. */
const apres = (date: string, n: number, jour: number) => {
  const [a, m] = date.split("-").map(Number) as [number, number];
  const dernier = new Date(Date.UTC(a, m + n, 0)).getUTCDate();
  return iso(new Date(Date.UTC(a, m - 1 + n, Math.min(jour, dernier))));
};

describe("les échéances annuelles", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let jour: string;

  const fiche = (champs: Record<string, unknown>) =>
    s.fait("expert", "identite.etablirFiche", {
      tenantId: s.pme,
      regimeImposition: null,
      regimeTva: "assujetti",
      debutActivite: null,
      clotureExercice: null,
      formeJuridique: null,
      modeDepot: "electronique",
      source: "saisie",
      ...champs,
    });
  const deriver = () =>
    sousIdentite(s.gens.expert.id, async (db) => {
      const { rows } = await db.query<{ r: { raison: string | null } }>(
        `select public.echeances_deriver($1) as r`,
        [s.pme],
      );
      return rows[0]!.r.raison;
    });
  /** Tout ce qui n'est ni mensuel ni trimestriel. */
  const annuelles = async () => {
    const { rows } = await s.admin.query<Ligne>(
      `select e.kind, e.period, e.date_legale::text as legale, e.due_date::text as retenue,
              e.retard_des::text, e.status
         from schedule.echeances e
         join ref.fiscal_obligations o on o.code = e.kind and o.jurisdiction = 'TN'
        where e.tenant_id = $1 and o.periodicite not in ('mensuelle', 'trimestrielle')
        order by e.date_legale, e.kind`,
      [s.pme],
    );
    return rows;
  };
  const avec = async (champs: Record<string, unknown>) => {
    await fiche(champs);
    const raison = await deriver();
    return { raison, lignes: await annuelles() };
  };
  const codes = (lignes: Ligne[]) => [...new Set(lignes.map((l) => l.kind))].sort();
  const calendrier = async () =>
    (await s.fait(
      "expert",
      "parametrage.calendrierCabinet",
      s.cabinet,
      Number(jour.slice(0, 4)),
      "*",
    )) as ObligationDuCalendrier[];
  /** Les dates qu'une clôture donne dans la fenêtre : du début du mois à un an. */
  const attendues = (cloture: string, mois: number[], leJour: number) => {
    const annee = Number(jour.slice(0, 4));
    const debut = `${jour.slice(0, 7)}-01`;
    const [a, m, j] = jour.split("-").map(Number) as [number, number, number];
    const fin = iso(new Date(Date.UTC(a + 1, m - 1, j)));
    return [annee - 2, annee - 1, annee, annee + 1]
      .flatMap((x) => mois.map((n) => apres(`${x}-${cloture}`, n, leJour)))
      .filter((d) => d >= debut && d <= fin)
      .sort();
  };

  before(async () => {
    s = await monterUneSociete(`annuelles-${Date.now()}`);
    const { rows } = await s.admin.query<{ j: string }>(
      `select plateforme.jour_de_la_plateforme()::text as j`,
    );
    jour = rows[0]!.j;
  });
  beforeEach(() => s.admin.query(`delete from schedule.echeances where tenant_id = $1`, [s.pme]));
  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("les exemples de la règle tombent à leur date, report compris", async () => {
    const exemples: Array<[string, string, string]> = [
      // code, date légale, date retenue ; clôture au 31/12/2026, puis au 30/06/2026.
      ["IS_PM", "2027-03-25", "2027-03-25"],
      ["IS_PM_PROV", "2027-06-25", "2027-06-25"],
      ["ACOMPTE_PM", "2027-09-28", "2027-09-28"],
      ["ACOMPTE_PP", "2027-09-25", "2027-09-27"],
      ["AGO_COMPTES", "2027-06-30", "2027-06-30"],
      ["AGO_COMPTES_SUARL", "2027-03-31", "2027-03-31"],
      ["RNE_ETATS_FINANCIERS", "2027-07-31", "2027-07-31"],
      ["IS_PM", "2026-09-25", "2026-09-25"],
      ["IS_PM_PROV", "2026-12-25", "2026-12-25"],
      ["ACOMPTE_PM", "2027-03-28", "2027-03-29"],
      ["IRPP_NONCAL", "2026-09-25", "2026-09-25"],
      ["RNE_ETATS_FINANCIERS", "2027-01-31", "2027-01-31"],
      // Dates civiles, revenus 2026.
      ["DECL_EMPLOYEUR", "2027-04-30", "2027-04-30"],
      ["IRPP_COMM", "2027-04-25", "2027-04-26"],
      ["IRPP_SERV", "2027-05-25", "2027-05-25"],
      ["IRPP_ARTIS", "2027-07-25", "2027-07-26"],
      ["IRPP_AGRI", "2027-08-25", "2027-08-25"],
      ["IRPP_SAL", "2027-12-05", "2027-12-06"],
      ["IRPP_RCM", "2027-02-25", "2027-02-25"],
      ["FORFAIT_OPT", "2027-10-25", "2027-10-25"],
    ];
    const { rows } = await s.admin.query<{
      code: string;
      jour: number;
      civils: number[] | null;
      apres: number[] | null;
      reporte: boolean;
    }>(
      `select code, echeance_jour as jour, echeance_mois as civils, mois_apres_cloture as apres,
              report_jour_ouvrable as reporte
         from app.obligations_derivables('TN', '2026-01-01', '2027-12-31')`,
    );
    for (const [code, legale, retenue] of exemples) {
      const o = rows.find((r) => r.code === code);
      assert.ok(o, code);
      const possibles = o.civils
        ? o.civils.map((m) => apres(`2027-${String(m).padStart(2, "0")}-01`, 0, o.jour))
        : ["2026-12-31", "2026-06-30"].flatMap((c) => o.apres!.map((n) => apres(c, n, o.jour)));
      assert.ok(possibles.includes(legale), `${code} : ${possibles.join(", ")}`);
      const { rows: jours } = await s.admin.query<{ d: string }>(
        `select app.jour_ouvrable('TN', $1::date)::text as d`,
        [legale],
      );
      assert.equal(o.reporte ? jours[0]!.d : legale, retenue, code);
    }
  });

  it("les dates du calendrier et les délais des paramètres disent la même chose", async () => {
    const { rows: p } = await s.admin.query<{ code: string; n: string | null; t: string | null }>(
      `select code, valeur_num::text as n, valeur_texte as t from ref.fiscal_parameters
        where jurisdiction = 'TN' and valid_to is null`,
    );
    const { rows: o } = await s.admin.query<{
      code: string;
      jour: number;
      civils: number[] | null;
      apres: number[] | null;
    }>(
      `select code, echeance_jour as jour, echeance_mois as civils, mois_apres_cloture as apres
         from ref.fiscal_obligations where jurisdiction = 'TN' and valid_to is null`,
    );
    const parametre = (code: string) => p.find((x) => x.code === code)!;
    const regle = (code: string) => o.find((x) => x.code === code)!;
    const enToutesLettres = (d: number, m: number) =>
      new Intl.DateTimeFormat("fr", { day: "numeric", month: "long", timeZone: "UTC" }).format(
        new Date(Date.UTC(2027, m - 1, d)),
      );
    for (const [delai, code] of [
      ["RCM_FONCIER", "IRPP_RCM"],
      ["COMMERCANTS", "IRPP_COMM"],
      ["SERVICES", "IRPP_SERV"],
      ["ARTISANS", "IRPP_ARTIS"],
      ["AGRICOLE", "IRPP_AGRI"],
      ["SALARIES", "IRPP_SAL"],
    ] as const) {
      const r = regle(code);
      assert.equal(
        enToutesLettres(r.jour, r.civils![0]!),
        parametre(`DELAI_DECLARATION_IRPP_${delai}`).t,
        code,
      );
    }
    const is = regle("IS_PM");
    // Un exercice civil se clôt en décembre : le 3e mois qui suit est mars.
    assert.equal(enToutesLettres(is.jour, is.apres![0]!), parametre("DELAI_DECLARATION_IS").t);
    assert.equal(is.jour, Number(parametre("DELAI_DECLARATION_IS_EXERCICE_DECALE").n));
    for (const forme of ["PM", "PP"]) {
      const a = regle(`ACOMPTE_${forme}`);
      assert.equal(a.jour, Number(parametre(`ACOMPTES_ECHEANCES_${forme}`).n));
      assert.equal(a.apres!.length, Number(parametre("ACOMPTES_NOMBRE").n));
    }
    assert.equal(parametre("ACOMPTES_EXO_1ER_ARTISANS").t, "true");
    assert.deepEqual(regle("ACOMPTE_PP_ARTISANS").apres, regle("ACOMPTE_PP").apres!.slice(1));
    // Les catégories et les formes citées existent.
    const { rows: inconnues } = await s.admin.query(
      `select x.v from ref.fiscal_obligations f
         cross join lateral unnest(f.categories_irpp || f.formes_societe) x (v)
        where x.v not in (select code from ref.categories_irpp
                          union all select code from ref.formes_juridiques)`,
    );
    assert.deepEqual(inconnues, []);
  });

  for (const cloture of ["12-31", "06-30"])
    it(`une SARL qui clôt le ${cloture} : ses dates partent de sa clôture`, async () => {
      const { raison, lignes } = await avec({
        regimeImposition: "reel",
        formeJuridique: "morale",
        formeSociete: "SARL",
        commissaireAuxComptes: true,
        prixDeTransfert: false,
        clotureExercice: cloture,
      });
      assert.equal(raison, null);
      assert.deepEqual(codes(lignes), [
        "ACOMPTE_PM",
        "AGO_COMPTES",
        "DECL_EMPLOYEUR",
        "IS_PM",
        "IS_PM_PROV",
        "RNE_ETATS_FINANCIERS",
      ]);
      const de = (code: string) => lignes.filter((l) => l.kind === code).map((l) => l.legale);
      assert.deepEqual(de("IS_PM"), attendues(cloture, [3], 25));
      assert.deepEqual(de("IS_PM_PROV"), attendues(cloture, [6], 25));
      assert.deepEqual(de("ACOMPTE_PM"), attendues(cloture, [6, 9, 12], 28));
      assert.deepEqual(de("AGO_COMPTES"), attendues(cloture, [6], 31));
      assert.deepEqual(de("RNE_ETATS_FINANCIERS"), attendues(cloture, [7], 31));
      for (const l of lignes) {
        // La période : l'exercice déclaré, ou le mois quand il y a plusieurs dates par an.
        if (l.kind === "ACOMPTE_PM") assert.equal(l.period, l.legale.slice(0, 7));
        if (l.kind === "DECL_EMPLOYEUR")
          assert.equal(l.period, String(Number(l.legale.slice(0, 4)) - 1));
        // L'assemblée et le registre gardent leur date légale, même un jour chômé.
        if (/^(AGO|RNE)_/.test(l.kind)) assert.equal(l.retenue, l.legale);
      }
    });

  it("une SUARL approuve ses comptes en trois mois", async () => {
    const { lignes } = await avec({
      formeJuridique: "morale",
      formeSociete: "SUARL",
      clotureExercice: "12-31",
    });
    assert.ok(!codes(lignes).includes("AGO_COMPTES"));
    assert.deepEqual(
      lignes.filter((l) => l.kind === "AGO_COMPTES_SUARL").map((l) => l.legale),
      attendues("12-31", [3], 31),
    );
  });

  it("une société dont les associés paient l'impôt ne dépose ni déclaration ni acompte d'IS", async () => {
    const { lignes } = await avec({
      formeJuridique: "morale",
      formeSociete: "SNC",
      impositionSociete: "transparence",
      clotureExercice: "12-31",
    });
    assert.deepEqual(codes(lignes), [
      "AVANCE_SOC_PERSONNES",
      "DECL_EMPLOYEUR",
      "RNE_ETATS_FINANCIERS",
    ]);
  });

  for (const [categorie, code, acomptes] of [
    ["commerce", "IRPP_COMM", 3],
    ["services_industrie_bnc", "IRPP_SERV", 3],
    ["plusieurs", "IRPP_SERV", 3],
    ["artisanat", "IRPP_ARTIS", 2],
    ["agriculture_peche", "IRPP_AGRI", 0],
    ["salaires_pensions", "IRPP_SAL", 0],
    ["capitaux_foncier", "IRPP_RCM", 0],
  ] as const)
    it(`une personne physique, ${categorie} : ${code} seule, ${acomptes} acomptes`, async () => {
      const { raison, lignes } = await avec({
        regimeImposition: "reel",
        formeJuridique: "physique",
        categorieIrpp: categorie,
        clotureExercice: "12-31",
      });
      assert.equal(raison, null);
      assert.deepEqual(
        codes(lignes).filter((c) => c.startsWith("IRPP_")),
        [code],
      );
      const attendu =
        acomptes === 0 ? [] : attendues("12-31", acomptes === 2 ? [9, 12] : [6, 9, 12], 25);
      assert.deepEqual(
        lignes.filter((l) => l.kind.startsWith("ACOMPTE_")).map((l) => l.legale),
        attendu,
      );
      assert.ok(!codes(lignes).some((c) => c.startsWith("IS_") || c.startsWith("AGO_")));
    });

  it("au forfait : la même déclaration, aucun acompte, rien au registre", async () => {
    const { lignes } = await avec({
      regimeImposition: "forfaitaire",
      formeJuridique: "physique",
      categorieIrpp: "commerce",
      optionForfait: false,
      clotureExercice: "12-31",
    });
    assert.deepEqual(codes(lignes), ["DECL_EMPLOYEUR", "IRPP_COMM"]);
  });

  /** Ce que la fiche donne chaque mois et chaque trimestre, avec les mois où elle tombe. */
  const courantes = async (champs: Record<string, unknown>) => {
    await fiche(champs);
    await deriver();
    const { rows } = await s.admin.query<{ kind: string; periodicite: string; mois: number[] }>(
      `select e.kind, o.periodicite,
              array_agg(distinct extract(month from e.date_legale)::int) as mois
         from schedule.echeances e
         join ref.fiscal_obligations o on o.code = e.kind and o.jurisdiction = 'TN'
        where e.tenant_id = $1 and o.periodicite in ('mensuelle', 'trimestrielle')
          and o.document_type is not null
        group by 1, 2 order by 1`,
      [s.pme],
    );
    return rows;
  };
  const physique = { formeJuridique: "physique", categorieIrpp: "commerce" };

  it("au forfait : retenues et FOPROLOS au trimestre, ni TVA, ni TCL, ni TFP", async () => {
    // Au réel d'abord : le changement de régime retire ce qui ne vaut plus.
    const auReel = await courantes({ ...physique, regimeImposition: "reel" });
    assert.deepEqual(
      auReel.map((l) => l.kind),
      ["FOPROLOS_PP", "RS_PP", "TCL_PP", "TFP_PP", "TIMBRE_PP", "TVA_PP"],
    );
    const auForfait = await courantes({ ...physique, regimeImposition: "forfaitaire" });
    assert.deepEqual(
      auForfait.map((l) => [l.kind, l.periodicite]),
      [
        ["FOPROLOS_FORF_TRIM", "trimestrielle"],
        ["RS_FORF_TRIM", "trimestrielle"],
        ["TIMBRE_PP", "mensuelle"],
      ],
    );
    for (const l of auForfait.filter((x) => x.periodicite === "trimestrielle"))
      assert.ok(
        l.mois.every((m) => [1, 4, 7, 10].includes(m)),
        "le mois qui suit chaque trimestre civil",
      );
  });

  it("sans régime sur la fiche, la règle du mois reste : rien ne se perd", async () => {
    const lignes = await courantes({ ...physique, regimeImposition: null });
    assert.deepEqual(
      lignes.map((l) => l.kind),
      ["FOPROLOS_PP", "RS_PP", "TCL_PP", "TFP_PP", "TIMBRE_PP", "TVA_PP"],
    );
  });

  it("le calendrier ne montre active aucune obligation qui ne donne jamais d'échéance", async () => {
    const montrees = (await calendrier()).map((o) => o.code);
    const { rows } = await s.admin.query<{ code: string }>(
      `select code from ref.fiscal_obligations where jurisdiction = 'TN' and non_suivie is not null`,
    );
    assert.ok(rows.length > 0);
    for (const { code } of rows) assert.ok(!montrees.includes(code), code);
    // Dans une famille, une ligne sans forme, sans mode et sans régime cède toujours à celle qui en porte.
    const { rows: muettes } = await s.admin.query<{ code: string }>(
      `with suivies as (
         select * from app.obligations_derivables('TN', current_date, current_date + 365))
       select o.code
         from suivies o
        where o.forme_juridique is null and o.mode_depot is null and o.regime is null
          and exists (select 1 from suivies p
                       where p.code <> o.code
                         and split_part(p.code, '_', 1) = split_part(o.code, '_', 1)
                         and p.forme_juridique is not null)`,
    );
    assert.deepEqual(muettes, []);
  });

  it("un commerçant à l'exercice décalé : une date prudente, en retard seulement après la date civile", async () => {
    const { lignes } = await avec({
      regimeImposition: "reel",
      formeJuridique: "physique",
      categorieIrpp: "commerce",
      clotureExercice: "06-30",
    });
    const irpp = lignes.filter((l) => l.kind.startsWith("IRPP_"));
    assert.deepEqual([...new Set(irpp.map((l) => l.kind))], ["IRPP_NONCAL"]);
    assert.deepEqual(
      irpp.map((l) => l.legale),
      attendues("06-30", [3], 25),
    );
    for (const l of irpp) assert.ok(l.retard_des! >= `${Number(l.period) + 1}-04-25`);
    // Passée, elle n'est pas encore en retard ; la date civile passée aussi, elle l'est.
    const statutQuand = async (due: string, retard: string) => {
      await s.admin.query(
        `update schedule.echeances
            set date_legale = $2::date, due_date = $2::date, retard_des = $3::date,
                status = 'a_venir', period = '1999'
          where tenant_id = $1 and kind = 'IRPP_NONCAL'`,
        [s.pme, due, retard],
      );
      await deriver();
      const { rows } = await s.admin.query<{ status: string }>(
        `select status from schedule.echeances where tenant_id = $1 and period = '1999'`,
        [s.pme],
      );
      return rows[0]!.status;
    };
    assert.equal(await statutQuand("2020-09-25", "9999-01-01"), "a_venir");
    await s.admin.query(
      `delete from schedule.echeances where tenant_id = $1 and period <> '1999'`,
      [s.pme],
    );
    assert.equal(await statutQuand("2020-09-25", "2021-04-26"), "en_retard");
  });

  it("sans clôture, rien n'est supposé : les dates civiles restent, la raison se dit", async () => {
    const { raison, lignes } = await avec({
      formeJuridique: "morale",
      formeSociete: "SARL",
      clotureExercice: null,
    });
    assert.equal(raison, "fiche.cloture_absente");
    assert.deepEqual(codes(lignes), ["DECL_EMPLOYEUR"]);
  });

  it("sans catégorie de revenus, aucune déclaration de revenus : elle est à préciser", async () => {
    const { raison, lignes } = await avec({
      regimeImposition: "reel",
      formeJuridique: "physique",
      clotureExercice: "12-31",
    });
    assert.equal(raison, "fiche.categorie_irpp_absente");
    assert.ok(!codes(lignes).some((c) => c.startsWith("IRPP_")));
    const comm = (await calendrier()).find((o) => o.code === "IRPP_COMM")!;
    assert.deepEqual([comm.mandats, comm.aPreciser, comm.manque], [0, 1, ["categorie"]]);
  });

  it("le calendrier compte les dossiers que la dérivation sert, et eux seuls", async () => {
    const { lignes } = await avec({
      regimeImposition: "reel",
      formeJuridique: "morale",
      clotureExercice: "12-31",
      // Ce qu'une fiche ne dit pas garde sa valeur : la question se rouvre en la vidant.
      prixDeTransfert: null,
    });
    const vus = await calendrier();
    const annuelles = vus.filter(
      (o) => !o.propre && !["mensuelle", "trimestrielle"].includes(o.periodicite),
    );
    assert.deepEqual(
      annuelles
        .filter((o) => o.mandats > 0)
        .map((o) => o.code)
        .sort(),
      codes(lignes),
    );
    const vu = (code: string) => vus.find((o) => o.code === code)!;
    // Une condition que la fiche ne sait pas : à préciser. Une condition fausse : pas concerné.
    assert.deepEqual([vu("IS_PM_PROV").aPreciser, vu("IS_PM_PROV").manque], [1, ["commissaire"]]);
    assert.deepEqual(vu("PRIX_TRANSFERT").manque, ["prixDeTransfert"]);
    assert.equal(Number(vu("PRIX_TRANSFERT").seuil), 200_000_000);
    assert.deepEqual([vu("IRPP_COMM").mandats, vu("IRPP_COMM").aPreciser], [0, 0]);
    // Sans forme de société, l'assemblée se suit à six mois.
    assert.equal(vu("AGO_COMPTES").mandats, 1);
    assert.deepEqual(vu("AGO_COMPTES").moisApresCloture, [6]);
  });

  it("une activité commencée depuis la dernière clôture n'a rien à déclarer pour elle", async () => {
    const { lignes } = await avec({
      formeJuridique: "morale",
      formeSociete: "SARL",
      clotureExercice: "12-31",
      debutActivite: jour,
    });
    for (const l of lignes)
      assert.ok(Number(l.period.slice(0, 4)) >= Number(jour.slice(0, 4)), `${l.kind} ${l.period}`);
    const { rows } = await s.admin.query<{ n: number }>(
      `select count(*)::int as n from schedule.echeances
        where tenant_id = $1 and kind in ('IS_PM', 'ACOMPTE_PM', 'DECL_EMPLOYEUR')
          and date_legale < make_date($2, 12, 31)`,
      [s.pme, Number(jour.slice(0, 4))],
    );
    assert.equal(rows[0]!.n, 0);
  });

  it("la clôture change : les anciennes dates sortent ; faite sous une catégorie, la déclaration ne se redemande pas", async () => {
    const morale = { formeJuridique: "morale", formeSociete: "SARL" };
    await avec({ ...morale, clotureExercice: "12-31" });
    const { lignes } = await avec({ ...morale, clotureExercice: "06-30" });
    assert.deepEqual(
      lignes.filter((l) => l.kind === "ACOMPTE_PM").map((l) => l.legale),
      attendues("06-30", [6, 9, 12], 28),
    );

    const physique = { formeJuridique: "physique", regimeImposition: "reel" };
    const avant = await avec({ ...physique, clotureExercice: "12-31", categorieIrpp: "commerce" });
    const faite = avant.lignes.find((l) => l.kind === "IRPP_COMM")!;
    await s.admin.query(
      `update schedule.echeances set status = 'fait', fait_le = $2::date
        where tenant_id = $1 and kind = 'IRPP_COMM' and period = $3`,
      [s.pme, jour, faite.period],
    );
    const suite = await avec({ ...physique, clotureExercice: "12-31", categorieIrpp: "plusieurs" });
    assert.ok(
      !suite.lignes.some((l) => l.kind === "IRPP_SERV" && l.period === faite.period),
      "la déclaration de cette année est faite",
    );
  });

  it("une échéance propre à la comptabilité le 31 tombe le dernier jour de chaque mois", async () => {
    const creer = (plus: Record<string, unknown>) =>
      s.fait("expert", "parametrage.creerObligationPropre", {
        tenantId: s.cabinet,
        libelle: "Rapport",
        periodicite: "mensuelle",
        echeanceJour: 31,
        echeanceMois: null,
        regle: "Le dernier jour",
        secteur: "*",
        ...plus,
      });
    const { id } = (await creer({})) as { id: string };
    await fiche({ formeJuridique: "morale", clotureExercice: "12-31" });
    await deriver();
    const { rows } = await s.admin.query<{ d: string }>(
      `select date_legale::text as d from schedule.echeances where tenant_id = $1 and kind = $2`,
      [s.pme, `CAB:${id}`],
    );
    assert.ok(rows.length >= 4);
    for (const { d } of rows) assert.equal(d, apres(d, 0, 31));
    await assert.rejects(creer({ echeanceJour: 32 }), {
      message: "refus.obligation.jour_hors_bornes",
    });
    await assert.rejects(creer({ periodicite: "annuelle" }), {
      message: "refus.obligation.mois_a_dire",
    });
  });
});
