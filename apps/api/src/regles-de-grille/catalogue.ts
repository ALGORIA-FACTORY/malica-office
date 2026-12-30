/**
 * Ce que les grilles demandent, lu en base au jour de la pièce : les champs attendus, les règles, les
 * liens entre pièces, et les valeurs légales que les règles nomment. Rien n'a de valeur par défaut :
 * un seuil que la base ne date pas laisse sa règle non évaluable.
 */
import { D, Decimal } from "@malica/socle/domain/decimal";
import {
  lireLaJointure,
  lireLaRegle,
  motsDeLaPage,
  parcourir,
  RegleIllisible,
  type DefinitionDeChamp,
  type Definitions,
  type FormatDIdentifiant,
  type Jointure,
  type Noeud,
  type Relation,
  type TypeDeChamp,
} from "@malica/socle/engines/regles-de-grille/index";

import type { Requete } from "../db.ts";

interface RegleDeGrille {
  readonly code: string;
  /** `null` : la base porte un texte que le moteur ne sait pas lire. */
  readonly regle: Noeud | null;
}

interface ChampDeGrille {
  readonly code: string;
  /** Les mots qui annoncent le champ sur la page, prêts à comparer. */
  readonly reperes: readonly string[];
  /** Le champ est dû : toujours (`condition` nulle) ou quand elle est vraie. */
  readonly attendu: boolean;
  readonly condition: Noeud | null;
  readonly conditionIllisible: boolean;
  /** L'obligation n'a pas de source sûre : le manque se dit, avec cette réserve. */
  readonly incertain: boolean;
}

export interface Catalogue {
  readonly definitions: Definitions;
  readonly relations: ReadonlyMap<string, readonly Relation[]>;
  readonly regles: ReadonlyMap<string, readonly RegleDeGrille[]>;
  readonly champs: ReadonlyMap<string, readonly ChampDeGrille[]>;
  readonly parametres: ReadonlyMap<string, Decimal>;
  readonly formats: ReadonlyMap<string, FormatDIdentifiant>;
  readonly mois: ReadonlyMap<string, number>;
  readonly glyphes: readonly string[];
  readonly toleranceMineure: number;
  readonly piecesLieesMax: number;
  readonly reprisesMax: number;
}

const TOLERANCE = "lecture.tolerance_arrondi_mineure";
const PIECES_LIEES_MAX = "lecture.controle_pieces_liees_max";
const REPRISES_MAX = "lecture.controle_reprises_max";

/** Un texte que la base porte mal n'arrête pas les autres : il se dit illisible. */
function lue<T>(lire: (texte: string) => T, texte: string): T | null {
  try {
    return lire(texte);
  } catch (e) {
    if (e instanceof RegleIllisible) return null;
    throw e;
  }
}

function ranger<T, V>(lignes: readonly T[], cle: (l: T) => string, valeur: (l: T) => V) {
  const m = new Map<string, V[]>();
  for (const l of lignes) {
    const k = cle(l);
    const deja = m.get(k);
    if (deja) deja.push(valeur(l));
    else m.set(k, [valeur(l)]);
  }
  return m;
}

const memeChamp = (champ: string): Jointure[number][number] => ({
  source: { champ, grain: null, decalage: 0 },
  cible: { champ, grain: null, decalage: 0 },
  mode: "egal",
});

