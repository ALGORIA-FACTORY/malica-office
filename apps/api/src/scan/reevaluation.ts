/**
 * La réévaluation à la clôture d'une facture en devise encore ouverte (25 décembre 2026).
 *
 * La base la calcule et la contrôle (`app.reevaluation_a_la_cloture`, NC 15 § 11) ; ici, elle prend
 * la forme que l'écran montre : deux lignes, un écart, ou ce qui manque pour l'inscrire.
 */
import type { PieceAReevaluer, ReevaluationDeCloture } from "@malica/socle/ports/repositories";
import { D } from "@malica/socle/domain/decimal";

import type { Requete } from "../db.ts";
import { refusMetier } from "../depots/refus-metier.ts";

/** La réévaluation que la dernière clôture demande, ou celle qui est inscrite ; null si rien à dire. */
export async function reevaluationDeLaPiece(
  db: Requete,
  pieceId: string,
): Promise<ReevaluationDeCloture | null> {
  const { rows } = await db.query<{
    dossier: string;
    sens: "facture_achat" | "facture_vente";
    cloture: string;
    devise: string;
    vers_devise: string;
    compte_tiers: string;
    compte_de_change: string | null;
    montant_origine: string;
    valeur_avant: string;
    valeur_apres: string | null;
    montant: string | null;
    source: string | null;
    date_du_cours: string | null;
    taux: string | null;
    unite: number | null;
    ecriture_id: string | null;
    refus: string | null;
  }>(
    `select r.tenant_id as dossier, r.sens, r.cloture::text, r.devise, r.vers_devise, r.compte_tiers,
            r.compte_de_change, round(r.montant_origine, d.exposant)::text as montant_origine,
            r.valeur_avant::text, r.valeur_apres::text,
            abs(r.valeur_apres - r.valeur_avant)::text as montant, r.source, r.date_du_cours::text,
            trim_scale(r.taux)::text as taux, r.unite, r.ecriture_id, r.refus
       from app.reevaluation_a_la_cloture($1) r
       join ref.devises d on d.code = r.devise`,
    [pieceId],
  );
  const r = rows[0];
  if (!r) return null;
  const ecart = r.valeur_apres === null ? null : D(r.valeur_apres).minus(D(r.valeur_avant));
  // Au débit du tiers : une créance qui monte, ou une dette qui baisse. L'autre côté est l'écart.
  const tiersAuDebit = ecart !== null && ecart.gt(0) === (r.sens === "facture_vente");
  return {
    dossier: r.dossier,
    cloture: r.cloture,
    sens: r.sens,
    devise: r.devise,
    versDevise: r.vers_devise,
    montantOrigine: r.montant_origine,
    valeurAvant: r.valeur_avant,
    valeurApres: r.valeur_apres,
    cours:
      r.taux !== null && r.date_du_cours !== null && r.unite !== null && r.source !== null
        ? { taux: r.taux, unite: r.unite, date: r.date_du_cours, source: r.source }
        : null,
    ecart:
      r.montant === null || r.compte_de_change === null
        ? null
        : {
            montant: r.montant,
            cas: tiersAuDebit ? "gain" : "perte",
            compteAuDebit: tiersAuDebit ? r.compte_tiers : r.compte_de_change,
            compteAuCredit: tiersAuDebit ? r.compte_de_change : r.compte_tiers,
          },
    ecritureId: r.ecriture_id,
    raison: r.refus,
    coursASaisir:
      r.refus === "refus.reevaluation.cours_a_saisir" && r.source !== null
        ? { devise: r.devise, versDevise: r.vers_devise, jour: r.cloture, source: r.source }
        : null,
  };
}

/** Inscrire ce que l'écran a montré : la base recalcule et refuse une valeur qui a changé. */
export async function inscrireLaReevaluation(
  db: Requete,
  pieceId: string,
  cloture: string,
  valeur: string,
): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cloture) || !/^\d+(\.\d+)?$/.test(valeur))
    throw refusMetier("refus.reevaluation.a_relire");
  const { rows } = await db.query<{ id: string }>(
    `select public.reevaluation_constater($1, $2::date, $3::numeric) as id`,
    [pieceId, cloture, valeur],
  );
  return rows[0]!.id;
}

/** Annuler par l'écriture inverse ; rien ne s'efface. */
export async function annulerLaReevaluation(
  db: Requete,
  pieceId: string,
  cloture: string,
): Promise<string> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cloture)) throw refusMetier("refus.reevaluation.a_relire");
  const { rows } = await db.query<{ id: string }>(
    `select public.reevaluation_annuler($1, $2::date) as id`,
    [pieceId, cloture],
  );
  return rows[0]!.id;
}

/** Les factures à réévaluer : à la dernière clôture, ou `cloture` nulle si la fiche n'en dit pas la date. */
export async function piecesAReevaluer(db: Requete, tenantId: string): Promise<PieceAReevaluer[]> {
  const { rows } = await db.query<{
    piece_id: string;
    cloture: string | null;
    devise: string;
    montant: string;
    tiers: string | null;
    reference: string | null;
  }>(
    `select r.piece_id, r.cloture::text, r.devise, round(r.montant_origine, d.exposant)::text as montant,
            coalesce(app.emetteur_dit(r.piece_id), x.payload ->> 'issuer') as tiers,
            (select v.valeur
               from jsonb_each_text(coalesce(x.payload -> 'references', '{}'::jsonb)) as v(cle, valeur)
              where length(btrim(v.valeur)) > 0
              order by (v.cle ~* 'invoice|facture|numero|number') desc, v.cle
              limit 1) as reference
       from app.reevaluations_a_faire($1) r
       join ref.devises d on d.code = r.devise
       left join lateral (
         select payload from extractions_v x2 where x2.piece_id = r.piece_id
          order by x2.created_at desc limit 1) x on true`,
    [tenantId],
  );
  return rows.map((r) => ({
    pieceId: r.piece_id,
    cloture: r.cloture,
    devise: r.devise,
    montant: r.montant,
    tiers: r.tiers,
    reference: r.reference,
  }));
}
