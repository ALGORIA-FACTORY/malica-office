/**
 * Les pièces que le contrôle relit : leur dernière lecture, telle que le sudoku l'a inscrite. Tout passe
 * sous les politiques de l'appelant : une pièce qu'il ne voit pas n'est liée à rien.
 */
import {
  noyauDe,
  serre,
  type Definitions,
  type Jointure,
  type PieceLue,
  type ValeurLue,
} from "@malica/socle/engines/regles-de-grille/index";

import type { Requete } from "../db.ts";

/** Une valeur réduite à ses lettres et ses chiffres, comme `serre` au Socle pour un numéro imprimé. */
const SERREE = `lower(regexp_replace(normalize(translate(c.valeur,
  '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), NFD), '[^[:alnum:]]', '', 'g'))`;

const SURES: ReadonlySet<string> = new Set(["prouve", "conforme"]);

/** La dernière lecture de chaque pièce, et l'exposant de la devise où ses montants sont écrits. */
export async function lireLesPieces(
  db: Requete,
  ids: readonly string[],
): Promise<Map<string, PieceLue & { readonly lectureId: string }>> {
  if (ids.length === 0) return new Map();
  const { rows } = await db.query<{
    id: string;
    lecture_id: string;
    grille: string;
    exposant: number;
    valeurs: ValeurLue[];
  }>(
    `select p.id, l.lecture_id, l.grille_code as grille, d.exposant,
            (select coalesce(jsonb_agg(jsonb_build_object(
                      'champ', c.champ_code, 'rang', c.rang, 'instance', c.instance,
                      'valeur', c.valeur, 'statut', c.statut) order by c.champ_code, c.rang, c.id), '[]')
               from capture.champs_lus c
              where c.piece_id = p.id and c.lecture_id = l.lecture_id
                and c.champ_code is not null) as valeurs
       from capture.pieces p
       join identity.organizations o on o.id = p.tenant_id
       join lateral (select c.lecture_id, c.grille_code from capture.champs_lus c
                      where c.tenant_id = p.tenant_id and c.piece_id = p.id
                      order by c.created_at desc, c.lecture_id limit 1) l on true
       left join lateral (select upper(e.payload ->> 'currency') as devise from capture.extractions e
                           where e.piece_id = p.id order by e.created_at desc limit 1) e on true
       -- La devise lue, à défaut celle du dossier.
       join lateral (select x.exposant from ref.devises x
                      where x.code in (e.devise, o.currency)
                      order by (x.code = e.devise) desc nulls last limit 1) d on true
      where p.id = any($1::uuid[]) and l.grille_code is not null`,
    [ids],
  );
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        lectureId: r.lecture_id,
        grille: r.grille,
        exposant: Number(r.exposant),
        valeurs: r.valeurs,
        annonces: null,
      },
    ]),
  );
}

/** Le texte de la dernière lecture de la pièce, dans l'ordre de la page ; `null` si rien n'est gardé. */
export async function lireLaPage(db: Requete, pieceId: string): Promise<string | null> {
  const { rows } = await db.query<{ texte: string | null }>(
    `select string_agg(t.text, ' ' order by t.page, t.ordinal) as texte
       from capture.token_plan t
      where t.piece_id = $1
        and t.extraction_id is not distinct from
            (select e.id from capture.extractions e where e.piece_id = $1
              order by e.created_at desc limit 1)`,
    [pieceId],
  );
  return rows[0]?.texte ?? null;
}

/** Une clause dont chaque clé est un numéro imprimé : la base retrouve seule les pièces qui la tiennent. */
interface CleExacte {
  readonly champs: readonly string[];
  readonly valeurs: readonly string[];
  /** Le noyau des matricules fiscaux : imprimés courts ou entiers, ils désignent la même société. */
  readonly noyaux: readonly string[];
}

