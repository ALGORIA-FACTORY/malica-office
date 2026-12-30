/**
 * L'identité — organisations, établissements, création.
 *
 * L'adaptateur d'origine demandait l'utilisateur courant au client
 * d'authentification, puis croisait les appartenances en JavaScript. Ici,
 * `auth.uid()` est déjà posé dans la transaction : la jointure se fait en base,
 * en une requête au lieu de deux, et l'appartenance n'a pas à transiter.
 */

import { empreinteDe } from "../auth.ts";
import type {
  FicheCourante,
  FormeDisponible,
  InvitationParLien,
  LangueDInvitation,
  LettreAuConfrere,
  MatriculeExamine,
  MesAlertes,
  NouvelleFiche,
  OrigineDuClient,
  PlacePourLeClient,
  StatutCourriel,
} from "@malica/socle/ports/repositories";
import {
  compterUnMatricule,
  inscrireLaVerificationDepassee,
  type CompteDuMatricule,
  type Requete,
} from "../db.ts";
import { lireLesReglesDeLecture } from "../malica/lecture/regles-de-lecture.ts";

/** Un mandat proposé, vu depuis la PME qui doit y répondre. */
export interface MandatPropose {
  id: string;
  cabinetTenantId: string;
  cabinet: string;
  proposeLe: string;
  /** La comptabilité que l'acceptation remplacerait (3.2), ou `null`. */
  remplace: string | null;
}

/** Le mandat en cours, vu depuis la PME. */
export interface MonMandat {
  id: string;
  comptabilite: string;
  statut: "actif" | "propose";
  depuis: string;
  revocable: boolean;
}
import { enDate } from "./dates.ts";
import {
  envoyerAUnMembre,
  envoyerLInvitation,
  lireInvitationParLien,
  type InvitationDEquipeEmise,
} from "./envoi-d-invitation.ts";
import { idsDeSocietes } from "./societes.ts";

/** Les champs de la fiche qu'une saisie peut changer, et leur colonne. */
const COLONNES_DE_LA_FICHE = {
  regimeImposition: "regime_imposition",
  regimeTva: "regime_tva",
  prorataTva: "prorata_tva",
  secteur: "secteur",
  debutActivite: "debut_activite",
  clotureExercice: "cloture_exercice",
  formeJuridique: "forme_juridique",
  modeDepot: "mode_depot",
  categorieIrpp: "categorie_irpp",
  formeSociete: "forme_societe",
  impositionSociete: "imposition_societe",
  commissaireAuxComptes: "commissaire_aux_comptes",
  prixDeTransfert: "prix_de_transfert",
  optionForfait: "option_forfait",
} as const satisfies Partial<Record<keyof NouvelleFiche, string>>;

/** pg rend une date SQL à minuit locale : `toISOString` afficherait la veille. */

/** Les règles de lecture du pack en vigueur de la juridiction, au jour dit (aujourd'hui sinon). */
/**
 * Une vérification de matricules que le plafond du jour peut refuser. La personne lit le même refus
 * pour les deux plafonds ; la tour, elle, sait lequel et pour quel cabinet (`detail` et `hint` de
 * l'erreur, qui ne sortent pas de l'API). Sans cabinet, la tour n'a rien à régler.
 */
async function sousLePlafondDuJour<T>(verifier: () => Promise<T>): Promise<T> {
  try {
    return await verifier();
  } catch (erreur) {
    const { message, detail, hint } = erreur as {
      message?: string;
      detail?: string;
      hint?: string;
    };
    if (message === "refus.verification.plafond_du_jour" && detail && hint) {
      await inscrireLaVerificationDepassee(hint, detail).catch((e: unknown) => {
        console.error("[verification] plafond atteint, non inscrit :", (e as Error).message);
      });
    }
    throw erreur;
  }
}

/** Une porte qui répond d'un matricule : il se compte d'abord, et son compte survit à un refus. */
async function enComptantLeMatricule<T>(
  db: Requete,
  pour: CompteDuMatricule,
  matricule: string | null | undefined,
  porte: () => Promise<T>,
): Promise<T> {
  return sousLePlafondDuJour(async () => {
    const { rows } = await db.query<{ acteur: string | null }>("select auth.uid() as acteur");
    if (rows[0]?.acteur && matricule?.trim())
      await compterUnMatricule(rows[0].acteur, pour, matricule);
    return porte();
  });
}

async function reglesDuPack(db: Requete, jurisdiction: string, jour: string | null) {
  const { rows } = await db.query<{ id: string; jour: string }>(
    `select id, to_char(coalesce($2::date, current_date), 'YYYY-MM-DD') as jour
       from ref.jurisdiction_packs
      where jurisdiction = $1 and effective_from <= coalesce($2::date, current_date)
      order by effective_from desc limit 1`,
    [jurisdiction, jour],
  );
  const pack = rows[0];
  if (!pack) throw new Error("pack.absent");
  return lireLesReglesDeLecture(db, pack.id, pack.jour);
}