/** Les liens et les pièces que des règles nomment : leur grille, et la clé qui y mène. */
export function liensDesRegles(
  grille: string,
  regles: readonly (Noeud | null)[],
  relations: ReadonlyMap<string, readonly Relation[]>,
): Map<string, Set<Jointure>> {
  const vers = new Map<string, Set<Jointure>>();
  const noter = (cible: string, j: Jointure) => {
    const deja = vers.get(cible) ?? new Set<Jointure>();
    deja.add(j);
    vers.set(cible, deja);
  };
  for (const r of regles) {
    if (!r) continue;
    parcourir(r, (n) => {
      // `unique(a, b)` cherche, dans la grille de la pièce, une autre qui porte les mêmes a et b.
      if (n.n === "appel" && n.nom === "unique") {
        noter(
          grille,
          n.args.flatMap((a) => (a.n === "champ" ? [[memeChamp(a.code)]] : [])),
        );
        return;
      }
      if ((n.n !== "champ" && n.n !== "grille") || n.grille === null) return;
      const { grille: cible, jointure } = n;
      if (jointure) noter(cible, jointure);
      else
        for (const x of relations.get(grille) ?? [])
          if (x.vers.includes(cible)) noter(cible, x.jointure);
    });
  }
  return vers;
}

/** « 2/3 » se tronque : arrondi au-dessus, il refuserait la majorité atteinte juste. */
const valeurLegale = (v: string): Decimal => {
  const [n, d] = v.split("/");
  return d ? D(n!).div(d).toDecimalPlaces(20, Decimal.ROUND_DOWN) : D(v);
};

