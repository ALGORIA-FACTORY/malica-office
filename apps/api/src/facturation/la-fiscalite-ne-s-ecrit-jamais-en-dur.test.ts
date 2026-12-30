/**
 * Ni un taux de TVA, ni un droit de timbre, ni le code du taux normal ne s'écrit en dur : ils se
 * lisent, datés, dans le référentiel du pack (`ref.tva_rates`, `ref.socle_params` : codes
 * facture.code_tva_standard et facture.droit_de_timbre), par UNE seule fonction
 * (`facturation.fiscalite_en_vigueur`), au jour que dit UNE seule fonction
 * (`facturation.date_fiscale`). Quand la loi de finances change au 1er janvier, on saisit une
 * ligne datée (`plateforme.fiscalite_publier`) : aucun code ne bouge.
 *
 *   1. le code de facturation (API et écrans) ne porte ni taux, ni timbre, ni code de taux ;
 *   2. une migration FUTURE n'écrit ni code de taux, ni code de timbre, ni facteur 1,19 dans une
 *      fonction : elle lit `fiscalite_en_vigueur` (une ligne de DONNÉE datée reste permise) ;
 *   3. dans la base, seules la lecture et les deux portes de saisie nomment ces codes ; aucune
 *      émission ne relit `ref.tva_rates` ou `ref.socle_params` à son compte (les deux doublons que
 *      l'émission du mois et le relevé du cabinet portaient ont disparu en 20261231394100).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { ADMIN, pool } from "./decor-d-avance.ts";

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = join(ICI, "../../../..");
/** La dernière migration qui a le droit de nommer les codes dans une fonction. */
const DERNIERE_MIGRATION_DU_LOT = "20261231394200";

const EN_DUR =
  /TVA19|droit_de_timbre|code_tva_standard|\*\s*1[.,]19\b|\*\s*0[.,]19\b|\b0[.,]19\b|\btimbre\w*\s*:?[:=]\s*[0-9]|\btaux\w*\s*:?[:=]\s*0?[.,][0-9]/i;

/**
 * La lecture de référence est le seul endroit qui nomme ces deux codes : la redéfinir oblige à les
 * redire. Seuls ces deux noms, et dans son seul corps, passent ; un taux ou un montant y reste une faute.
 */
const sansLesCodesDeLaLecture = (sql: string) =>
  sql.replace(
    /create or replace function facturation\.fiscalite_en_vigueur\([\s\S]*?\$function\$;/gi,
    (corps) => corps.replace(/facture\.(?:droit_de_timbre|code_tva_standard)\b/g, "facture.code"),
  );

/** Les fichiers de production de la facturation : ni épreuve, ni décor, ni message. */
function codeDeFacturation(): string[] {
  const sortie: string[] = [];
  const parcourir = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === "dist") continue;
      const chemin = join(dir, e.name);
      if (e.isDirectory()) {
        // Le banc des invariants est du code d'épreuve (son décor pose une loi de finances d'essai).
        if (e.name === "__tests__" || e.name === "les-invariants-de-facturation") continue;
        parcourir(chemin);
      } else if (
        /\.tsx?$/.test(e.name) &&
        !/\.test\.tsx?$/.test(e.name) &&
        !/^decor([-.])/.test(e.name) &&
        !/^messages/.test(e.name) &&
        /factur|paiement|abonnement|relance|forfait|licence|releve|recharge/i.test(chemin)
      )
        sortie.push(chemin);
    }
  };
  for (const d of ["apps/api/src", "apps/web/src", "packages/socle/src"])
    parcourir(join(RACINE, d));
  return sortie;
}