export const identite = {
  /**
   * Les régimes que la juridiction connaît, à la date demandée.
   *
   * L'écran ne propose JAMAIS une liste écrite dans son code : il propose ce
   * que le référentiel porte. Le jour où un régime naît ou disparaît, la liste
   * suit sans qu'on touche au produit — R4.
   */
  async regimesDisponibles(db: Requete, jurisdiction: string, jour?: string | null) {
    /*
     * Avec chaque régime, ce qu'une carte d'identification fiscale imprime pour le dire : ses
     * PHRASES (`regime_<axe>`) et la LETTRE de sa case (« Code TVA » : `regime_tva_du_code` ;
     * « Code Catégorie » : `regime_imposition_de_la_categorie`), en base (20261231667200).
     */
    const { rows } = await db.query<Record<string, unknown>>(
      `select r.axe, r.code, r.libelle, r.fondement,
              coalesce(array_agg(distinct f.forme) filter (where f.domaine = 'regime_' || r.axe),
                       '{}') as formes,
              coalesce(array_agg(distinct f.forme)
                         filter (where f.domaine in ('regime_tva_du_code',
                                                     'regime_imposition_de_la_categorie')
                                   and f.domaine like 'regime_' || r.axe || '%'),
                       '{}') as lettres
         from ref.regimes_fiscaux r
         left join ref.jurisdiction_packs jp on jp.jurisdiction = r.jurisdiction
         left join ref.formes_des_valeurs f
                on f.pack_version_id = jp.id and f.code = r.code
               and f.valid_from <= coalesce($2::date, current_date)
               and (f.valid_to is null or f.valid_to > coalesce($2::date, current_date))
        where r.jurisdiction = $1
          and r.valid_from <= coalesce($2::date, current_date)
          and (r.valid_to is null or r.valid_to > coalesce($2::date, current_date))
        group by r.axe, r.code, r.libelle, r.fondement
        order by r.axe, r.libelle`,
      [jurisdiction, jour ?? null],
    );
    return rows.map((r) => ({
      axe: r["axe"] as "imposition" | "tva",
      code: r["code"] as string,
      libelle: r["libelle"] as string,
      fondement: r["fondement"] as string,
      formes: r["formes"] as string[],
      lettres: r["lettres"] as string[],
    }));
  },

  /**
   * La convention de date du pack de la juridiction, au jour dit : la carte
   * d'identification fiscale porte une date de début d'activité, et la chaîne
   * ne sait pas dans quel ordre elle s'écrit — la base le sait (R4).
   */
  async conventionDeDate(db: Requete, jurisdiction: string, jour?: string | null) {
    return (await reglesDuPack(db, jurisdiction, jour ?? null)).dates;
  },

  /**
   * La forme de lecture du matricule fiscal du pack, et la règle de sa lettre de contrôle :
   * l'écran « Régime d'imposition » compare la carte lue au matricule inscrit (Socle,
   * `memeMatricule`), sans format écrit dans le code (R4).
   */
  async formatDuMatricule(db: Requete, jurisdiction: string) {
    return (await reglesDuPack(db, jurisdiction, null)).matricule;
  },

  /**
   * Les choix de la fiche que le calendrier des obligations distingue : la forme juridique, le mode
   * de dépôt, la catégorie de revenus d'une personne physique, la forme et l'impôt d'une société.
   * Ils viennent du référentiel.
   */
  async formesDisponibles(db: Requete, jurisdiction: string) {
    const { rows } = await db.query<FormeDisponible>(
      `select axe, code
         from (select 'forme' as axe, forme_juridique as code, 0 as rang
                 from ref.fiscal_obligations
                where jurisdiction = $1 and forme_juridique is not null
               union
               select 'mode', mode_depot, 0
                 from ref.fiscal_obligations
                where jurisdiction = $1 and mode_depot is not null
               union
               select 'categorie', code, rang
                 from ref.categories_irpp
                where jurisdiction = $1 and valid_from <= current_date
                  and (valid_to is null or valid_to > current_date)
               union
               select 'societe', f.code, 0
                 from ref.formes_juridiques f
                 join ref.jurisdiction_packs p on p.id = f.pack_version_id
                where p.jurisdiction = $1
                  and f.valid_from <= current_date
                  and (f.valid_to is null or f.valid_to > current_date)) x
        order by axe, rang, code`,
      [jurisdiction],
    );
    return rows;
  },

  /**
   * La fiche en vigueur pour ce dossier, ou rien.
   *
   * « Rien » est une réponse : un dossier sans fiche n'est pas un dossier au
   * régime réel par défaut. Supposer serait la faute que cette table existe
   * pour empêcher.
   */
  async ficheCourante(db: Requete, tenantId: string): Promise<FicheCourante | null> {
    const { rows } = await db.query<Record<string, unknown>>(
      `select id, regime_imposition, regime_tva, prorata_tva, secteur,
              debut_activite, cloture_exercice, forme_juridique, mode_depot,
              categorie_irpp, forme_societe, imposition_societe, commissaire_aux_comptes,
              prix_de_transfert, option_forfait,
              source, piece_id, valid_from, valid_to
         from identity.fiches_fiscales
        where tenant_id = $1 and valid_to is null
        order by valid_from desc limit 1`,
      [tenantId],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: r["id"] as string,
      regimeImposition: (r["regime_imposition"] as string | null) ?? null,
      regimeTva: (r["regime_tva"] as string | null) ?? null,
      prorataTva: r["prorata_tva"] === null ? null : String(r["prorata_tva"]),
      secteur: (r["secteur"] as string | null) ?? null,
      debutActivite: enDate(r["debut_activite"]),
      clotureExercice: (r["cloture_exercice"] as string | null) ?? null,
      formeJuridique: (r["forme_juridique"] as string | null) ?? null,
      modeDepot: (r["mode_depot"] as string | null) ?? null,
      categorieIrpp: (r["categorie_irpp"] as string | null) ?? null,
      formeSociete: (r["forme_societe"] as string | null) ?? null,
      impositionSociete: (r["imposition_societe"] as string | null) ?? null,
      commissaireAuxComptes: (r["commissaire_aux_comptes"] as boolean | null) ?? null,
      prixDeTransfert: (r["prix_de_transfert"] as boolean | null) ?? null,
      optionForfait: (r["option_forfait"] as boolean | null) ?? null,
      source: r["source"] as string,
      pieceId: (r["piece_id"] as string | null) ?? null,
      validFrom: enDate(r["valid_from"]) ?? "",
      validTo: enDate(r["valid_to"]),
    };
  },

  /** La comptabilité corrige le nom, le matricule (avant toute pièce) ou l'adresse. */
  /**
   * Le matricule de ce dossier est-il figé ? Vrai dès la première pièce reçue :
   * la même règle que `modifierDossier`, que l'écran lit pour griser le champ.
   */
  async matriculeFige(db: Requete, cabinetId: string, pmeId: string): Promise<boolean> {
    const { rows } = await db.query<{ r: boolean }>(
      `select public.dossier_matricule_fige($1, $2) as r`,
      [cabinetId, pmeId],
    );
    return Boolean(rows[0]?.r);
  },

  async modifierDossier(
    db: Requete,
    input: {
      cabinetId: string;
      pmeId: string;
      nom: string;
      legalId: string;
      adresse: string | null;
    },
  ): Promise<{ id: string; name: string; legalId: string; adresse: string | null }> {
    const { rows } = await enComptantLeMatricule(
      db,
      { cabinet: input.cabinetId },
      input.legalId,
      () =>
        db.query<{
          r: { id: string; name: string; legalId: string; adresse: string | null };
        }>(`select public.cabinet_modifier_dossier($1, $2, $3, $4, $5) as r`, [
          input.cabinetId,
          input.pmeId,
          input.nom,
          input.legalId,
          input.adresse,
        ]),
    );
    return rows[0]!.r;
  },

  /**
   * Le matricule que la comptabilité saisit : complet au format du pack, sa
   * lettre de contrôle, une société déjà dans Malica (3.8). Rien n'est créé.
   */
  async examinerMatricule(
    db: Requete,
    cabinetId: string,
    valeur: string,
  ): Promise<MatriculeExamine> {
    const { rows } = await sousLePlafondDuJour(() =>
      db.query<{ r: MatriculeExamine }>(`select public.matricule_examiner($1, $2) as r`, [
        cabinetId,
        valeur,
      ]),
    );
    return rows[0]!.r;
  },

  /** Une liste à importer, vérifiée ligne par ligne. Rien n'est créé. */
  async verifierDossiers(
    db: Requete,
    cabinetId: string,
    lignes: Array<{ matricule: string; raison_sociale: string; email: string }>,
  ): Promise<
    Array<{
      ligne: number;
      statut: "pret" | "existant" | "deja_client" | "a_corriger";
      motif: string | null;
      organisation: string | null;
      avertissement: string | null;
    }>
  > {
    const { rows } = await sousLePlafondDuJour(() =>
      db.query(
        `select ligne, statut, motif, organisation, avertissement
           from public.dossiers_verifier($1, $2::jsonb)`,
        [cabinetId, JSON.stringify(lignes)],
      ),
    );
    return rows as never;
  },

  /** Les vérifications qui restent aujourd'hui, à partir du reste annoncé ; `null` avant. */
  async verificationsRestantes(db: Requete, cabinetId: string): Promise<number | null> {
    const { rows } = await db.query<{ n: number | null }>(
      `select public.verifications_restantes($1) as n`,
      [cabinetId],
    );
    return rows[0]!.n;
  },

  /** L'état de chaque client : dirigeant, invitation, abonnement, licence et places. */
  async etatDesClients(db: Requete, cabinetId: string) {
    const { rows } = await db.query(
      `select tenant_id, adresse, dirigeant_present, invitation_email,
              invitation_envoyee::text, invitation_expiree, acces_id, acces_statut,
              acces_offre, descente_offre, licence_id, titulaire_nom, forfait_offre,
              organisations, organisations_incluses, sieges_occupes, sieges_inclus,
              places_en_attente, origine, frontiere::text, relai_offre, relai_le::text
         from public.clients_du_cabinet_etat($1)`,
      [cabinetId],
    );
    return rows.map((r) => ({
      tenantId: r["tenant_id"] as string,
      adresse: (r["adresse"] as string | null) ?? null,
      dirigeantPresent: Boolean(r["dirigeant_present"]),
      invitationEmail: (r["invitation_email"] as string | null) ?? null,
      invitationEnvoyee: (r["invitation_envoyee"] as string | null) ?? null,
      invitationExpiree: Boolean(r["invitation_expiree"]),
      accesId: (r["acces_id"] as string | null) ?? null,
      accesStatut: (r["acces_statut"] as string | null) ?? null,
      accesOffre: (r["acces_offre"] as string | null) ?? null,
      descenteOffre: (r["descente_offre"] as string | null) ?? null,
      licenceId: (r["licence_id"] as string | null) ?? null,
      titulaireNom: (r["titulaire_nom"] as string | null) ?? null,
      forfaitOffre: (r["forfait_offre"] as string | null) ?? null,
      organisations: (r["organisations"] as number | null) ?? null,
      organisationsIncluses: (r["organisations_incluses"] as number | null) ?? null,
      siegesOccupes: (r["sieges_occupes"] as number | null) ?? null,
      siegesInclus: (r["sieges_inclus"] as number | null) ?? null,
      placesEnAttente: (r["places_en_attente"] as number | null) ?? 0,
      origine: r["origine"] as OrigineDuClient,
      frontiere: (r["frontiere"] as string | null) ?? null,
      relaiOffre: (r["relai_offre"] as string | null) ?? null,
      relaiLe: (r["relai_le"] as string | null) ?? null,
    }));
  },

  /** Une place : donnée si la comptabilité paie, suggérée au propriétaire sinon. */
  async placePourLeClient(
    db: Requete,
    cabinetId: string,
    pmeId: string,
    email: string,
  ): Promise<PlacePourLeClient> {
    const { rows } = await db.query<{
      r: { mode: "suggeree" } | ({ mode: "donnee" } & InvitationDEquipeEmise);
    }>(`select public.cabinet_place_pour_le_client($1, $2, $3) as r`, [cabinetId, pmeId, email]);
    const r = rows[0]!.r;
    if (r.mode === "suggeree") return { mode: r.mode };
    const { mode, ...emise } = r;
    return { mode, ...(await envoyerAUnMembre(db, emise)) };
  },

  /**
   * Établir une fiche : clôturer celle qui court, en ouvrir une neuve, dans la même transaction.
   *
   * Seuls les champs donnés partent : la base garde la valeur de ceux qui manquent, et vide ceux
   * que l'appel donne à `null`. Sans `validFrom`, l'effet est le jour du dossier.
   */
  async etablirFiche(db: Requete, input: NouvelleFiche): Promise<{ id: string }> {
    const champs = Object.fromEntries(
      Object.entries(COLONNES_DE_LA_FICHE).flatMap(([champ, colonne]) => {
        const valeur = input[champ as keyof typeof COLONNES_DE_LA_FICHE];
        return valeur === undefined ? [] : [[colonne, valeur]];
      }),
    );
    const { rows } = await db.query<{ id: string }>(
      `select public.fiche_fiscale_etablir($1, $2::jsonb, $3, $4, $5::date) as id`,
      [
        input.tenantId,
        JSON.stringify(champs),
        input.source,
        input.pieceId ?? null,
        input.validFrom ?? null,
      ],
    );
    const id = rows[0]?.id;
    if (!id) throw new Error("fiche.creation_refusee");
    return { id };
  },

  async listMyOrganizations(db: Requete) {
    const { rows } = await db.query(
      // Une société archivée reste à ses membres, en lecture seule (F-02) ; un cabinet
      // ne s'archive pas par le produit (`pas_une_societe`), il ne se liste que vivant.
      // Les vivantes d'abord : la première est celle qui s'ouvre par défaut.
      `select o.id, o.kind, o.name, o.legal_id, o.jurisdiction, o.currency,
              o.validation_mode, o.adresse, o.telephone, o.telephone_pays, o.telephone_a_confirmer,
              m.role, o.archived_at
         from organizations_v o
         join mes_adhesions_v m on m.tenant_id = o.id
        where o.archived_at is null or o.kind = 'pme'
        order by o.archived_at is not null, o.name`,
    );
    return rows.map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: row["id"] as string,
        kind: row["kind"] as string,
        name: row["name"] as string,
        legalId: (row["legal_id"] as string | null) ?? null,
        jurisdiction: row["jurisdiction"] as string,
        currency: row["currency"] as string,
        validationMode: row["validation_mode"] as string,
        adresse: (row["adresse"] as string | null) ?? null,
        telephone: (row["telephone"] as string | null) ?? null,
        telephonePays: (row["telephone_pays"] as string | null) ?? null,
        telephoneAConfirmer: row["telephone_a_confirmer"] === true,
        role: (row["role"] as string) ?? "membre",
        archiveeLe: row["archived_at"]
          ? new Date(row["archived_at"] as string).toISOString()
          : null,
      };
    });
  },

  /** Change le téléphone de la société : la porte vérifie le rôle, la règle et journalise. */
  async poserTelephone(db: Requete, input: { tenantId: string; pays: string; saisie: string }) {
    const { rows } = await db.query<{
      r: { id: string; telephone: string; telephonePays: string };
    }>(`select public.organisation_telephone_poser($1, $2, $3) as r`, [
      input.tenantId,
      input.pays,
      input.saisie,
    ]);
    return rows[0]!.r;
  },

  async listEntities(db: Requete, tenantId: string) {
    const { rows } = await db.query(
      `select id, tenant_id, code, name, is_default
         from entities_v where tenant_id = $1 order by code`,
      [tenantId],
    );
    return rows.map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: row["id"] as string,
        tenantId: row["tenant_id"] as string,
        code: row["code"] as string,
        name: row["name"] as string,
        isDefault: Boolean(row["is_default"]),
      };
    });
  },

  /**
   * Un cabinet prend un dossier en charge.
   *
   * Le geste manquait : les mandats existaient en base, avec leurs politiques,
   * et aucun chemin applicatif ne permettait d'''en créer un. On mandatait donc à
   * la main, ce qu'''aucun cabinet ne fera.
   *
   * La politique décide qui a le droit : le dirigeant de la PME ou l'''expert du
   * cabinet. Ici on insère, la base tranche.
   */
  /**
   * Le cabinet qui mandate cette PME.
   *
   * Aucun filtre de sécurité ici : `engagements_sel` ne rend la ligne qu'aux
   * deux parties, et `organizations_sel` ne rend le cabinet qu'à qui lui est
   * lié. La RLS décide, comme partout.
   */
  async monCabinet(db: Requete, pmeTenantId: string) {
    const { rows } = await db.query(
      `select o.id, o.name, app.livres_tenus_par_le_cabinet($1) as livres
         from engagements_v e
         join organizations_v o on o.id = e.cabinet_org_id
        where e.pme_org_id = $1
          and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
        order by o.name
        limit 1`,
      [pmeTenantId],
    );
    const trouve = (rows as Record<string, unknown>[])[0];
    return trouve
      ? {
          id: trouve["id"] as string,
          name: trouve["name"] as string,
          tientLesLivres: Boolean(trouve["livres"]),
        }
      : null;
  },

  /** Les mandats qu'un cabinet propose à cette PME, et qui attendent sa réponse. */
  async mandatsProposes(db: Requete, pmeTenantId: string): Promise<MandatPropose[]> {
    const { rows } = await db.query<{ r: MandatPropose[] | null }>(
      `select public.mandats_proposes_lire($1) as r`,
      [pmeTenantId],
    );
    return rows[0]?.r ?? [];
  },

  /**
   * Les mandats proposés à toutes les sociétés d'une personne, en un appel : à
   * l'ouverture de l'accueil, 113 sociétés faisaient 113 requêtes (mesuré le
   * 8 novembre 2026). Chaque société passe par la même porte que `mandatsProposes`.
   */
  async mandatsProposesDesSocietes(
    db: Requete,
    pmeTenantIds: string[],
  ): Promise<Record<string, MandatPropose[]>> {
    const { rows } = await db.query<{ id: string; r: MandatPropose[] | null }>(
      `select id, public.mandats_proposes_lire(id) as r from unnest($1::uuid[]) as id`,
      [idsDeSocietes(pmeTenantIds)],
    );
    return Object.fromEntries(rows.map((l) => [l.id, l.r ?? []]));
  },

  /**
   * Le mandat en cours du dossier, lu depuis la PME : la comptabilité, le
   * statut, la date de départ, et si l'appelant peut le révoquer. `null` sans
   * mandat. Les deux boutons éteints des réglages attendaient cette lecture.
   */
  async monMandat(db: Requete, pmeTenantId: string): Promise<MonMandat | null> {
    const { rows } = await db.query<{ r: MonMandat | null }>(`select public.mon_mandat($1) as r`, [
      pmeTenantId,
    ]);
    return rows[0]?.r ?? null;
  },

  /**
   * Le dirigeant met fin au mandat, seul, avec un motif. La comptabilité le
   * lit dans son journal ; la licence n'est pas touchée (scénarios D).
   */
  async revoquerMandat(
    db: Requete,
    pmeTenantId: string,
    motif: string,
  ): Promise<{ id: string; statut: "termine"; le: string }> {
    const { rows } = await db.query<{ r: { id: string; statut: "termine"; le: string } }>(
      `select public.mandat_revoquer($1, $2) as r`,
      [pmeTenantId, motif],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("mandat.non_revoque");
    return r;
  },

  /**
   * Le modèle de lettre au confrère remplacé (7.3) : ses éléments, lus en
   * base pour l'expert de la comptabilité mandatée. `null` sans précédente.
   */
  async lettreAuConfrere(
    db: Requete,
    cabinetTenantId: string,
    clientTenantId: string,
  ): Promise<LettreAuConfrere | null> {
    const { rows } = await db.query<{ r: LettreAuConfrere | null }>(
      `select public.lettre_au_confrere_lire($1, $2) as r`,
      [cabinetTenantId, clientTenantId],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * La PME répond : oui rend le mandat actif à compter d'aujourd'hui, non le
   * termine. Oui, quand une autre comptabilité est mandatée, la quitte le même
   * jour, avec le motif qu'elle lira (3.2).
   */
  async repondreAuMandat(
    db: Requete,
    engagementId: string,
    accepte: boolean,
    motif: string | null = null,
  ): Promise<{ id: string; status: string }> {
    const { rows } = await db.query<{ r: { id: string; status: string } }>(
      `select public.mandat_repondre($1, $2, $3) as r`,
      [engagementId, accepte, motif],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("mandat.sans_reponse");
    return r;
  },

  async creerMandat(
    db: Requete,
    input: { pmeOrgId: string; cabinetOrgId: string; status?: string },
  ): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `select public.mandat_creer($1, $2, $3) as id`,
      [input.pmeOrgId, input.cabinetOrgId, input.status ?? "actif"],
    );
    return rows[0]!.id;
  },

  /**
   * Le cabinet ouvre le dossier d'une PME qui n'existe pas encore : la PME,
   * son établissement principal et un mandat actif, en un geste. Un matricule
   * qui a déjà un dossier est refusé — on lui propose un mandat.
   */
  async ouvrirDossier(
    db: Requete,
    input: { cabinetTenantId: string; name: string; legalId: string; adresse: string | null },
  ): Promise<{ id: string; name: string; legalId: string; adresse: string | null }> {
    const { rows } = await enComptantLeMatricule(
      db,
      { cabinet: input.cabinetTenantId },
      input.legalId,
      () =>
        db.query<{
          r: { id: string; name: string; legalId: string; adresse: string | null };
        }>(`select public.cabinet_ouvrir_dossier($1, $2, $3, $4) as r`, [
          input.cabinetTenantId,
          input.name,
          input.legalId,
          input.adresse,
        ]),
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("dossier.non_ouvert");
    return { ...r, adresse: r.adresse ?? null };
  },

  /**
   * Le cabinet invite le contact du dossier. Le jeton n'est rendu qu'ici, une
   * fois : la base n'en garde que l'empreinte.
   *
   * Si Brevo est configuré, le courriel part aussitôt ; sinon, ou s'il échoue,
   * l'invitation vaut quand même et le cabinet transmet le lien lui-même.
   * `courriel` dit lequel des trois s'est produit. Sans `langue`, un renvoi à
   * la même adresse reprend celle qui est enregistrée ; sinon, bilingue.
   */
  async inviterContact(
    db: Requete,
    pmeTenantId: string,
    email: string,
    langue: LangueDInvitation | null = null,
  ): Promise<{
    id: string;
    email: string;
    jeton: string;
    expiresAt: string;
    courriel: StatutCourriel;
    lien: string | null;
  }> {
    const { rows } = await db.query<{
      r: {
        id: string;
        email: string;
        jeton: string;
        expiresAt: string;
        langue: LangueDInvitation;
      };
    }>(`select public.dossier_inviter_contact($1, $2, $3) as r`, [pmeTenantId, email, langue]);
    const r = rows[0]?.r;
    if (!r) throw new Error("invitation.non_emise");

    return { ...r, ...(await envoyerLInvitation(db, r, "dirigeant")) };
  },

  /**
   * La société invite sa comptabilité externe (7.1). Le jeton n'est rendu
   * qu'ici, une fois : le lien se copie à l'émission, et « Relancer » en émet
   * un neuf (l'ancien est révoqué). Le courriel part si Brevo est configuré ;
   * sinon, ou s'il échoue, l'invitation vaut et le lien se transmet à la main.
   */
  async inviterMaComptabilite(
    db: Requete,
    pmeTenantId: string,
    email: string,
    langue: LangueDInvitation | null = null,
  ): Promise<{
    id: string;
    email: string;
    jeton: string;
    expiresAt: string;
    relance: boolean;
    courriel: StatutCourriel;
    lien: string | null;
  }> {
    const { rows } = await db.query<{
      r: {
        id: string;
        email: string;
        jeton: string;
        expiresAt: string;
        relance: boolean;
        langue: LangueDInvitation;
      };
    }>(`select public.comptabilite_inviter($1, $2, $3) as r`, [pmeTenantId, email, langue]);
    const r = rows[0]?.r;
    if (!r) throw new Error("invitation.non_emise");

    return {
      ...r,
      relance: Boolean(r.relance),
      ...(await envoyerLInvitation(db, r, "comptabilite")),
    };
  },

  /** La dernière invitation de la comptabilité, pour le propriétaire. Jamais le jeton. */
  async invitationDeMaComptabilite(
    db: Requete,
    pmeTenantId: string,
  ): Promise<{
    id: string;
    email: string;
    envoyeeLe: string;
    expiresAt: string;
    statut: "en_attente" | "acceptee" | "expiree" | "revoquee";
  } | null> {
    const { rows } = await db.query<{
      r: {
        id: string;
        email: string;
        envoyeeLe: string;
        expiresAt: string;
        statut: "en_attente" | "acceptee" | "expiree" | "revoquee";
      } | null;
    }>(`select public.comptabilite_invitation_lire($1) as r`, [pmeTenantId]);
    return rows[0]?.r ?? null;
  },

  /**
   * L'expert accepte l'invitation d'une société avec SA comptabilité : le
   * mandat devient actif. Par le lien (`jeton`) ou depuis ses invitations
   * (`invitationId`).
   */
  async accepterInvitationDeLaSociete(
    db: Requete,
    input: { jeton: string | null; invitationId: string | null; cabinetTenantId: string },
  ): Promise<{ engagementId: string; pmeTenantId: string; cabinetTenantId: string }> {
    const { rows } = await db.query<{
      r: { engagementId: string; pmeTenantId: string; cabinetTenantId: string };
    }>(`select public.comptabilite_invitation_accepter($1, $2, $3) as r`, [
      input.jeton,
      input.invitationId,
      input.cabinetTenantId,
    ]);
    const r = rows[0]?.r;
    if (!r) throw new Error("invitation.non_acceptee");
    return r;
  },

  /** Les invitations d'un dossier et leur état, pour le cabinet mandaté. Jamais le jeton. */
  async invitationsDuDossier(
    db: Requete,
    pmeTenantId: string,
  ): Promise<
    {
      id: string;
      email: string;
      statut: "en_attente" | "acceptee" | "expiree" | "revoquee";
      expiresAt: string;
      createdAt: string;
      acceptedAt: string | null;
      revokedAt: string | null;
    }[]
  > {
    const { rows } = await db.query<{ r: unknown }>(
      `select public.dossier_invitations_lire($1) as r`,
      [pmeTenantId],
    );
    return (rows[0]?.r ?? []) as Awaited<ReturnType<typeof identite.invitationsDuDossier>>;
  },

  /** Le cabinet révoque une invitation encore en attente. */
  async revoquerInvitation(
    db: Requete,
    invitationId: string,
  ): Promise<{ id: string; statut: "revoquee" }> {
    const { rows } = await db.query<{ r: { id: string; statut: "revoquee" } }>(
      `select public.dossier_revoquer_invitation($1) as r`,
      [invitationId],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("invitation.non_revoquee");
    return r;
  },

  /** Ce que le lien fait rejoindre ; null pour un jeton inconnu. */
  lireInvitationParLien(db: Requete, jeton: string): Promise<InvitationParLien | null> {
    return lireInvitationParLien(db, jeton);
  },

  /** Le contact rejoint le dossier ; son compte doit porter l'adresse invitée. */
  async accepterInvitationParLien(
    db: Requete,
    jeton: string,
  ): Promise<{ tenantId: string; role: string }> {
    const { rows } = await db.query<{ r: { tenantId: string; role: string } }>(
      `select public.invitation_par_lien_accepter($1) as r`,
      [jeton],
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("invitation.non_acceptee");
    return r;
  },

  /**
   * Proposer un mandat à une PME inscrite, par son identifiant fiscal.
   *
   * Le cabinet ne voit pas les PME qu'il ne mandate pas : la recherche passe
   * par une fonction sous définisseur, qui ne rend le nom que d'un client dont
   * le mandat est actif. Le mandat naît « proposé » ; la PME l'active.
   */
  async proposerMandat(db: Requete, cabinetTenantId: string, legalId: string) {
    const { rows } = await enComptantLeMatricule(db, { cabinet: cabinetTenantId }, legalId, () =>
      db.query<{
        r: {
          id: string;
          pmeTenantId: string;
          pmeName: string;
          status: string;
          deja: boolean;
        };
      }>(`select public.mandat_proposer($1, $2) as r`, [cabinetTenantId, legalId]),
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("mandat.non_propose");
    return { ...r, deja: Boolean(r.deja) };
  },

  /**
   * Le cabinet se décrit. La devise n'est pas passée : la base la lit dans le
   * pack de la juridiction, et refuse une juridiction sans pack (R4).
   */
  async poserAdresse(db: Requete, tenantId: string, adresse: string) {
    const { rows } = await db.query<{ r: { id: string; adresse: string | null } }>(
      `select public.organisation_adresse_poser($1, $2) as r`,
      [tenantId, adresse],
    );
    return rows[0]!.r;
  },

  async definirOrganisation(
    db: Requete,
    input: { tenantId: string; name: string; legalId: string | null; jurisdiction: string },
  ) {
    const { rows } = await enComptantLeMatricule(
      db,
      { societe: input.tenantId },
      input.legalId,
      () =>
        db.query<{
          r: {
            id: string;
            name: string;
            legalId: string | null;
            jurisdiction: string;
            currency: string;
          };
        }>(`select public.organisation_definir($1, $2, $3, $4) as r`, [
          input.tenantId,
          input.name,
          input.legalId,
          input.jurisdiction,
        ]),
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("organisation.non_definie");
    return { ...r, legalId: r.legalId ?? null };
  },

  /**
   * Corriger le matricule d'après la carte lue (`organisation_corriger_matricule`) : le
   * dirigeant tant qu'aucune pièce n'est reçue, l'expert mandaté par la règle du cabinet.
   * La porte vérifie le format, la lettre de contrôle et le doublon, et journalise la carte.
   */
  async corrigerMatricule(
    db: Requete,
    input: { tenantId: string; matricule: string; pieceId: string | null },
  ) {
    const { rows } = await enComptantLeMatricule(
      db,
      { societe: input.tenantId },
      input.matricule,
      () =>
        db.query<{
          r: {
            id: string;
            legalId: string;
            avant: string | null;
            change: boolean;
            avertissement: "lettre" | null;
          };
        }>(`select public.organisation_corriger_matricule($1, $2, $3) as r`, [
          input.tenantId,
          input.matricule,
          input.pieceId,
        ]),
    );
    const r = rows[0]?.r;
    if (!r) throw new Error("organisation.matricule_non_corrige");
    return { ...r, avant: r.avant ?? null, avertissement: r.avertissement ?? null };
  },

  async createOrganization(
    db: Requete,
    input: {
      kind: string;
      name: string;
      validationMode?: string;
      legalId?: string;
      jurisdiction: string;
      currency: string;
      defaultEntityName?: string;
      adresse?: string | null;
      supplementAccepte?: boolean;
      identifiantUnique?: string | null;
      telephone: { pays: string; saisie: string };
    },
  ): Promise<string> {
    const { rows } = await enComptantLeMatricule(
      db,
      { juridiction: input.jurisdiction },
      input.legalId,
      () =>
        db.query<{ id: string }>(
          `select public.create_organization($1, $2, $3::app.validation_mode_t, $4, $5, $6, $7) as id`,
          [
            input.kind,
            input.name,
            input.validationMode ?? "mandate",
            input.legalId ?? null,
            // Plus de repli : la juridiction vient de l'écran, la devise du pack.
            // Un `?? "TN"` ici décidait de la fiscalité d'un client par omission.
            input.jurisdiction,
            input.currency,
            // L'accord explicite au prix d'une société en plus ; sans lui, la porte refuse.
            input.supplementAccepte === true,
          ],
        ),
    );
    const orgId = rows[0]!.id;

    // Création et établissement principal dans la MÊME transaction : une
    // organisation sans établissement serait inutilisable, et l'adaptateur
    // d'origine pouvait la laisser dans cet état si le second appel échouait.
    // Une inscription renvoyée (réponse perdue, double envoi) reprend la sienne, qui l'a déjà.
    await db.query(
      `select public.etablissement_principal_ouvrir($1, $2)
        where not exists (select 1 from entities_v where tenant_id = $1 and is_default)`,
      [orgId, input.defaultEntityName?.trim() || input.name],
    );

    // L'adresse du siège, quand elle est donnée : sur l'organisation, pas
    // comme nom de l'établissement (recette du 11 novembre 2026, 4.2).
    if (input.adresse?.trim()) {
      await db.query(`select public.organisation_adresse_poser($1, $2)`, [orgId, input.adresse]);
    }

    // L'identifiant unique RNE, quand il est donné : la porte ne refuse jamais une saisie,
    // elle avertit (format, lettre) et l'inscription continue (décision du 12 décembre 2026).
    if (input.identifiantUnique?.trim()) {
      await db.query(`select public.organisation_identifiant_unique_poser($1, $2)`, [
        orgId,
        input.identifiantUnique,
      ]);
    }

    // Le téléphone de la société, exigé (décision du 21 décembre 2026) : la porte refuse une
    // saisie vide ou mal formée, et la création entière se défait avec elle.
    await db.query(`select public.organisation_telephone_poser($1, $2, $3)`, [
      orgId,
      input.telephone?.pays ?? null,
      input.telephone?.saisie ?? null,
    ]);

    return orgId;
  },

  /**
   * Le prénom et le nom de l'appelant. Le prénom salue, le nom complet
   * facture : la base compose `display_name` (« Prénom Nom ») dès que l'un
   * des deux est posé (`20261021090000`). `null` tant que rien n'est écrit.
   */
  async monProfil(db: Requete) {
    const { rows } = await db.query<{
      prenom: string | null;
      nom: string | null;
      display_name: string | null;
      cote_du_plus: "gauche" | "droite";
      arrivee_vue: boolean;
    }>(
      `select prenom, nom, display_name, cote_du_plus, arrivee_vue_le is not null as arrivee_vue
         from identity.profiles where user_id = auth.uid()`,
    );
    return rows[0] ?? null;
  },

  /**
   * Quelles personnes ont une photo, parmi celles-ci : leur identifiant et la
   * version de la photo (son empreinte). La RLS de `identity.profiles` décide
   * de qui je vois — une personne que la base ne me rend pas n'a pas de photo
   * pour moi. Les octets, eux, se lisent sur `/moi/photos/:id`.
   */
  async photosDesProfils(db: Requete, ids: readonly string[]) {
    if (ids.length === 0) return {};
    const { rows } = await db.query<{ user_id: string; photo_version: string }>(
      `select user_id, photo_version from identity.profiles
        where user_id = any($1::uuid[]) and photo_version is not null`,
      [ids],
    );
    return Object.fromEntries(rows.map((r) => [r.user_id, r.photo_version]));
  },

  /** Écrire son prénom et son nom. Un champ vide s'efface. */
  /** L'empreinte du logo, sous la RLS des organisations : `null` sans logo ou hors d'elle. */
  async logoDeLOrganisation(db: Requete, tenantId: string): Promise<string | null> {
    const { rows } = await db.query<{ logo_version: string | null }>(
      `select logo_version from identity.organizations where id = $1`,
      [tenantId],
    );
    return rows[0]?.logo_version ?? null;
  },

  /** Ses alertes : la ligne est posée à ses défauts livrés si elle manque, puis lue. */
  async mesAlertes(db: Requete): Promise<MesAlertes> {
    await db.query(`select public.mes_preferences_ouvrir()`);
    const { rows } = await db.query<MesAlertes>(
      `select cadence, push_actif as push, email_actif as email,
              to_char(silence_de, 'HH24:MI') as "silenceDe",
              to_char(silence_a, 'HH24:MI') as "silenceA", fuseau
         from notif.preferences where user_id = auth.uid()`,
    );
    return rows[0]!;
  },

  /** Elle règle ses alertes (`mes_alertes_regler`) ; la porte rend ce qu'elle a écrit. */
  async reglerMesAlertes(db: Requete, a: MesAlertes): Promise<MesAlertes> {
    const { rows } = await db.query<{ r: MesAlertes }>(
      `select public.mes_alertes_regler($1, $2, $3, $4::time, $5::time, $6) as r`,
      [a.cadence, a.push, a.email, a.silenceDe, a.silenceA, a.fuseau],
    );
    return rows[0]!.r;
  },

  /** Ce téléphone reçoit les avis tant que dure la session de ce jeton long. */
  async inscrireMonAppareil(db: Requete, adresse: string, jetonLong: string): Promise<void> {
    await db.query(`select public.mon_appareil_inscrire($1, $2)`, [
      adresse,
      // Le jeton long ne descend jamais en base : son empreinte seule.
      empreinteDe(jetonLong),
    ]);
  },

  /** Ce téléphone se tait. */
  async retirerMonAppareil(db: Requete, adresse: string): Promise<void> {
    await db.query(`select public.mon_appareil_retirer($1)`, [adresse]);
  },

  async ecrireMonProfil(db: Requete, prenom: string | null, nom: string | null) {
    const { rows } = await db.query<{
      r: {
        prenom: string | null;
        nom: string | null;
        display_name: string | null;
        cote_du_plus: "gauche" | "droite";
        arrivee_vue: boolean;
      };
    }>(`select public.mon_profil_ecrire($1, $2) as r`, [prenom, nom]);
    return rows[0]?.r ?? null;
  },

  /**
   * Le côté du bouton « + » (planche 5) : à droite par défaut, à gauche pour
   * qui tient son téléphone de la main gauche. Il suit le compte.
   */
  async ecrireCoteDuPlus(db: Requete, cote: string) {
    if (cote !== "gauche" && cote !== "droite") throw new Error("profil.cote_invalide");
    const { rows } = await db.query<{ r: "gauche" | "droite" }>(
      `select public.mon_cote_du_plus_ecrire($1) as r`,
      [cote],
    );
    return rows[0]?.r ?? cote;
  },

  /**
   * L'écran d'arrivée a été vu : le fait suit le compte, sur tous les
   * appareils. Idempotent — la date du premier passage est gardée.
   */
  async marquerMonArriveeVue(db: Requete) {
    const { rows } = await db.query<{ r: boolean }>(`select public.mon_arrivee_marquer_vue() as r`);
    return rows[0]?.r ?? true;
  },
};
