/**
 * Les honoraires du cabinet — mandats, factures, encaissements, synthèse.
 *
 * Ce dépôt ne calcule rien. Les totaux d'une facture se déduisent de ses
 * lignes par déclencheur ; le taux de TVA est lu dans le pack par la fonction
 * qui crée le brouillon ; le numéro s'attribue à l'émission ; la synthèse d'un
 * mois se somme en SQL. Ici on lit, on transmet, et on laisse la base refuser.
 *
 * Les montants voyagent en chaînes décimales — `pg` rend les `numeric` ainsi,
 * et c'est la seule forme qui ne perd pas un millime.
 */

import type { Requete } from "../db.ts";
import { dec, decOuNul } from "./decimal.ts";

/** Une ligne de facture telle que l'écran la saisit : rien n'est calculé. */
interface LigneSaisie {
  libelle: string;
  quantite: string;
  prixUnitaire: string;
}

function versLignesJson(lignes: LigneSaisie[]) {
  return JSON.stringify(
    lignes.map((l) => ({
      libelle: l.libelle,
      quantite: l.quantite,
      prix_unitaire: l.prixUnitaire,
    })),
  );
}

function versFacture(r: Record<string, unknown>) {
  return {
    id: r["id"] as string,
    tenantId: r["tenant_id"] as string,
    clientTenantId: r["client_tenant_id"] as string,
    clientName: (r["client_name"] as string | null) ?? "—",
    mandatId: (r["mandat_id"] as string | null) ?? null,
    numero: (r["numero"] as string | null) ?? null,
    periodeDu: r["periode_du"] as string,
    periodeAu: r["periode_au"] as string,
    statut: r["statut"] as string,
    tauxTvaCode: r["taux_tva_code"] as string,
    tauxTva: dec(r["taux_tva"], 4),
    totalHt: dec(r["total_ht"]),
    totalTva: dec(r["total_tva"]),
    droitsFixes: dec(r["droits_fixes"]),
    droitsLibelle: (r["droits_libelle"] as string | null) ?? null,
    totalTtc: dec(r["total_ttc"]),
    encaisse: dec(r["encaisse"]),
    retenu: dec(r["retenu"]),
    reste: dec(r["reste"]),
    aRendre: dec(r["a_rendre"]),
    certificatAttendu: Boolean(r["certificat_attendu"]),
    devise: r["devise"] as string,
    emiseLe: (r["emise_le"] as string | null) ?? null,
    echeanceLe: (r["echeance_le"] as string | null) ?? null,
    payeeLe: (r["payee_le"] as string | null) ?? null,
    annuleeLe: (r["annulee_le"] as string | null) ?? null,
    avoirDe: (r["avoir_de"] as string | null) ?? null,
    createdAt: r["created_at"] as string,
  };
}

/**
 * Le nom du client : celui que la note a figé à l'émission ; avant, celui de la société, que la
 * comptabilité garde même quand le mandat est terminé (`app.nom_d_un_client_du_cabinet`).
 */
const NOM_DU_CLIENT =
  "coalesce(f.client_nom, o.name, app.nom_d_un_client_du_cabinet(f.client_tenant_id))";

/** Le tronc commun des lectures de factures : la vue, le client, l'argent reçu, retenu, à rendre. */
const SELECT_FACTURE = `
  select f.*, ${NOM_DU_CLIENT} as client_name,
         coalesce((select sum(e.montant) from encaissements_honoraires_v e
                    where e.facture_id = f.id), 0) as encaisse,
         coalesce((select sum(r.montant) from retenues_honoraires_v r
                    where r.facture_id = f.id), 0) as retenu,
         app.honoraires_reste(f.id) as reste,
         app.honoraires_a_rendre(f.id) as a_rendre,
         exists (select 1 from retenues_honoraires_v r
                  where r.facture_id = f.id
                    and not exists (select 1 from certificats_honoraires_v c
                                     where c.encaissement_id = r.encaissement_id)) as certificat_attendu
    from factures_honoraires_v f
    left join organizations_v o on o.id = f.client_tenant_id`;

