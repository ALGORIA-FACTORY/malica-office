/**
 * Le plan d'amortissement se calcule deux fois, au Socle pour l'écran et dans la base pour les
 * portes : les deux disent le même chiffre, au millime, quels que soient le bien, sa durée, sa
 * méthode et ses dépréciations.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-deux-plans-disent-le-meme-chiffre.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { computeAmortissement, sortieDuPlan, type AmortissementParams } from "@malica/socle";

import { clotureDeLExercice, exercicesDuBien, finDuMois } from "@malica/socle/exercice";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  saisirLaClotureDEssai,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

/** Un tirage qui se rejoue : la même suite de biens à chaque passage. */
function tirage(graine: number) {
  let etat = graine;
  return (max: number) => {
    etat = (etat * 48271) % 2147483647;
    return etat % max;
  };
}

const jour = (annee: number, mois: number, j: number) =>
  `${annee}-${String(mois).padStart(2, "0")}-${String(j).padStart(2, "0")}`;

type Bien = Omit<AmortissementParams, "currency" | "decimals">;

describe("le plan du Socle et celui de la base", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let categorie: string;

  before(async () => {
    s = await monterUneSociete(`deux-plans-${Date.now()}`);
    const { rows } = await s.admin.query<{ id: string }>(
      `select id from ref.immo_categories
        where pack_version_id = $1 and code = 'transport_de_personnes' and valid_to is null`,
      [s.pack],
    );
    categorie = rows[0]!.id;
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  const inscrire = async (bien: Bien) => {
    const { rows } = await s.admin.query<{ id: string }>(
      `insert into immo.assets (tenant_id, category_id, label, mise_en_service, valeur_brute,
                                valeur_residuelle, method, duree_annees, coefficient, devise,
                                pack_version_id)
       values ($1, $2, 'Bien', $3, $4, $5, $6, $7, $8, 'TND', $9) returning id`,
      [
        s.pme,
        categorie,
        bien.miseEnService,
        bien.valeurBrute,
        bien.valeurResiduelle,
        bien.method,
        bien.dureeAnnees,
        bien.coefficient,
        s.pack,
      ],
    );
    for (const d of bien.depreciations ?? [])
      await s.admin.query(
        `insert into immo.depreciations (tenant_id, asset_id, at, vnc, valeur_recouvrable,
                                         mouvement, cumul)
         values ($1, $2, $3, 0, 0, $4, 0)`,
        [s.pme, rows[0]!.id, d.at, d.mouvement],
      );
    return rows[0]!.id;
  };

  /** Les deux plans, à la date demandée : la dotation et le cumul de l'exercice, et ses mois. */
  const comparer = async (id: string, bien: Bien, at: string) => {
    const attendu = sortieDuPlan(
      computeAmortissement({ ...bien, currency: "TND", decimals: 3 }),
      at,
      3,
    );
    const { rows } = await s.admin.query<{
      cloture: string;
      mois: number;
      dotation: string;
      cumul: string;
    }>(
      `select cloture::text as cloture, mois, dotation::numeric(38,3)::text as dotation,
              cumul::numeric(38,3)::text as cumul
         from app.plan_d_amortissement_au($1, $2) order by cloture`,
      [id, at],
    );
    const du = rows.find((r) => r.cloture === attendu.cloture);
    assert.deepEqual(
      {
        mois: du?.mois ?? 0,
        dotation: du?.dotation ?? "0.000",
        cumul: rows.at(-1)?.cumul ?? "0.000",
      },
      { mois: attendu.mois, dotation: attendu.dotation, cumul: attendu.cumul },
      `au ${at} : ${JSON.stringify(bien)}`,
    );
  };

  it("au millime près, pour quatre-vingts biens et chaque fin d'exercice", async () => {
    const au = tirage(20261229);
    for (let n = 0; n < 80; n += 1) {
      const dureeAnnees = 1 + au(12);
      const depart = 2010 + au(8);
      const mois = 1 + au(12);
      const brute = 1000 + au(90_000_000);
      const evenements = Array.from({ length: au(4) }, () => au(dureeAnnees * 12 + 6)).sort(
        (a, b) => a - b,
      );
      const bien: Bien = {
        method: au(3) === 0 ? "degressif" : "lineaire",
        dureeAnnees,
        coefficient: ["1", "1.5", "2", "2.5"][au(4)]!,
        valeurBrute: (brute / 1000).toFixed(3),
        valeurResiduelle: (au(3) === 0 ? au(Math.floor(brute / 5)) / 1000 : 0).toFixed(3),
        miseEnService: jour(depart, mois, 1 + au(28)),
        // Des pertes, et parfois une reprise.
        depreciations: evenements.map((k, i) => ({
          at: jour(depart + Math.floor((mois - 1 + k) / 12), ((mois - 1 + k) % 12) + 1, 28),
          mouvement: (((i === 2 ? -1 : 1) * (1 + au(Math.floor(brute / 12)))) / 1000).toFixed(3),
        })),
      };
      const id = await inscrire(bien);
      for (let annee = depart; annee <= depart + dureeAnnees + 1; annee += 1)
        await comparer(id, bien, jour(annee, 12, 31));
      for (let k = 0; k < 4; k += 1)
        await comparer(id, bien, jour(depart + 1 + au(dureeAnnees), 1 + au(12), 1 + au(28)));
    }
  });

  it("au millime près, pour un exercice qui se clôt à chacun des douze mois", async () => {
    const au = tirage(20270630);
    for (let moisDeCloture = 1; moisDeCloture <= 12; moisDeCloture += 1) {
      const cloture = finDuMois(jour(2021, moisDeCloture, 1).slice(0, 7)).slice(5);
      await saisirLaClotureDEssai(
        s.admin,
        s.pme,
        s.gens.amel.id,
        cloture,
        jour(2021, moisDeCloture, 1),
      );
      for (let n = 0; n < 12; n += 1) {
        const dureeAnnees = 1 + au(10);
        const depart = 2012 + au(6);
        const mois = 1 + au(12);
        const brute = 1000 + au(90_000_000);
        const bien: Bien = {
          method: n % 3 === 0 ? "degressif" : "lineaire",
          dureeAnnees,
          coefficient: ["1.5", "2", "2.5"][au(3)]!,
          valeurBrute: (brute / 1000).toFixed(3),
          valeurResiduelle: "0",
          miseEnService: jour(depart, mois, 1 + au(28)),
          cloture,
          depreciations: Array.from({ length: au(3) }, () => au(dureeAnnees * 12))
            .sort((a, b) => a - b)
            .map((k) => ({
              at: jour(depart + Math.floor((mois - 1 + k) / 12), ((mois - 1 + k) % 12) + 1, 28),
              mouvement: ((1 + au(Math.floor(brute / 12))) / 1000).toFixed(3),
            })),
        };
        const id = await inscrire(bien);
        for (let annee = depart; annee <= depart + dureeAnnees + 2; annee += 1) {
          const fin = finDuMois(jour(annee, moisDeCloture, 1).slice(0, 7));
          if (fin >= bien.miseEnService) await comparer(id, bien, fin);
          const milieu = jour(annee + 1, 1 + au(12), 1 + au(28));
          await comparer(id, bien, milieu);
        }
      }
    }
  });

  it("au millime près quand la clôture change ou tombe en cours de mois", async () => {
    const au = tirage(20280615);
    // L'année civile en dernier : l'épreuve suivante la suppose.
    const clotures = ["06-30", "06-15", "02-28", "09-01", "03-30", "12-31"];
    for (const [rang, cloture] of clotures.entries()) {
      await saisirLaClotureDEssai(s.admin, s.pme, s.gens.amel.id, cloture, jour(2022, rang + 1, 1));
      for (const ancienne of clotures)
        for (let n = 0; n < 4; n += 1) {
          const dureeAnnees = 2 + au(8);
          const depart = 2012 + au(6);
          const mois = 1 + au(12);
          const brute = 1000 + au(90_000_000);
          const miseEnService = jour(depart, mois, 1 + au(28));
          // Des exercices dotés à l'ancienne clôture, dont un sauté une fois sur deux.
          const premiere = depart + (`${depart}-${ancienne}` < miseEnService ? 1 : 0);
          const cloturesDotees = Array.from({ length: 1 + au(Math.min(3, dureeAnnees)) }, (_, i) =>
            clotureDeLExercice(ancienne, premiere + i),
          ).filter((_, i, toutes) => i === toutes.length - 1 || n % 2 === 0);
          const bien: Bien = {
            method: n % 3 === 0 ? "degressif" : "lineaire",
            dureeAnnees,
            coefficient: ["1.5", "2", "2.5"][au(3)]!,
            valeurBrute: (brute / 1000).toFixed(3),
            valeurResiduelle: "0",
            miseEnService,
            cloture,
            cloturesDotees,
            depreciations: Array.from({ length: au(3) }, () => au(dureeAnnees * 12))
              .sort((a, b) => a - b)
              .map((k) => ({
                at: jour(depart + Math.floor((mois - 1 + k) / 12), ((mois - 1 + k) % 12) + 1, 28),
                mouvement: ((1 + au(Math.floor(brute / 12))) / 1000).toFixed(3),
              })),
          };
          const id = await inscrire(bien);
          for (const dotee of cloturesDotees)
            await s.admin.query(
              `insert into immo.dotations (tenant_id, asset_id, exercice, months, dotation, cumul,
                                           vnc, pack_version_id, cloture)
               values ($1, $2, extract(year from $3::date), 12, 0, 0, 0, $4, $3::date)`,
              [s.pme, id, dotee, s.pack],
            );
          const jusqua = `${depart + dureeAnnees + 1}-12-31`;
          const { rows: exercices } = await s.admin.query(
            `select exercice, debut::text as debut, cloture::text as cloture, de, a
               from app.exercices_du_bien($1, $2) order by cloture`,
            [id, jusqua],
          );
          assert.deepEqual(
            exercices,
            exercicesDuBien({ cloture, cloturesDotees, miseEnService, jusqua }),
            JSON.stringify(bien),
          );
          const plan = computeAmortissement({ ...bien, currency: "TND", decimals: 3 });
          assert.equal(plan.totals.vnc_finale === "0.000" || bien.depreciations!.length > 0, true);
          for (const l of plan.lignes) await comparer(id, bien, l.cloture);
          for (let k = 0; k < 6; k += 1) {
            const at = jour(depart + au(dureeAnnees + 2), 1 + au(12), 1 + au(28));
            if (at >= miseEnService) await comparer(id, bien, at);
          }
        }
    }
  });

  it("au millime près quand une annuité tombe sur la moitié d'un millime", async () => {
    for (const dureeAnnees of [3, 6, 7, 9, 11])
      for (let millimes = 1000; millimes < 1040; millimes += 1) {
        const bien: Bien = {
          method: millimes % 2 ? "lineaire" : "degressif",
          dureeAnnees,
          coefficient: "1.5",
          valeurBrute: (millimes / 1000).toFixed(3),
          valeurResiduelle: "0",
          miseEnService: "2020-07-01",
          depreciations: [{ at: "2021-04-30", mouvement: "0.100" }],
        };
        const id = await inscrire(bien);
        for (const annee of [2020, 2021, 2022]) await comparer(id, bien, jour(annee, 12, 31));
      }
  });

  it("un bien de faible valeur : tout l'année de sa mise en service, au seuil près", async () => {
    // Le seuil du jour vient du référentiel : au plus le seuil, jamais un millime de plus.
    const { rows } = await s.admin.query<{ seuil: string }>(
      `select valeur_num::numeric(38,3)::text as seuil from ref.fiscal_parameters
        where code = 'AMORT_ACTIFS_FAIBLE_VALEUR' and valid_to is null`,
    );
    const seuil = Number(rows[0]!.seuil);
    for (const [valeurBrute, enUneFois] of [
      [seuil, true],
      [seuil + 0.001, false],
      [seuil / 3, true],
    ] as const)
      for (const miseEnService of ["2026-01-01", "2026-10-15"]) {
        const bien: Bien = {
          method: "degressif",
          dureeAnnees: 3,
          coefficient: "1.5",
          valeurBrute: valeurBrute.toFixed(3),
          valeurResiduelle: "0",
          miseEnService,
          enUneFois,
        };
        const id = await inscrire(bien);
        for (const at of ["2026-10-31", "2026-12-31", "2027-12-31"]) await comparer(id, bien, at);
      }
  });
});
