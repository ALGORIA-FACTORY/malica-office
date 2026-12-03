/**
 * Les portes de la facturation et du calendrier fiscal lisent le jour de la PLATEFORME, jamais celui de la
 * session (migration 20261231398196 ; D14, D15).
 *
 * Sept lectures du jour de la session restaient : le relevé du cabinet (`releve_etablir`), les prérequis de
 * la facturation, la fiche de l'émetteur, les échéances fiscales (`echeances_deriver`), le devis de montée sans émetteur, le pack
 * d'honoraires et ses totaux. L'épreuve :
 *   1. lit la définition en vigueur de chacune : plus de `current_date`, le jour de la plateforme à la place (strict pour le relevé, qui est un fait de facturation) ;
 *   2. prend deux fuseaux de session aux extrémités (UTC−12, UTC+14), dont l'un a toujours un autre jour que
 *      la plateforme, désigne l'émetteur à une date qui sépare les deux lectures, et voit que les prérequis
 *      suivent la plateforme (session en retard : l'émetteur est en vigueur ; en avance : il ne l'est pas).
 *   3. éprouve que l'échec d'un prérequis se nomme, et qu'une autre erreur n'est pas avalée sous ce nom.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/les-portes-lisent-le-jour-de-la-plateforme-pas-celui-de-la-session.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { ADMIN, aBlanc, pool } from "./decor-d-avance.ts";
import { decor } from "./decor-de-facture.ts";

const FUSEAUX = ["Etc/GMT+12", "Etc/GMT-14"] as const;

const PORTES = [
  "facturation.releve_etablir(uuid,date,uuid)",
  "plateforme.facturation_prerequis_manquants()",
  "plateforme.emetteur_en_vigueur()",
  "public.echeances_deriver(uuid,date)",
  "public.montee_devis(text,uuid,date)",
  "app.honoraires_taux_du_pack(uuid,text)",
  "app.honoraires_totaux(uuid)",
] as const;

describe(
  "les portes lisent le jour de la plateforme, pas celui de la session",
  { skip: !ADMIN },
  () => {
    after(async () => {
      await pool?.end();
    });

    for (const porte of PORTES) {
      it(`${porte} ne lit plus le jour de la session`, async () => {
        await aBlanc(async (db) => {
          const { rows } = await db.query<{ def: string }>(
            "select pg_get_functiondef($1::regprocedure) as def",
            [porte],
          );
          const def = rows[0]!.def;
          assert.ok(!/current_date/i.test(def), "aucune lecture du jour de la session");
          assert.match(
            def,
            /(facturation|plateforme)\.jour_de_la_plateforme\(\)/,
            "le jour de la plateforme",
          );
        });
      });
    }

    // Un fait de facturation (une facture naît) lit le lecteur STRICT et ne tolère aucun repli.
    for (const fait of [
      "facturation.releve_etablir(uuid,date,uuid)",
      "honoraires_facture_emettre(uuid)",
      "honoraires_avoir(uuid)",
      "plateforme.virement_encaisser(uuid,numeric,date,text)",
      "plateforme.virement_constater(uuid,numeric,date,text,text)",
    ]) {
      it(`${fait} lit le jour de la plateforme sans repli`, async () => {
        await aBlanc(async (db) => {
          const { rows } = await db.query<{ def: string }>(
            "select pg_get_functiondef($1::regprocedure) as def",
            [fait],
          );
          assert.ok(!/current_date/i.test(rows[0]!.def));
          assert.ok(rows[0]!.def.includes("facturation.jour_de_la_plateforme()"));
          assert.ok(
            !rows[0]!.def.includes("(select plateforme.jour_de_la_plateforme()"),
            "pas de lecteur tolérant",
          );
        });
      });
    }

    for (const fuseau of FUSEAUX) {
      it(`session en ${fuseau} : les prérequis se lisent au jour de la plateforme`, async () => {
        await aBlanc(async (db) => {
          const { rows: jour } = await db.query<{ j: string }>("select current_date::text as j");
          // L'émetteur désigné par le socle d'essai l'est dès 2026-01-01 : on le déplace ci-dessous.
          await decor(db, "solo", jour[0]!.j);
          const { rows } = await db.query<{ plateforme: string; session: string }>(
            `select (now() at time zone plateforme.fuseau_de_la_plateforme())::date::text as plateforme,
                  (now() at time zone $1)::date::text as session`,
            [fuseau],
          );
          const { plateforme, session } = rows[0]!;
          if (plateforme === session) return; // l'autre fuseau sépare les deux jours (un des deux le fait toujours)
          const enVigueur = session < plateforme; // session en retard : désigné le jour de la plateforme
          await db.query("set local session_replication_role = replica");
          await db.query("update facturation.emetteurs set valide_des = $1::date", [
            enVigueur ? plateforme : session,
          ]);
          await db.query("set local session_replication_role = origin");
          await db.query("select set_config('TimeZone', $1, true)", [fuseau]);
          const { rows: manque } = await db.query<{ m: string[] }>(
            "select plateforme.facturation_prerequis_manquants() as m",
          );
          assert.equal(
            manque[0]!.m.includes("emetteur"),
            !enVigueur,
            `émetteur désigné le ${enVigueur ? plateforme : session}, jour de la plateforme ${plateforme}, de la session ${session}`,
          );
        });
      });
    }

    it("un prérequis manquant se nomme ; une autre erreur n'est pas avalée sous ce nom", async () => {
      await aBlanc(async (db) => {
        await decor(db, "solo");
        await db.query("set local session_replication_role = replica");
        await db.query("delete from facturation.emetteurs");
        await db.query("set local session_replication_role = origin");
        const { rows } = await db.query<{ m: string[] }>(
          "select plateforme.facturation_prerequis_manquants() as m",
        );
        assert.ok(rows[0]!.m.includes("emetteur"));
        assert.ok(rows[0]!.m.includes("fuseau"));
        const { rows: def } = await db.query<{ def: string }>(
          "select pg_get_functiondef('plateforme.facturation_prerequis_manquants()'::regprocedure) as def",
        );
        assert.ok(
          !/when others/i.test(def[0]!.def),
          "aucun « when others » : seuls les échecs du référentiel",
        );
      });
    });
  },
);
