/**
 * Relire une lecture terminée avec les règles de sa grille, et inscrire ce qu'elles disent.
 *
 * Le moteur du Socle juge ; ce fichier charge et range. Rien n'est prouvé ni retiré ici : une règle
 * contredite se signale à la tour, la pièce garde son état. Le contrôle ne garde que des codes.
 */
import {
  juger,
  motsDeLaPage,
  presenceDe,
  type Contexte,
  type PieceLue,
} from "@malica/socle/engines/regles-de-grille/index";

import type { Requete } from "../db.ts";
import { dateDeLaPiece } from "../depots/dates.ts";
import { lireLeCatalogue, liensDesRegles, type Catalogue } from "./catalogue.ts";
import { chercherLesPieces, lireLaPage, lireLesPieces } from "./pieces.ts";

export interface Constat {
  readonly genre: "regle" | "champ";
  readonly code: string;
  readonly issue: string;
  readonly raisons?: readonly string[];
}

export interface ControleDeGrille {
  readonly comptes: {
    readonly regles: Readonly<Record<string, number>>;
    readonly champs: Readonly<Record<string, number>>;
  };
  readonly constats: readonly Constat[];
}

interface Dossier {
  readonly tenantId: string;
  readonly packId: string;
  /** Le jour des règles : la date de la pièce, à défaut sa réception. */
  readonly jour: string;
  readonly faits: ReadonlyMap<string, string>;
}