/** Les clauses exactes d'une jointure, avec ce que la pièce de départ y porte. */
function clesExactes(
  jointure: Jointure,
  source: PieceLue,
  cible: string,
  definitions: Definitions,
  sens: "vers" | "depuis",
): CleExacte[] {
  const [ici, la] =
    sens === "vers" ? (["source", "cible"] as const) : (["cible", "source"] as const);
  return jointure.flatMap((clause) => {
    const exacte = clause.every(
      (e) =>
        e.mode === "egal" &&
        !e.source.grain &&
        !e.cible.grain &&
        definitions.get(source.grille)?.get(e[ici].champ)?.type === "identifiant" &&
        definitions.get(cible)?.get(e[la].champ)?.type === "identifiant",
    );
    if (!exacte) return [];
    const champs = new Set<string>();
    const valeurs = new Set<string>();
    const noyaux = new Set<string>();
    for (const e of clause) {
      const chiffres =
        definitions.get(source.grille)?.get(e[ici].champ)?.noyau ??
        definitions.get(cible)?.get(e[la].champ)?.noyau ??
        null;
      for (const v of source.valeurs)
        if (v.champ === e[ici].champ && v.valeur !== null && SURES.has(v.statut)) {
          champs.add(e[la].champ);
          valeurs.add(serre(v.valeur));
          const noyau = chiffres === null ? null : noyauDe(v.valeur, chiffres);
          if (noyau !== null) noyaux.add(noyau);
        }
    }
    valeurs.delete("");
    return [{ champs: [...champs], valeurs: [...valeurs], noyaux: [...noyaux] }];
  });
}

const COURANTES = `p.vis <> 'personnel'::app.vis_t and p.archivee_le is null and p.doublon_de is null
  and not exists (select 1 from capture.remplacements r where r.piece_id = p.id)`;

/**
 * Les pièces d'une grille qui peuvent se lier à `source` : par leur numéro quand la clé en est un, sinon
 * les plus récentes. `tronquee` : la base en porte davantage que `max`, une absence ne se conclut pas.
 */
export async function chercherLesPieces(
  db: Requete,
  tenantId: string,
  source: PieceLue,
  grille: string,
  jointure: Jointure,
  definitions: Definitions,
  max: number,
  sens: "vers" | "depuis" = "vers",
): Promise<{ ids: string[]; tronquee: boolean; exacte: boolean }> {
  const exactes = clesExactes(jointure, source, grille, definitions, sens);
  const exacte = exactes.length > 0;
  if (exactes.some((c) => c.valeurs.length === 0)) return { ids: [], tronquee: false, exacte };
  const valeurs: unknown[] = [tenantId, source.id, grille, max + 1];
  const param = (v: unknown) => `$${valeurs.push(v)}`;
  const porte = (champs: readonly string[], egale: string) =>
    `and p.id in (select c.piece_id from capture.champs_lus c
                   where c.tenant_id = $1 and c.grille_code = $3 and c.champ_code = any(${param(champs)})
                     and c.valeur is not null ${egale})`;
  // Sans numéro, une pièce dont aucune clé n'est lue ne se lie à rien : on ne la charge pas.
  const cote = sens === "vers" ? "cible" : "source";
  const clauses = exacte
    ? exactes.map((c) =>
        porte(
          c.champs,
          `and (${SERREE} = any(${param(c.valeurs)}) or exists (
                 select 1 from unnest(${param(c.noyaux)}::text[]) n where starts_with(${SERREE}, n)))`,
        ),
      )
    : [porte([...new Set(jointure.flatMap((c) => c.map((e) => e[cote].champ)))], "")];
  const { rows } = await db.query<{ id: string }>(
    `select p.id from capture.pieces p
      where p.tenant_id = $1 and p.id <> $2 and ${COURANTES}
        ${clauses.join("\n        ")}
      order by p.created_at desc, p.id limit $4`,
    valeurs,
  );
  return { ids: rows.slice(0, max).map((r) => r.id), tronquee: rows.length > max, exacte };
}