/** `packId` et `jour` (`AAAA-MM-JJ`) désignent les grilles et les valeurs en vigueur. */
export async function lireLeCatalogue(
  db: Requete,
  packId: string,
  jour: string,
): Promise<Catalogue> {
  const enVigueur = (t: string) =>
    `${t}.valid_from <= $2::date and (${t}.valid_to is null or ${t}.valid_to >= $2::date)`;
  const { rows: champs } = await db.query<{
    grille: string;
    code: string;
    type: TypeDeChamp;
    repetee: boolean;
    reperes: string[];
    noyau: number | null;
    obligatoire: "oui" | "non" | "selon_cas";
    presence: string | null;
    sans_presence: string | null;
    incertain: boolean;
  }>(
    `select g.code as grille, c.code, c.type, c.repetee, c.reperes_fr || c.reperes_ar as reperes,
            (select f.noyau_chiffres from ref.identifiant_formats f
              where f.pack_version_id = $1 and f.kind = c.format_code and ${enVigueur("f")}
              order by f.valid_from desc limit 1) as noyau,
            c.obligatoire, c.presence, c.sans_presence, c.source_fondement = 'incertain' as incertain
       from ref.grilles g join ref.grille_champs c on c.grille_id = g.id
      where g.pack_version_id = $1 and ${enVigueur("g")}
      order by g.code, c.code`,
    [packId, jour],
  );
  const { rows: regles } = await db.query<{ grille: string; code: string; controle: string }>(
    `select g.code as grille, p.code, p.controle
       from ref.grilles g join ref.grille_preuves p on p.grille_id = g.id
      where g.pack_version_id = $1 and ${enVigueur("g")} and p.controle is not null
      order by g.code, p.code`,
    [packId, jour],
  );
  const { rows: relations } = await db.query<{ grille: string; vers: string[]; jointure: string }>(
    `select g.code as grille, r.vers_grilles as vers, r.jointure
       from ref.grilles g join ref.grille_relations r on r.grille_id = g.id
      where g.pack_version_id = $1 and ${enVigueur("g")} and r.jointure is not null
      order by g.code, r.vers, r.nature, r.cle`,
    [packId, jour],
  );
  const { rows: parametres } = await db.query<{ code: string; valeur: string }>(
    // La fin d'une valeur légale est exclue (`fiscal_param_sans_chevauchement`).
    `select f.code, case when f.valeur_brute ~ '^[0-9]+/[1-9][0-9]*$' then f.valeur_brute
                         else f.valeur_num::text end as valeur
       from ref.fiscal_parameters f
       join ref.jurisdiction_packs p on p.jurisdiction = f.jurisdiction
      where p.id = $1 and f.valeur_num is not null
        and f.valid_from <= $2::date and (f.valid_to is null or f.valid_to > $2::date)`,
    [packId, jour],
  );
  const { rows: formats } = await db.query<{
    kind: string;
    motifs: string[];
    algorithme: "iso7064_mod97_10" | "cle_rib_mod97" | null;
    modulo: number | null;
  }>(
    `select distinct on (f.kind) f.kind,
            array_remove(array[f.pattern, f.pattern_lu, f.pattern_apparent], null) as motifs,
            c.algorithme, c.modulo
       from ref.identifiant_formats f
       left join ref.identifiant_controles c
         on c.pack_version_id = f.pack_version_id and c.kind = f.kind
        and c.algorithme <> 'lettre_ponderee' and ${enVigueur("c")}
      where f.pack_version_id = $1 and ${enVigueur("f")}
      order by f.kind, f.valid_from desc`,
    [packId, jour],
  );
  const { rows: mois } = await db.query<{ nom: string; mois: number }>(
    `select m.nom, m.mois from ref.mois_en_lettres m where m.pack_version_id = $1 and ${enVigueur("m")}`,
    [packId, jour],
  );
  const { rows: glyphes } = await db.query<{ glyphe: string }>(
    `select distinct g.glyphe from ref.glyphes_confondus g
      where g.pack_version_id = $1 and ${enVigueur("g")} order by g.glyphe`,
    [packId, jour],
  );
  const { rows: reglages } = await db.query<{ code: string; valeur: string }>(
    `select distinct on (s.code) s.code, s.value_num::text as valeur from ref.socle_params s
      where s.pack_version_id = $1 and ${enVigueur("s")} and s.code = any($3::text[])
      order by s.code, s.valid_from desc`,
    [packId, jour, [TOLERANCE, PIECES_LIEES_MAX, REPRISES_MAX]],
  );
  const reglage = (code: string): number => {
    const v = reglages.find((r) => r.code === code)?.valeur;
    if (v === undefined) throw new Error(`contrôle des grilles : réglage absent du pack : ${code}`);
    return Number(v);
  };

  const definitions = new Map<string, Map<string, DefinitionDeChamp>>();
  for (const c of champs) {
    const grille = definitions.get(c.grille) ?? new Map<string, DefinitionDeChamp>();
    grille.set(c.code, {
      type: c.type,
      repetee: c.repetee,
      annonce: c.reperes.length > 0,
      noyau: c.noyau,
    });
    definitions.set(c.grille, grille);
  }
  return {
    definitions,
    regles: ranger(
      regles,
      (r) => r.grille,
      (r) => ({ code: r.code, regle: lue(lireLaRegle, r.controle) }),
    ),
    champs: ranger(
      champs,
      (c) => c.grille,
      (c): ChampDeGrille => {
        const condition = c.presence === null ? null : lue(lireLaRegle, c.presence);
        return {
          code: c.code,
          reperes: c.reperes.map(motsDeLaPage).filter((m) => m !== ""),
          attendu: c.presence !== null || c.obligatoire === "oui",
          condition,
          conditionIllisible: c.presence !== null && condition === null,
          incertain: c.incertain,
        };
      },
    ),
    relations: ranger(
      relations.flatMap((r) => {
        const jointure = lue(lireLaJointure, r.jointure);
        return jointure ? [{ grille: r.grille, vers: r.vers, jointure }] : [];
      }),
      (r) => r.grille,
      ({ vers, jointure }) => ({ vers, jointure }),
    ),
    parametres: new Map(parametres.map((p) => [p.code, valeurLegale(p.valeur)])),
    formats: new Map(
      formats.map((f) => [
        f.kind,
        {
          motifs: f.motifs,
          controle:
            f.algorithme && f.modulo ? { algorithme: f.algorithme, modulo: f.modulo } : null,
        },
      ]),
    ),
    mois: new Map(mois.map((m) => [motsDeLaPage(m.nom), Number(m.mois)])),
    glyphes: glyphes.map((g) => g.glyphe),
    toleranceMineure: reglage(TOLERANCE),
    piecesLieesMax: reglage(PIECES_LIEES_MAX),
    reprisesMax: reglage(REPRISES_MAX),
  };
}
