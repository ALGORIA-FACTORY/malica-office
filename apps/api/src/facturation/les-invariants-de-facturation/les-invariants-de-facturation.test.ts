/**
 * Les invariants de la facturation sous la RÈGLE SIMPLE, rejoués sur base neuve, pour TOUTES les
 * familles de scénarios (a à u : abonnement simple, montée, descente, comptabilité, résiliation,
 * essai, retard, annuel, demandes périmées, deux paiements le même jour, loi de finances, prix qui
 * change, référentiel manquant, société archivée).
 *
 * Voir `cas.ts` (les familles), `reference.ts` (le dû, période par période, calculé à part),
 * `invariants.ts` (les 22 invariants : I1 à I10 adaptés, I23 à I34 nouveaux) et
 * `echecs-connus.json` (ce que le cœur P1 à P5 ne tient pas encore, et le lot qui le corrige).
 * `invariants.test.ts` éprouve le juge lui-même, sans base, par des fautes fabriquées.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/les-invariants-de-facturation/les-invariants-de-facturation.test.ts
 *
 * Deux balayages :
 *   - rapide (par défaut, celui de la CI) : toutes les familles, un échantillon de jours et
 *     d'ancres ;
 *   - complet (`INVARIANTS_BALAYAGE=complet`) : chaque jour de chaque échéance, chaque ancre.
 * `INVARIANTS_RAPPORT=/chemin.json` écrit le détail de chaque exécution.
 * `INVARIANTS_STRICT=1` : la réception finale. La liste des échecs connus est tenue pour vide,
 * tout échec est un échec.
 * `INVARIANTS_CAS=expression` ne rejoue que les cas dont l'identifiant la vérifie (investigation).
 *
 * Aucun test n'est sauté quand la base d'administration est là ; sans elle, toute la suite est
 * sautée, comme les autres suites sur base du dépôt.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import { ADMIN, aBlanc, jourDe, pool, socle } from "../decor-d-avance.ts";

import { construireLesCas, type Cas } from "./cas.ts";
import { lireLesEchecsConnus, lireToutesLesLignes, type EntreeConnue } from "./echecs.ts";
import { INVARIANTS } from "./invariants.ts";
import { lancer, type Resultat } from "./lancer.ts";
import { ajouterJours, echeanceDe, jours, prochaineAncre } from "./reference.ts";

const PLEIN = process.env["INVARIANTS_BALAYAGE"] === "complet";
/** Le jour de la plateforme, lu en base au démarrage : jamais l'horloge de la machine du test. */
let aujourdhui = "";
const FAMILLES = "abcdefghijklmnopqrstu".split("");
const STRICT = process.env["INVARIANTS_STRICT"] === "1";
/** Une expression sur l'identifiant des cas : pour rejouer un cas, jamais pour la réception. */
const FILTRE = process.env["INVARIANTS_CAS"] ? new RegExp(process.env["INVARIANTS_CAS"]) : null;

const tousLesResultats: Resultat[] = [];
let liste: EntreeConnue[] = [];
let cas: Cas[] = [];
let debut = 0;

