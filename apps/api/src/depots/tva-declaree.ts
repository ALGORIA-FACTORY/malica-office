/**
 * La TVA déclarée (maquette validée le 27 décembre 2026).
 *
 * La comptabilité prend chaque pièce dans la déclaration d'un mois ; Malica additionne ce qu'elle a
 * pris, la comptabilité confirme les montants déposés avec le PDF. Le calcul est celui de tous les
 * écrans (`tvaDesExtraits`) ; les règles et les écritures sont en base (`public.tva_*`).
 */
import { ExtractV1 } from "@malica/socle/contracts/extract.v1";
import { sum, toFixedStr } from "@malica/socle/domain/decimal";
import {
  HORS_DU_CALCUL,
  tvaDesExtraits,
  type LigneDeLaTva,
} from "@malica/socle/engines/tva/des-extraits";
import { finDuMois, moisDecale } from "@malica/socle/exercice";
import type {
  DeclarationDeTva,
  MontantsDeTva,
  TvaADeclarer,
  TvaDeLaPiece,
  TvaReprise,
} from "@malica/socle/ports/repositories";

import type { Requete } from "../db.ts";
import { refusMetier } from "./refus-metier.ts";
import { moisDuDUneVente } from "../scan/mois-de-tva.ts";
import { office } from "./office.ts";
import { referentiel } from "./referentiel.ts";
import { tvaDesEcrituresSansPiece } from "./tva-sans-piece.ts";

export async function tvaDeLaPiece(db: Requete, pieceId: string): Promise<TvaDeLaPiece | null> {
  const { rows } = await db.query<{ r: (TvaDeLaPiece & { encaisseeAvant: boolean }) | null }>(
    `select public.tva_de_la_piece($1) as r`,
    [pieceId],
  );
  if (!rows[0]!.r) return null;
  const { encaisseeAvant, ...tva } = rows[0]!.r;
  const du = encaisseeAvant ? await moisDuDUneVente(db, pieceId) : null;
  return du ? { ...tva, moisDeLaPiece: du, defaut: du } : tva;
}

export async function prendreDansLaDeclaration(
  db: Requete,
  pieceId: string,
  mois: string | null,
): Promise<void> {
  await db.query(`select public.tva_prendre($1, $2)`, [pieceId, mois]);
}

export async function tvaADeclarer(
  db: Requete,
  tenantId: string,
  periode: string,
): Promise<TvaADeclarer> {
  const { rows: societes } = await db.query<{
    jurisdiction: string;
    currency: string;
    exposant: number;
  }>(
    `select o.jurisdiction, o.currency, d.exposant::int as exposant
       from identity.organizations o join ref.devises d on d.code = o.currency
      where o.id = $1`,
    [tenantId],
  );
  const societe = societes[0];
  if (!societe) throw refusMetier("refus.introuvable.dossier");
  const pack = await referentiel.activePack(db, societe.jurisdiction);
  if (!pack) throw refusMetier("refus.tva.echeance");

  const fin = finDuMois(periode);
  const extraits: LigneDeLaTva[] = await office.bookedExtracts(db, tenantId, `${periode}-01`, fin);
  // La taxe retenue au règlement suit le mois du paiement : elle n'attend aucune case.
  // L'écriture sans pièce non plus.
  const factures = extraits.filter((l) => !l.tvaRetenue && !l.sansPiece).map((l) => l.pieceId);
  const { rows: prises } = await db.query<{ id: string }>(
    `select x as id from app.tva_pieces_prises($1, $2, $3::uuid[]) x`,
    [tenantId, periode, factures],
  );
  const dedans = new Set(prises.map((p) => p.id));
  const bareme = {
    period: periode,
    currency: { code: societe.currency, decimals: societe.exposant },
    taux: await referentiel.taxRates(db, pack.id, societe.jurisdiction, "fr", true),
    declaration: await referentiel.declarationTva(db, pack.id, tenantId, fin),
  };
  const calculer = (rows: readonly LigneDeLaTva[]) => tvaDesExtraits({ ...bareme, rows });
  const calcul = calculer(
    extraits.filter((l) => l.tvaRetenue || l.sansPiece || dedans.has(l.pieceId)),
  );
  const idsRefuses = (motifs: readonly string[] | null) =>
    new Set(
      calcul.refused.flatMap((r) =>
        r.item_id && (!motifs || motifs.includes(r.reason.split(":")[0]!)) ? [r.item_id] : [],
      ),
    );
  const refusees = idsRefuses(null);
  // Une pièce que le calcul écarte n'entre pas dans la liste du dépôt : figée sans être comptée,
  // sa TVA serait perdue.
  const ecartees = idsRefuses(HORS_DU_CALCUL);
  const comptees = [...dedans].filter((id) => !ecartees.has(id));
  const sansPiece = (await tvaDesEcrituresSansPiece(db, tenantId, `${periode}-01`, fin)).map(
    ({ ligne: _, ...e }) => ({ ...e, horsDuCalcul: refusees.has(e.ecritureId) }),
  );
  const deduites = extraits.flatMap((l) =>
    l.tvaRetenue && l.extract !== null && !refusees.has(l.pieceId) ? [l.tvaRetenue] : [],
  );
  const { rows: manquantes } = await db.query<{
    piece_id: string;
    libelle: string;
    jour: string;
    montant: string | null;
  }>(
    `select piece_id, libelle, jour::text as jour, round(montant, $5)::text as montant
       from app.tva_hors_du_calcul($1, $2, $3::uuid[], $4::uuid[])`,
    [
      tenantId,
      periode,
      comptees,
      extraits.filter((l) => !l.sansPiece && refusees.has(l.pieceId)).map((l) => l.pieceId),
      societe.exposant,
    ],
  );

  const { rows: credit } = await db.query<{ c: string | null }>(
    `select round(app.tva_credit_reporte($1, $2), $3)::text as c`,
    [tenantId, moisDecale(periode, 1), societe.exposant],
  );
  const { rows: aCocher } = await db.query<{
    piece_id: string;
    libelle: string;
    jour: string;
    montant: string;
  }>(
    `select piece_id, libelle, jour::text as jour, montant::text as montant
       from app.tva_a_cocher($1, $2)`,
    [tenantId, periode],
  );
  const reprises = [...new Set(extraits.flatMap((l) => (l.reprise ? [l.pieceId] : [])))].flatMap(
    (pieceId): TvaReprise[] => {
      const lignes = extraits.filter((l) => l.pieceId === pieceId && !l.tvaRetenue);
      const lu = ExtractV1.safeParse(lignes[0]!.extract);
      if (ecartees.has(pieceId) || !lu.success) return [];
      const sens = lu.data.document_kind === "facture_vente" ? "collectee" : "deductible";
      const montant = calculer(lignes).totals[sens];
      return Number(montant) === 0
        ? []
        : [
            {
              pieceId,
              libelle: lu.data.issuer ?? "",
              jour: lu.data.document_date ?? "",
              sens,
              montant,
            },
          ];
    },
  );
  return {
    periode,
    devise: societe.currency,
    decimales: societe.exposant,
    collectee: calcul.totals.collectee,
    deductible: calcul.totals.deductible,
    credit: credit[0]!.c,
    tvaRetenue: calcul.tva_retenue ?? null,
    // Les deux diffèrent quand une part de la taxe ne se déduit pas (CTVA art. 10).
    tvaRetenueDeduite: deduites.length > 0 ? toFixedStr(sum(deduites), societe.exposant) : null,
    pieces: comptees,
    aCocher: aCocher.map((p) => ({
      pieceId: p.piece_id,
      libelle: p.libelle,
      jour: p.jour,
      montant: p.montant,
    })),
    horsDuCalcul: manquantes.length + sansPiece.filter((e) => e.horsDuCalcul).length,
    manquantes: manquantes.map((p) => ({
      pieceId: p.piece_id,
      libelle: p.libelle,
      jour: p.jour,
      montant: p.montant,
    })),
    sansPiece,
    reprises,
  };
}

