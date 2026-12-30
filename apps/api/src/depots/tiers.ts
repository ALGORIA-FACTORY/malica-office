/**
 * Les tiers — le grand livre auxiliaire.
 *
 * Un tiers appartient au DOSSIER, jamais au cabinet qui le saisit. C'est ce qui
 * fait que la balance auxiliaire d'une PME ne contient que ses clients, et que
 * deux PME suivies par le même cabinet ne se voient pas.
 *
 * Toutes ces méthodes prennent donc le tenant du DOSSIER en premier argument,
 * et la RLS fait le reste : un cabinet mandaté lit et écrit, un tiers ne voit
 * rien.
 */

import type { LignesDeTiers } from "@malica/socle/ports/repositories";
import { z } from "zod";

import type { Requete } from "../db.ts";
import { lireLaSaisie } from "./refus-metier.ts";

const LIGNES_DU_COMPTE = z.object({
  tenantId: z.string().uuid(),
  sens: z.enum(["facture_achat", "facture_vente"]),
  lettrages: z.number().int().min(0).max(1000),
});

export const tiers = {
  /** Les auxiliaires d'un dossier, filtrables par nature. */
  async lister(db: Requete, tenantId: string, nature: string | null) {
    const { rows } = await db.query(
      `select t.id, t.nature, t.code, t.raison_sociale, t.identifiant_fiscal,
              t.compte_collectif, t.actif, t.note, t.cree_le, t.categorie_de_bareme,
              a.label as compte_libelle
         from tiers_v t
         left join plan_comptable_v a
           on a.account_code = t.compte_collectif
          and (a.tenant_id is null or a.tenant_id = t.tenant_id)
        where t.tenant_id = $1
          and ($2::text is null or t.nature = $2)
        order by t.nature, t.code`,
      [tenantId, nature],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      nature: r["nature"] as string,
      code: r["code"] as string,
      raisonSociale: r["raison_sociale"] as string,
      identifiantFiscal: (r["identifiant_fiscal"] as string | null) ?? null,
      compteCollectif: r["compte_collectif"] as string,
      compteLibelle: (r["compte_libelle"] as string | null) ?? null,
      actif: Boolean(r["actif"]),
      note: (r["note"] as string | null) ?? null,
      creeLe: r["cree_le"] as string,
      categorieDeBareme: (r["categorie_de_bareme"] as string | null) ?? null,
    }));
  },

  /**
   * Les fournisseurs qu'une personne a nommés au crayon sur un achat lu avec un matricule, et
   * que le fichier des tiers du dossier ne porte pas encore (`public.tiers_suggeres`). Rien ne
   * s'écrit : la proposition préremplit le formulaire, le comptable inscrit.
   */
  async suggeres(db: Requete, tenantId: string) {
    const { rows } = await db.query(
      `select raison_sociale, identifiant_fiscal, pieces, derniere::text as derniere
         from public.tiers_suggeres($1)`,
      [tenantId],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      raisonSociale: r["raison_sociale"] as string,
      identifiantFiscal: r["identifiant_fiscal"] as string,
      pieces: Number(r["pieces"]),
      derniere: r["derniere"] as string,
    }));
  },

  /**
   * Les catégories d'émetteur d'un barème (le timbre : standard, grandes
   * surfaces), nommées dans la langue demandée (`ref.categories_de_bareme`).
   */
  async categoriesDeBareme(db: Requete, locale = "fr") {
    const { rows } = await db.query<{ code: string; libelle: string | null }>(
      `select c.code,
              coalesce(demandee.value, francais.value) as libelle
         from ref.categories_de_bareme c
         left join ref_labels_v demandee
           on demandee.ns = 'bareme_categorie' and demandee.key = c.code and demandee.locale = $1
         left join ref_labels_v francais
           on francais.ns = 'bareme_categorie' and francais.key = c.code and francais.locale = 'fr'
        order by c.ordre`,
      [locale],
    );
    return rows.map((r) => ({ code: r.code, libelle: r.libelle ?? r.code }));
  },

  /**
   * Classe l'émetteur au barème d'un droit (le timbre) ; nulle : non classé.
   * La proposition d'une pièce le lit par son matricule (`bareme-du-timbre.ts`).
   */
  async classer(db: Requete, id: string, categorie: string | null): Promise<void> {
    await db.query(`select public.tiers_classer($1, $2)`, [id, categorie]);
  },

  /** Les comptes du plan qui acceptent un auxiliaire — 401, 411, 425, 442… */
  async comptesCollectifs(db: Requete) {
    const { rows } = await db.query(
      `select account_code, label, account_class, requires_auxiliary
         from comptes_collectifs_v`,
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      code: r["account_code"] as string,
      libelle: r["label"] as string,
      classe: r["account_class"] as string,
      exigeAuxiliaire: Boolean(r["requires_auxiliary"]),
    }));
  },

  /**
   * Ouvre un tiers. La base vérifie que le compte est bien collectif — un
   * auxiliaire rattaché à 606 n'aurait aucun sens comptable, et l'écran ne doit
   * pas être seul à le savoir.
   */
  async creer(
    db: Requete,
    input: {
      tenantId: string;
      nature: string;
      code: string;
      raisonSociale: string;
      compteCollectif: string;
      identifiantFiscal?: string | null;
      note?: string | null;
    },
  ): Promise<string> {
    // La porte normalise (code en capitales, espaces retirés) et refuse une
    // saisie vide ; la base vérifie que le compte est bien collectif.
    const { rows } = await db.query<{ id: string }>(
      `select public.tiers_ouvrir($1, $2, $3, $4, $5, $6, $7) as id`,
      [
        input.tenantId,
        input.nature,
        input.code,
        input.raisonSociale,
        input.compteCollectif,
        input.identifiantFiscal ?? null,
        input.note ?? null,
      ],
    );
    return rows[0]!.id;
  },

  async modifier(
    db: Requete,
    input: {
      id: string;
      raisonSociale: string;
      compteCollectif: string;
      identifiantFiscal?: string | null;
      note?: string | null;
    },
  ): Promise<void> {
    await db.query(`select public.tiers_modifier($1, $2, $3, $4, $5)`, [
      input.id,
      input.raisonSociale,
      input.compteCollectif,
      input.identifiantFiscal ?? null,
      input.note ?? null,
    ]);
  },

  /**
   * Désactive plutôt que supprime.
   *
   * Un tiers cité par une écriture passée ne s'efface pas : la balance
   * auxiliaire d'un exercice clos doit rester lisible. Il sort des listes de
   * saisie, il reste dans les livres.
   */
  async desactiver(db: Requete, id: string, actif: boolean): Promise<void> {
    await db.query(`select public.tiers_activer($1, $2)`, [id, actif]);
  },

  /**
   * Les lignes des comptes de fournisseurs ou de clients : toutes celles qui restent ouvertes, et
   * les derniers lettrages. La base dit le tiers, le code et ce qui est réglé en partie.
   */
  async lignesDuCompte(
    db: Requete,
    input: { tenantId: string; sens: string; lettrages: number },
  ): Promise<LignesDeTiers> {
    const { tenantId, sens, lettrages } = lireLaSaisie(LIGNES_DU_COMPTE, input);
    const { rows: comptes } = await db.query<{ compte: string }>(
      `select m.counterparty_account as compte from ref.account_mappings m
        where m.pack_version_id = app.pack_du_dossier($1::uuid, current_date) and m.document_kind = $2
        order by 1 limit 1`,
      [tenantId, sens],
    );
    const { rows } = await db.query<Record<string, unknown>>(
      `select ligne_id, ecriture_id, piece_id, date_ecriture::text as at, journal, compte, libelle,
              debit::text as debit, credit::text as credit, tiers_cle, tiers_nom, partielle,
              lettrage_id, code, lettre_le::text as lettre_le, origine, lettrees_en_tout
         from public.tiers_lignes_lire($1, $2, $3)`,
      [tenantId, sens, lettrages],
    );
    return {
      compte: comptes[0]?.compte ?? null,
      lettrees: Number(rows[0]?.["lettrees_en_tout"] ?? 0),
      lignes: rows.map((r) => ({
        id: r["ligne_id"] as string,
        ecritureId: r["ecriture_id"] as string,
        pieceId: (r["piece_id"] as string | null) ?? null,
        at: r["at"] as string,
        journal: r["journal"] as string,
        compte: r["compte"] as string,
        libelle: r["libelle"] as string,
        debit: r["debit"] as string,
        credit: r["credit"] as string,
        tiersCle: (r["tiers_cle"] as string | null) ?? null,
        tiersNom: (r["tiers_nom"] as string | null) ?? null,
        partielle: Boolean(r["partielle"]),
        lettrage: r["lettrage_id"]
          ? {
              id: r["lettrage_id"] as string,
              code: r["code"] as string,
              le: r["lettre_le"] as string,
              origine: r["origine"] as "automatique" | "manuel",
            }
          : null,
      })),
    };
  },

  async lettrer(db: Requete, input: { tenantId: string; ligneIds: string[] }): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `select public.tiers_lettrer($1, $2::uuid[]) as id`,
      [input.tenantId, input.ligneIds],
    );
    return rows[0]!.id;
  },

  async delettrer(
    db: Requete,
    input: { lettrageId: string; motifId: string; note: string | null },
  ): Promise<void> {
    await db.query(`select public.tiers_delettrer($1, $2, $3)`, [
      input.lettrageId,
      input.motifId,
      input.note,
    ]);
  },
};
