/**
 * Le prorata de TVA d'une année (CTVA art. 9-II et 9-III) : le pourcentage définitif, ce qu'il change
 * et l'écriture de janvier.
 *
 * Tout se calcule en base (`app.prorata_de_l_annee`) et la confirmation y refait le compte
 * (`public.prorata_confirmer`). Rien ne s'inscrit sans le geste de la comptabilité.
 */
import type {
  AnneeAuProrata,
  ConfirmationDuProrata,
  LigneDuProrata,
  ProrataDeLAnnee,
  RecetteDuProrata,
  ReponsesDuProrata,
} from "@malica/socle/ports/repositories";

import type { Requete } from "../db.ts";

/** Les années où la société déduit au prorata, parmi celle-ci et la précédente. */
export async function anneesAuProrata(
  db: Requete,
  tenantId: string,
  annee: number,
): Promise<AnneeAuProrata[]> {
  const { rows } = await db.query<AnneeAuProrata>(
    `select a.annee, c.prorata::text as prorata
       from generate_series($2::integer - 1, $2::integer) as a(annee)
       left join lateral app.prorata_confirme($1, a.annee) c on true
      where exists (select 1 from identity.fiches_fiscales f
                     where f.tenant_id = $1 and f.regime_tva = 'partiel'
                       and f.prorata_tva is not null
                       and f.valid_from <= make_date(a.annee, 12, 31)
                       and (f.valid_to is null or f.valid_to > make_date(a.annee, 1, 1)))
      order by a.annee`,
    [tenantId, annee],
  );
  return rows;
}

/** Le calcul d'une année ; confirmé, celui que la comptabilité a retenu, avec son écriture. */
export async function prorataDeLAnnee(
  db: Requete,
  tenantId: string,
  annee: number,
  reponses: ReponsesDuProrata,
  locale: string,
): Promise<ProrataDeLAnnee> {
  const { rows } = await db.query<{
    calcul: Omit<ProrataDeLAnnee, "lignes" | "confirme" | "ouvert" | "classes" | "codes">;
    ecriture_id: string | null;
    confirme_le: string | null;
    ouvert: boolean;
  }>(
    `select k.calcul, c.ecriture_id, (c.created_at at time zone 'UTC')::date::text as confirme_le,
            public.jour_du_dossier($1) >= (k.calcul ->> 'regularisation')::date as ouvert
       from (select 1) x
       left join lateral app.prorata_confirme($1, $2) c on true
      cross join lateral (
        select coalesce(c.calcul, app.prorata_de_l_annee($1, $2, $3)) as calcul) k`,
    [tenantId, annee, JSON.stringify(reponses)],
  );
  const { calcul, ecriture_id, confirme_le, ouvert } = rows[0]!;
  const { rows: lignes } = await db.query<LigneDuProrata>(
    `select l.compte, l.code, l.biens, l.debit::text as debit, l.credit::text as credit
       from app.ecriture_du_prorata($1, $2, true, true) l
      where $3::uuid is null
         or exists (select 1 from ecriture_lignes_v e
                     where e.ecriture_id = $3 and e.account_code = l.compte
                       and e.tax_code is not distinct from l.code
                       and e.debit::numeric = l.debit and e.credit::numeric = l.credit)
      order by l.ordinal`,
    [tenantId, JSON.stringify(calcul), ecriture_id],
  );
  const { rows: codes } = await db.query<ProrataDeLAnnee["codes"][number]>(
    `select r.code, coalesce(d.value, f.value, r.label) as libelle, r.rate > 0 as positif
       from ref_tva_rates_v r
       left join ref_labels_v d on d.ns = 'tva_rate' and d.key = r.code and d.locale = $3
       left join ref_labels_v f on f.ns = 'tva_rate' and f.key = r.code and f.locale = 'fr'
      where r.pack_version_id = app.pack_du_dossier($1, $2) and r.valid_from <= $2
        and (r.valid_to is null or r.valid_to >= $2)
      order by r.rate desc, r.code`,
    [tenantId, calcul.regularisation, locale],
  );
  const { rows: classes } = await db.query<RecetteDuProrata>(
    `select r.code, coalesce(d.value, f.value, r.code) as libelle, r.tva_non_exigee as "tvaNonExigee"
       from ref.recettes_du_prorata r
       left join ref_labels_v d on d.ns = 'recette_du_prorata' and d.key = r.code and d.locale = $1
       left join ref_labels_v f on f.ns = 'recette_du_prorata' and f.key = r.code and f.locale = 'fr'
      order by r.ordre`,
    [locale],
  );
  return {
    ...calcul,
    lignes: confirme_le !== null && ecriture_id === null ? [] : lignes,
    confirme: confirme_le === null ? null : { le: confirme_le, ecritureId: ecriture_id },
    ouvert,
    classes,
    codes,
  };
}

export async function confirmerLeProrata(
  db: Requete,
  tenantId: string,
  annee: number,
  c: ConfirmationDuProrata,
): Promise<void> {
  await db.query(`select public.prorata_confirmer($1, $2, $3, $4, $5, $6, $7, $8)`, [
    tenantId,
    annee,
    JSON.stringify(c.reponses),
    c.prorata,
    JSON.stringify(c.achats),
    c.charges,
    c.biens,
    c.reporter,
  ]);
}

export async function annulerLeProrata(
  db: Requete,
  tenantId: string,
  annee: number,
): Promise<void> {
  await db.query(`select public.prorata_annuler($1, $2)`, [tenantId, annee]);
}