export async function declarationsDeTva(
  db: Requete,
  tenantId: string,
): Promise<DeclarationDeTva[]> {
  const { rows } = await db.query<Record<string, unknown>>(
    `select v.id, v.echeance_id, v.piece_id, v.period, v.due_date::text as echeance, v.version,
            v.derniere, round(v.collectee, d.exposant)::text as collectee,
            round(v.deductible, d.exposant)::text as deductible,
            round(v.credit_anterieur, d.exposant)::text as credit_anterieur,
            round(v.a_payer, d.exposant)::text as a_payer,
            round(v.credit_reporte, d.exposant)::text as credit_reporte,
            round(v.tva_retenue, d.exposant)::text as tva_retenue,
            v.motif, v.deposee_le::text as deposee_le, v.par_nom
       from declarations_tva_v v
       join identity.organizations o on o.id = v.tenant_id
       join ref.devises d on d.code = o.currency
      where v.tenant_id = $1
      order by v.period desc, v.version desc`,
    [tenantId],
  );
  return rows.map((r) => ({
    id: r["id"] as string,
    echeanceId: r["echeance_id"] as string,
    pieceId: r["piece_id"] as string,
    periode: r["period"] as string,
    echeance: r["echeance"] as string,
    version: Number(r["version"]),
    derniere: Boolean(r["derniere"]),
    collectee: r["collectee"] as string,
    deductible: r["deductible"] as string,
    creditAnterieur: r["credit_anterieur"] as string,
    aPayer: r["a_payer"] as string,
    creditReporte: r["credit_reporte"] as string,
    tvaRetenue: r["tva_retenue"] as string,
    motif: (r["motif"] as string | null) ?? null,
    deposeeLe: r["deposee_le"] as string,
    parNom: (r["par_nom"] as string | null) ?? null,
  }));
}

/** Les montants d'un dépôt, avec le calcul refait ici : celui de l'écran ne fait pas foi. */
export async function inscrireLaDeclaration(
  db: Requete,
  tenantId: string,
  echeances: string[],
  pieceId: string,
  montants: MontantsDeTva | null,
): Promise<void> {
  const { rows } = await db.query<{ period: string }>(
    `select period from echeances_v where id = any($1::uuid[]) and tenant_id = $2 and est_tva`,
    [echeances, tenantId],
  );
  if (!rows[0]) return;
  if (!montants) throw refusMetier("refus.tva.montants");
  const calcul = await tvaADeclarer(db, tenantId, rows[0].period);
  await db.query(`select public.tva_declarer($1, $2, $3, $4::uuid[])`, [
    pieceId,
    JSON.stringify(montants),
    JSON.stringify({
      collectee: calcul.collectee,
      deductible: calcul.deductible,
      credit: calcul.credit,
      tvaRetenue: calcul.tvaRetenue,
    }),
    calcul.pieces,
  ]);
}
