/**
 * Les codes de taxe des lignes qu'une personne inscrit, sur une pièce ou depuis le relevé : ce que le
 * référentiel en dit, et le motif d'une TVA qui reste au coût.
 */
import type { SensDUnTaux } from "@malica/socle/ports/repositories";

import type { LigneSaisie } from "@malica/socle/ecriture-saisie";
import { lignesDeTaxe, type TvaDUneLigneAuCout } from "@malica/socle/use-cases/tva-non-deductible";
import { z } from "zod";

import type { Requete } from "../db.ts";
import { refusMetier } from "./refus-metier.ts";

/**
 * Ce qu'une ligne d'écriture reçoit du navigateur, relu avant tout usage : une entrée malformée est
 * un refus qui dit quoi corriger, jamais une panne.
 */
export const LIGNE_SAISIE = z.object({
  account_code: z.string(),
  libelle: z.string(),
  debit: z.string(),
  credit: z.string(),
  tax_code: z.string().nullable().optional(),
  motif_tva: z.string().nullable().optional(),
});

/** Les lignes d'une écriture dont la TVA est au coût ; nul quand aucune ne le dit. */
type LigneAConsigner = LigneSaisie & Pick<TvaDUneLigneAuCout, "code_lu">;
export function lignesMotivees(lignes: unknown): LigneAConsigner[] | null {
  const lues = z.array(LIGNE_SAISIE.extend({ code_lu: z.string().optional() })).safeParse(lignes);
  if (!lues.success || !lues.data.some((l) => l.motif_tva)) return null;
  return lues.data.map(({ code_lu, ...l }) => ({
    ...l,
    tax_code: l.tax_code ?? null,
    ...(code_lu ? { code_lu } : {}),
  }));
}

/**
 * Un code de taxe vient du référentiel du pack, en vigueur à la date de l'écriture : un code inconnu
 * fausserait la TVA déclarée (R4). Un code réservé aux achats n'a pas de sens sur une vente, ni
 * l'inverse ; celui qui demande un motif ne s'inscrit pas sans lui.
 */
export async function controlerLesCodesDeTaxe(
  db: Requete,
  lignes: readonly LigneSaisie[],
  contexte: { pack: string; date: string; cote: Exclude<SensDUnTaux, "tous"> },
): Promise<ReadonlyMap<string, { sens: SensDUnTaux; motif_requis: boolean }>> {
  const codes = [...new Set(lignes.flatMap((l) => l.tax_code || []))];
  if (codes.length === 0) return new Map();
  const { rows } = await db.query<{ code: string; sens: SensDUnTaux; motif_requis: boolean }>(
    `select distinct code, sens, motif_requis from ref_tva_rates_v
      where pack_version_id = $1 and code = any($2::text[])
        and valid_from <= $3::date and (valid_to is null or valid_to >= $3::date)`,
    [contexte.pack, codes, contexte.date],
  );
  if (rows.length !== codes.length) throw refusMetier("refus.ecriture.taxe");
  if (rows.some((c) => c.sens !== "tous" && c.sens !== contexte.cote))
    throw refusMetier("refus.ecriture.taxe_sens");
  const connus = new Map(rows.map((c) => [c.code, c]));
  if (lignes.some((l) => connus.get(l.tax_code ?? "")?.motif_requis && !l.motif_tva))
    throw refusMetier("refus.ecriture.taxe_motif");
  return connus;
}

/**
 * Le motif de chaque ligne se consigne avec l'écriture, et la part qui est la taxe elle-même : la
 * déclaration demande ces achats hors TVA (`app.tva_au_cout_des_ecritures` les relit).
 */
export async function consignerLaTvaNonDeductible(
  db: Requete,
  ecritureId: string,
  lignes: readonly LigneAConsigner[],
  contexte: { pack: string; date: string; decimales: number },
): Promise<void> {
  const { rows: motifs } = await db.query<{ code: string; part_du_prorata: boolean }>(
    "select code, part_du_prorata from ref.motifs_de_tva_non_deductible",
  );
  const { rows: taux } = await db.query<{ code: string; rate: string; motif_requis: boolean }>(
    `select code, rate::text as rate, motif_requis from ref_tva_rates_v
      where pack_version_id = $1 and valid_from <= $2::date
        and (valid_to is null or valid_to >= $2::date)`,
    [contexte.pack, contexte.date],
  );
  if (lignes.some((l) => l.motif_tva && !motifs.some((m) => m.code === l.motif_tva)))
    throw refusMetier("refus.ecriture.taxe_motif");
  const taxes = lignesDeTaxe(lignes, {
    codes: new Set(taux.filter((t) => t.motif_requis).map((t) => t.code)),
    motifsDeTaxe: new Set(motifs.filter((m) => m.part_du_prorata).map((m) => m.code)),
    taux: taux.filter((t) => Number(t.rate) > 0).map((t) => t.rate),
    decimales: contexte.decimales,
  });
  await db.query("select public.fait_consigner('ecriture.tva_non_deductible', $1, $2::jsonb)", [
    ecritureId,
    JSON.stringify({
      lignes: lignes.flatMap((l, i) =>
        l.motif_tva
          ? [
              {
                ordinal: i + 1,
                motif: l.motif_tva,
                taxe: taxes.has(i),
                ...(l.code_lu ? { code_lu: l.code_lu } : {}),
              },
            ]
          : [],
      ),
    }),
  ]);
}
