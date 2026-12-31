/**
 * La supervision — cabinets, clients mandatés, file de travail, revue.
 *
 * Le mur de visibilité (R6) reste tenu par la RLS : le cabinet ne reçoit
 * jamais une ligne de l'espace personnel d'une PME, même sans filtre ici.
 *
 * L'adaptateur d'origine enchaînait jusqu'à quatre requêtes puis recollait les
 * morceaux en JavaScript, faute de pouvoir joindre côté client. On joint en
 * base : moins d'allers-retours, et un résultat cohérent parce qu'il vient
 * d'une seule transaction.
 */

import type { Requete } from "../db.ts";
import type {
  GesteDeRetour,
  SortieDeBibliotheque,
  UsageDuMotif,
} from "@malica/socle/ports/repositories";
import { alerteDeLecture } from "@malica/socle/alerte-de-lecture";
import { etatDeLaRevue } from "@malica/socle/etat-de-la-revue";
import { CLE_CONFIANCE_GLOBALE } from "@malica/socle/contracts/extract.v1";
import { A_TRAITER, type StatutCabinet } from "@malica/socle/statut-d-envoi";
import {
  documents,
  documentsLies,
  controlesPiece,
  moisDuDossier,
  tiersDeLaPiece,
} from "../bibliotheque.ts";

import { lignesDejaAuCompte, lignesDesReleves, relevesDesPieces } from "./banque.ts";
import { ventesANatureInconnue } from "../scan/nature-de-vente.ts";
import { achatsANatureInconnue } from "../scan/proposition.ts";
import { dec } from "./decimal.ts";
import { etatDeLaGrille, versEtatDeLaGrille } from "./etat-de-la-grille.ts";
import { retenirPourLaFile } from "./fenetre-de-la-file.ts";
import { refusMetier } from "./refus-metier.ts";
import {
  COLONNES_DU_SUIVI,
  EST_ACCOMPAGNANTE,
  EST_JOINTE,
  statutAuCabinet,
  versSuivi,
} from "./suivi.ts";
import { tiersRetenu, totalRetenu, valeursRetenuesDesPieces } from "./valeurs-retenues.ts";

/** Chaque statut compte, même à zéro : un client sans pièce doit s'afficher. */
const COMPTES_VIDES = {
  capturee: 0,
  lue: 0,
  proposee: 0,
  comptabilisee: 0,
  supervisee: 0,
  retournee: 0,
} as const;

/** Chaque statut du cabinet compte, même à zéro. */
const STATUTS_VIDES: Readonly<Record<StatutCabinet, number>> = {
  recue: 0,
  vue: 0,
  corrigee: 0,
  retournee: 0,
  validee: 0,
  forcee: 0,
  classee: 0,
};

/** Les fenêtres des indicateurs : une semaine, un mois, un an (par mois). */
const FENETRES_DES_INDICATEURS = [7, 30, 365] as const;
type FenetreDesIndicateurs = (typeof FENETRES_DES_INDICATEURS)[number];

/**
 * Les pièces que le cabinet supervise : celles de ses mandats visibles (tous
 * pour l'expert, les siens pour le collaborateur). La file et les compteurs
 * partent de ce MÊME ensemble — sinon un compteur dit « 3 à traiter » quand la
 * file en montre deux.
 */
const PIECES_DU_CABINET = `pieces_v p
         join app.mandats_du_cabinet($1) g on g.pme_org_id = p.tenant_id
          -- En vigueur : l'archive d'un mandat terminé se lit (1.6), elle
          -- n'est pas du travail en cours.
          and g.status = 'actif'
          -- « = any(array(…)) » : lu une fois, jamais une fois par pièce.
          and p.tenant_id = any(array(select app.mandats_visibles($1)))
          -- Un retour fait par la comptabilité d'avant attend la réponse du
          -- CLIENT : il n'est pas à la file de celle-ci (13 novembre 2026, A5).
          and (p.status <> 'retournee' or app.retour_du_cabinet(p.id, g.cabinet_org_id))`;

/**
 * Ce qui a été TRANSMIS au cabinet : une pièce « chez vous » n'y paraît pas,
 * même pour un compte membre des deux côtés ; un reçu ou un justificatif
 * voyage avec sa pièce (« Documents liés ») ; un document joint NON LU aussi —
 * un bon de livraison n'est pas une pièce à lire (recette du 11 novembre
 * 2026), alors qu'un avoir lu, même joint, attend son écriture ; la photo qui en remplace une autre a pris sa place ; une pièce que
 * le client a retirée n'attend plus rien.
 */
const TRANSMISE = `p.vis = 'partage'
          and not ${EST_ACCOMPAGNANTE}
          and not (p.status = 'capturee' and ${EST_JOINTE})
          and p.remplacee_par is null and p.archivee_le is null`;

/**
 * Les pièces que la file et les compteurs lisent, avec leur suivi : un seul ensemble, une seule
 * lecture du droit et des faits, quel que soit le nombre de pièces (`app.suivis_des_pieces`).
 * Appelé pièce par pièce, le suivi rejugeait le droit de lire à chacune : 6 s pour 3 000.
 * `$1` est la comptabilité, `$2` un seul de ses dossiers, ou nul pour tous.
 */
const PIECES_SUIVIES = `transmises as materialized (
         select p.id, p.tenant_id, p.status, coalesce(p.transmise_le, p.created_at) as envoyee_le
           from ${PIECES_DU_CABINET}
          where ${TRANSMISE}
            and ($2::uuid is null or p.tenant_id = $2)),
       suivis as materialized (
         select * from app.suivis_des_pieces(array(select t.id from transmises t)))`;

/**
 * La demande qui attend la réponse du cabinet, pièce par pièce, s'il y en a une.
 *
 * Le 11 octobre, le commanditaire a posé que le rappel d'une pièce transmise doit être APPROUVÉ
 * par le cabinet. La demande paraît donc dans la file, et non dans un écran séparé : une demande
 * qu'il faut aller chercher est une demande qui dort.
 *
 * Le DERNIER fait décide : une demande accordée hier n'est plus en attente aujourd'hui. D'où le
 * test sur le dernier fait plutôt qu'un filtre sur « demandee », qui ressortirait une vieille
 * demande déjà tranchée. L'état se lit par étape (revue Codex de #146) : seule la demande faite AU
 * CABINET l'attend ; celle d'un siège à son propriétaire n'est pas la sienne.
 */
const DEMANDES_EN_ATTENTE = `demandes as materialized (
         select distinct on (e.piece_id) e.piece_id, e.objet, e.note
           from app.etats_des_demandes_lisibles(array(select t.id from transmises t)) e
          where e.etape = 'cabinet' and e.fait = 'demandee'
          order by e.piece_id, e.objet)`;