/** Le pack, le jour et ce que la société dit d'elle-même ; `null` si la pièce n'a pas de lecture. */
async function lireLeDossier(db: Requete, pieceId: string): Promise<Dossier | null> {
  const { rows } = await db.query<{
    tenant_id: string;
    pack_id: string;
    nom: string;
    matricule: string | null;
    recue_le: string;
    lue: string | null;
    dite: string | null;
  }>(
    `select p.tenant_id, g.pack_version_id as pack_id, o.name as nom,
            nullif(btrim(o.legal_id), '') as matricule,
            to_char(v.recue_le, 'YYYY-MM-DD') as recue_le,
            (select e.payload ->> 'document_date' from capture.extractions e
              where e.piece_id = p.id order by e.created_at desc limit 1) as lue,
            (select x.valeur from capture.precisions x
              where x.piece_id = p.id and x.champ = 'document_date'
              order by x.decided_at desc limit 1) as dite
       from capture.pieces p
       join pieces_v v on v.id = p.id
       join identity.organizations o on o.id = p.tenant_id
       join lateral (select c.grille_id from capture.champs_lus c
                      where c.tenant_id = p.tenant_id and c.piece_id = p.id
                      order by c.created_at desc, c.lecture_id limit 1) l on true
       join ref.grilles g on g.id = l.grille_id
      where p.id = $1`,
    [pieceId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    tenantId: r.tenant_id,
    packId: r.pack_id,
    jour: dateDeLaPiece(r.lue, r.dite) ?? r.recue_le,
    faits: new Map([
      ["nom", r.nom],
      ["recue_le", r.recue_le],
      ...(r.matricule ? [["matricule", r.matricule] as const] : []),
    ]),
  };
}

/** Les champs que la page annonce, même quand leur valeur n'a pas été lue. */
function annoncesDeLaPage(
  texte: string,
  champs: readonly { readonly code: string; readonly reperes: readonly string[] }[],
): ReadonlySet<string> {
  const page = ` ${motsDeLaPage(texte)} `;
  return new Set(
    champs.filter((c) => c.reperes.some((r) => page.includes(` ${r} `))).map((c) => c.code),
  );
}

/** Une règle que la base porte mal se dit « illisible » : elle n'arrête ni la lecture, ni les autres. */
function sansArreter<T>(faire: () => T, sinon: (raison: string) => T): T {
  try {
    return faire();
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (!m.startsWith("regle.")) throw e;
    return sinon("regle_illisible");
  }
}

/** Le jugement seul, sans base : ce que les règles et les champs attendus de sa grille disent d'une pièce. */
export function jugerLaPiece(contexte: Contexte, catalogue: Catalogue): ControleDeGrille {
  const { grille } = contexte.piece;
  const comptes = { regles: {} as Record<string, number>, champs: {} as Record<string, number> };
  const constats: Constat[] = [];
  const compter = (ou: Record<string, number>, issue: string) => (ou[issue] = (ou[issue] ?? 0) + 1);

  for (const { code, regle } of catalogue.regles.get(grille) ?? []) {
    const j = regle
      ? sansArreter<{ issue: string; raisons: readonly string[] }>(
          () => juger(regle, contexte),
          (raison) => ({ issue: "non_evaluable", raisons: [raison] }),
        )
      : { issue: "non_evaluable", raisons: ["regle_illisible"] };
    compter(comptes.regles, j.issue);
    constats.push({
      genre: "regle",
      code,
      issue: j.issue,
      ...(j.raisons.length > 0 ? { raisons: j.raisons } : {}),
    });
  }
  for (const c of catalogue.champs.get(grille) ?? []) {
    if (!c.attendu) continue;
    const p = c.conditionIllisible
      ? { presence: "non_evaluable", raisons: ["regle_illisible"] }
      : sansArreter<{ presence: string; raisons: readonly string[] }>(
          () => presenceDe(c, contexte),
          (raison) => ({ presence: "non_evaluable", raisons: [raison] }),
        );
    compter(comptes.champs, p.presence);
    if (p.presence === "lu" || p.presence === "sans_objet") continue;
    const raisons = [...p.raisons, ...(c.incertain ? ["source_incertaine"] : [])];
    constats.push({
      genre: "champ",
      code: c.code,
      issue: p.presence,
      ...(raisons.length > 0 ? { raisons } : {}),
    });
  }
  return { comptes, constats };
}

/** Les grilles d'un pack à un jour, lues une fois par geste : une reprise relit souvent les mêmes. */
type Catalogues = Map<string, Promise<Catalogue>>;

async function controlerUne(
  db: Requete,
  pieceId: string,
  catalogues: Catalogues,
): Promise<{
  dossier: Dossier;
  catalogue: Catalogue;
  piece: PieceLue;
  controle: ControleDeGrille;
} | null> {
  const dossier = await lireLeDossier(db, pieceId);
  if (!dossier) return null;
  const lue = (await lireLesPieces(db, [pieceId])).get(pieceId);
  if (!lue) return null;
  const cle = `${dossier.packId}|${dossier.jour}`;
  const lecture = catalogues.get(cle) ?? lireLeCatalogue(db, dossier.packId, dossier.jour);
  catalogues.set(cle, lecture);
  const catalogue = await lecture;
  const page = await lireLaPage(db, pieceId);
  const champs = catalogue.champs.get(lue.grille) ?? [];
  const piece: PieceLue = {
    ...lue,
    annonces: page === null ? null : annoncesDeLaPage(page, champs),
  };

  const regles = [
    ...(catalogue.regles.get(piece.grille) ?? []).map((r) => r.regle),
    ...champs.map((c) => c.condition),
  ];
  const ids = new Map<string, Set<string>>();
  const tronquees = new Set<string>();
  for (const [grille, jointures] of liensDesRegles(piece.grille, regles, catalogue.relations)) {
    const trouvees = new Set<string>();
    for (const jointure of jointures) {
      const r = await chercherLesPieces(
        db,
        dossier.tenantId,
        piece,
        grille,
        jointure,
        catalogue.definitions,
        catalogue.piecesLieesMax,
      );
      r.ids.forEach((id) => trouvees.add(id));
      if (r.tronquee) tronquees.add(grille);
    }
    ids.set(grille, trouvees);
  }
  const chargees = await lireLesPieces(db, [...new Set([...ids.values()].flatMap((s) => [...s]))]);
  const pieces = new Map(
    [...ids].map(([grille, s]) => [
      grille,
      // Relue depuis sous une autre grille : elle n'est plus de celle-ci.
      [...s].flatMap((id) => {
        const p = chargees.get(id);
        return p?.grille === grille ? [p] : [];
      }),
    ]),
  );
  const controle = jugerLaPiece(
    {
      piece,
      definitions: catalogue.definitions,
      relations: catalogue.relations,
      pieces,
      tronquees,
      parametres: catalogue.parametres,
      faits: dossier.faits,
      formats: catalogue.formats,
      mois: catalogue.mois,
      glyphes: catalogue.glyphes,
      toleranceMineure: catalogue.toleranceMineure,
    },
    catalogue,
  );
  // Le même constat sur la même lecture ne s'inscrit pas deux fois.
  await db.query(
    `select public.capture_controle_de_grille_inscrire($1, $2, $3::date, $4::jsonb, $5::jsonb)
      where not exists (
        select 1 from (select c.lecture_id, c.comptes, c.constats from capture.controles_de_grille c
                        where c.piece_id = $1 order by c.created_at desc limit 1) d
         where d.lecture_id = $2 and d.comptes = $4::jsonb and d.constats = $5::jsonb)`,
    [
      pieceId,
      lue.lectureId,
      dossier.jour,
      JSON.stringify(controle.comptes),
      JSON.stringify(controle.constats),
    ],
  );
  return { dossier, catalogue, piece, controle };
}

/** Les pièces dont une règle attendait celle-ci : par leur numéro, puis celles qui l'ont dite absente. */
async function piecesAReprendre(
  db: Requete,
  { dossier, catalogue, piece }: { dossier: Dossier; catalogue: Catalogue; piece: PieceLue },
): Promise<string[]> {
  const max = catalogue.reprisesMax;
  const aReprendre = new Set<string>();
  for (const [grille, regles] of catalogue.regles) {
    const jointures = liensDesRegles(
      grille,
      regles.map((r) => r.regle),
      catalogue.relations,
    ).get(piece.grille);
    for (const jointure of jointures ?? []) {
      if (aReprendre.size >= max) break;
      const r = await chercherLesPieces(
        db,
        dossier.tenantId,
        piece,
        grille,
        jointure,
        catalogue.definitions,
        max,
        "depuis",
      );
      if (r.exacte) r.ids.forEach((id) => aReprendre.add(id));
    }
  }
  const { rows } = await db.query<{ piece_id: string }>(
    `select d.piece_id
       from capture.controles_de_grille d
       join capture.pieces p on p.id = d.piece_id
      where d.tenant_id = $1 and d.piece_id <> $2 and d.constats @> $3::jsonb
        and not exists (select 1 from capture.controles_de_grille s
                         where s.piece_id = d.piece_id and s.created_at > d.created_at)
        and p.vis <> 'personnel'::app.vis_t and p.archivee_le is null
        and not exists (select 1 from capture.remplacements r where r.piece_id = p.id)
      order by d.created_at desc limit $4`,
    [
      dossier.tenantId,
      piece.id,
      JSON.stringify([{ raisons: [`piece_liee_absente:${piece.grille}`] }]),
      max,
    ],
  );
  rows.forEach((r) => aReprendre.add(r.piece_id));
  return [...aReprendre].slice(0, max);
}

/**
 * Contrôler la dernière lecture d'une pièce, puis reprendre les pièces qui l'attendaient. `null` : la
 * pièce n'a pas de lecture à contrôler (aucune grille ne l'a lue).
 */
export async function controlerLesRegles(
  db: Requete,
  pieceId: string,
): Promise<(ControleDeGrille & { readonly reprises: number }) | null> {
  const catalogues: Catalogues = new Map();
  const fait = await controlerUne(db, pieceId, catalogues);
  if (!fait) return null;
  // Le relecteur de nuit n'écrit que sur la pièce qu'il relit ; l'espace privé ne regarde que son auteur.
  const { rows } = await db.query<{ seule: boolean }>(
    `select app.dossier_du_service() is not null or p.vis = 'personnel'::app.vis_t as seule
       from capture.pieces p where p.id = $1`,
    [pieceId],
  );
  const reprises = rows[0]?.seule === false ? await piecesAReprendre(db, fait) : [];
  for (const id of reprises) await controlerUne(db, id, catalogues);
  return { ...fait.controle, reprises: reprises.length };
}
