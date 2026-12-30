/**
 * Les immobilisations — biens, dotations, dépréciations, cessions.
 *
 * Comme pour les stocks, les gestes qui engagent sont indivisibles :
 * `constaterDotation` et `constaterDepreciation` écrivent le fait ET son
 * écriture comptable dans la même transaction. Les `record*` de l'ancien port,
 * qui n'écrivaient que le journal, ne sont pas portées : elles sont supprimées.
 *
 * La sortie aussi (`sortir`) : cession ou mise au rebut, avec la dotation de
 * l'exercice de sortie et les écritures, en un geste. L'état du bien ne se
 * change plus par la fiche (5 novembre 2026).
 *
 * Dès qu'une dotation, une dépréciation ou une cession est constatée, la base
 * refuse de modifier ce qui fonde le plan du bien (valeur, durée, méthode,
 * mise en service) : seuls le libellé et l'état restent ouverts.
 *
 * Signatures relues avant écriture : les deux fonctions rendent du `jsonb`.
 */

import type { Requete } from "../db.ts";
import { comptesDesRoles } from "../scan/reglement.ts";
import { dec, enVigueur } from "./decimal.ts";

export const immo = {
  /**
   * Les catégories qu'on peut choisir AUJOURD'HUI. Une catégorie se versionne
   * (20261024160000) : la ligne close reste celle des biens déjà enregistrés,
   * et seule la ligne en vigueur s'offre à un bien nouveau.
   */
  async categories(db: Requete, packVersionId: string, locale = "fr") {
    // Le nom dans la langue demandée (`ref.labels`, `immo_categorie`), le
    // français du référentiel à défaut.
    const { rows } = await db.query(
      `select c.id, c.code, coalesce(l.value, c.label) as label, c.method, c.duree_annees,
              c.coefficient, c.account_immo, c.account_amort, c.account_dotation,
              c.legal_reference, c.valid_from::text as valid_from, c.valid_to::text as valid_to
         from ref_immo_categories_v c
         left join ref_labels_v l on l.ns = 'immo_categorie' and l.key = c.code and l.locale = $2
        where c.pack_version_id = $1 order by c.code`,
      [packVersionId, locale],
    );
    return enVigueur(rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      code: r["code"] as string,
      label: r["label"] as string,
      method: r["method"] as string,
      dureeAnnees: Number(r["duree_annees"]),
      coefficient: dec(r["coefficient"], 4),
      accountImmo: r["account_immo"] as string,
      accountAmort: r["account_amort"] as string,
      accountDotation: r["account_dotation"] as string,
      legalReference: (r["legal_reference"] as string | null) ?? null,
    }));
  },

  async listAssets(db: Requete, tenantId: string) {
    const { rows } = await db.query(
      `select id, tenant_id, category_id, label, mise_en_service, valeur_brute,
              valeur_residuelle, method, duree_annees, coefficient, devise, status,
              piece_id, amorti_en_une_fois, dernier_constat_id, created_at,
              app.cloture_du_bien(id) as cloture,
              array(select d.cloture::text from immo_dotations_v d
                     where d.asset_id = a.id order by d.cloture) as clotures_dotees
         from immo_assets_v a where tenant_id = $1 order by mise_en_service desc`,
      [tenantId],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      tenantId: r["tenant_id"] as string,
      categoryId: r["category_id"] as string,
      label: r["label"] as string,
      miseEnService: r["mise_en_service"] as string,
      valeurBrute: dec(r["valeur_brute"]),
      valeurResiduelle: dec(r["valeur_residuelle"]),
      method: r["method"] as string,
      dureeAnnees: Number(r["duree_annees"]),
      coefficient: dec(r["coefficient"], 4),
      devise: r["devise"] as string,
      status: r["status"] as string,
      pieceId: (r["piece_id"] as string | null) ?? null,
      amortiEnUneFois: r["amorti_en_une_fois"] as boolean,
      cloture: r["cloture"] as string,
      cloturesDotees: r["clotures_dotees"] as string[],
      dernierConstatId: (r["dernier_constat_id"] as string | null) ?? null,
      createdAt: r["created_at"] as string,
    }));
  },

  async createAsset(
    db: Requete,
    input: {
      tenantId: string;
      entityId: string | null;
      vis?: string;
      pieceId?: string | null;
      categoryId: string;
      label: string;
      miseEnService: string;
      valeurBrute: string;
      valeurResiduelle: string;
      method: string;
      dureeAnnees: number;
      coefficient: string;
      devise: string;
      packVersionId: string;
    },
  ): Promise<string> {
    // Un bien nouveau prend la catégorie EN VIGUEUR : une ligne close reste
    // celle des biens déjà enregistrés (20261024160000), elle ne s'offre plus.
    const { rows: categorie } = await db.query(
      `select valid_from::text as valid_from, valid_to::text as valid_to
         from ref_immo_categories_v where id = $1`,
      [input.categoryId],
    );
    if (enVigueur(categorie as Record<string, unknown>[]).length === 0)
      throw Object.assign(new Error("refus.immo.categorie_fermee"), {
        code: "22023",
      });
    const { rows } = await db.query<{ id: string }>(
      `select public.immo_bien_creer($1, $2, $3::app.vis_t, $4, $5, $6, $7, $8::numeric,
                                     $9::numeric, $10, $11, $12::numeric, $13, $14) as id`,
      [
        input.tenantId,
        input.entityId,
        input.vis ?? "partage",
        input.pieceId ?? null,
        input.categoryId,
        input.label,
        input.miseEnService,
        input.valeurBrute,
        input.valeurResiduelle,
        input.method,
        input.dureeAnnees,
        input.coefficient,
        input.devise,
        input.packVersionId,
      ],
    );
    return rows[0]!.id;
  },

  async updateAsset(
    db: Requete,
    input: {
      id: string;
      label: string;
      miseEnService: string;
      valeurBrute: string;
      valeurResiduelle: string;
      method: string;
      dureeAnnees: number;
      coefficient: string;
      status: string;
    },
  ): Promise<void> {
    await db.query(
      `select public.immo_bien_modifier($1, $2, $3, $4::numeric, $5::numeric, $6, $7,
                                        $8::numeric, $9)`,
      [
        input.id,
        input.label,
        input.miseEnService,
        input.valeurBrute,
        input.valeurResiduelle,
        input.method,
        input.dureeAnnees,
        input.coefficient,
        input.status,
      ],
    );
  },

  async dotations(db: Requete, tenantId: string, assetId?: string) {
    const { rows } = await db.query(
      `select id, asset_id, exercice, cloture, months, dotation, cumul, vnc, ecriture_id, created_at
         from immo_dotations_v
        where tenant_id = $1 and ($2::uuid is null or asset_id = $2)
        order by cloture`,
      [tenantId, assetId ?? null],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      assetId: r["asset_id"] as string,
      exercice: Number(r["exercice"]),
      cloture: r["cloture"] as string,
      months: Number(r["months"]),
      dotation: dec(r["dotation"]),
      cumul: dec(r["cumul"]),
      vnc: dec(r["vnc"]),
      ecritureId: (r["ecriture_id"] as string | null) ?? null,
      createdAt: r["created_at"] as string,
    }));
  },

  async constaterDotation(
    db: Requete,
    input: {
      assetId: string;
      exercice: number;
      months: number;
      dotation: string;
      cumul: string;
      vnc: string;
      packVersionId: string;
      date?: string;
    },
  ) {
    const { rows } = await db.query<{ dotation: string; ecriture: string }>(
      `select r ->> 'dotation_id' as dotation, r ->> 'ecriture_id' as ecriture
         from public.immo_dotation_constater(
           $1, $2::smallint, $3::smallint, $4::numeric, $5::numeric, $6::numeric, $7, $8) as r`,
      [
        input.assetId,
        input.exercice,
        input.months,
        input.dotation,
        input.cumul,
        input.vnc,
        input.packVersionId,
        input.date ?? null,
      ],
    );
    return { dotationId: rows[0]!.dotation, ecritureId: rows[0]!.ecriture };
  },

  async depreciations(db: Requete, tenantId: string, assetId?: string) {
    const { rows } = await db.query(
      `select id, asset_id, at, vnc, valeur_recouvrable, mouvement, cumul, note,
              ecriture_id, created_at
         from immo_depreciations_v
        where tenant_id = $1 and ($2::uuid is null or asset_id = $2)
        -- Deux constats le même jour : le dernier inscrit est le dernier lu.
        order by at, created_at, id`,
      [tenantId, assetId ?? null],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      assetId: r["asset_id"] as string,
      at: r["at"] as string,
      vnc: dec(r["vnc"]),
      valeurRecouvrable: dec(r["valeur_recouvrable"]),
      mouvement: dec(r["mouvement"]),
      cumul: dec(r["cumul"]),
      note: (r["note"] as string | null) ?? null,
      ecritureId: (r["ecriture_id"] as string | null) ?? null,
      createdAt: r["created_at"] as string,
    }));
  },

  async constaterDepreciation(
    db: Requete,
    input: {
      assetId: string;
      at: string;
      vnc: string;
      valeurRecouvrable: string;
      mouvement: string;
      cumul: string;
      packVersionId: string;
      note?: string | null;
    },
  ) {
    const { rows } = await db.query<{ depreciation: string; ecriture: string }>(
      `select r ->> 'depreciation_id' as depreciation, r ->> 'ecriture_id' as ecriture
         from public.immo_depreciation_constater(
           $1, $2, $3::numeric, $4::numeric, $5::numeric, $6::numeric, $7, $8) as r`,
      [
        input.assetId,
        input.at,
        input.vnc,
        input.valeurRecouvrable,
        input.mouvement,
        input.cumul,
        input.packVersionId,
        input.note ?? null,
      ],
    );
    return { depreciationId: rows[0]!.depreciation, ecritureId: rows[0]!.ecriture };
  },

  async cessions(db: Requete, tenantId: string) {
    const { rows } = await db.query(
      `select id, asset_id, at, prix, vnc, resultat, motif, ecriture_id, ecriture_prix_id,
              created_at
         from immo_cessions_v where tenant_id = $1 order by at desc`,
      [tenantId],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      assetId: r["asset_id"] as string,
      at: r["at"] as string,
      prix: dec(r["prix"]),
      vnc: dec(r["vnc"]),
      resultat: dec(r["resultat"]),
      motif: r["motif"] as "cede" | "rebute",
      ecritureId: (r["ecriture_id"] as string | null) ?? null,
      ecriturePrixId: (r["ecriture_prix_id"] as string | null) ?? null,
      createdAt: r["created_at"] as string,
    }));
  },

  /** Les comptes d'un bien, tels que ses portes les prennent (`compte_du_role`, sa catégorie). */
  async comptesDuBien(db: Requete, assetId: string, packVersionId: string) {
    const { rows } = await db.query<Record<string, string>>(
      `select a.tenant_id, c.account_immo, c.account_amort, c.account_dotation, c.account_deprec,
              c.account_deprec_dotation, c.account_deprec_reprise
         from immo_assets_v a join ref_immo_categories_v c on c.id = a.category_id
        where a.id = $1`,
      [assetId],
    );
    const c = rows[0];
    if (!c) return null;
    const roles = await comptesDesRoles(
      db,
      c["tenant_id"]!,
      [
        "CHARGE_CESSION_IMMO",
        "PRODUIT_CESSION_IMMO",
        "DIVERS_DEBITEURS_CREDITEURS",
        "TVA_COLLECTEE",
      ],
      packVersionId,
    );
    return {
      immo: c["account_immo"]!,
      amort: c["account_amort"]!,
      dotation: c["account_dotation"]!,
      deprec: c["account_deprec"]!,
      deprecDotation: c["account_deprec_dotation"]!,
      deprecReprise: c["account_deprec_reprise"]!,
      charge: roles.get("CHARGE_CESSION_IMMO") ?? null,
      produit: roles.get("PRODUIT_CESSION_IMMO") ?? null,
      debiteur: roles.get("DIVERS_DEBITEURS_CREDITEURS") ?? null,
      tva: roles.get("TVA_COLLECTEE") ?? null,
    };
  },

  /**
   * Sortie indivisible — cession ou mise au rebut (`immo_sortir`,
   * 20261130140000) : la dotation de l'exercice de sortie, l'écriture de
   * sortie, celle du prix, la sortie et l'état du bien, dans une transaction.
   * La dotation et le cumul viennent du plan du Socle (`sortieDuPlan`) ; la
   * base les vérifie contre ses livres et calcule la VNC et le résultat.
   */
  async sortir(
    db: Requete,
    input: {
      assetId: string;
      motif: "cede" | "rebute";
      at: string;
      exercice: number;
      mois: number;
      dotation: string;
      cumul: string;
      prixHt: string;
      tva: string;
      packVersionId: string;
    },
  ) {
    const { rows } = await db.query<{ r: Record<string, string | null> }>(
      `select public.immo_sortir($1, $2, $3, $4::smallint, $5::smallint, $6::numeric,
                                 $7::numeric, $8::numeric, $9::numeric, $10) as r`,
      [
        input.assetId,
        input.motif,
        input.at,
        input.exercice,
        input.mois,
        input.dotation,
        input.cumul,
        input.prixHt,
        input.tva,
        input.packVersionId,
      ],
    );
    const r = rows[0]!.r;
    return {
      sortieId: r["sortie_id"] as string,
      ecritureId: r["ecriture_id"] as string,
      ecriturePrixId: (r["ecriture_prix_id"] as string | null) ?? null,
      vnc: dec(r["vnc"]),
      resultat: dec(r["resultat"]),
    };
  },

  /**
   * Annuler le dernier constat d'un bien (`immo_constat_annuler`) : la contre-passation à la date de
   * l'écriture, l'annulation au registre et l'état du bien, dans une transaction.
   */
  async annulerLeConstat(db: Requete, input: { constatId: string; motif: string }): Promise<void> {
    await db.query(`select public.immo_constat_annuler($1, $2)`, [input.constatId, input.motif]);
  },

  async annulations(db: Requete, tenantId: string) {
    const { rows } = await db.query<Record<string, unknown>>(
      `select id, asset_id, nature, exercice, cloture, at, motif, ecritures, created_at
         from immo_annulations_v where tenant_id = $1 order by created_at`,
      [tenantId],
    );
    return rows.map((r) => ({
      id: r["id"] as string,
      assetId: r["asset_id"] as string,
      nature: r["nature"] as "dotation" | "depreciation" | "sortie",
      exercice: (r["exercice"] as number | null) ?? null,
      cloture: (r["cloture"] as string | null) ?? null,
      at: (r["at"] as string | null) ?? null,
      motif: r["motif"] as string,
      ecritures: r["ecritures"] as string[],
      createdAt: r["created_at"] as string,
    }));
  },

  /** Le seuil qui range cette valeur parmi celles de faible valeur : la base le lit et compare. */
  async seuilDeFaibleValeur(
    db: Requete,
    input: {
      tenantId: string;
      packVersionId: string;
      miseEnService: string;
      valeurBrute: string;
      devise: string;
    },
  ): Promise<string | null> {
    const { rows } = await db.query<{ seuil: string | null }>(
      `select public.immo_seuil_de_faible_valeur($1, $2, $3, $4::numeric, $5) as seuil`,
      [input.tenantId, input.packVersionId, input.miseEnService, input.valeurBrute, input.devise],
    );
    return rows[0]?.seuil == null ? null : dec(rows[0].seuil);
  },
};
