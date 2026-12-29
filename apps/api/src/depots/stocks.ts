/**
 * Les stocks — articles, mouvements, inventaires, dépréciations.
 *
 * Les deux gestes qui engagent — constater un inventaire, constater une
 * dépréciation — sont indivisibles : ils écrivent le fait ET son écriture
 * comptable dans la même transaction. C'est ce qui les distingue des méthodes
 * `record*` de l'ancien port, qui n'écrivaient que le journal et laissaient la
 * comptabilité muette. Elles ne sont pas portées : elles sont supprimées.
 *
 * Signatures relues avant écriture : les deux fonctions rendent du `jsonb`.
 */

import type { Requete } from "../db.ts";
import { dec, decOuNul, enVigueur } from "./decimal.ts";

export const stocks = {
  async categories(db: Requete, packVersionId: string, locale = "fr") {
    // Seule la version en vigueur s'offre : une ligne close reste celle des articles anciens.
    // Le nom dans la langue demandée (`ref.labels`, `stock_categorie`), le
    // libellé du pack à défaut — comme les catégories d'immobilisations.
    const { rows } = await db.query(
      `select c.id, c.code, coalesce(l.value, c.label) as label, c.account_stock,
              c.account_variation, c.account_provision, c.account_provision_dotation,
              c.account_provision_reprise, c.legal_reference,
              c.valid_from::text as valid_from, c.valid_to::text as valid_to
         from ref_stock_categories_v c
         left join ref_labels_v l on l.ns = 'stock_categorie' and l.key = c.code and l.locale = $2
        where c.pack_version_id = $1 order by c.code`,
      [packVersionId, locale],
    );
    return enVigueur(rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      code: r["code"] as string,
      label: r["label"] as string,
      accountStock: r["account_stock"] as string,
      accountVariation: r["account_variation"] as string,
      accountProvision: r["account_provision"] as string,
      accountProvisionDotation: r["account_provision_dotation"] as string,
      accountProvisionReprise: r["account_provision_reprise"] as string,
      legalReference: (r["legal_reference"] as string | null) ?? null,
    }));
  },

  async listItems(db: Requete, tenantId: string) {
    const { rows } = await db.query(
      // La catégorie est rendue dans sa version la plus récente, celle que `categories` offre :
      // l'article garde en base la version du jour où il est créé.
      `select i.id, i.tenant_id,
              coalesce((select r.id from ref_stock_categories_v k
                          join ref_stock_categories_v r
                            on r.pack_version_id = k.pack_version_id and r.code = k.code
                           and r.valid_from <= current_date
                         where k.id = i.category_id order by r.valid_from desc limit 1),
                       i.category_id) as category_id,
              i.reference, i.designation, i.unite, i.methode,
              i.account_stock, i.account_variation, i.devise, i.active
         from stocks_items_v i where i.tenant_id = $1 order by i.reference`,
      [tenantId],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      tenantId: r["tenant_id"] as string,
      categoryId: (r["category_id"] as string | null) ?? null,
      reference: r["reference"] as string,
      designation: r["designation"] as string,
      unite: r["unite"] as string,
      methode: r["methode"] as string,
      accountStock: r["account_stock"] as string,
      accountVariation: r["account_variation"] as string,
      devise: r["devise"] as string,
      active: Boolean(r["active"]),
    }));
  },

  async createItem(
    db: Requete,
    input: {
      tenantId: string;
      entityId: string | null;
      categoryId: string;
      reference: string;
      designation: string;
      unite: string;
      methode: string;
      accountStock: string;
      accountVariation: string;
      devise: string;
      packVersionId: string;
    },
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `select public.stocks_article_creer($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) as id`,
      [
        input.tenantId,
        input.entityId,
        input.categoryId,
        input.reference,
        input.designation,
        input.unite,
        input.methode,
        input.accountStock,
        input.accountVariation,
        input.devise,
        input.packVersionId,
      ],
    );
    return rows[0]!.id;
  },

  async updateItem(
    db: Requete,
    input: { id: string; designation: string; unite: string; methode: string; active: boolean },
  ): Promise<void> {
    await db.query(`select public.stocks_article_modifier($1, $2, $3, $4, $5)`, [
      input.id,
      input.designation,
      input.unite,
      input.methode,
      input.active,
    ]);
  },

  async mouvements(db: Requete, tenantId: string, itemId?: string) {
    // Le filtre optionnel passe par un paramètre nul plutôt que par une requête
    // construite à la main : aucune chaîne SQL n'est assemblée.
    const { rows } = await db.query(
      `select id, item_id, sens, at, quantite, cout_unitaire, reference, piece_id
         from stocks_mouvements_v
        where tenant_id = $1 and ($2::uuid is null or item_id = $2)
        -- L'ordre que le moteur déroule et que la porte d'inscription tient : la
        -- date, les entrées du jour avant ses sorties, l'ordre d'inscription.
        order by at, (sens = 'entree') desc, created_at, id`,
      [tenantId, itemId ?? null],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      itemId: r["item_id"] as string,
      sens: r["sens"] as string,
      at: r["at"] as string,
      quantite: dec(r["quantite"]),
      coutUnitaire: decOuNul(r["cout_unitaire"]),
      reference: (r["reference"] as string | null) ?? null,
      pieceId: (r["piece_id"] as string | null) ?? null,
    }));
  },

  async addMouvement(
    db: Requete,
    input: {
      tenantId: string;
      itemId: string;
      sens: string;
      at: string;
      quantite: string;
      coutUnitaire?: string | null;
      reference?: string | null;
      pieceId?: string | null;
    },
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `select public.stocks_mouvement_inscrire($1, $2, $3, $4, $5::numeric, $6::numeric, $7, $8) as id`,
      [
        input.tenantId,
        input.itemId,
        input.sens,
        input.at,
        input.quantite,
        input.coutUnitaire ?? null,
        input.reference ?? null,
        input.pieceId ?? null,
      ],
    );
    return rows[0]!.id;
  },

  async inventaires(db: Requete, tenantId: string, itemId?: string) {
    const { rows } = await db.query(
      `select id, item_id, period, initial, final, variation, ecriture_id, created_at
         from stocks_inventaires_v
        where tenant_id = $1 and ($2::uuid is null or item_id = $2)
        order by period`,
      [tenantId, itemId ?? null],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      itemId: (r["item_id"] as string | null) ?? null,
      period: r["period"] as string,
      initial: dec(r["initial"]),
      final: dec(r["final"]),
      variation: dec(r["variation"]),
      ecritureId: (r["ecriture_id"] as string | null) ?? null,
      createdAt: r["created_at"] as string,
    }));
  },

  async constaterInventaire(
    db: Requete,
    input: {
      itemId: string;
      period: string;
      initial: string;
      final: string;
      variation: string;
      packVersionId: string;
      date: string;
    },
  ) {
    const { rows } = await db.query<{ inventaire: string; ecriture: string }>(
      `select r ->> 'inventaire_id' as inventaire, r ->> 'ecriture_id' as ecriture
         from public.stocks_inventaire_constater(
           $1, $2, $3::numeric, $4::numeric, $5::numeric, $6, $7) as r`,
      [
        input.itemId,
        input.period,
        input.initial,
        input.final,
        input.variation,
        input.packVersionId,
        input.date,
      ],
    );
    return { inventaireId: rows[0]!.inventaire, ecritureId: rows[0]!.ecriture };
  },

  async depreciations(db: Requete, tenantId: string, itemId?: string) {
    const { rows } = await db.query(
      `select id, item_id, at, valeur_stock, valeur_nette, mouvement, cumul, note,
              ecriture_id, created_at
         from stocks_depreciations_v
        where tenant_id = $1 and ($2::uuid is null or item_id = $2)
        -- Two on the same day: the last one written holds the current total.
        order by at, created_at, id`,
      [tenantId, itemId ?? null],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      itemId: r["item_id"] as string,
      at: r["at"] as string,
      valeurStock: dec(r["valeur_stock"]),
      valeurNette: dec(r["valeur_nette"]),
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
      itemId: string;
      at: string;
      valeurStock: string;
      valeurNette: string;
      mouvement: string;
      cumul: string;
      packVersionId: string;
      note?: string | null;
    },
  ) {
    const { rows } = await db.query<{ depreciation: string; ecriture: string }>(
      `select r ->> 'depreciation_id' as depreciation, r ->> 'ecriture_id' as ecriture
         from public.stocks_depreciation_constater(
           $1, $2, $3::numeric, $4::numeric, $5::numeric, $6::numeric, $7, $8) as r`,
      [
        input.itemId,
        input.at,
        input.valeurStock,
        input.valeurNette,
        input.mouvement,
        input.cumul,
        input.packVersionId,
        input.note ?? null,
      ],
    );
    return { depreciationId: rows[0]!.depreciation, ecritureId: rows[0]!.ecriture };
  },
};
