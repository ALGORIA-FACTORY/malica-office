/**
 * Les mots des formes juridiques d'un pack (`ref.formes_juridiques`) : « société », « SARL »,
 * « anonyme »… Ils n'identifient personne. Lus une fois, pour ceux qui comparent des noms : le
 * titulaire d'une pièce (`titulaire-des-pieces.ts`) et les tiers présents sur une pièce
 * (`malica/lecture/tiers-presents.ts`).
 */
import { comparable } from "@malica/socle/mot-comparable";

import type { Requete } from "../db.ts";

const EN_VIGUEUR = `valid_from <= current_date and (valid_to is null or valid_to >= current_date)`;

export async function motsDesFormesJuridiques(db: Requete, packId: string): Promise<Set<string>> {
  const { rows } = await db.query<{ code: string; libelle: string }>(
    `select code, libelle from ref.formes_juridiques
      where pack_version_id = $1 and dans_les_noms and ${EN_VIGUEUR}`,
    [packId],
  );
  const mots = new Set<string>();
  for (const f of rows)
    for (const m of comparable(`${f.code} ${f.libelle}`).split(/[^\p{L}\p{N}]+/u))
      if (m !== "") mots.add(m);
  return mots;
}