describe("la fiscalité ne s'écrit jamais en dur", () => {
  after(async () => {
    await pool?.end();
  });

  it("le détecteur voit un taux, un timbre, un code de taux et un facteur écrits en dur", () => {
    for (const faute of [
      "const code = 'TVA19';",
      "where code = 'facture.droit_de_timbre'",
      "where code = 'facture.code_tva_standard'",
      "v_ttc := v_ht * 1.19;",
      "v_tva := round(v_ht * 0.19, 3);",
      "const taux = 0.19;",
      "timbre = 1;",
      "timbre := 1;",
      "taux := 0.19;",
    ])
      assert.match(faute, EN_DUR, faute);
    for (const permis of [
      "const taux = await lireLeTaux(db, jour);",
      "select * from facturation.fiscalite_en_vigueur(v_jour);",
    ])
      assert.doesNotMatch(permis, EN_DUR, permis);
  });

  it("redéfinir la lecture de référence redit ses deux codes, jamais une valeur ; personne d'autre ne les nomme", () => {
    const fonction = (nom: string, corps: string) =>
      `create or replace function ${nom}(p_le date) as $function$\n${corps}\n$function$;`;
    const code = "sp.code = 'facture.droit_de_timbre'";
    const lue = "facturation.fiscalite_en_vigueur";
    assert.doesNotMatch(sansLesCodesDeLaLecture(fonction(lue, code)), EN_DUR);
    assert.match(sansLesCodesDeLaLecture(fonction(lue, "timbre := 1;")), EN_DUR);
    assert.match(sansLesCodesDeLaLecture(fonction(lue, "code = 'TVA19'")), EN_DUR);
    assert.match(sansLesCodesDeLaLecture(fonction("facturation.une_autre", code)), EN_DUR);
  });

  it("le code de facturation ne porte ni taux, ni timbre, ni code de taux", () => {
    const fautes: string[] = [];
    const fichiers = codeDeFacturation();
    assert.ok(fichiers.length > 10, `de quoi balayer : ${fichiers.length} fichiers`);
    for (const f of fichiers) {
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((ligne, i) => {
          if (/^\s*(\/\/|\*|\/\*)/.test(ligne)) return;
          if (EN_DUR.test(ligne)) fautes.push(`${relative(RACINE, f)}:${i + 1} : ${ligne.trim()}`);
        });
    }
    assert.deepEqual(fautes, []);
  });

  it("une migration future lit la fiscalité par fiscalite_en_vigueur : jamais un code, un taux ni un facteur en dur dans une fonction", () => {
    const dossier = join(RACINE, "db/migrations");
    const fautes: string[] = [];
    for (const f of readdirSync(dossier).filter(
      (n) => n.slice(0, 14) > DERNIERE_MIGRATION_DU_LOT,
    )) {
      const sql = readFileSync(join(dossier, f), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/--[^\n]*/g, "");
      // Une ligne de DONNÉE datée (insert dans ref.tva_rates / ref.socle_params) reste permise.
      const sansDonnees = sql.replace(
        /insert\s+into\s+ref\.(tva_rates|socle_params)[\s\S]*?;/gi,
        "",
      );
      sansLesCodesDeLaLecture(sansDonnees)
        .split("\n")
        .forEach((ligne, i) => {
          if (EN_DUR.test(ligne)) fautes.push(`${f}:${i + 1} : ${ligne.trim()}`);
        });
    }
    assert.deepEqual(
      fautes,
      [],
      "lisez facturation.fiscalite_en_vigueur(facturation.date_fiscale(...)) ; une loi nouvelle se saisit par plateforme.fiscalite_publier",
    );
  });

  it(
    "dans la base, seules la lecture et les portes de saisie nomment les codes ; aucune émission ne relit le référentiel fiscal",
    { skip: !ADMIN },
    async () => {
      const lisant = async (motif: string) => {
        const { rows } = await pool!.query<{ fn: string }>(
          `select n.nspname || '.' || p.proname as fn
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('facturation', 'plateforme', 'public')
              and p.prokind = 'f' and p.prosrc ~* $1
            order by 1`,
          [motif],
        );
        return rows.map((r) => r.fn);
      };
      const lectureEtPortes = [
        "facturation.fiscalite_en_vigueur",
        "plateforme.fiscalite_combler",
        "plateforme.fiscalite_publier",
      ];
      assert.deepEqual(await lisant("droit_de_timbre"), lectureEtPortes);
      assert.deepEqual(await lisant("code_tva_standard"), lectureEtPortes);
      assert.deepEqual(
        await lisant("TVA19"),
        [],
        "le code du taux normal est une donnée, pas du code",
      );
      assert.deepEqual(
        await lisant("ref\\.tva_rates|ref\\.socle_params"),
        // Le catalogue des références de la Tour LIT ces tables pour les montrer, valeur et source ; il n'émet
        // rien (ce n'est pas une porte de facturation). Toute autre lecture reste interdite.
        [
          "facturation.fiscalite_en_vigueur",
          "plateforme.catalogue_lire",
          "plateforme.fiscalite_combler",
          "plateforme.fiscalite_publier",
        ],
        "personne d'autre ne relit le taux ou le timbre : toute émission passe par la lecture",
      );
    },
  );

  it(
    "la règle du jour fiscal s'écrit une fois : les émissions du mois et du cabinet la demandent à date_fiscale",
    { skip: !ADMIN },
    async () => {
      const { rows } = await pool!.query<{ fn: string }>(
        `select n.nspname || '.' || p.proname as fn
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'facturation' and p.prokind = 'f'
            and p.prosrc ~ 'date_fiscale' and p.proname <> 'date_fiscale'
          order by 1`,
      );
      assert.deepEqual(
        rows.map((r) => r.fn),
        [
          // R5 (règle simple du 28 novembre 2026) : le devis d'une période est l'émission, il fixe
          // la TVA et le timbre au jour où la période payée commence — par `date_fiscale`, une fois.
          "facturation.devis_de_periode",
          // Le règlement de recharges seules (DEC-FAC-16, 20261231650600) se chiffre à la fiscalité de
          // leur facture, demandée à `date_fiscale('recharge')` ; avec une période, il reprend son devis.
          "facturation.reglement_chiffrer",
          "facturation.releve_etablir",
          // Une facture corrigée garde les dates de la première, donc sa fiscalité.
          "facturation.remplacement_chiffrer",
          "facturation.une_facture_nait_a_la_fiscalite_de_sa_periode",
        ],
      );
    },
  );
});