describe(
  `les invariants de la facturation (balayage ${PLEIN ? "complet" : "rapide"})`,
  { skip: !ADMIN },
  () => {
    before(async () => {
      debut = Date.now();
      aujourdhui = await aBlanc(async (db) => {
        await socle(db);
        return jourDe(db);
      });
      const { rows } = await pool!.query<{ nom: string }>("select nom from app.migrations");
      liste = lireLesEchecsConnus(new Set(rows.map((r) => r.nom.replace(/\.sql$/, ""))), STRICT);
      cas = construireLesCas({ aujourdhui, plein: PLEIN }).filter(
        (c) => !FILTRE || FILTRE.test(c.id),
      );
    });

    after(async () => {
      const duree = ((Date.now() - debut) / 1000).toFixed(0);
      const lignes: string[] = [
        "",
        `Balayage ${PLEIN ? "complet" : "rapide"}, ${tousLesResultats.length} exécutions en ${duree} s`,
        "",
        `| famille | cas | tous OK | échecs connus | échecs inattendus | non jouables | ${INVARIANTS.join(" | ")} |`,
        `|---|---:|---:|---:|---:|---:|${INVARIANTS.map(() => "---:").join("|")}|`,
      ];
      for (const f of FAMILLES) {
        const rs = tousLesResultats.filter((r) => r.famille === f);
        if (!rs.length) continue;
        const jouables = rs.filter((r) => r.etat !== "non_jouable");
        const ko = (i: string) => jouables.filter((r) => r.echecs.includes(i as never)).length;
        lignes.push(
          `| ${f} | ${jouables.length} | ${jouables.filter((r) => r.echecs.length === 0).length} | ${jouables.filter((r) => r.statut.sorte === "connu").length} | ${jouables.filter((r) => !["ok", "connu"].includes(r.statut.sorte)).length} | ${rs.length - jouables.length} | ${INVARIANTS.map(ko).join(" | ")} |`,
        );
      }
      console.log(lignes.join("\n"));
      const rapport = process.env["INVARIANTS_RAPPORT"];
      if (rapport) writeFileSync(rapport, JSON.stringify(tousLesResultats, null, 1));
      await pool?.end();
    });

    it("la liste des échecs connus se vide (exigé en mode strict)", () => {
      const lignes = lireToutesLesLignes();
      if (STRICT)
        assert.deepEqual(
          lignes.map((l) => `${l.id} : ${l.lot}`),
          [],
          "réception finale : plus aucun défaut n'est connu",
        );
      for (const l of lignes) {
        assert.ok(l.lot.length > 0 && l.titre.length > 20, `${l.id} : un lot et une raison nommés`);
        assert.ok(l.invariants.length > 0, `${l.id} : au moins un invariant déclaré`);
      }
    });

    it("le calendrier de référence est celui de la base (echeance_de)", async () => {
      const specs = [
        { mois: 2, jour: 1, bissextile: false },
        { mois: 2, jour: 1, bissextile: true },
        { mois: 1, jour: 31, bissextile: false },
        { mois: 1, jour: 31, bissextile: true },
        { mois: 1, jour: 30, bissextile: false },
        { mois: 1, jour: 29, bissextile: false },
        { mois: 2, jour: 29, bissextile: true },
        { mois: 12, jour: 1, bissextile: false },
      ];
      const ecarts: string[] = [];
      await aBlanc(async (db) => {
        for (const s of specs) {
          const ancre = prochaineAncre(s, ajouterJours(aujourdhui, 3));
          for (const jour of jours(ancre, ajouterJours(ancre, 400))) {
            const { rows } = await db.query<{ debut: string; fin: string }>(
              "select debut::text, fin::text from facturation.echeance_de($1::date, $2::date)",
              [ancre, jour],
            );
            const e = echeanceDe(ancre, jour);
            if (rows[0]!.debut !== e.debut || rows[0]!.fin !== e.fin)
              ecarts.push(
                `${ancre} le ${jour} : base ${rows[0]!.debut}→${rows[0]!.fin}, référence ${e.debut}→${e.fin}`,
              );
          }
        }
      });
      assert.deepEqual(ecarts.slice(0, 5), [], `${ecarts.length} échéance(s) différente(s)`);
    });

    for (const f of FAMILLES) {
      it(`famille ${f}`, async () => {
        const miens = cas.filter((c) => c.famille === f);
        // Une famille vide est un stub caché, sauf quand on ne rejoue que quelques cas à dessein.
        assert.ok(
          FILTRE !== null || miens.length > 0,
          `la famille ${f} n'a aucun cas : un stub ne se cache pas`,
        );
        const resultats: Resultat[] = [];
        for (const c of miens) resultats.push(await lancer(c, liste));
        tousLesResultats.push(...resultats);

        const aMontrer = (r: Resultat) =>
          `${r.id} : ${r.echecs.join(",")}${r.message ? ` (${r.message})` : ""}${
            r.verdict ? ` — ${Object.values(r.verdict.details).slice(0, 2).join(" ; ")}` : ""
          }`;
        const inconnus = resultats.filter((r) => r.statut.sorte === "inconnu");
        const nouveaux = resultats.filter((r) => r.statut.sorte === "nouveau");
        const aRetirer = resultats.filter((r) => r.statut.sorte === "a_retirer");
        assert.deepEqual(
          inconnus.slice(0, 8).map(aMontrer),
          [],
          `${inconnus.length} cas en échec hors liste`,
        );
        assert.deepEqual(
          nouveaux.slice(0, 8).map(aMontrer),
          [],
          `${nouveaux.length} cas en échec sur un invariant que la liste ne déclare pas`,
        );
        assert.deepEqual(
          aRetirer
            .slice(0, 8)
            .map(
              (r) =>
                `${r.id} passe : retirer ${r.statut.sorte === "a_retirer" ? r.statut.lots.join(", ") : ""}`,
            ),
          [],
          `${aRetirer.length} cas de la liste des échecs connus passent : la correction est arrivée, la liste doit la retirer`,
        );
      });
    }

    // T14 : le fuseau de la session ne change rien aux gestes. Chaque cas décalé est rejoué avec un
    // TÉMOIN (mêmes gestes, mêmes dates, session au fuseau de la plateforme) : pour les gestes du
    // client (famille t) le verdict est identique mot pour mot. Pour l'arrivée de la comptabilité
    // (famille s) l'écart est un défaut CONNU, borné à I27 : la base date l'effet d'un accès au
    // `current_date` de la session (lot P4, entrée s.fuseau-decale.date-de-session). En réception
    // stricte, plus aucun écart n'est toléré.
    it("le fuseau de la session ne change aucun verdict (T14)", () => {
      const parId = new Map(tousLesResultats.map((r) => [r.id, r]));
      const ecarts: string[] = [];
      let compares = 0;
      for (const r of tousLesResultats) {
        const m = /^(s\.fuseau-decale|t\.fuseau-gestes-session-en-\w+)\/(n=\d+)$/.exec(r.id);
        if (!m) continue;
        const temoin = parId.get(
          `${m[1]!.replace("fuseau-decale", "fuseau-decale-temoin").replace("gestes-session", "gestes-temoin-session")}/${m[2]}`,
        );
        if (!temoin || !r.verdict || !temoin.verdict) continue;
        compares += 1;
        const tolere = !STRICT && m[1] === "s.fuseau-decale" ? ["I27"] : [];
        for (const i of INVARIANTS) {
          if (tolere.includes(i)) continue;
          const [a, b] = [r.verdict, temoin.verdict];
          if (a.invariants[i] !== b.invariants[i] || a.details[i] !== b.details[i])
            ecarts.push(`${r.id} : ${i} diffère de son témoin`);
        }
      }
      assert.deepEqual(ecarts, []);
      assert.ok(
        FILTRE !== null || compares >= (PLEIN ? 12 : 6),
        `${compares} comparaison(s) cas décalé / témoin`,
      );
    });
  },
);
