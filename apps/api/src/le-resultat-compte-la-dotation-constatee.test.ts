/**
 * Le compte de résultat compte la dotation constatée (recette du 11 novembre
 * 2026, point 1.7) : une dotation aux amortissements inscrite au journal OD
 * manquait au compte de résultat du dossier, donc au procès-verbal.
 *
 * La cause n'était pas le journal : la porte datait la dotation du dernier
 * jour de l'exercice, et le cumul du dossier s'arrête au jour où on le lit.
 * Une dotation constatée en cours d'exercice se date désormais du jour du
 * constat.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-resultat-compte-la-dotation-constatee.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { computeAmortissement, computePnl, sortieDuPlan } from "@malica/socle";
import { arreteDuCumul, debutDExercice } from "@malica/socle/exercice";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  saisirLaClotureDEssai,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentite } from "./db.ts";
import { immo } from "./depots/immo.ts";

interface Ligne {
  journal: string;
  accountCode: string;
  debit: string;
  credit: string;
}

describe("le compte de résultat compte la dotation constatée", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let jour: string;
  let annee: number;

  before(async () => {
    s = await monterUneSociete(`pnl-${Date.now()}`);
    await saisirLaClotureDEssai(s.admin, s.pme, s.gens.amel.id, "12-31");
    const { rows } = await s.admin.query<{ jour: string }>(
      `select public.jour_du_dossier($1)::text as jour`,
      [s.pme],
    );
    jour = rows[0]!.jour;
    annee = Number(jour.slice(0, 4));
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("le résultat du dossier est la somme des charges et des produits inscrits, dotation comprise", async () => {
    // Une facture du jour, donc de l'exercice en cours quel que soit le mois, puis une dotation de l'exercice en cours.
    const piece = await s.deposer("amel", "entite");
    await s.lire("amel", piece);
    await s.fait("amel", "collab.envoyer", piece);
    await s.priseEnCharge(piece, undefined, jour);
    const categorie = (
      await s.admin.query<{ id: string; dotation: string }>(
        `select id, account_dotation as dotation from ref.immo_categories
          where pack_version_id = $1 and valid_to is null order by code limit 1`,
        [s.pack],
      )
    ).rows[0]!;
    const bien = await sousIdentite(s.gens.amel.id, async (db) => {
      const r = await db.query<{ id: string }>(
        `select public.immo_bien_creer($1, null, 'partage', null, $2, 'Vitrine', $3::date,
                                       1000, 0, 'lineaire', 4::smallint, 1, 'TND', $4) as id`,
        [s.pme, categorie.id, `${annee}-01-01`, s.pack],
      );
      return r.rows[0]!.id;
    });
    const { ecritureId } = (await s.fait("expert", "immo.constaterDotation", {
      assetId: bien,
      exercice: annee,
      months: 12,
      dotation: "250.000",
      cumul: "250.000",
      vnc: "750.000",
      packVersionId: s.pack,
    })) as { ecritureId: string };

    const ecriture = (
      await s.admin.query<{ journal: string; date: string; status: string }>(
        `select journal, date_ecriture::text as date, status from socle.ecritures where id = $1`,
        [ecritureId],
      )
    ).rows[0]!;
    assert.equal(ecriture.journal, "OD");
    assert.equal(ecriture.status, "booked");
    // Constatée aujourd'hui, elle ne se date pas d'un jour qui n'est pas arrivé.
    assert.equal(ecriture.date, jour);

    // Ce que l'écran du dossier et le procès-verbal lisent : le cumul de l'exercice au jour.
    const periode = jour.slice(0, 7);
    const lignes = (await s.fait(
      "expert",
      "office.periodeLignes",
      s.pme,
      debutDExercice(null, periode),
      arreteDuCumul(periode, jour),
    )) as Ligne[];
    const classes = (await s.fait("expert", "referentiel.classesDeComptes", s.pack)) as Array<{
      prefix: string;
      nature: "charge" | "produit" | "actif" | "passif";
    }>;
    const pnl = computePnl({
      period: periode,
      currency: { code: "TND", decimals: 3 },
      entries: lignes.map((l) => ({
        account_code: l.accountCode,
        debit: l.debit,
        credit: l.credit,
      })),
      coa: [],
      classes,
    });

    // Le journal : toutes les écritures inscrites du dossier, tous journaux confondus.
    const journal = (
      await s.admin.query<{ nature: string; solde: string }>(
        `select k.nature, sum(l.debit - l.credit)::text as solde
           from socle.ecritures e
           join socle.ecriture_lignes l on l.ecriture_id = e.id
           join lateral (
             select c.nature from ref.account_classes c
              where c.pack_version_id = $2 and starts_with(l.account_code, c.prefix)
              order by length(c.prefix) desc limit 1) k on true
          where e.tenant_id = $1 and e.status = 'booked'
            and k.nature in ('charge', 'produit')
          group by k.nature`,
        [s.pme, s.pack],
      )
    ).rows;
    const du = (nature: string) => Number(journal.find((j) => j.nature === nature)?.solde ?? 0);

    assert.ok(lignes.some((l) => l.journal === "OD" && l.accountCode === categorie.dotation));
    assert.equal(Number(pnl.charges), du("charge"));
    assert.equal(Number(pnl.produits), 0 - du("produit"));
    assert.equal(Number(pnl.charges), 350);
  });

  it("une dotation d'un exercice clos se date toujours de sa clôture", async () => {
    const categorie = (
      await s.admin.query<{ id: string }>(
        `select id from ref.immo_categories
          where pack_version_id = $1 and valid_to is null order by code limit 1`,
        [s.pack],
      )
    ).rows[0]!;
    const bien = await sousIdentite(s.gens.amel.id, async (db) => {
      const r = await db.query<{ id: string }>(
        `select public.immo_bien_creer($1, null, 'partage', null, $2, 'Etabli', $3::date,
                                       1000, 0, 'lineaire', 4::smallint, 1, 'TND', $4) as id`,
        [s.pme, categorie.id, `${annee - 1}-01-01`, s.pack],
      );
      return r.rows[0]!.id;
    });
    const { ecritureId } = (await s.fait("expert", "immo.constaterDotation", {
      assetId: bien,
      exercice: annee - 1,
      months: 12,
      dotation: "250.000",
      cumul: "250.000",
      vnc: "750.000",
      packVersionId: s.pack,
    })) as { ecritureId: string };
    const { rows } = await s.admin.query<{ date: string }>(
      `select date_ecriture::text as date from socle.ecritures where id = $1`,
      [ecritureId],
    );
    assert.equal(rows[0]!.date, `${annee - 1}-12-31`);
  });

  it("un exercice clos en juin : ses dotations, sa clôture, la sortie, et ce qui reste à saisir", async () => {
    const d = await monterUneSociete(`pnl-decale-${Date.now()}`);
    try {
      await saisirLaClotureDEssai(d.admin, d.pme, d.gens.amel.id, "06-30");
      const categorie = (
        await d.admin.query<{ id: string }>(
          `select id from ref.immo_categories
            where pack_version_id = $1 and valid_to is null order by code limit 1`,
          [d.pack],
        )
      ).rows[0]!;
      const creer = (nom: string) =>
        sousIdentite(d.gens.expert.id, async (db) => {
          const r = await db.query<{ id: string }>(
            `select public.immo_bien_creer($1, null, 'partage', null, $2, $3, $4::date,
                                           1000, 0, 'lineaire', 4::smallint, 1, 'TND', $5) as id`,
            [d.pme, categorie.id, nom, `${annee - 2}-01-01`, d.pack],
          );
          return r.rows[0]!.id;
        });
      const doter = (bien: string, exercice: number, dotation: number, cumul: number) =>
        sousIdentite(d.gens.expert.id, async (db) => {
          const { rows } = await db.query<{ ecriture: string }>(
            `select public.immo_dotation_constater($1, $2::smallint, 12::smallint, $3, $4, $5, $6)
                      ->> 'ecriture_id' as ecriture`,
            [bien, exercice, dotation, cumul, 1000 - cumul, d.pack],
          );
          return rows[0]!.ecriture;
        });
      const bien = await creer("Presse");
      // Six mois jusqu'au premier 30 juin, puis douze : l'exercice N est celui qui se clôt en N.
      const premiere = await doter(bien, annee - 2, 125, 125);
      const seconde = await doter(bien, annee - 1, 250, 375);
      const { rows } = await d.admin.query<{ le: string; months: number; cloture: string }>(
        `select e.date_ecriture::text as le, x.months::int as months, x.cloture::text as cloture
           from immo.dotations x join socle.ecritures e on e.id = x.ecriture_id
          where e.id = any($1::uuid[]) order by x.exercice`,
        [[premiere, seconde]],
      );
      assert.deepEqual(
        rows,
        [
          [annee - 2, 6],
          [annee - 1, 12],
        ].map(([n, months]) => ({ le: `${n}-06-30`, months, cloture: `${n}-06-30` })),
      );

      // Vendu en septembre : trois mois de l'exercice suivant, celui qui se clôt l'année d'après.
      const sortir = (exercice: number) =>
        sousIdentite(d.gens.expert.id, (db) =>
          db.query(
            `select public.immo_sortir($1, 'cede', $2::date, $3::smallint, 3::smallint,
                                       62.5, 437.5, 600, 0, $4)`,
            [bien, `${annee - 1}-09-15`, exercice, d.pack],
          ),
        );
      await assert.rejects(sortir(annee - 1), /refus\.saisie\.incomplete/);
      await sortir(annee);
      const { rows: sorties } = await d.admin.query<{ vnc: string; resultat: string }>(
        `select vnc::numeric(38,3)::text as vnc, resultat::numeric(38,3)::text as resultat
           from immo.cessions where asset_id = $1`,
        [bien],
      );
      assert.deepEqual(sorties, [{ vnc: "562.500", resultat: "37.500" }]);
    } finally {
      await d.fermer();
    }
  });

  it("la clôture change, ou tombe en cours de mois : dotations, dépréciation et vente passent", async () => {
    const d = await monterUneSociete(`pnl-transition-${Date.now()}`);
    try {
      const cloreLe = (cloture: string, depuis: string) =>
        saisirLaClotureDEssai(d.admin, d.pme, d.gens.amel.id, cloture, depuis);
      const parLExpert = <T>(faire: Parameters<typeof sousIdentite<T>>[1]) =>
        sousIdentite(d.gens.expert.id, faire);
      const categorie = (
        await d.admin.query<{ id: string }>(
          `select id from ref.immo_categories
            where pack_version_id = $1 and valid_to is null order by code limit 1`,
          [d.pack],
        )
      ).rows[0]!;
      const creer = (label: string) =>
        parLExpert((db) =>
          immo.createAsset(db, {
            tenantId: d.pme,
            entityId: null,
            categoryId: categorie.id,
            label,
            miseEnService: `${annee - 3}-01-01`,
            valeurBrute: "10000.000",
            valeurResiduelle: "0",
            method: "lineaire",
            dureeAnnees: 4,
            coefficient: "1",
            devise: "TND",
            packVersionId: d.pack,
          }),
        );
      /** Le plan que l'écran montre : le registre lu, puis le moteur. */
      const lire = async (id: string) => {
        const [biens, depreciations] = await parLExpert(async (db) => [
          await immo.listAssets(db, d.pme),
          await immo.depreciations(db, d.pme),
        ]);
        const b = biens.find((x) => x.id === id)!;
        return computeAmortissement({
          currency: "TND",
          decimals: 3,
          method: "lineaire",
          dureeAnnees: b.dureeAnnees,
          coefficient: b.coefficient,
          valeurBrute: b.valeurBrute,
          valeurResiduelle: b.valeurResiduelle,
          miseEnService: b.miseEnService,
          cloture: b.cloture,
          cloturesDotees: b.cloturesDotees,
          depreciations: depreciations.filter((x) => x.assetId === id),
        });
      };
      const doter = async (id: string, cloture: string) => {
        const ligne = (await lire(id)).lignes.find((l) => l.cloture === cloture);
        assert.ok(ligne, `aucun exercice clos le ${cloture}`);
        await parLExpert((db) =>
          immo.constaterDotation(db, {
            assetId: id,
            exercice: ligne.exercice,
            months: ligne.months,
            dotation: ligne.dotation,
            cumul: ligne.cumul,
            vnc: ligne.vnc,
            packVersionId: d.pack,
            date: cloture,
          }),
        );
        return [ligne.months, ligne.dotation];
      };
      const deprecier = async (id: string, at: string, recouvrable: string) => {
        const { vncAmortie } = sortieDuPlan(await lire(id), at, 3);
        const perte = (Number(vncAmortie) - Number(recouvrable)).toFixed(3);
        await parLExpert((db) =>
          db.query(
            `select public.immo_depreciation_constater($1, $2, $3, $4, $5, $5, $6, 'Panne')`,
            [id, at, vncAmortie, recouvrable, perte, d.pack],
          ),
        );
      };
      const vendre = async (id: string, at: string) => {
        const p = sortieDuPlan(await lire(id), at, 3);
        await parLExpert((db) =>
          db.query(
            `select public.immo_sortir($1, 'cede', $2::date, $3::smallint, $4::smallint, $5, $6,
                                       500, 0, $7)`,
            [id, at, p.exercice, p.mois, p.dotation, p.cumul, d.pack],
          ),
        );
        const { rows } = await d.admin.query<{ solde: string }>(
          `select (sum(l.debit::numeric) - sum(l.credit::numeric))::numeric(38,3)::text as solde
             from immo.cessions c join socle.ecriture_lignes l
               on l.ecriture_id in (c.ecriture_id, c.ecriture_prix_id)
            where c.asset_id = $1`,
          [id],
        );
        assert.equal(rows[0]!.solde, "0.000");
      };

      // Du 31 décembre au 30 juin : six mois de transition, puis douze, une perte et la vente.
      await cloreLe("12-31", "2020-01-01");
      const [tour, four] = [await creer("Tour"), await creer("Four")];
      assert.deepEqual(await doter(tour, `${annee - 3}-12-31`), [12, "2500.000"]);
      await cloreLe("06-30", "2020-02-01");
      assert.deepEqual(await doter(tour, `${annee - 2}-06-30`), [6, "1250.000"]);
      await assert.rejects(
        parLExpert((db) =>
          db.query(
            `select public.immo_dotation_constater($1, $2::smallint, 6::smallint, 1250, 3750, 6250, $3)`,
            [tour, annee - 2, d.pack],
          ),
        ),
        /refus\.immo\.dotation_deja/,
      );
      assert.deepEqual(await doter(tour, `${annee - 1}-06-30`), [12, "2500.000"]);
      await deprecier(tour, `${annee - 1}-09-30`, "1000.000");
      await vendre(tour, `${annee - 1}-11-20`);

      // Du 30 juin au 31 décembre : deux exercices se closent la même année.
      assert.deepEqual(await doter(four, `${annee - 3}-06-30`), [6, "1250.000"]);
      await cloreLe("12-31", "2020-03-01");
      assert.deepEqual(await doter(four, `${annee - 3}-12-31`), [6, "1250.000"]);
      assert.deepEqual(await doter(four, `${annee - 2}-12-31`), [12, "2500.000"]);
      const { rows: dotees } = await d.admin.query<{ exercice: number; cloture: string }>(
        `select exercice, cloture::text as cloture from immo.dotations
          where asset_id = $1 order by cloture`,
        [four],
      );
      assert.deepEqual(
        dotees.map((x) => [x.exercice, x.cloture]),
        [
          [annee - 3, `${annee - 3}-06-30`],
          [annee - 3, `${annee - 3}-12-31`],
          [annee - 2, `${annee - 2}-12-31`],
        ],
      );
      await vendre(four, `${annee - 1}-04-10`);

      // Clos le 15 juin : douze mois du 16 au 15, puis la perte et la vente.
      await cloreLe("06-15", "2020-04-01");
      const presse = await creer("Presse");
      assert.deepEqual(await doter(presse, `${annee - 3}-06-15`), [6, "1250.000"]);
      assert.deepEqual(await doter(presse, `${annee - 2}-06-15`), [12, "2500.000"]);
      await deprecier(presse, `${annee - 2}-06-16`, "3000.000");
      assert.deepEqual((await doter(presse, `${annee - 1}-06-15`))[0], 12);
      await vendre(presse, `${annee - 1}-06-16`);
    } finally {
      await d.fermer();
    }
  });
});