export const honoraires = {
  /** Les mandats ouverts du cabinet, avec la prochaine facturation dérivée. */
  /** Les notes d'honoraires sont-elles allumées à la tour ? La base répond, pour toute personne connectée. */
  async notesOuvertes(db: Requete): Promise<boolean> {
    const { rows } = await db.query<{ r: boolean }>(
      `select plateforme.fonction_ouverte('notes_honoraires') as r`,
    );
    return Boolean(rows[0]?.r);
  },

  async mandats(db: Requete, cabinetTenantId: string) {
    const { rows } = await db.query(
      `select m.*, coalesce(o.name, app.nom_d_un_client_du_cabinet(m.client_tenant_id)) as client_name,
              public.honoraires_prochaine_facturation(m.frequence, m.jour_facturation,
                                                       m.valid_from, m.valid_to) as prochaine
         from mandats_honoraires_v m
         left join organizations_v o on o.id = m.client_tenant_id
        where m.tenant_id = $1 and m.valid_to is null
        order by client_name`,
      [cabinetTenantId],
    );
    return (rows as Record<string, unknown>[]).map((m) => ({
      id: m["id"] as string,
      clientTenantId: m["client_tenant_id"] as string,
      clientName: (m["client_name"] as string | null) ?? "—",
      mode: m["mode"] as string,
      frequence: m["frequence"] as string,
      jourFacturation: Number(m["jour_facturation"]),
      forfait: decOuNul(m["forfait"]),
      tauxHoraire: decOuNul(m["taux_horaire"]),
      delaiPaiementJours: Number(m["delai_paiement_jours"]),
      couverture: (m["couverture"] as string[] | null) ?? [],
      validFrom: m["valid_from"] as string,
      prochaine: (m["prochaine"] as string | null) ?? null,
    }));
  },

  /** Clôt le mandat ouvert du client, s'il existe, et en ouvre un autre. */
  async definirMandat(
    db: Requete,
    input: {
      cabinetTenantId: string;
      clientTenantId: string;
      mode: string;
      frequence: string;
      jourFacturation: number;
      forfait: string | null;
      tauxHoraire: string | null;
      delaiPaiementJours: number;
      couverture: string[];
    },
  ): Promise<{ id: string }> {
    const { rows } = await db.query<{ r: { id: string } }>(
      `select public.honoraires_mandat_definir($1, $2, $3, $4, $5, $6, $7, $8, $9) as r`,
      [
        input.cabinetTenantId,
        input.clientTenantId,
        input.mode,
        input.frequence,
        input.jourFacturation,
        input.forfait,
        input.tauxHoraire,
        input.delaiPaiementJours,
        input.couverture,
      ],
    );
    const id = rows[0]?.r.id;
    if (!id) throw new Error("mandat.non_defini");
    return { id };
  },

  /** Le mandat type : jamais à la place d'un mandat en cours ou à venir, la base le vérifie. */
  async appliquerMandatType(
    db: Requete,
    input: { cabinetTenantId: string; clientTenantIds: string[]; forfait: string },
  ) {
    const { rows } = await db.query<{
      r: { faits: string[]; passes: Array<{ client: string; raison: string }> };
    }>(`select public.honoraires_mandat_type_appliquer($1, $2, $3) as r`, [
      input.cabinetTenantId,
      input.clientTenantIds,
      input.forfait,
    ]);
    return rows[0]!.r;
  },

  async cloreMandat(db: Requete, id: string): Promise<{ id: string }> {
    const { rows } = await db.query<{ r: { id: string } }>(
      `select public.honoraires_mandat_clore($1) as r`,
      [id],
    );
    const clos = rows[0]?.r.id;
    if (!clos) throw new Error("mandat.non_clos");
    return { id: clos };
  },

  /**
   * Les factures du cabinet. Le mois filtre sur l'émission, ou sur le début
   * de période pour un brouillon qui n'a pas encore de date d'émission.
   */
  async factures(
    db: Requete,
    cabinetTenantId: string,
    filtres?: { mois?: string | null; statut?: string | null; clientTenantId?: string | null },
  ) {
    const { rows } = await db.query(
      `${SELECT_FACTURE}
        where f.tenant_id = $1
          and ($2::text is null
               or to_char(coalesce(f.emise_le, f.periode_du), 'YYYY-MM') = $2)
          and ($3::text is null or f.statut = $3)
          and ($4::uuid is null or f.client_tenant_id = $4)
        order by f.emise_le desc nulls first, f.created_at desc
        limit 500`,
      [
        cabinetTenantId,
        filtres?.mois ?? null,
        filtres?.statut ?? null,
        filtres?.clientTenantId ?? null,
      ],
    );
    return (rows as Record<string, unknown>[]).map(versFacture);
  },

  /** Les encaissements d'un mois « AAAA-MM », avec la facture et le client qu'ils règlent. */
  async encaissements(db: Requete, cabinetTenantId: string, mois: string) {
    const { rows } = await db.query(
      `select e.id, e.facture_id, e.montant, e.encaisse_le, e.moyen, e.reference,
              f.numero, ${NOM_DU_CLIENT} as client_name
         from encaissements_honoraires_v e
         join factures_honoraires_v f on f.id = e.facture_id
         left join organizations_v o on o.id = f.client_tenant_id
        where e.tenant_id = $1 and to_char(e.encaisse_le, 'YYYY-MM') = $2
        order by e.encaisse_le desc, e.created_at desc`,
      [cabinetTenantId, mois],
    );
    return (rows as Record<string, unknown>[]).map((e) => ({
      id: e["id"] as string,
      factureId: e["facture_id"] as string,
      numero: (e["numero"] as string | null) ?? null,
      clientName: (e["client_name"] as string | null) ?? "—",
      montant: dec(e["montant"]),
      encaisseLe: e["encaisse_le"] as string,
      moyen: e["moyen"] as string,
      reference: (e["reference"] as string | null) ?? null,
    }));
  },

  /** Une facture, ses lignes, ses encaissements, et les deux identités qu'elle porte. */
  async facture(db: Requete, id: string) {
    const entete = await db.query(`${SELECT_FACTURE} where f.id = $1`, [id]);
    const brut = (entete.rows as Record<string, unknown>[])[0];
    if (!brut) return null;
    const f = versFacture(brut);

    const emise = brut["client_nom"] !== null;
    const [
      lignes,
      encaissements,
      retenues,
      remboursements,
      parties,
      origine,
      manques,
      mandat,
      mentions,
    ] = await Promise.all([
      db.query(
        `select id, ordre, libelle, quantite, prix_unitaire, montant_ht
           from factures_honoraires_lignes_v where facture_id = $1 order by ordre`,
        [id],
      ),
      db.query(
        `select e.id, e.montant, e.encaisse_le, e.moyen, e.reference, e.created_at,
                c.reference as certificat_reference, c.delivre_le
           from encaissements_honoraires_v e
           left join certificats_honoraires_v c on c.encaissement_id = e.id
          where e.facture_id = $1 order by e.encaisse_le, e.created_at`,
        [id],
      ),
      db.query(
        `select encaissement_id, famille, taux, assiette, montant
           from retenues_honoraires_v where facture_id = $1 order by famille`,
        [id],
      ),
      db.query(
        `select id, montant, rendu_le, moyen, reference
           from remboursements_honoraires_v where facture_id = $1 order by rendu_le, created_at`,
        [id],
      ),
      // Brouillon : les fiches du jour. Émise, la note porte les deux parties qu'elle a figées.
      db.query(
        `select id, name, legal_id, adresse, app.honoraires_statut_du_client($1, $2) as statut
           from organizations_v where id in ($1, $2)`,
        [f.tenantId, f.clientTenantId],
      ),
      db.query(`select numero, emise_le from factures_honoraires_v where id = $1`, [f.avoirDe]),
      db.query(`select cle, bloque from app.honoraires_manques($1)`, [id]),
      db.query(
        `select mode, frequence, delai_paiement_jours, couverture, forfait, taux_horaire
           from mandats_honoraires_v where id = $1`,
        [f.mandatId],
      ),
      // Les mentions que le pack exige sur une facture : elles se lisent, elles
      // ne s'écrivent pas dans le code (R4).
      db.query(
        `select code, label, mandatory, legal_reference
           from ref_mentions_v where pack_version_id = $1 order by mandatory desc, label`,
        [brut["pack_version_id"]],
      ),
    ]);
    const partie = (id: string) =>
      (parties.rows as Record<string, unknown>[]).find((p) => p["id"] === id) ?? {};
    const c = partie(f.tenantId);
    const k = partie(f.clientTenantId);
    const m = (mandat.rows as Record<string, unknown>[])[0];
    const o = (origine.rows as Record<string, unknown>[])[0];
    const texte = (v: unknown) => (v as string | null | undefined) ?? null;

    return {
      ...f,
      cabinet: {
        name: texte(emise ? brut["emetteur_nom"] : c["name"]) ?? "—",
        legalId: texte(emise ? brut["emetteur_legal_id"] : c["legal_id"]),
        adresse: texte(emise ? brut["emetteur_adresse"] : c["adresse"]),
      },
      client: {
        name: f.clientName,
        legalId: texte(emise ? brut["client_legal_id"] : k["legal_id"]),
        adresse: texte(emise ? brut["client_adresse"] : k["adresse"]),
        statut: texte(emise ? brut["client_statut"] : k["statut"]) ?? "professionnel",
      },
      origine: o ? { numero: o["numero"] as string, emiseLe: o["emise_le"] as string } : null,
      manques: (manques.rows as Record<string, unknown>[]).map((x) => ({
        cle: x["cle"] as string,
        bloque: Boolean(x["bloque"]),
      })),
      mandat: m
        ? {
            mode: m["mode"] as string,
            frequence: m["frequence"] as string,
            delaiPaiementJours: Number(m["delai_paiement_jours"]),
            couverture: (m["couverture"] as string[] | null) ?? [],
            forfait: decOuNul(m["forfait"]),
            tauxHoraire: decOuNul(m["taux_horaire"]),
          }
        : null,
      lignes: (lignes.rows as Record<string, unknown>[]).map((l) => ({
        id: l["id"] as string,
        ordre: Number(l["ordre"]),
        libelle: l["libelle"] as string,
        quantite: dec(l["quantite"]),
        prixUnitaire: dec(l["prix_unitaire"]),
        montantHt: dec(l["montant_ht"]),
      })),
      encaissements: (encaissements.rows as Record<string, unknown>[]).map((e) => ({
        id: e["id"] as string,
        montant: dec(e["montant"]),
        encaisseLe: e["encaisse_le"] as string,
        moyen: e["moyen"] as string,
        reference: (e["reference"] as string | null) ?? null,
        retenues: (retenues.rows as Record<string, unknown>[])
          .filter((x) => x["encaissement_id"] === e["id"])
          .map((x) => ({
            famille: x["famille"] as string,
            taux: dec(x["taux"], 4),
            assiette: dec(x["assiette"]),
            montant: dec(x["montant"]),
          })),
        certificat: e["certificat_reference"]
          ? { reference: e["certificat_reference"] as string, le: e["delivre_le"] as string }
          : null,
      })),
      remboursements: (remboursements.rows as Record<string, unknown>[]).map((e) => ({
        id: e["id"] as string,
        montant: dec(e["montant"]),
        renduLe: e["rendu_le"] as string,
        moyen: e["moyen"] as string,
        reference: (e["reference"] as string | null) ?? null,
      })),
      mentions: (mentions.rows as Record<string, unknown>[]).map((x) => ({
        code: x["code"] as string,
        label: x["label"] as string,
        mandatory: Boolean(x["mandatory"]),
        legalReference: (x["legal_reference"] as string | null) ?? null,
      })),
    };
  },

  async creerBrouillon(
    db: Requete,
    input: {
      cabinetTenantId: string;
      clientTenantId: string;
      periodeDu: string;
      periodeAu: string;
      tauxTvaCode: string;
      lignes: LigneSaisie[];
    },
  ): Promise<{ id: string }> {
    const { rows } = await db.query<{ r: { id: string } }>(
      `select public.honoraires_brouillon_creer($1, $2, $3, $4, $5, $6::jsonb) as r`,
      [
        input.cabinetTenantId,
        input.clientTenantId,
        input.periodeDu,
        input.periodeAu,
        input.tauxTvaCode,
        versLignesJson(input.lignes),
      ],
    );
    const id = rows[0]?.r.id;
    if (!id) throw new Error("brouillon.non_cree");
    return { id };
  },

  async modifierBrouillon(
    db: Requete,
    input: {
      id: string;
      periodeDu: string;
      periodeAu: string;
      tauxTvaCode: string;
      lignes: LigneSaisie[];
    },
  ): Promise<{ id: string }> {
    const { rows } = await db.query<{ r: { id: string } }>(
      `select public.honoraires_brouillon_modifier($1, $2, $3, $4, $5::jsonb) as r`,
      [input.id, input.periodeDu, input.periodeAu, input.tauxTvaCode, versLignesJson(input.lignes)],
    );
    const id = rows[0]?.r.id;
    if (!id) throw new Error("brouillon.non_modifie");
    return { id };
  },

  async supprimerBrouillon(db: Requete, id: string): Promise<boolean> {
    const { rows } = await db.query<{ ok: boolean }>(
      `select public.honoraires_brouillon_supprimer($1) as ok`,
      [id],
    );
    return Boolean(rows[0]?.ok);
  },

  async emettre(db: Requete, id: string): Promise<{ id: string; numero: string }> {
    const { rows } = await db.query<{ r: { id: string; numero: string } }>(
      `select public.honoraires_facture_emettre($1) as r`,
      [id],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("facture.non_emise");
    return { id: r.id, numero: r.numero };
  },

  async encaisser(
    db: Requete,
    input: {
      factureId: string;
      montant: string;
      encaisseLe: string;
      moyen: string;
      reference: string | null;
      retenues?: Array<{ code: string; assiette: string }>;
      certificat?: { reference: string; le: string } | null;
    },
  ): Promise<{ id: string; encaisse: string; soldee: boolean }> {
    const { rows } = await db.query<{ r: { id: string; encaisse: unknown; soldee: boolean } }>(
      `select public.honoraires_encaisser($1, $2, $3, $4, $5, $6::jsonb, $7, $8) as r`,
      [
        input.factureId,
        input.montant,
        input.encaisseLe,
        input.moyen,
        input.reference,
        JSON.stringify(input.retenues ?? []),
        input.certificat?.reference ?? null,
        input.certificat?.le || null,
      ],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("encaissement.non_enregistre");
    return { id: r.id, encaisse: dec(r.encaisse), soldee: Boolean(r.soldee) };
  },

  /**
   * Le règlement avant de l'inscrire : ce que ce client peut retenir au jour du paiement, chaque
   * retenue calculée, et l'argent qui reste à recevoir. Tout vient de la base.
   */
  async calculerReglement(
    db: Requete,
    input: {
      factureId: string;
      encaisseLe: string;
      regle: string | null;
      retenues: Array<{ code: string; assiette: string | null }>;
      locale: string;
    },
  ) {
    const { rows } = await db.query<{ r: Record<string, unknown> }>(
      `select public.honoraires_reglement_calculer($1, $2, $3, $4::jsonb, $5) as r`,
      [
        input.factureId,
        input.encaisseLe || null,
        input.regle,
        JSON.stringify(input.retenues),
        input.locale,
      ],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("reglement.illisible");
    const chaque = (cle: string) => r[cle] as Record<string, unknown>[];
    return {
      regle: dec(r["regle"]),
      argent: dec(r["argent"]),
      retenues: chaque("retenues").map((x) => ({
        code: x["code"] as string,
        famille: x["famille"] as string,
        taux: dec(x["taux"], 4),
        assiette: dec(x["assiette"]),
        montant: dec(x["montant"]),
      })),
      possibles: chaque("possibles").map((x) => ({
        code: x["code"] as string,
        famille: x["famille"] as string,
        taux: dec(x["taux"], 4),
        libelle: x["libelle"] as string,
        parDefaut: Boolean(x["parDefaut"]),
      })),
    };
  },

  /** Le certificat de retenue d'un encaissement, arrivé après lui. */
  async recevoirCertificat(
    db: Requete,
    input: { encaissementId: string; reference: string; le: string },
  ): Promise<{ id: string }> {
    const { rows } = await db.query<{ r: { id: string } }>(
      `select public.honoraires_certificat_recevoir($1, $2, $3) as r`,
      [input.encaissementId, input.reference, input.le || null],
    );
    const id = rows[0]?.r.id;
    if (!id) throw new Error("certificat.non_recu");
    return { id };
  },

  /** L'argent rendu au client d'une note réglée puis annulée. */
  async rendre(
    db: Requete,
    input: {
      factureId: string;
      montant: string;
      renduLe: string;
      moyen: string;
      reference: string | null;
    },
  ): Promise<{ id: string; aRendre: string }> {
    const { rows } = await db.query<{ r: { id: string; aRendre: unknown } }>(
      `select public.honoraires_rendre($1, $2, $3, $4, $5) as r`,
      [input.factureId, input.montant, input.renduLe || null, input.moyen, input.reference],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("remboursement.non_enregistre");
    return { id: r.id, aRendre: dec(r.aRendre) };
  },

  /** Ce qu'est le client pour ses notes : entreprise, organisme public, particulier, étranger. */
  async qualifierLeClient(
    db: Requete,
    input: { cabinetTenantId: string; clientTenantId: string; statut: string },
  ): Promise<{ id: string }> {
    const { rows } = await db.query<{ r: { id: string } }>(
      `select public.honoraires_client_qualifier($1, $2, $3) as r`,
      [input.cabinetTenantId, input.clientTenantId, input.statut],
    );
    const id = rows[0]?.r.id;
    if (!id) throw new Error("client.non_qualifie");
    return { id };
  },

  async avoir(db: Requete, id: string): Promise<{ id: string; numero: string }> {
    const { rows } = await db.query<{ r: { id: string; numero: string } }>(
      `select public.honoraires_avoir($1) as r`,
      [id],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("avoir.non_cree");
    return { id: r.id, numero: r.numero };
  },

  /** La synthèse d'un mois « AAAA-MM » : tout est sommé en base. */
  async synthese(db: Requete, cabinetTenantId: string, mois: string) {
    const { rows } = await db.query<{ r: Record<string, unknown> }>(
      `select public.honoraires_synthese_lire($1, $2) as r`,
      [cabinetTenantId, mois],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("synthese.illisible");
    return {
      mois: String(r["mois"]),
      devise: String(r["devise"] ?? ""),
      factureHt: dec(r["factureHt"]),
      factureTtc: dec(r["factureTtc"]),
      nbFactures: Number(r["nbFactures"] ?? 0),
      encaisse: dec(r["encaisse"]),
      nbEncaissements: Number(r["nbEncaissements"] ?? 0),
      nbAvoirs: Number(r["nbAvoirs"] ?? 0),
      retenu: dec(r["retenu"]),
      aRendre: dec(r["aRendre"]),
      nbARendre: Number(r["nbARendre"] ?? 0),
      resteDu: dec(r["resteDu"]),
      nbOuvertes: Number(r["nbOuvertes"] ?? 0),
      enRetard: dec(r["enRetard"]),
      nbRetard: Number(r["nbRetard"] ?? 0),
      tauxEncaissement: decOuNul(r["tauxEncaissement"], 4),
      nbBrouillons: Number(r["nbBrouillons"] ?? 0),
    };
  },
};
