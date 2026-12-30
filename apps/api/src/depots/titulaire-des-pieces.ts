/**
 * À qui sont les pièces typées d'une liste (OCR-38, recette du 27 novembre 2026).
 *
 * Une quittance, un procès-verbal, un relevé adressés à une AUTRE société se lisaient comme ceux du
 * dossier. Les champs qui nomment une partie de la pièce (`ref.grille_parties`) sont lus dans la
 * dernière inscription de la pièce et comparés à la fiche du dossier par la règle du Socle
 * (`auNomDeLaSociete`) : le matricule par sa clé, le nom hors forme juridique (`ref.formes_juridiques`).
 *
 * Une requête par grandeur pour TOUTE la liste (parties, dossiers), jamais une par pièce. Un pack dont
 * la forme du matricule manque ne compare rien : la pièce ne dit rien (jamais une erreur de liste).
 */
import { auNomDeLaSociete } from "@malica/socle/titulaire-de-la-piece";
import type { CorrectionDeChamp } from "@malica/socle/lecture-corrigee";

import type { Requete } from "../db.ts";
import { jourDeLaPlateforme } from "../horloge.ts";
import { motsDesFormesJuridiques } from "./formes-juridiques.ts";
import { lireLesReglesDeLecture } from "../malica/lecture/regles-de-lecture.ts";

/**
 * Pour chaque pièce demandée : `true` (au nom de la société), `false` (au nom d'une autre),
 * `null` ou absente (rien à comparer). Les pièces d'une facture n'ont pas de partie typée.
 */
export async function auNomDeLaSocieteParPiece(
  db: Requete,
  pieceIds: readonly string[],
  /** Ce que les personnes ont corrigé (`correctionsDesPieces`) : la partie corrigée est la bonne. */
  corrections: ReadonlyMap<string, readonly CorrectionDeChamp[]> = new Map(),
): Promise<Map<string, boolean | null>> {
  const rendu = new Map<string, boolean | null>();
  if (pieceIds.length === 0) return rendu;

  const { rows: inscrites } = await db.query<{
    piece_id: string;
    tenant_id: string;
    jurisdiction: string;
    nature: "nom" | "matricule";
    champ: string;
    valeur: string | null;
  }>(
    `select t.id as piece_id, pv.tenant_id, o.jurisdiction, gp.nature, gp.champ_code as champ, l.valeur
       from unnest($1::uuid[]) t(id)
       join pieces_v pv on pv.id = t.id
       join organizations_v o on o.id = pv.tenant_id
       join lateral (select x.lecture_id, x.grille_code from capture.champs_lus x
                      where x.piece_id = t.id order by x.created_at desc, x.lecture_id limit 1) d
         on true
       join ref.jurisdiction_packs jp on jp.jurisdiction = o.jurisdiction
       join ref.grille_parties gp
         on gp.pack_version_id = jp.id and gp.grille_code = d.grille_code
       left join capture.champs_lus l
         on l.piece_id = t.id and l.lecture_id = d.lecture_id and l.champ_code = gp.champ_code
        and l.rang is null
      where gp.valid_from <= current_date and (gp.valid_to is null or gp.valid_to >= current_date)`,
    [pieceIds],
  );
  const parties = inscrites.flatMap((p) => {
    const dite = corrections.get(p.piece_id)?.find((c) => c.champ === p.champ && c.rang === null);
    const valeur = dite ? dite.valeur : p.valeur;
    return valeur === null ? [] : [{ ...p, valeur }];
  });
  if (parties.length === 0) return rendu;

  const tenants = [...new Set(parties.map((p) => p.tenant_id))];
  const { rows: societes } = await db.query<{
    id: string;
    name: string | null;
    legal_id: string | null;
  }>(`select id, name, legal_id from organizations_v where id = any($1::uuid[])`, [tenants]);
  const societe = new Map(societes.map((s) => [s.id, s]));

  // Les règles du pack, une fois par juridiction : la forme du matricule et les formes juridiques.
  const regles = new Map<
    string,
    {
      format: Awaited<ReturnType<typeof lireLesReglesDeLecture>>["matricule"];
      formes: Set<string>;
    } | null
  >();
  for (const jurisdiction of new Set(parties.map((p) => p.jurisdiction))) {
    try {
      const { rows: packs } = await db.query<{ id: string }>(
        `select id from ref_packs_v
          where jurisdiction = $1 and effective_from <= current_date
          order by effective_from desc limit 1`,
        [jurisdiction],
      );
      const packId = packs[0]?.id;
      if (!packId) {
        regles.set(jurisdiction, null);
        continue;
      }
      const jour = jourDeLaPlateforme();
      const [{ matricule }, formes] = await Promise.all([
        lireLesReglesDeLecture(db, packId, jour),
        motsDesFormesJuridiques(db, packId),
      ]);
      regles.set(jurisdiction, { format: matricule, formes });
    } catch (e) {
      // Un pack sans forme de matricule ne compare rien : la liste reste lisible.
      console.error(
        `titulaire : règles du pack indisponibles (${jurisdiction}) : ${e instanceof Error ? e.message : String(e)}`,
      );
      regles.set(jurisdiction, null);
    }
  }

  const parPiece = new Map<
    string,
    { tenant: string; jurisdiction: string; noms: string[]; matricules: string[] }
  >();
  for (const p of parties) {
    const e = parPiece.get(p.piece_id) ?? {
      tenant: p.tenant_id,
      jurisdiction: p.jurisdiction,
      noms: [],
      matricules: [],
    };
    (p.nature === "nom" ? e.noms : e.matricules).push(p.valeur);
    parPiece.set(p.piece_id, e);
  }
  for (const [pieceId, e] of parPiece) {
    const r = regles.get(e.jurisdiction);
    const s = societe.get(e.tenant);
    rendu.set(
      pieceId.toLowerCase(),
      r && s
        ? auNomDeLaSociete(
            { nom: s.name, matricule: s.legal_id },
            { noms: e.noms, matricules: e.matricules },
            r.format,
            r.formes,
          )
        : null,
    );
  }
  return rendu;
}
