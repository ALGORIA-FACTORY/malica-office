/**
 * Chaque fonction de la base qui reçoit un identifiant regarde qui demande.
 *
 * Une fonction `security definer` s'exécute avec les droits de son propriétaire : quand il n'est
 * soumis à aucune politique, la fonction porte elle-même la règle de lecture (R6). Cet inventaire
 * relit le catalogue : toute fonction de ce genre qu'une session peut appeler (`authenticated`,
 * `anon`) avec un identifiant (`uuid`, `uuid[]`) ou un `jsonb` appelle une GARDE, ou elle est
 * nommée avec sa raison dans `verrous/fonctions-et-gardes.json`.
 *
 *   - Une fonction nouvelle sans garde fait échouer l'épreuve. Trois issues : vérifier qui demande
 *     (`app.dossier_ouvert`, `app.piece_lisible`…), la passer en `security invoker` quand les
 *     politiques suffisent, ou retirer son exécution à `authenticated` quand seules d'autres
 *     fonctions l'appellent.
 *   - Une fonction nommée qui a désormais sa garde, ou qui n'existe plus, le fait échouer aussi.
 *
 * Les portes du `portier` n'y figurent pas : elles s'exécutent sous les politiques de leur
 * appelant. Nommer l'acteur (`auth.uid()` écrit dans une ligne) n'est pas une garde ; comparer une
 * colonne à `auth.uid()` en est une. L'inventaire dit que la garde est appelée, pas qu'elle l'est
 * bien : `une-fonction-repond-a-qui-lit-le-dossier.test.ts` éprouve les réponses.
 *
 *   node --experimental-strip-types --test src/chaque-fonction-regarde-qui-demande.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import pg from "pg";

const VERROU = JSON.parse(
  readFileSync(new URL("./verrous/fonctions-et-gardes.json", import.meta.url), "utf8"),
) as { gardes: Record<string, string>; sans_garde: Record<string, string> };

interface Fonction {
  nom: string;
  signature: string;
  corps: string;
}

/** Le code seul : une garde citée dans un commentaire ne garde rien. */
const sansCommentaires = (sql: string) =>
  sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--.*$/gm, " ");

const appelle = (corps: string, fonction: string) =>
  new RegExp(`\\b${fonction.replace(".", "\\.")}\\s*\\(`).test(corps);

/** La personne de la session comparée à une colonne : `titulaire = auth.uid()`. */
const COMPARE_LA_PERSONNE = /(=|<>)\s*(\(\s*select\s+)?auth\.uid\(\)/;

const gardesDe = (corps: string) =>
  Object.keys(VERROU.gardes).filter((garde) => appelle(corps, garde));

describe(
  "chaque fonction qui reçoit un identifiant regarde qui demande",
  { skip: !process.env["DATABASE_URL_ADMIN"] },
  () => {
    let pool: pg.Pool;
    let fonctions: Fonction[] = [];

    before(async () => {
      pool = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
      const { rows } = await pool.query<Fonction>(
        `select n.nspname || '.' || p.proname as nom,
                n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as signature,
                p.prosrc as corps
           from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           join pg_roles r on r.oid = p.proowner
          where p.prosecdef and (r.rolsuper or r.rolbypassrls)
            and n.nspname not in ('pg_catalog', 'information_schema')
            and p.prorettype <> 'trigger'::regtype
            and p.proargtypes::oid[] && array['uuid', 'uuid[]', 'jsonb']::regtype[]::oid[]
            and (has_function_privilege('authenticated', p.oid, 'execute')
                 or has_function_privilege('anon', p.oid, 'execute'))
            and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
          order by 1, 2`,
      );
      fonctions = rows.map((f) => ({ ...f, corps: sansCommentaires(f.corps) }));
      assert.ok(fonctions.length > 200, "le catalogue se lit");
    });

    after(async () => {
      await pool?.end();
    });

    it("une fonction sans garde est nommée avec sa raison, et elle seule", () => {
      const releve = fonctions
        .filter((f) => !COMPARE_LA_PERSONNE.test(f.corps) && gardesDe(f.corps).length === 0)
        .map((f) => f.signature);
      const nommees = Object.keys(VERROU.sans_garde);
      assert.deepEqual(
        {
          nouvelles: releve.filter((f) => !nommees.includes(f)),
          reglees: nommees.filter((f) => !releve.includes(f)),
        },
        { nouvelles: [], reglees: [] },
        "nouvelles : vérifiez qui demande (app.dossier_ouvert, app.piece_lisible), passez en " +
          "security invoker, ou retirez l'exécution à authenticated ; réglées : retirez-les de " +
          "verrous/fonctions-et-gardes.json",
      );
    });

    it("chaque garde existe, sert, et mène à la personne de la session", async () => {
      const { rows } = await pool.query<{ nom: string; corps: string }>(
        `select n.nspname || '.' || p.proname as nom, string_agg(p.prosrc, E'\\n') as corps
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname not in ('pg_catalog', 'information_schema') group by 1`,
      );
      const corps = new Map(rows.map((r) => [r.nom, sansCommentaires(r.corps)]));
      /** Lit-elle la session, elle-même ou par une autre garde ? */
      const meneALaPersonne = (nom: string, vues: ReadonlySet<string> = new Set()): boolean => {
        const c = corps.get(nom);
        if (c === undefined || vues.has(nom)) return false;
        const suite = new Set([...vues, nom]);
        return (
          /\bauth\.uid\(\)|current_setting\('(request\.jwt\.claim\.|malica\.origine)/.test(c) ||
          [...corps.keys()].some((g) => g !== nom && appelle(c, g) && meneALaPersonne(g, suite))
        );
      };
      const enDefaut = Object.keys(VERROU.gardes).filter(
        (g) => !fonctions.some((f) => f.nom !== g && appelle(f.corps, g)) || !meneALaPersonne(g),
      );
      assert.deepEqual(enDefaut, [], "garde absente, sans usage, ou qui ne lit pas la session");
    });

    it("chaque entrée dit sa raison", () => {
      const sansRaison = [...Object.entries(VERROU.gardes), ...Object.entries(VERROU.sans_garde)]
        .filter(([, raison]) => raison.trim().length < 20)
        .map(([cle]) => cle);
      assert.deepEqual(sansRaison, []);
    });

    it("l'inventaire voit une fonction sans garde, et reconnaît chaque forme de garde", () => {
      const gardee = (corps: string) => {
        const code = sansCommentaires(corps);
        return COMPARE_LA_PERSONNE.test(code) || gardesDe(code).length > 0;
      };
      assert.equal(gardee("select max(c.jour) from t c where c.tenant_id = p_dossier"), false);
      assert.equal(gardee("select 1 -- app.dossier_ouvert(p_dossier)"), false);
      assert.equal(gardee("insert into t (par) values (auth.uid())"), false);
      assert.equal(gardee("select 1 from t where app.dossier_ouvert(p_dossier)"), true);
      assert.equal(gardee("select 1 from t where t.titulaire = auth.uid()"), true);
    });
  },
);