/**
 * L'ordre de la file : ce qui attend le cabinet d'abord — la pièce corrigée
 * par le client, la reçue, la vue —, puis ce qui est chez le client, puis ce
 * qui est pris en charge.
 */
const PRIORITE: Readonly<Record<StatutCabinet, number>> = {
  corrigee: 0,
  recue: 1,
  vue: 2,
  retournee: 3,
  validee: 4,
  forcee: 4,
  classee: 4,
};

export const supervision = {
  documents,
  moisDuDossier,
  documentsLies,
  controlesPiece,

  async inscrireTelechargement(
    db: Requete,
    cabinetId: string,
    pieces: string[],
    octets: number,
  ): Promise<{ reference: string }> {
    const { rows } = await db.query<{ s: { reference: string } }>(
      `select public.sortie_inscrire($1, 'telechargement', $2::uuid[], null, $3) as s`,
      [cabinetId, pieces, octets],
    );
    return { reference: rows[0]!.s.reference };
  },

  async sorties(
    db: Requete,
    cabinetId: string,
    clientId: string,
    limite = 50,
  ): Promise<SortieDeBibliotheque[]> {
    const { rows } = await db.query<Omit<SortieDeBibliotheque, "le"> & { le: Date }>(
      `select id, reference, nature, cardinality(pieces) as pieces,
              cardinality(duplicatas) as duplicatas, pages, octets::float8 as octets,
              par_nom as "parNom", le
         from sorties_v
        where tenant_id = $1 and societes @> array[$2::uuid]
        order by numero desc
        limit $3`,
      [cabinetId, clientId, limite],
    );
    return rows.map((r) => ({ ...r, le: new Date(r.le).toISOString() }));
  },

  async listMyCabinets(db: Requete) {
    // `auth.uid()` est déjà posé : l'appartenance se joint en base, là où
    // l'adaptateur faisait deux requêtes et croisait les identifiants.
    // Et la société que la personne tient en interne : son espace est celui-ci.
    const { rows } = await db.query(
      `select o.id, o.kind, o.name, o.legal_id, o.jurisdiction, o.currency, o.validation_mode,
              o.adresse, o.telephone, o.telephone_pays, o.telephone_a_confirmer
         from organizations_v o
         join mes_adhesions_v m on m.tenant_id = o.id
        where o.kind = 'cabinet' and o.archived_at is null
       union
       select o.id, o.kind, o.name, o.legal_id, o.jurisdiction, o.currency, o.validation_mode,
              o.adresse, o.telephone, o.telephone_pays, o.telephone_a_confirmer
         from organizations_v o
        where o.id in (select app.dossiers_du_comptable_interne())
        order by name`,
    );
    return (rows as Record<string, unknown>[]).map((o) => ({
      id: o["id"] as string,
      kind: o["kind"] as string,
      name: o["name"] as string,
      legalId: (o["legal_id"] as string | null) ?? null,
      jurisdiction: o["jurisdiction"] as string,
      currency: o["currency"] as string,
      validationMode: o["validation_mode"] as string,
      adresse: (o["adresse"] as string | null) ?? null,
      telephone: (o["telephone"] as string | null) ?? null,
      telephonePays: (o["telephone_pays"] as string | null) ?? null,
      telephoneAConfirmer: o["telephone_a_confirmer"] === true,
    }));
  },

  async listClients(db: Requete, cabinetTenantId: string) {
    const [mandats, pieces] = await Promise.all([
      db.query(
        `select e.pme_org_id, e.status, e.starts_on, e.ends_on,
                -- Un mandat terminé garde le nom du client (ANO-013).
                coalesce(o.name, app.nom_d_un_client_du_cabinet(e.pme_org_id)) as name,
                o.legal_id, o.jurisdiction, o.currency, o.validation_mode,
                -- Aucun mandat en vigueur, et du travail fait : l'archive reste, en
                -- lecture seule (1.6). Elle vient des mandats clos
                -- (app.mes_archives), jamais du statut de l'engagement, que
                -- mandat_proposer repasse à « proposé » (revue de #362).
                not app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
                  and e.pme_org_id in (select a.pme from app.mes_archives() a
                                        where a.cabinet = e.cabinet_org_id) as archive
           from app.mandats_du_cabinet($1) e
           left join organizations_v o on o.id = e.pme_org_id
          where e.cabinet_org_id = $1
            -- Chacun voit ses mandats : tous pour l'expert, les siens pour le collaborateur.
            and e.pme_org_id in (select app.mandats_visibles($1))`,
        [cabinetTenantId],
      ),
      // Les pièces de la file, avec leurs faits : les compteurs se classent
      // comme la file, par `statutAuCabinet`.
      db.query(
        `with ${PIECES_SUIVIES}
         select t.tenant_id, t.status, ${COLONNES_DU_SUIVI}
           from transmises t left join suivis s on s.piece_id = t.id`,
        [cabinetTenantId, null],
      ),
    ]);

    const parClient = new Map<
      string,
      { comptes: Record<string, number>; parStatut: Record<StatutCabinet, number> }
    >();
    for (const r of pieces.rows as Record<string, unknown>[]) {
      const tenant = r["tenant_id"] as string;
      let c = parClient.get(tenant);
      if (!c) {
        c = { comptes: { ...COMPTES_VIDES }, parStatut: { ...STATUTS_VIDES } };
        parClient.set(tenant, c);
      }
      const brut = r["status"] as string;
      c.comptes[brut] = (c.comptes[brut] ?? 0) + 1;
      c.parStatut[statutAuCabinet(brut, r)] += 1;
    }

    return (
      (mandats.rows as Record<string, unknown>[])
        // Un mandat terminé qui n'a laissé aucune archive — la société l'a refusé,
        // ou la comptabilité n'a rien pris en charge — n'ouvre plus aucun dossier :
        // un refus n'est pas une archive (13 novembre 2026, A6).
        .filter((r) => r["status"] !== "termine" || r["archive"] === true)
        .map((r) => {
          const tenant = r["pme_org_id"] as string;
          const c = parClient.get(tenant);
          const parStatut = c?.parStatut ?? { ...STATUTS_VIDES };
          return {
            tenantId: tenant,
            name: (r["name"] as string) ?? "—",
            legalId: (r["legal_id"] as string | null) ?? null,
            // Les deux colonnes sont NOT NULL en base, et la jointure part du
            // mandat : le repli ne pouvait rien sauver, seulement afficher
            // « Tunisie, dinar » sur un dossier qui dirait autre chose.
            jurisdiction: r["jurisdiction"] as string,
            currency: r["currency"] as string,
            validationMode: (r["validation_mode"] as string) ?? "mandate",
            engagementStatus: r["status"] as string,
            archive: r["archive"] === true,
            mandatDepuis: (r["starts_on"] as string | null) ?? null,
            mandatJusquau: (r["ends_on"] as string | null) ?? null,
            counts: c?.comptes ?? { ...COMPTES_VIDES },
            parStatut,
            // La même règle que la file : `A_TRAITER` du Socle.
            aTraiter: (Object.keys(parStatut) as StatutCabinet[])
              .filter((st) => A_TRAITER.has(st))
              .reduce((n, st) => n + parStatut[st], 0),
          };
        })
        .sort((a, b) => b.aTraiter - a.aTraiter)
    );
  },

  async queue(db: Requete, cabinetTenantId: string, tenantId?: string) {
    /*
     * D'abord CE QUE la file retient, ensuite le détail de ces pièces seules.
     *
     * La file était coupée aux 200 plus récentes, tous statuts confondus : une
     * pièce jamais traitée en sortait derrière 200 pièces prises en charge, et
     * une demande en attente sur une pièce ancienne aussi, l'inscription
     * restant bloquée sans écran pour la lever (audit du 10 novembre 2026).
     * Ce qui attend le cabinet n'est plus jamais coupé (`retenirPourLaFile`).
     *
     * La lecture est celle des compteurs (`listClients`) — le même ensemble, le
     * même statut par `statutAuCabinet` — plus la demande en attente : le
     * compteur et la file ne peuvent plus dire deux nombres.
     */
    const { rows: transmises } = await db.query(
      `with ${PIECES_SUIVIES},
       ${DEMANDES_EN_ATTENTE}
       select t.id as piece_id, t.status, dem.objet as demande_objet,
              -- Le motif que le client a donné à sa demande (LEC-15) : le fait « demandee » le porte.
              dem.note as demande_motif, ${COLONNES_DU_SUIVI}
         from transmises t
         left join suivis s on s.piece_id = t.id
         left join demandes dem on dem.piece_id = t.id
        order by t.envoyee_le desc, t.id`,
      [cabinetTenantId, tenantId ?? null],
    );
    const retenues = retenirPourLaFile(
      (transmises as Record<string, unknown>[]).map((p) => ({
        id: p["piece_id"] as string,
        statut: statutAuCabinet(p["status"] as string, p),
        demandeEnAttente: p["demande_objet"] != null,
      })),
    );
    if (retenues.length === 0) return [];

    const { rows: deReleve } = await db.query<{ code: string }>(
      `select distinct g.document_type as code
         from ref.grilles g join ref.grille_preuves q on q.grille_id = g.id
        where g.document_type is not null and q.expression ->> 'op' = 'releve'`,
    );
    const { rows: details } = await db.query(
      `select p.id as piece_id, p.tenant_id, p.status, p.source, p.created_at,
              -- La date d'envoi : une photo reprise hérite de celle de l'ancienne
              -- (piece_remplacer), et garde ainsi sa place dans la file.
              coalesce(p.transmise_le, p.created_at) as envoyee_le,
              o.name as client, e.id as ecriture_id, e.libelle, e.date_ecriture,
              m.montant, lu.montant_lu, c.email as collaborateur, cf.confiance,
              (select an2.verdict from capture.analyses an2 where an2.piece_id = p.id
                order by an2.created_at desc limit 1) as verdict,
              ((p.document_kind_statut = 'confirme' and p.document_kind is not null)
                or exists (select 1 from ref.document_types dt
                            where dt.code = cf.payload->>'document_kind' and dt.porte_ecriture)
              ) as sens_etabli,
              ty.issue, ty.dossier_si_vente is not null as suit_un_sens,
              -- Un relevé : son type a une grille dont une preuve ferme les soldes.
              coalesce(ty.code = any($4::text[]), false) as est_un_releve,
              -- Le sens que la proposition retiendra : dit par une personne, sinon lu.
              coalesce(case when p.document_kind_statut = 'confirme' then p.document_kind end,
                       cf.payload->>'document_kind') as sens,
              -- Ce que le DERNIER jugement de la dernière lecture a établi, pour l'alerte de
              -- lecture : l'état des montants, et la nature (un avoir se dit). La file ne
              -- range plus « prête » une pièce dont le jugement n'a rien pu prouver.
              jg.etat as jugement_etat, coalesce(jg.avoir, false) as jugement_avoir,
              coalesce(jg.devise_a_confirmer, false) as devise_a_confirmer,
              cf.payload ->> 'document_date' as date_lue, cf.payload -> 'totals' ->> 'ttc' as ttc_lu,
              p.document_kind,
              ${etatDeLaGrille("p.id")} as etat_de_la_grille,
              p.id in (select app.pieces_non_controlees(array(
                         select g.pme_org_id from app.mandats_du_cabinet($1) g))) as non_controlee,
              ${tiersDeLaPiece("p", "cf.payload")} as tiers
         from pieces_v p
         left join organizations_v o on o.id = p.tenant_id
         left join ref.document_types ty on ty.code = p.document_kind
         -- L'écriture VIVANTE de la pièce — celle de la facture d'abord, sinon
         -- un règlement —, sur toutes ses versions : un règlement saisi sur une
         -- photo reprise a son écriture sur l'ancienne.
         left join lateral (
           select x.id, x.libelle, x.date_ecriture
             from ecritures_v x
            -- « = any(array(…)) » et non « in (select …) » : l'index de piece_id
            -- sert, au lieu d'un parcours de toutes les écritures par pièce
            -- (12 fois plus lent, mesuré le 5 novembre 2026).
            where x.piece_id = any(array(select app.versions_de_la_piece(p.id)))
              and app.ecriture_vivante(x.id)
            order by (x.nature = 'piece') desc, x.created_at desc
            limit 1
         ) e on true
         -- Le montant de l'écriture : la somme de ses débits, telle que le
         -- Socle l'a posée. L'écran ne l'additionne pas.
         left join lateral (
           select sum(l.debit)::text as montant
             from ecriture_lignes_v l where l.ecriture_id = e.id
         ) m on true
         -- La confiance de la dernière lecture, telle que le désignateur l'a
         -- rendue. Absente pour une pièce lue avant qu'on la persiste. La même
         -- lecture porte l'émetteur lu, repli du tiers quand personne ne l'a dit.
         left join lateral (
           -- La clé vient du contrat, en paramètre : la relire ici en littéral
           -- était la huitième occurrence du même défaut muet. Un renommage
           -- faisait passer cette colonne a NULL sans erreur ni drapeau.
           select (x2.payload -> 'field_confidence' ->> $2)::numeric as confiance, x2.payload,
                  x2.id as extraction_id
             from extractions_v x2 where x2.piece_id = p.id
            order by x2.created_at desc limit 1
         ) cf on true
         -- Le TTC LU, tant qu'aucune écriture ne porte de montant.
         --
         -- Recette du 7 novembre 2026 : une facture lue à 750,700 arrivait dans
         -- la file avec « — » en colonne Montant, parce que la colonne ne lisait
         -- que l'écriture comptabilisée. Le chiffre vient du jugement de la
         -- DERNIÈRE lecture, en unités mineures, à l'exposant de sa devise —
         -- la même règle que la bibliothèque (bibliotheque.ts). Jamais additionné ici.
         left join lateral (
           select round(an.ttc_mineur::numeric / power(10, dv.exposant)::numeric, dv.exposant)::text
                    as montant_lu
             -- Le DERNIER jugement d'abord, son état ensuite (revue Codex de
             -- #266) : un rejugement qui défait un total ne doit pas laisser
             -- reparaître le total d'un jugement plus ancien.
             from (select a.normalisation ->> 'etat' as etat,
                          a.normalisation -> 'montants' ->> 'ttc' as ttc_mineur,
                          coalesce(a.normalisation ->> 'devise', o.currency) as devise
                     from capture.analyses a
                    where a.piece_id = p.id and a.extraction_id = cf.extraction_id
                    order by a.created_at desc, a.id desc limit 1) an
             join ref.devises dv on dv.code = an.devise
            where an.etat in ('tranche', 'non_verifie')
              and an.ttc_mineur ~ '^-?[0-9]+$'
         ) lu on true
         left join lateral (
           select a.normalisation ->> 'etat' as etat,
                  a.normalisation -> 'origineDeLaDevise' ->> 'aConfirmer' = 'true'
                    as devise_a_confirmer,
                  exists (select 1 from jsonb_array_elements(a.controles) c
                           where c ->> 'code' = 'nature_piece'
                             and (c -> 'preuves' ->> 'avoir' = 'true'
                                  or c -> 'preuves' ->> 'avoirHorsDuTitre' = 'true')) as avoir
             from capture.analyses a
            where a.piece_id = p.id and a.extraction_id = cf.extraction_id
            order by a.created_at desc, a.id desc limit 1
         ) jg on true
         -- Le collaborateur : l'affectation active du client dans ce cabinet.
         left join lateral (
           select mb.email
             from collab_assignments_v a
             join cabinet_members_v mb on mb.user_id = a.collaborator_id and mb.tenant_id = $1
            where a.cabinet_tenant_id = $1 and a.client_tenant_id = p.tenant_id and a.active
            order by a.created_at desc limit 1
         ) c on true
        where p.id = any($3::uuid[])`,
      [cabinetTenantId, CLE_CONFIANCE_GLOBALE, retenues, deReleve.map((d) => d.code)],
    );
    // Le statut, le suivi et la demande sont ceux qui ont retenu la pièce, lus une seule fois.
    const faits = new Map(
      (transmises as Record<string, unknown>[]).map((p) => [p["piece_id"] as string, p]),
    );
    const rows = (details as Record<string, unknown>[]).map((p) => ({
      ...p,
      ...faits.get(p["piece_id"] as string),
    })) as Record<string, unknown>[];

    // Les relevés de la file : leurs lignes à la banque, et, pour les autres, s'ils se ferment.
    const releves = rows.filter((p) => p["est_un_releve"] === true);
    const aLaBanque = await lignesDesReleves(
      db,
      releves.map((p) => p["piece_id"] as string),
    );
    const restants = releves
      .map((p) => ({ id: p["piece_id"] as string, tenantId: p["tenant_id"] as string }))
      .filter((p) => !aLaBanque.has(p.id));
    const lus = await relevesDesPieces(db, restants);
    for (const [id, lignes] of await lignesDejaAuCompte(db, restants, lus))
      aLaBanque.set(id, lignes);

    /*
     * « Doublon probable » (staging, 30 octobre 2026) : deux pièces du même
     * émetteur et du même numéro passaient toutes deux dans la file, sans un
     * mot. Jugé au moment où la file est lue, sur les derniers jugements des
     * deux pièces : une première pièce lue après la seconde la fait signaler,
     * une pièce retirée cesse de compter. Rien n'est supprimé.
     *
     * Toutes les pièces de la file en UNE instruction (`app.doublons_probables`,
     * 20261130200000) : appelé ligne à ligne, chaque jugement réévaluait les
     * politiques d'accès — environ 25 ms par pièce, un tiers de la file.
     */
    const ids = rows.map((p) => p["piece_id"] as string);
    // Ce qu'une personne a dit, et l'en-tête d'une pièce typée : la règle de la liste de la société.
    const retenuesParPiece = await valeursRetenuesDesPieces(db, ids);
    const { rows: doublons } = ids.length
      ? await db.query<{ piece_id: string; doublon_de: string | null }>(
          `select piece_id, doublon_de from app.doublons_probables($1::uuid[])`,
          [ids],
        )
      : { rows: [] };
    const doublonDe = new Map(doublons.map((d) => [d.piece_id, d.doublon_de]));
    const faitsDuReleve = (id: string) => {
      const lignes = aLaBanque.get(id) ?? [];
      return {
        ferme: lus.get(id)?.importable ?? false,
        lignes: lignes.length,
        ouvertes: lignes.filter((l) => l.status === "ouverte").length,
      };
    };

    // Un achat ou une vente dont personne ne connaît la nature ne s'inscrit pas d'un geste : son
    // compte est à choisir. Lu d'un bloc, sur les seules pièces à traiter sans écriture.
    const aTraiter = (sens: string, { sansLesAvoirs = false } = {}) =>
      rows
        .filter(
          (p) =>
            p["sens"] === sens &&
            !(sansLesAvoirs && p["jugement_avoir"] === true) &&
            p["ecriture_id"] == null &&
            A_TRAITER.has(statutAuCabinet(p["status"] as string, p)),
        )
        .map((p) => p["piece_id"] as string);
    const natureInconnue = new Set([
      ...(await achatsANatureInconnue(db, aTraiter("facture_achat"))),
      // Un avoir reprend les comptes de sa facture : il n'attend pas de nature.
      ...(await ventesANatureInconnue(db, aTraiter("facture_vente", { sansLesAvoirs: true }))),
    ]);

    return rows
      .map((p) => {
        const suivi = versSuivi(p);
        const etatTypee = versEtatDeLaGrille(p["etat_de_la_grille"]);
        const dites = retenuesParPiece.get(p["piece_id"] as string);
        const { montant: montantLu } = totalRetenu(
          dites,
          (p["montant_lu"] as string | null) ?? null,
        );
        const tiers =
          dites && p["document_kind"] !== "facture_vente"
            ? tiersRetenu(dites)
            : ((p["tiers"] as string | null) ?? null);
        return {
          pieceId: p["piece_id"] as string,
          tenantId: p["tenant_id"] as string,
          clientName: (p["client"] as string) ?? "—",
          status: p["status"] as string,
          statut: statutAuCabinet(p["status"] as string, p),
          suivi,
          source: p["source"] as string,
          createdAt: p["created_at"] as string,
          envoyeeLe: new Date(p["envoyee_le"] as string).toISOString(),
          ecritureId: (p["ecriture_id"] as string | null) ?? null,
          libelle: (p["libelle"] as string | null) ?? null,
          dateEcriture: (p["date_ecriture"] as string | null) ?? null,
          montant: (p["montant"] as string | null) ?? null,
          montantLu,
          collaborateur: (p["collaborateur"] as string | null) ?? null,
          confiance: p["confiance"] == null ? null : Number(p["confiance"]),
          verdict: (p["verdict"] as string | null) ?? null,
          // Une pièce encore à lire n'a rien à dire : seule une pièce LUE se juge (CAB-42).
          alerte:
            p["status"] === "capturee"
              ? null
              : alerteDeLecture({
                  // Le montant que la file montre ; à défaut, le TTC que la lecture a rendu.
                  total:
                    (p["montant"] as string | null) ??
                    montantLu ??
                    (dites ? dites.total : (p["ttc_lu"] as string | null)) ??
                    null,
                  emetteur: tiers,
                  dateDocument: dites ? dites.date : ((p["date_lue"] as string | null) ?? null),
                  totalDitParLaPersonne: dites?.totalDit === true,
                  priseEnCharge: suivi?.prise != null,
                  nonControlee: p["non_controlee"] === true,
                  // Un relevé, une carte, un procès-verbal : la file dit l'état que dit leur fiche.
                  ...(etatTypee ? { typeSansTotal: etatTypee.sansTotal, grille: etatTypee } : {}),
                  jugement:
                    p["jugement_etat"] == null
                      ? null
                      : { etat: p["jugement_etat"] as string, avoir: p["jugement_avoir"] === true },
                }),
          revue: etatDeLaRevue({
            issue: (p["issue"] as string | null) ?? null,
            suitUnSens: p["suit_un_sens"] === true,
            releve: p["est_un_releve"] === true ? faitsDuReleve(p["piece_id"] as string) : null,
          }),
          sensEtabli: p["sens_etabli"] === true,
          natureAChoisir: natureInconnue.has(p["piece_id"] as string),
          deviseAConfirmer: p["devise_a_confirmer"] === true,
          demandeEnAttente: (p["demande_objet"] as "rappel" | "suppression" | null) ?? null,
          demandeMotif: (p["demande_motif"] as string | null) ?? null,
          doublonDe: doublonDe.get(p["piece_id"] as string) ?? null,
          tiers,
        };
      })
      .sort((a, b) => {
        const d = PRIORITE[a.statut] - PRIORITE[b.statut];
        if (d !== 0) return d;
        // À la même seconde, l'identifiant tranche : la file garde le même ordre d'un appel à l'autre.
        return b.envoyeeLe.localeCompare(a.envoyeeLe) || (a.pieceId < b.pieceId ? -1 : 1);
      });
  },

  /**
   * Les statistiques du cabinet, sur ses mandats engagés. Tout est agrégé
   * ici, en SQL — l'écran de pilotage ne calcule rien.
   */
  async statistiques(db: Requete, cabinetTenantId: string, locale: string) {
    const [parMois, motifs, socle] = await Promise.all([
      db.query(
        // Les prises en charge du cabinet (valider, forcer — et les revues
        // `valide` d'avant, que le registre a reprises) : une pièce par mois et
        // par collaborateur, même forcée deux fois. L'équipe se lit une seule fois, jamais par pièce.
        `with equipe as materialized (
           select m.user_id, m.email from cabinet_members_v m where m.tenant_id = $1
         )
         select to_char(date_trunc('month', pc.prise_le), 'YYYY-MM') as mois,
                coalesce(m.email, '') as collaborateur,
                count(distinct e.piece_id)::int as supervisees
           from prises_en_charge_v pc
           join ecritures_v e on e.id = pc.ecriture_id and e.nature = 'piece'
           join app.mandats_du_cabinet($1) g on g.pme_org_id = pc.client_tenant_id
           left join equipe m on m.user_id = pc.par
          where pc.tenant_id = $1
            and pc.prise_le >= date_trunc('month', now()) - interval '11 months'
          group by 1, 2
          order by 1, 2`,
        [cabinetTenantId],
      ),
      db.query(
        `select coalesce(demandee.value, francais.value, mo.code) as label,
                count(*)::int as retours
           from ecritures_v e
           join app.mandats_du_cabinet($1) g on g.pme_org_id = e.tenant_id
           join ref_rejet_motifs_v mo on mo.id = e.review_motif_id
           left join ref_labels_v demandee
             on demandee.ns = 'rejet_motif' and demandee.key = mo.code and demandee.locale = $2
           left join ref_labels_v francais
             on francais.ns = 'rejet_motif' and francais.key = mo.code and francais.locale = 'fr'
          where e.review_outcome = 'retourne'
          group by 1
          order by 2 desc, 1
          limit 5`,
        [cabinetTenantId, locale],
      ),
      db.query(
        `with mandats as (
           select g.pme_org_id as tenant_id from app.mandats_du_cabinet($1) g
         ),
         lues as (
           select count(distinct x.piece_id)::int as n
             from extractions_v x join mandats t on t.tenant_id = x.tenant_id
            where x.created_at >= now() - interval '30 days'
         ),
         proposees as (
           select count(*)::int as n
             from ecritures_v e join mandats t on t.tenant_id = e.tenant_id
            where e.created_at >= now() - interval '30 days'
         ),
         comptabilisees as (
           select count(*)::int as n
             from ecritures_v e join mandats t on t.tenant_id = e.tenant_id
            where e.booked_at >= now() - interval '30 days'
         ),
         delai as (
           select percentile_cont(0.5) within group
                    (order by extract(epoch from (e.booked_at - x.created_at)) / 3600.0) as heures
             from ecritures_v e
             join mandats t on t.tenant_id = e.tenant_id
             join lateral (
               select created_at from extractions_v x
                where x.piece_id = e.piece_id order by created_at asc limit 1
             ) x on true
            where e.booked_at is not null
              and e.booked_at >= now() - interval '30 days'
         )
         select lues.n as lues, proposees.n as proposees, comptabilisees.n as comptabilisees,
                delai.heures as delai_median_heures
           from lues, proposees, comptabilisees, delai`,
        [cabinetTenantId],
      ),
    ]);
    const s = (socle.rows as Record<string, unknown>[])[0] ?? {};
    return {
      parMois: (parMois.rows as Record<string, unknown>[]).map((r) => ({
        mois: r["mois"] as string,
        collaborateur: (r["collaborateur"] as string) || null,
        supervisees: Number(r["supervisees"] ?? 0),
      })),
      motifsDeRetour: (motifs.rows as Record<string, unknown>[]).map((r) => ({
        label: r["label"] as string,
        retours: Number(r["retours"] ?? 0),
      })),
      socle: {
        lues: Number(s["lues"] ?? 0),
        proposees: Number(s["proposees"] ?? 0),
        comptabilisees: Number(s["comptabilisees"] ?? 0),
        delaiMedianHeures:
          s["delai_median_heures"] == null ? null : Number(s["delai_median_heures"]),
      },
    };
  },

  /**
   * Les indicateurs du cabinet sur une fenêtre (maquette « Indicateurs » du 13 décembre 2026) :
   * 7 jours, 30 jours ou 12 mois. Tout est agrégé ICI, sur les mandats en vigueur et sous
   * l'identité de qui lit : la série (par jour, par mois sur 12 mois) des pièces reçues, lues,
   * proposées et comptabilisées ; les mêmes totaux et le délai médian ; d'où viennent les
   * pièces (photo, fichier, dépôt de la comptabilité) ; la répartition des délais de
   * comptabilisation. Une fenêtre inconnue est refusée, jamais devinée.
   */
  async indicateurs(db: Requete, cabinetTenantId: string, fenetre: number) {
    if (!FENETRES_DES_INDICATEURS.includes(fenetre as FenetreDesIndicateurs)) {
      throw refusMetier("refus.saisie.mal_formee");
    }
    const pas = fenetre === 365 ? "month" : "day";
    const debut =
      fenetre === 365
        ? `date_trunc('month', now()) - interval '11 months'`
        : `date_trunc('day', now()) - interval '${fenetre - 1} days'`;
    const { rows } = await db.query(
      `with recues as (
         select p.id, p.source, coalesce(p.transmise_le, p.created_at) as le
           from ${PIECES_DU_CABINET}
          where ${TRANSMISE}
            and coalesce(p.transmise_le, p.created_at) >= ${debut}
       ),
       mandats as (
         -- Le même périmètre que la file : les mandats en vigueur que qui lit voit.
         select g.pme_org_id as tenant_id from app.mandats_du_cabinet($1) g
          where g.status = 'actif' and g.pme_org_id in (select app.mandats_visibles($1))
       ),
       lues as (
         select x.piece_id, min(x.created_at) as le
           from extractions_v x join mandats t on t.tenant_id = x.tenant_id
          group by x.piece_id
       ),
       proposees as (
         select e.created_at as le from ecritures_v e join mandats t on t.tenant_id = e.tenant_id
          where e.created_at >= ${debut}
       ),
       comptabilisees as (
         select e.booked_at as le, extract(epoch from (e.booked_at - l.le)) / 3600.0 as heures
           from ecritures_v e
           join mandats t on t.tenant_id = e.tenant_id
           left join lues l on l.piece_id = e.piece_id
          where e.booked_at is not null and e.booked_at >= ${debut}
       ),
       -- Le dernier jugement de chaque pièce reçue : « tranche » = montants établis par le moteur.
       jugees as (
         select distinct on (a.piece_id) a.piece_id, a.normalisation ->> 'etat' as etat
           from capture.analyses a join recues r on r.id = a.piece_id
          order by a.piece_id, a.created_at desc, a.id desc
       ),
       periodes as (
         select generate_series(${debut}, date_trunc('${pas}', now()), interval '1 ${pas}') as d
       )
       select json_build_object(
         'serie', (select coalesce(json_agg(json_build_object(
                    'periode', to_char(pe.d, case when '${pas}' = 'month' then 'YYYY-MM' else 'YYYY-MM-DD' end),
                    'recues', (select count(*) from recues r where date_trunc('${pas}', r.le) = pe.d),
                    'lues', (select count(*) from lues l where date_trunc('${pas}', l.le) = pe.d),
                    'proposees', (select count(*) from proposees x where date_trunc('${pas}', x.le) = pe.d),
                    'comptabilisees', (select count(*) from comptabilisees c where date_trunc('${pas}', c.le) = pe.d)
                  ) order by pe.d), '[]'::json) from periodes pe),
         'recues', (select count(*) from recues),
         'lues', (select count(*) from lues where le >= ${debut}),
         'proposees', (select count(*) from proposees),
         'comptabilisees', (select count(*) from comptabilisees),
         'delaiMedianHeures', (select percentile_cont(0.5) within group (order by heures)
                                 from comptabilisees where heures is not null),
         'jugees', (select count(*) from jugees),
         'prouvees', (select count(*) from jugees where etat = 'tranche'),
         'sources', json_build_object(
           'photo', (select count(*) from recues r where r.source = 'photo'
                      and not exists (select 1 from collab.documents_deposes d where d.piece_id = r.id)),
           'pdf', (select count(*) from recues r where r.source = 'pdf'
                    and not exists (select 1 from collab.documents_deposes d where d.piece_id = r.id)),
           'depot', (select count(*) from recues r
                      where exists (select 1 from collab.documents_deposes d where d.piece_id = r.id))
         ),
         'delais', json_build_object(
           'moinsDe4h', (select count(*) from comptabilisees where heures < 4),
           'de4a24h', (select count(*) from comptabilisees where heures >= 4 and heures < 24),
           'de1a3j', (select count(*) from comptabilisees where heures >= 24 and heures < 72),
           'plusDe3j', (select count(*) from comptabilisees where heures >= 72)
         )
       ) as indicateurs`,
      [cabinetTenantId],
    );
    const r = (rows[0] as { indicateurs: Record<string, unknown> }).indicateurs;
    const nombre = (v: unknown) => Number(v ?? 0);
    const sources = r["sources"] as Record<string, unknown>;
    const delais = r["delais"] as Record<string, unknown>;
    return {
      fenetre: fenetre as FenetreDesIndicateurs,
      pas: (pas === "month" ? "mois" : "jour") as "jour" | "mois",
      serie: (r["serie"] as Record<string, unknown>[]).map((x) => ({
        periode: x["periode"] as string,
        recues: nombre(x["recues"]),
        lues: nombre(x["lues"]),
        proposees: nombre(x["proposees"]),
        comptabilisees: nombre(x["comptabilisees"]),
      })),
      totaux: {
        recues: nombre(r["recues"]),
        lues: nombre(r["lues"]),
        proposees: nombre(r["proposees"]),
        comptabilisees: nombre(r["comptabilisees"]),
        delaiMedianHeures: r["delaiMedianHeures"] == null ? null : Number(r["delaiMedianHeures"]),
        jugees: nombre(r["jugees"]),
        prouvees: nombre(r["prouvees"]),
      },
      sources: {
        photo: nombre(sources["photo"]),
        pdf: nombre(sources["pdf"]),
        depot: nombre(sources["depot"]),
      },
      delais: {
        moinsDe4h: nombre(delais["moinsDe4h"]),
        de4a24h: nombre(delais["de4a24h"]),
        de1a3j: nombre(delais["de1a3j"]),
        plusDe3j: nombre(delais["plusDe3j"]),
      },
    };
  },

  /**
   * Les motifs d'un usage : rendre une pièce au client (`retour`, le défaut),
   * défaire un rapprochement bancaire (`delettrage`, 5 novembre 2026) ou ignorer
   * une ligne du relevé (`ligne_ignoree`).
   */
  async motifs(db: Requete, locale: string, usage: UsageDuMotif = "retour") {
    // Le libellé vient du référentiel, jamais du code (R4). Le repli sur le
    // français est explicite : un motif sans traduction s'affiche, il ne
    // disparaît pas.
    const { rows } = await db.query(
      `select m.id, m.code, m.severity, m.requires_note, m.geste,
              coalesce(demandee.value, francais.value, m.code) as label
         from ref_rejet_motifs_v m
         left join ref_labels_v demandee
           on demandee.ns = 'rejet_motif' and demandee.key = m.code and demandee.locale = $1
         left join ref_labels_v francais
           on francais.ns = 'rejet_motif' and francais.key = m.code and francais.locale = 'fr'
        where m.active is not false and m.usage = $2
        order by m.sort_order`,
      [locale, usage],
    );
    return (rows as Record<string, unknown>[]).map((m) => ({
      id: m["id"] as string,
      code: m["code"] as string,
      label: m["label"] as string,
      severity: m["severity"] as string,
      requiresNote: Boolean(m["requires_note"]),
      geste: m["geste"] as GesteDeRetour,
    }));
  },

  /**
   * Retourner au client, à toute étape, avec le motif gouverné et la note
   * (`piece_retourner`). Une pièce prise en charge l'est avec la
   * contre-passation de son écriture, au journal du jour (spec §4).
   */
  async retourner(
    db: Requete,
    input: { pieceId: string; motifId: string; note?: string | null },
  ): Promise<void> {
    await db.query(`select public.piece_retourner($1, $2, $3)`, [
      input.pieceId,
      input.motifId,
      input.note ?? null,
    ]);
  },

  /** « Pas d'écriture » : la base vérifie le dossier, le type et l'absence d'écriture. */
  async classerSansEcriture(db: Requete, pieceId: string, type: string): Promise<{ id: string }> {
    const { rows } = await db.query<{ id: string }>(
      `select public.piece_classer_sans_ecriture($1, $2) as id`,
      [pieceId, type],
    );
    return { id: rows[0]!.id };
  },

  /** Les copies imprimées pour classer sont rangées : la base vérifie chaque pièce. */
  async marquerClasseesSurPapier(
    db: Requete,
    cabinetId: string,
    pieces: string[],
  ): Promise<{ n: number }> {
    const { rows } = await db.query<{ n: number }>(
      `select public.papier_inscrire($1, $2::uuid[], 'classee', null) as n`,
      [cabinetId, pieces],
    );
    return { n: rows[0]!.n };
  },

  /**
   * Le cabinet ouvre la pièce : elle est « Vue » (spec §4), et le client lit
   * « Vue par {cabinet} ». Un fait, posé une fois par envoi : rouvrir rend la
   * même vue (`deja`).
   */
  async voir(db: Requete, pieceId: string): Promise<{ vueLe: string | null; deja: boolean }> {
    const { rows } = await db.query<{ r: { vue_le: string | null; deja: boolean } }>(
      `select public.piece_voir($1) as r`,
      [pieceId],
    );
    const r = rows[0]!.r;
    return { vueLe: r.vue_le ? new Date(r.vue_le).toISOString() : null, deja: r.deja };
  },

  async review(
    db: Requete,
    input: { ecritureId: string; outcome: string; motifId?: string; note?: string },
  ): Promise<string | null> {
    const { rows } = await db.query<{ id: string | null }>(
      `select public.socle_ecriture_review($1, $2, $3, $4) as id`,
      [input.ecritureId, input.outcome, input.motifId ?? null, input.note ?? null],
    );
    return rows[0]?.id ?? null;
  },

  /**
   * Les derniers événements d'un dossier, tels que le journal d'audit les a
   * posés. Sous RLS : le cabinet ne voit que ses mandats. L'écran traduit
   * l'action ; l'API ne porte aucun libellé.
   */
  async journalDuMandat(db: Requete, tenantId: string, limite = 20) {
    const { rows } = await db.query(
      `select id, action, at, object_table, object_id
         from event_log_v
        where tenant_id = $1
        order by at desc
        limit $2`,
      [tenantId, limite],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      action: r["action"] as string,
      at: r["at"] as string,
      objet: (r["object_table"] as string | null) ?? null,
      objetId: (r["object_id"] as string | null) ?? null,
    }));
  },

  /**
   * « Client, pièce, écriture… » : ce que la recherche ⌘K trouve au-delà des
   * clients et des écrans (recette du 11 novembre 2026 — « FA-2026-1111 »,
   * « PAPETERIE », « 358 », « 606 » ne trouvaient rien).
   *
   * Les pièces sont celles que la file et les compteurs lisent
   * (`PIECES_DU_CABINET`, `TRANSMISE`) : n°, émetteur, montant. Les écritures,
   * celles des mandats visibles de la personne : compte, libellé. Tout passe
   * par les vues sous RLS, sous l'identité de qui cherche — aucun rôle
   * privilégié. Le texte se compare sans accents, ni casse, ni ponctuation.
   */
  async chercher(db: Requete, cabinetTenantId: string, texte: string) {
    const plie = texte
      .normalize("NFD")
      .replace(/[^\p{L}\p{N}]/gu, "")
      .toLocaleUpperCase("fr");
    if (plie.length < 2) return { pieces: [], ecritures: [] };
    // Un nombre cherche aussi un montant : « 358 » trouve 358,000, « 358,5 » 358,500.
    const nombre = /^\s*-?\d+(?:[.,]\d+)?\s*$/.test(texte) ? texte.trim().replace(",", ".") : null;
    const entier = nombre !== null && !nombre.includes(".");
    const PLIER = (x: string) =>
      `upper(regexp_replace(normalize(coalesce(${x}, ''), NFD), '[^[:alnum:]]', '', 'g'))`;

    const [pieces, ecritures] = await Promise.all([
      db.query(
        `select p.id, p.tenant_id, o.name as client, x.emetteur, x.reference, m.montant
           from ${PIECES_DU_CABINET}
           left join organizations_v o on o.id = p.tenant_id
           left join lateral (
             select coalesce(app.emetteur_dit(p.id), x2.payload ->> 'issuer') as emetteur,
                    (select string_agg(r.valeur, ' · ')
                       from jsonb_each_text(coalesce(x2.payload -> 'references', '{}'::jsonb))
                            as r(cle, valeur)
                      where length(btrim(r.valeur)) > 0) as reference
               from extractions_v x2 where x2.piece_id = p.id
              order by x2.created_at desc limit 1
           ) x on true
           -- Le montant : l'écriture vivante de la pièce, la même que la file.
           left join lateral (
             select sum(l.debit) as montant
               from ecritures_v e join ecriture_lignes_v l on l.ecriture_id = e.id
              where e.piece_id = any(array(select app.versions_de_la_piece(p.id)))
                and e.nature = 'piece' and app.ecriture_vivante(e.id)
           ) m on true
          where ${TRANSMISE}
            and (${PLIER("x.emetteur")} like '%' || $2 || '%'
                 or ${PLIER("x.reference")} like '%' || $2 || '%'
                 or ($3::numeric is not null
                     and (m.montant = $3::numeric or ($4 and trunc(m.montant) = $3::numeric))))
          order by coalesce(p.transmise_le, p.created_at) desc
          limit 8`,
        [cabinetTenantId, plie, nombre, entier],
      ),
      db.query(
        `select e.id, e.piece_id, e.tenant_id, o.name as client, e.libelle, e.date_ecriture::text
                  as date_ecriture, min(l.account_code) filter (
                    where starts_with(l.account_code, $3)
                       or ${PLIER("l.libelle")} like '%' || $2 || '%') as compte
           from ecritures_v e
           join ecriture_lignes_v l on l.ecriture_id = e.id
           left join organizations_v o on o.id = e.tenant_id
          where e.tenant_id in (select app.mandats_visibles($1))
            and app.ecriture_vivante(e.id)
            and (starts_with(l.account_code, $3)
                 or ${PLIER("l.libelle")} like '%' || $2 || '%'
                 or ${PLIER("e.libelle")} like '%' || $2 || '%')
          group by e.id, e.piece_id, e.tenant_id, o.name, e.libelle, e.date_ecriture
          order by e.date_ecriture desc, e.id
          limit 8`,
        [cabinetTenantId, plie, texte.trim()],
      ),
    ]);
    return {
      pieces: (pieces.rows as Record<string, unknown>[]).map((r) => ({
        pieceId: r["id"] as string,
        tenantId: r["tenant_id"] as string,
        client: (r["client"] as string | null) ?? null,
        emetteur: (r["emetteur"] as string | null) ?? null,
        reference: (r["reference"] as string | null) ?? null,
        montant: r["montant"] == null ? null : dec(r["montant"]),
      })),
      ecritures: (ecritures.rows as Record<string, unknown>[]).map((r) => ({
        ecritureId: r["id"] as string,
        pieceId: (r["piece_id"] as string | null) ?? null,
        tenantId: r["tenant_id"] as string,
        client: (r["client"] as string | null) ?? null,
        libelle: (r["libelle"] as string | null) ?? null,
        compte: (r["compte"] as string | null) ?? null,
        dateEcriture: r["date_ecriture"] as string,
      })),
    };
  },

  /**
   * Combien de pièces de ce dossier ont été retournées au client entre deux
   * jours (inclus), selon le journal d'audit — le fait, pas l'état du moment.
   * Une pièce retournée puis renvoyée le même jour compte : c'est ce que le PV
   * affirmait faux (« aucune pièce retournée », recette du 11 novembre 2026).
   * Sous RLS : le cabinet ne lit que ses mandats.
   */
  async piecesRetourneesEntre(db: Requete, tenantId: string, du: string, au: string) {
    const { rows } = await db.query<{ n: number }>(
      `select count(distinct object_id)::int as n
         from event_log_v
        where tenant_id = $1 and action = 'piece.retournee'
          and at >= $2::date and at < $3::date + 1`,
      [tenantId, du, au],
    );
    return rows[0]?.n ?? 0;
  },

  async auditForPiece(db: Requete, pieceId: string) {
    // Le filtre est passé à la base. L'adaptateur lisait 200 lignes puis les
    // filtrait en JavaScript : il pouvait manquer des événements plus anciens
    // que la limite, et transportait ceux des autres pièces pour rien.
    //
    // La base trouve d'abord les événements de la pièce par leurs index
    // (`app.evenements_de_la_piece`) ; la politique du journal juge ensuite ceux-là, jamais le
    // journal entier.
    //
    // Forcer inscrit l'écriture SAISIE par le comptable par la même porte
    // que la proposition du Socle (`socle_ecriture_propose`, puis
    // l'inscription) : la porte pose « ecriture.proposed », et le journal
    // lisait « Le Socle a proposé une écriture. » à la minute du forçage
    // (staging, 30 octobre 2026). Le Socle n'a rien proposé : c'est le fait
    // « ecriture.forcee » de la MÊME écriture qui dit ce qui s'est passé. Le
    // fait reste au journal d'audit (R7) ; la piste de la pièce ne le répète
    // pas sous un nom faux.
    // `service` : le code du compte de service quand l'acteur n'est pas une
    // personne (le relecteur de nuit) — l'écran dit qui a agi, jamais un uuid.
    const { rows } = await db.query(
      `select e.id, e.action, e.actor, e.at, e.motif_id, e.payload,
              app.compte_de_service_de(e.actor) as service
         from event_log_v e
        where e.id = any(array(select app.evenements_de_la_piece($1)))
          and not (e.action = 'ecriture.proposed'
                   and exists (select 1 from event_log_v f
                                where f.object_table = 'ecritures' and f.action = 'ecriture.forcee'
                                  and f.object_id = e.object_id))
        order by e.at desc limit 200`,
      [pieceId],
    );
    return (rows as Record<string, unknown>[]).map((r) => ({
      id: r["id"] as string,
      action: r["action"] as string,
      actor: (r["actor"] as string | null) ?? null,
      at: r["at"] as string,
      motifId: (r["motif_id"] as string | null) ?? null,
      service: (r["service"] as string | null) ?? null,
      payload: r["payload"],
    }));
  },
};
