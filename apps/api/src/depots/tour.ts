/**
 * La tour — ce qu'un opérateur d'ALGORIA règle sans passer par le serveur.
 *
 * La grille (offres et recharges), le prestataire de paiement, l'émetteur des
 * factures, et la vue des licences. Chaque méthode relaie une fonction de la
 * base qui REFUSE à qui n'est pas opérateur de la plateforme (R3) : ce dépôt
 * ne garde rien, ne calcule rien, ne vérifie rien lui-même.
 *
 * Une exception, nommée : `reglagePaiement` dit si les SECRETS du compte
 * marchand sont posés sur ce serveur — oui ou non, jamais leur valeur. C'est
 * la seule chose que la base ne peut pas savoir, et la tour en a besoin pour
 * ne pas ouvrir ClicToPay dans le vide.
 */

import { z } from "zod";

import type {
  AvantageDeLaTour,
  CabinetDeLaTour,
  CatalogueDeLaTour,
  ClientVuParLeSupport,
  DepenseIaDuMois,
  EnvoisALEtranger,
  NiveauDEnvoi,
  EtablissementDeLaTour,
  FiltreDuCatalogue,
  GabaritDeLaTour,
  IntegriteDeLaTour,
  InterventionDeLaTour,
  LectureEnAttente,
  LicenceVueDeLaTour,
  LigneDuJournalDeLaTour,
  OperateurDeLaTour,
  PanneDeLaTour,
  ParcoursDUnePiece,
  PlafondPropre,
  PlafondsDeVerification,
  PmeDeLaTour,
  RepereDeLaTour,
  QualiteDeLAssistant,
  ReglageDUneIaDeSecours,
  RequisitionDeLaTour,
  RequisitionServie,
  ResultatDUnAvantage,
  SeuilDeLecture,
  SocieteArchiveeDeLaTour,
  TimbreDUnMois,
  ReglageDesQuestions,
  QuestionsDeLaTour,
} from "@malica/socle/ports/repositories";
import { saisieDecimale } from "@malica/socle/saisie-decimale";

import type { Requete } from "../db.ts";
import { secretsPoses } from "../paiement/prestataires.ts";
import { lireLaSaisie as saisie } from "./refus-metier.ts";
import { versReport } from "./report-d-echeance.ts";

/**
 * L'état d'un ensemble de factures, le pire d'abord : en retard, irrécouvrable,
 * payée en partie, à échoir ; « payée » seulement si une facture l'a été ; rien
 * sans facture, ou si toutes sont annulées. Les états sont ceux de
 * `facturation.encours_v` — l'écran ne les recalcule pas. Une seule
 * définition, pour le cabinet (ses factures consolidées) et pour la PME.
 *
 * `propre` dit quelles factures portent le MONTANT dû de l'appelant : une
 * facture consolidée du cabinet dit l'état de la PME qu'elle couvre, mais sa
 * dette reste celle du cabinet — on ne l'impute à aucune PME. Le reste dû se
 * dit dans la devise des factures (`factures.devise`, celle de l'émetteur),
 * jamais dans celle du client ; plusieurs devises ne s'additionnent pas : le
 * reste dû vaut alors `null`.
 */
function etatDesFactures(propre: string): string {
  const du = `e.etat in ('a_echoir', 'en_retard', 'partielle') and (${propre})`;
  return `
  select case when bool_or(e.etat = 'en_retard') then 'en_retard'
              when bool_or(e.etat = 'irrecouvrable') then 'irrecouvrable'
              when bool_or(e.etat = 'partielle') then 'partielle'
              when bool_or(e.etat = 'a_echoir') then 'a_echoir'
              when bool_or(e.etat = 'payee') then 'payee' end as etat,
         case when count(distinct fa.devise) filter (where ${du}) <= 1
              then coalesce(sum(e.reste_du) filter (where ${du}), 0)::text end as reste_du,
         case when count(distinct fa.devise) filter (where ${du}) = 1
              then min(fa.devise) filter (where ${du}) end as devise_du,
         min(e.echeance_le) filter (where ${du})::text as echeance_le
    from facturation.encours_v e
    join facturation.factures fa on fa.id = e.facture_id`;
}

const Id = z.string().guid();
/** Un motif se lit un an après devant un client : jamais vide. */
const Motif = z.string().trim().min(1);
const Mois = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const Jour = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Ce que devient l'abonnement après un avoir : il continue, ou il s'arrête. */
const SuiteDeLAvoir = z.enum(["geste", "arret"]);
/** À l'émission, une troisième suite : il continue, sur une facture corrigée. */
const SuiteALEmission = z.enum([...SuiteDeLAvoir.options, "remplacee"]);
/** Ce qu'une facture mal établie doit dire à la place ; un champ absent garde ce qu'elle disait. */
const Correction = z.strictObject({
  offre: z.string().optional(),
  places: z.number().int().optional(),
  societes: z.number().int().optional(),
});
/** Un montant tapé (« 1 500,5 ») : la règle de saisie du Socle, puis ce que la porte admet. */
const Montant = z
  .string()
  .transform((texte) => saisieDecimale(texte) ?? texte)
  .pipe(z.string().regex(/^\d{1,12}(\.\d{1,3})?$/));
/** Un taux de TVA : une fraction décimale de 0 à 1, six décimales au plus (`numeric(9,6)`). */
const Taux = z.string().regex(/^(0(\.\d{1,6})?|1(\.0{1,6})?)$/);
/** Un texte libre court (référence légale, motif) ; son vide est refusé par la porte, par une clé nommée. */
const TexteLibre = z.string().max(1000).nullable();
const CodeDeTaux = z.string().trim().min(1).max(40).nullable();
const Verifications = z.number().int().positive().max(1_000_000);
const Lectures = z.number().int().positive().max(100_000);
/** Un lot d'avantages : assez pour toute une page de clients, borné pour tenir dans une requête. */
const LotDeLicences = z.array(Id).min(1).max(500);
const Offre = z.string().trim().min(1).max(40);
/** Une seule forme de durée à la fois ; la base borne la durée elle-même (paramètre daté). */
const Avantage = z.discriminatedUnion("geste", [
  z.strictObject({
    geste: z.literal("offrir"),
    duree: z.union([
      z.strictObject({ jours: z.number().int().positive().max(3660) }),
      z.strictObject({ mois: z.number().int().positive().max(120) }),
      z.strictObject({ jusqu_au: Jour }),
    ]),
    offre: Offre.nullable(),
    du: Jour.optional(),
  }),
  z.strictObject({ geste: z.literal("package"), offre: Offre, du: Jour, jusqu_au: Jour }),
  z.strictObject({
    geste: z.literal("essai"),
    offre: Offre,
    du: Jour,
    jours: z.number().int().positive().max(3660),
  }),
  z.strictObject({ geste: z.literal("delai"), jusqu_au: Jour }),
  z.strictObject({ geste: z.literal("lectures"), nombre: Lectures, mois: Mois }),
]);

/** La porte commune de l'aperçu et de l'accord : sans motif, rien n'est écrit. */
async function avantages(
  db: Requete,
  licences: string[],
  avantage: AvantageDeLaTour,
  motif: string | null,
  envoi: string,
): Promise<ResultatDUnAvantage[]> {
  const { geste, ...valeurs } = saisie(Avantage, avantage);
  const { duree, ...reste } = { duree: {}, ...valeurs };
  const { rows } = await db.query<{ r: ResultatDUnAvantage[] }>(
    `select plateforme.avantages_accorder($1::uuid[], $2, $3::jsonb, $4, $5, $6) as r`,
    [
      saisie(LotDeLicences, licences),
      geste,
      JSON.stringify({ ...reste, ...duree }),
      motif,
      motif === null,
      saisie(Id, envoi),
    ],
  );
  return rows[0]!.r;
}

/** La référence d'une pièce : son identifiant, ou ses huit premiers caractères au moins. */
const Reference = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F][0-9a-fA-F-]{7,35}$/);
const DemandeDeRequisition = z.object({
  organisationId: Id,
  autorite: z.enum([
    "recette_des_finances",
    "controle_fiscal",
    "justice",
    "cnil_inpdp",
    "client_lui_meme",
  ]),
  reference: z.string().trim().min(1).max(200),
  portee: z.enum(["metadonnees", "archive", "pieces"]),
  motif: Motif,
  closeLe: Jour,
});

/** La dernière ligne lue d'une liste : son instant, à la microseconde, et son identifiant. */
const Repere = z.object({ le: z.string().datetime({ offset: true }), id: Id }).nullable();
const TailleDePage = z.number().int().min(1).max(200);
/** Un instant de la base en ISO 8601, à la microseconde : une date JavaScript s'arrête à la milliseconde. */
const instantExact = (colonne: string) =>
  `to_char(${colonne} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export const tour = {
  /**
   * Les clients de la plateforme : tous les cabinets, toutes les PME — avec ou
   * sans cabinet. Des compteurs et des états, jamais un papier : la
   * bibliothèque se lit en nombres (`plateforme.bibliotheques_compter`).
   *
   * Chaque lecture passe par la RLS de l'appelant, et chacune porte en plus
   * `(select app.is_platform())` : la base, et pas seulement la garde de
   * `executerRpc`, rend zéro ligne à qui n'est pas opérateur.
   */
  async clients(db: Requete): Promise<{ cabinets: CabinetDeLaTour[]; pme: PmeDeLaTour[] }> {
    const [cabinets, pme] = await Promise.all([
      db.query<CabinetDeLaTour>(
        `select o.id, o.name as nom, o.legal_id as matricule, o.jurisdiction as juridiction,
                o.currency as devise, f.etat, f.reste_du, f.devise_du, f.echeance_le
           from identity.organizations o
           cross join lateral (${etatDesFactures("true")}
            where fa.payeur_type = 'cabinet' and fa.payeur_tenant_id = o.id) f
          where o.kind = 'cabinet' and o.archived_at is null and (select app.is_platform())
          order by o.name, o.id`,
      ),
      db.query<PmeDeLaTour>(
        `with bibliotheques as (select * from plateforme.bibliotheques_compter()),
              essais as (select t.licence_id, t.essai_fin from plateforme.licences_de_la_tour() t)
         select o.id, o.name as nom, o.legal_id as matricule, o.currency as devise,
                c.id as cabinet_id, c.name as cabinet_nom,
                coalesce(a.statut = 'actif', false) as paye_par_cabinet,
                -- La même lecture que la fiche du cabinet (AFF-34) : une seule source, en base.
                plateforme.origine_d_abonnement(o.id) as origine_abonnement,
                l.licence_id, l.offre_code,
                -- Une licence née avant la grille de son offre n'a pas de libellé
                -- daté : celui de la dernière grille, jamais le code brut.
                coalesce(l.offre_libelle,
                         (select r.libelle from ref.offres r where r.code = l.offre_code
                           order by r.effective_from desc limit 1)) as offre_libelle,
                l.statut,
                l.lectures_consommees, l.lectures_droit,
                coalesce(b.documents, 0)::int as documents,
                coalesce(b.transmis_mois_courant, 0)::int as transmis_mois,
                b.dernier_depot_le::text as dernier_depot_le,
                f.etat, f.reste_du, f.devise_du, f.echeance_le, ac.au::text as couvert_au, g.offert
           from identity.organizations o
           left join identity.engagements m on m.pme_org_id = o.id and m.status = 'actif'
           left join facturation.acces a
             on a.tenant_id = o.id and a.canal = 'cabinet' and a.statut <> 'termine'
           left join identity.organizations c on c.id = coalesce(m.cabinet_org_id, a.cabinet_tenant_id)
           left join facturation.licence_organisations lo on lo.tenant_id = o.id
           left join plateforme.licences_v l on l.licence_id = lo.licence_id
           left join bibliotheques b on b.tenant_id = o.id
           left join essais le on le.licence_id = lo.licence_id
           left join plateforme.abonnements_couverts() ac on ac.licence_id = lo.licence_id
           cross join lateral (${etatDesFactures("fa.licence_id is not null")}
            where lo.licence_id is not null
              and (fa.licence_id = lo.licence_id
                   or fa.id in (select fl.facture_id from facturation.facture_lignes fl
                                 where fl.licence_id = lo.licence_id))) f
           cross join lateral (
             select case when count(*) > 0 then jsonb_build_object(
                      'arretable', le.essai_fin is null,
                      -- Des offres données peuvent se chevaucher : la plus haute sert, comme les droits.
                      'servie', (array_agg(coalesce(d.libelle, l.offre_libelle) order by d.rang desc nulls last)
                                 filter (where v.du <= j.jour))[1],
                      'periodes', jsonb_agg(jsonb_build_object(
                        'du', v.du, 'au', v.fin - 1, 'en_cours', v.du <= j.jour,
                        'offre', coalesce(o_v.libelle, l.offre_libelle))
                        order by v.du, v.capacite desc, v.fin)) end as offert
               from facturation.periodes_offertes_v v
               cross join (select plateforme.jour_de_la_plateforme() as jour) j
               left join lateral ref.offre_a(v.offre_code, v.du) o_v on true
               -- L'offre donnée ne compte que si elle dépasse celle du client.
               left join lateral (select o_v.libelle, o_v.rang
                                   where o_v.rang > coalesce((ref.offre_a(l.offre_code, j.jour)).rang, 0)) d on true
              where v.licence_id = lo.licence_id and v.fin > j.jour) g
          where o.kind = 'pme' and o.archived_at is null and (select app.is_platform())
          order by o.name, o.id`,
      ),
    ]);
    return { cabinets: cabinets.rows, pme: pme.rows };
  },

  /** Les derniers gestes de la tour sur une licence : qui, quand, pourquoi. */
  async interventions(db: Requete, licenceId: string): Promise<InterventionDeLaTour[]> {
    const { rows } = await db.query<InterventionDeLaTour>(
      `select i.id, i.acte, i.motif, i.valeur::text as valeur, i.effet_du::text as effet_du,
              i.effet_au::text as effet_au, i.created_at::text as le
         from plateforme.interventions i
        where i.licence_id = $1 and (select app.is_platform())
        order by i.created_at desc, i.id
        limit 20`,
      [saisie(Id, licenceId)],
    );
    return rows;
  },

  /** Suspendre une licence : l'œil s'arrête, la capture continue. Motivé. */
  async suspendre(db: Requete, licenceId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(`select plateforme.suspendre($1, $2) as r`, [
      saisie(Id, licenceId),
      saisie(Motif, motif),
    ]);
    return rows[0]?.r ?? null;
  },

  /** Reprendre une licence suspendue ; la base dit combien de pièces attendent. */
  async reprendre(db: Requete, licenceId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(`select plateforme.reprendre($1, $2) as r`, [
      saisie(Id, licenceId),
      saisie(Motif, motif),
    ]);
    return rows[0]?.r ?? null;
  },

  /**
   * Ce qu'un avantage changerait, licence par licence : la base joue le geste puis l'annule. L'écran
   * annonce donc ce qui se fera, sans refaire la règle.
   */
  async avantagesApercu(
    db: Requete,
    licences: string[],
    avantage: AvantageDeLaTour,
    envoi: string,
  ) {
    return avantages(db, licences, avantage, null, envoi);
  },

  /**
   * Accorder un avantage à une licence ou à plusieurs ; chacune rend son effet ou son refus. Le même
   * envoi rejoué rend l'effet déjà inscrit, sans accorder une seconde fois.
   */
  async avantagesAccorder(
    db: Requete,
    licences: string[],
    avantage: AvantageDeLaTour,
    motif: string,
    envoi: string,
  ) {
    return avantages(db, licences, avantage, saisie(Motif, motif), envoi);
  },

  /** Arrêter aujourd'hui une durée offerte : payer redevient la règle ce jour-là. */
  async offertArreter(db: Requete, licenceId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.offert_arreter($1, $2) as r`,
      [saisie(Id, licenceId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /**
   * Le journal des pannes de tous les utilisateurs, du plus récent (le dirigeant, 23 novembre
   * 2026 : « sur la tour uniquement »). Deux sources : les pannes consignées dans un dossier
   * (`audit.journal_client`), après la dernière marque « tout est réglé » de ce dossier, et
   * les traces hors dossier (`app.signalements` : panne, plantage, signalement d'une
   * personne) que la tour n'a pas closes. La base ne les rend qu'à l'opérateur (RLS,
   * `app.is_platform()`). `avant` : la dernière ligne lue, d'où la page suivante reprend.
   */
  async pannes(
    db: Requete,
    avant: RepereDeLaTour | null = null,
    limite = 200,
  ): Promise<PanneDeLaTour[]> {
    const repere = saisie(Repere, avant);
    const { rows } = await db.query<PanneDeLaTour>(
      `select x.source, x.id, x.tenant_id, x.societe, x.ou, x.message, x.version, x.plateforme,
              ${instantExact("x.at")} as at
         from (select 'dossier'::text as source, j.id, j.tenant_id, o.name as societe, j.ou,
                      j.message, j.version, j.plateforme, j.at
                 from public.journal_client_v j
                 left join identity.organizations o on o.id = j.tenant_id
                where j.at > coalesce((select max(r.at) from public.journal_client_reglements_v r
                                        where r.tenant_id = j.tenant_id), '-infinity')
               union all
               select s.origine, s.id, s.tenant_id, o.name, coalesce(s.ou, 'inconnu'),
                      s.message, s.version_client, s.appareil, s.cree_le
                 from app.signalements s
                 left join identity.organizations o on o.id = s.tenant_id
                where not exists (select 1 from app.signalements_reglements r
                                   where r.signalement_id = s.id)) x
        where (select app.is_platform())
          and ($1::timestamptz is null or (x.at, x.id) < ($1::timestamptz, $2::uuid))
        order by x.at desc, x.id desc
        limit $3::int`,
      [repere?.le ?? null, repere?.id ?? null, saisie(TailleDePage, limite)],
    );
    return rows;
  },

  /** Clore un signalement ou une panne hors dossier : une marque datée (R7), rien n'est effacé. */
  async cloreLeSignalement(db: Requete, id: string): Promise<{ le: string }> {
    const { rows } = await db.query<{ le: Date }>(`select plateforme.signalement_clore($1) as le`, [
      saisie(Id, id),
    ]);
    return { le: rows[0]!.le.toISOString() };
  },

  /** « Tout est réglé » sur le journal d'un dossier, depuis la tour : une marque datée (R7). */
  async reglerLesPannes(db: Requete, tenantId: string): Promise<{ le: string }> {
    const { rows } = await db.query<{ le: Date }>(`select public.journal_client_regler($1) as le`, [
      saisie(Id, tenantId),
    ]);
    return { le: rows[0]!.le.toISOString() };
  },

  /** Vrai pour un opérateur de la plateforme : l'écran de la tour ne s'affiche qu'à lui. */
  async suisJePlateforme(db: Requete) {
    const { rows } = await db.query<{ r: boolean }>(`select app.is_platform() as r`);
    return Boolean(rows[0]?.r);
  },

  /** La grille en vigueur, au format qu'on propose. */
  async grilleEnVigueur(db: Requete) {
    const { rows } = await db.query<{ g: unknown }>(`select plateforme.grille_en_vigueur() as g`);
    return rows[0]?.g ?? null;
  },

  /** Les trous d'une grille proposée — vide, elle peut se publier. */
  async trousDeLaGrille(db: Requete, effectiveFrom: string, offres: unknown, recharges: unknown) {
    const { rows } = await db.query<{ code: string; detail: string }>(
      `select code, detail from plateforme.grille_trous($1::date, $2::jsonb, $3::jsonb)`,
      [effectiveFrom, JSON.stringify(offres), JSON.stringify(recharges)],
    );
    return rows;
  },

  /** Publier une grille à sa date. Refusée par la base si elle a un trou. */
  async publierGrille(
    db: Requete,
    effectiveFrom: string,
    offres: unknown,
    recharges: unknown,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.grille_publier($1::date, $2::jsonb, $3::jsonb, $4) as r`,
      [effectiveFrom, JSON.stringify(offres), JSON.stringify(recharges), motif],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * La fiscalité en vigueur (lue comme la facture la lira), son historique daté, la prochaine échéance
   * et le journal des gestes de la tour. Rien n'est calculé ici : la base le dit.
   */
  async fiscaliteLire(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(`select plateforme.fiscalite_lire() as r`);
    return rows[0]?.r ?? null;
  },

  /** Les trous et les chevauchements d'une plage de jours, et la couverture de la prochaine échéance. */
  async fiscaliteControler(db: Requete, du: string, au: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.fiscalite_controle($1::date, $2::date) as r`,
      [saisie(Jour, du), saisie(Jour, au)],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * Publier une nouvelle période fiscale : refusée par la base si la date n'est pas future, si une
   * période est déjà facturée, si la référence légale ou le motif manquent (refus nommés).
   */
  async fiscalitePublier(
    db: Requete,
    aPartirDu: string,
    taux: string | null,
    timbre: string | null,
    code: string | null,
    reference: string | null,
    motif: string | null,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.fiscalite_saisir($1::date, $2::numeric, $3::numeric, $4, $5, $6) as r`,
      [
        saisie(Jour, aPartirDu),
        saisie(Taux.nullable(), taux),
        saisie(Montant.nullable(), timbre),
        saisie(TexteLibre, reference),
        saisie(TexteLibre, motif),
        saisie(CodeDeTaux, code),
      ],
    );
    return rows[0]?.r ?? null;
  },

  /** Combler un trou passé, tout ou rien, jamais une ligne existante modifiée (refus nommés). */
  async fiscaliteCombler(
    db: Requete,
    du: string,
    au: string,
    taux: string | null,
    timbre: string | null,
    code: string | null,
    reference: string | null,
    motif: string | null,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.fiscalite_completer($1::date, $2::date, $3::numeric, $4::numeric, $5, $6, $7) as r`,
      [
        saisie(Jour, du),
        saisie(Jour, au),
        saisie(Taux.nullable(), taux),
        saisie(Montant.nullable(), timbre),
        saisie(CodeDeTaux, code),
        saisie(TexteLibre, reference),
        saisie(TexteLibre, motif),
      ],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * Chaque licence, celles sans société et celles dont les sociétés sont toutes archivées comprises :
   * titulaire, offre, statut, sociétés, demandes impayées, compteurs (`plateforme.licences_de_la_tour`).
   * Des métadonnées, jamais des papiers.
   */
  async licences(db: Requete): Promise<LicenceVueDeLaTour[]> {
    const { rows } = await db.query<LicenceVueDeLaTour>(
      `select l.licence_id, l.titulaire, l.titulaire_nom, l.titulaire_email, l.offre_code, l.statut,
              l.motif_suspension, l.nee_le, l.etat_societes, l.societes, l.demandes, l.lectures_droit,
              l.lectures_consommees, l.sieges_occupes, l.recharges_disponibles, l.essai_fin::text as essai_fin
         from plateforme.licences_de_la_tour() l`,
    );
    return rows;
  },

  /**
   * Le réglage du paiement en vigueur, et si les secrets de son adaptateur sont
   * posés (`null` : ce prestataire n'en a pas).
   */
  async reglagePaiement(db: Requete) {
    const { rows } = await db.query<{ r: Record<string, unknown>; adaptateur: string | null }>(
      `select r, p.adaptateur
         from public.paiement_reglage() r
         join facturation.prestataires_paiement p on p.code = r ->> 'prestataire'`,
    );
    return { ...(rows[0]?.r ?? {}), secrets_poses: secretsPoses(rows[0]?.adaptateur ?? null) };
  },

  /** Les prestataires parmi lesquels la tour choisit, nommés dans la langue de l'opérateur. */
  async prestatairesDePaiement(db: Requete, locale: string) {
    const { rows } = await db.query(
      `select p.code, p.ouvre_le_paiement, p.exige_url_api,
              coalesce(demandee.value, francais.value, p.code) as libelle
         from facturation.prestataires_paiement p
         left join ref_labels_v demandee
           on demandee.ns = 'prestataire_paiement' and demandee.key = p.code
          and demandee.locale = $1
         left join ref_labels_v francais
           on francais.ns = 'prestataire_paiement' and francais.key = p.code
          and francais.locale = 'fr'
        -- Un prestataire hors ligne (virement) ne se choisit pas comme prestataire du paiement en ligne.
        where not p.hors_ligne
        order by p.rang`,
      [locale],
    );
    return rows;
  },

  async reglerPaiement(
    db: Requete,
    prestataire: string,
    urlApi: string | null,
    urlRetour: string | null,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.paiement_regler($1, $2, $3, $4) as r`,
      [prestataire, urlApi, urlRetour, motif],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * Les CGV en vigueur, que chaque client accepte en cochant la case avant de payer
   * (20261231260000) : la version, son adresse publique, depuis quand.
   */
  async cgvEnVigueur(db: Requete) {
    const { rows } = await db.query<{
      version: string | null;
      url: string | null;
      valide_des: string | null;
    }>(
      `select c.version::text as version, c.url, c.valide_des::text as valide_des
         from plateforme.cgv_en_vigueur() c`,
    );
    const c = rows[0];
    return c?.version ? { version: c.version, url: c.url!, valide_des: c.valide_des! } : null;
  },

  /** La tour publie une version des CGV : datée (aujourd'hui ou plus tard), motivée. */
  async reglerCgv(db: Requete, version: string, url: string, valideDes: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.cgv_regler($1::date, $2, $3::date, $4) as r`,
      [version, url, valideDes, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** Le réglage de l'abonnement en vigueur : le report d'un mois (0 ou 1). */
  async reglageAbonnement(db: Requete) {
    const { rows } = await db.query<{ r: Record<string, unknown> }>(
      `select public.abonnement_reglage() as r`,
    );
    return rows[0]?.r ?? { report_mois: 0 };
  },

  /**
   * La tour règle l'abonnement : le report d'un mois, l'année ouverte ou non,
   * ses mois offerts, les jours d'essai des nouvelles entrées, et le délai avant qu'un
   * dossier non renouvelé ferme (D12). Daté et motivé ;
   * rien ne se réécrit.
   */
  async reglerAbonnement(
    db: Requete,
    reportMois: number,
    annuelOuvert: boolean,
    annuelMoisOfferts: number,
    essaiJours: number,
    renouvellementDelaiJours: number,
    releveBlocageJours: number,
    releveSuspensionJours: number,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.abonnement_regler($1::smallint, $2, $3::smallint, $4::smallint,
                                           $5::smallint, $6::smallint, $7::smallint, $8) as r`,
      [
        reportMois,
        annuelOuvert,
        annuelMoisOfferts,
        essaiJours,
        renouvellementDelaiJours,
        releveBlocageJours,
        releveSuspensionJours,
        motif,
      ],
    );
    return rows[0]?.r ?? null;
  },

  /** Les relevés des comptabilités qui attendent leur paiement (D8). */
  async relevesAEncaisser(db: Requete) {
    const { rows } = await db.query(
      `select releve_id, cabinet_id, cabinet, periode::text, etabli_le::text, montant_ttc::text,
              devise, bloque_le::text, suspendu_le::text
         from plateforme.releves_a_encaisser()`,
    );
    return rows;
  },

  /** Inscrire le virement d'un relevé, au montant exact : sa facture naît, réglée (D10). */
  async encaisserVirement(
    db: Requete,
    releveId: string,
    montant: string,
    le: string,
    reference: string,
  ) {
    const { rows } = await db.query<{ r: { facture_id: string; numero: string } }>(
      `select plateforme.virement_encaisser($1, $2::numeric, $3::date, $4) as r`,
      [saisie(Id, releveId), saisie(Montant, montant), saisie(Jour, le), reference],
    );
    return rows[0]!.r;
  },

  /** Le plafond de dépense IA par organisation et par mois (dollars), en vigueur. */
  async reglageIa(db: Requete) {
    const { rows } = await db.query<{ r: Record<string, unknown> }>(
      `select (select to_jsonb(r) - 'decide_par'
                      || jsonb_build_object('atteints', plateforme.plafonds_ia_atteints())
                 from plateforme.reglages_ia r
                order by r.decide_le desc, r.id desc limit 1) as r`,
    );
    return rows[0]?.r ?? null;
  },

  /** La tour règle le plafond IA : daté et motivé ; rien ne se réécrit (ANO-029). */
  async reglerIa(db: Requete, plafondUsd: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.ia_regler($1::numeric, $2) as r`,
      [plafondUsd, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** « Parler à Malica » : consigne en vigueur et ses versions, réglage, modèles, coût du mois. */
  async assistantEtat(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(`select plateforme.assistant_etat() as r`);
    return rows[0]?.r ?? null;
  },

  /** La tour publie une version nouvelle d'une partie de la consigne : datée, motivée. */
  async publierConsigneDeLAssistant(db: Requete, partie: string, texte: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.assistant_consigne_publier($1, $2, $3) as r`,
      [partie, texte, motif],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * La tour règle le plafond PROPRE de l'assistant (défaut livré : 150 $ par
   * mois). Au-delà, l'assistant passe au repli DeepSeek ; la lecture des
   * pièces n'en est pas touchée. Daté, motivé, en ajout seul.
   */
  async reglerPlafondDeLAssistant(db: Requete, plafondUsd: string, periode: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.assistant_plafond_regler($1::numeric, $2, $3) as r`,
      [plafondUsd, periode, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** Ce que Malica fait d'une réponse à relire et d'un corpus muet : la décision en vigueur. */
  async relectureDeLAssistant(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.assistant_relecture_etat() as r`,
    );
    return rows[0]?.r ?? null;
  },

  /** La tour inscrit une décision nouvelle, datée et motivée ; rien ne se réécrit. */
  async reglerRelectureDeLAssistant(
    db: Requete,
    mode: string,
    sansTexte: string,
    web: string,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.assistant_relecture_regler($1, $2, $3, $4) as r`,
      [mode, sansTexte, web, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** La tour règle l'assistant : modèles, règle de difficulté, effort, réflexion, bornes. */
  async reglerAssistant(
    db: Requete,
    reglage: {
      modeleCourant: string;
      modeleDifficile: string;
      longueurDifficile: number;
      motsDifficiles: string[];
      effortCourant: string;
      effortDifficile: string;
      reflexionCourant: string;
      reflexionDifficile: string;
      iterationsMax: number;
      sortieMaxJetons: number;
      toursTransmis: number;
      conseilsMax: number;
    },
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.assistant_regler($1, $2, $3::integer, $4::text[], $5, $6, $7, $8,
                                          $9::integer, $10::integer, $11::integer, $12::integer, $13) as r`,
      [
        reglage.modeleCourant,
        reglage.modeleDifficile,
        reglage.longueurDifficile,
        reglage.motsDifficiles,
        reglage.effortCourant,
        reglage.effortDifficile,
        reglage.reflexionCourant,
        reglage.reflexionDifficile,
        reglage.iterationsMax,
        reglage.sortieMaxJetons,
        reglage.toursTransmis,
        reglage.conseilsMax,
        motif,
      ],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * Les trois IA de secours dans leur ordre (Google et deux modèles) : marche, budget et ce qui en
   * est pris ce mois-ci, et les modèles tarifés qu'on peut choisir (`plateforme.secours_etat`).
   */
  async secours(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(`select plateforme.secours_etat() as r`);
    return rows[0]?.r ?? null;
  },

  /** La tour règle les trois ensemble : l'ordre du tableau est leur rang. Tout, ou rien. */
  async reglerSecours(db: Requete, ordre: readonly ReglageDUneIaDeSecours[], motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.secours_regler($1::jsonb, $2) as r`,
      [JSON.stringify(ordre), motif],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * La chaîne des zones : ses maillons (fournisseur, modèle, plafond, dépense, épuisé ou non),
   * les fournisseurs branchés, les modèles tarifés en lecture d'image chez eux, et les dernières
   * pannes (`plateforme.zones_etat`).
   */
  async zones(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(`select plateforme.zones_etat() as r`);
    return rows[0]?.r ?? null;
  },

  /**
   * Les contrôles Play Integrity de l'application (`plateforme.integrite_de_l_application`) : la
   * base les lit dans le journal des opérations, fermé à tout client, et ne les rend qu'à l'opérateur.
   */
  async integrite(db: Requete): Promise<IntegriteDeLaTour> {
    const { rows } = await db.query<{ r: IntegriteDeLaTour }>(
      `select plateforme.integrite_de_l_application() as r`,
    );
    return rows[0]!.r;
  },

  /** La tour règle un rang de la chaîne des zones. Daté, motivé, en ajout seul. */
  async reglerZones(
    db: Requete,
    rang: number,
    fournisseur: string,
    modele: string,
    periode: string,
    plafondUsd: string,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.zones_regler($1::smallint, $2, $3, $4, $5::numeric, $6) as r`,
      [rang, fournisseur, modele, periode, plafondUsd, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** La tour branche ou règle un fournisseur d'IA. Daté, motivé, en ajout seul. */
  async reglerFournisseurIa(
    db: Requete,
    fournisseur: string,
    protocole: string,
    url: string,
    acces: string,
    cleEnv: string | null,
    delaiMs: number,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.fournisseur_ia_regler($1, $2, $3, $4, $5, $6::integer, $7) as r`,
      [fournisseur, protocole, url, acces, cleEnv, delaiMs, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** Le conseil cité : consigne en vigueur et ses versions, réglage, modèles, coût du mois. */
  async conseilCiteEtat(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(`select plateforme.conseil_cite_etat() as r`);
    return rows[0]?.r ?? null;
  },

  /** La tour publie une version nouvelle de la consigne du conseil cité : datée, motivée. */
  async publierConsigneDuConseil(db: Requete, texte: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.conseil_consigne_publier($1, $2) as r`,
      [texte, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** La tour règle le conseil cité : modèles, règle de difficulté, seuils. */
  async reglerConseilCite(
    db: Requete,
    reglage: {
      modeleCourant: string;
      modeleDifficile: string;
      longueurDifficile: number;
      motsDifficiles: string[];
      corpusDistinctsDifficile: number;
      passagesMax: number;
      distanceMax: string;
      distanceMaxMots: string;
      sortieMaxJetons: number;
    },
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.conseil_cite_regler($1, $2, $3::integer, $4::text[], $5::integer,
                                             $6::integer, $7::numeric, $8::numeric, $9::integer,
                                             $10) as r`,
      [
        reglage.modeleCourant,
        reglage.modeleDifficile,
        reglage.longueurDifficile,
        reglage.motsDifficiles,
        reglage.corpusDistinctsDifficile,
        reglage.passagesMax,
        reglage.distanceMax,
        reglage.distanceMaxMots,
        reglage.sortieMaxJetons,
        motif,
      ],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * Les factures (23 novembre 2026) : le réglage en vigueur — série, ce que la facture imprime,
   * la banque — et ceux qui viennent. La RLS ne les ouvre qu'à l'opérateur.
   */
  async reglageFactures(db: Requete) {
    const { rows } = await db.query<{ v: Record<string, unknown> | null; a: unknown[] }>(
      `with r as (
         select x.*, x.decide_par is null as livre from plateforme.reglages_factures x
       ), vue as (
         select r.*, to_jsonb(r) - 'decide_par' - 'rang' - 'id' as j from r
       ), jour as (
         -- Le jour de la plateforme, celui auquel factures_regler date la décision : pas celui de la session.
         select plateforme.jour_de_la_plateforme() as j
       )
       select (select v.j from vue v, jour where v.valide_des <= jour.j
                order by v.valide_des desc, v.rang desc limit 1) as v,
              coalesce((select jsonb_agg(v.j order by v.valide_des, v.rang) from vue v, jour
                         where v.valide_des > jour.j), '[]'::jsonb) as a`,
    );
    return { en_vigueur: rows[0]?.v ?? null, a_venir: rows[0]?.a ?? [] };
  },

  /** La tour règle les factures : la base valide la série, la date et le motif. */
  async reglerFactures(db: Requete, reglage: unknown, valideDes: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.factures_regler($1::jsonb, $2::date, $3) as r`,
      [JSON.stringify(saisie(z.record(z.string(), z.unknown()), reglage)), valideDes, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** Les cent dernières factures émises, sous la RLS de l'opérateur. */
  async facturesEmises(db: Requete) {
    const { rows } = await db.query(
      `select f.id as facture_id, f.numero, f.emise_le::text, f.payeur_type,
              f.destinataire_nom as destinataire, f.montant_ttc::text, f.devise, e.etat,
              f.avoir_de, d.exposant::integer as decimales,
              facturation.credit_restant(f.id)::text as reste_a_crediter,
              p.du::text as en_cours_du, p.au::text as en_cours_au
         from facturation.factures f
         join ref.devises d on d.code = f.devise
         left join facturation.encours_v e on e.facture_id = f.id
         left join lateral (
           select greatest(x.du, plateforme.jour_de_la_plateforme()) as du, x.fin_effective - 1 as au
             from facturation.periodes_effectives_v x
            where x.facture_id = f.id and x.fin_effective > plateforme.jour_de_la_plateforme()
         ) p on true
        where (select app.is_platform())
        order by f.created_at desc, f.numero desc
        limit 100`,
    );
    return rows;
  },

  /** L'argent reçu et pas encore imputé, licence par licence (le solde créditeur). */
  async soldesCrediteurs(db: Requete) {
    const { rows } = await db.query(
      `select licence_id, cabinet_id, societe, titulaire, solde::text, devise, doubles, depuis,
              avoirs
         from plateforme.soldes_crediteurs()`,
    );
    return rows;
  },

  /** Le droit de timbre à déclarer, mois par mois. */
  async timbreADeclarer(db: Requete) {
    const { rows } = await db.query<TimbreDUnMois>(
      `select mois::text, devise, factures, timbre_des_factures::text, avoirs,
              timbre_des_avoirs::text, a_regulariser, timbre_a_regulariser::text, total::text
         from plateforme.timbre_a_declarer()`,
    );
    return rows;
  },

  /** Inscrire le remboursement d'un solde créditeur : il cesse de compter. */
  async rembourserSolde(
    db: Requete,
    licenceId: string | null,
    cabinetId: string | null,
    reference: string,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: { montant: string; devise: string } }>(
      `select plateforme.solde_rembourser($1, $2, $3, $4) as r`,
      [licenceId, cabinetId, reference, motif],
    );
    return rows[0]!.r;
  },

  /**
   * Tout ce qui attend une personne (R8, aucun silence) : une ligne par objet bloqué, sa cause
   * nommée, la porte qui le sort. La base la liste ; ce dépôt la relaie.
   */
  async aTraiter(db: Requete) {
    const { rows } = await db.query(
      `select famille, objet_id, societe, montant::text, devise, depuis, cle_du_refus, porte
         from plateforme.a_traiter()`,
    );
    return rows;
  },

  /** Le compteur de la tour : combien, le plus ancien, par famille. */
  async aTraiterResume(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(`select plateforme.a_traiter_resume() as r`);
    return rows[0]!.r;
  },

  /** Reprendre l'effet d'un paiement reçu qui avait échoué, une seule fois, motif à l'appui. */
  async paiementReprendre(db: Requete, paiementId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.paiement_reprendre($1, $2) as r`,
      [saisie(Id, paiementId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Rembourser ce qui reste d'un paiement dont l'effet ne peut plus se produire. */
  async paiementRembourser(db: Requete, paiementId: string, reference: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.paiement_rembourser($1, $2, $3) as r`,
      [saisie(Id, paiementId), saisie(Motif, reference), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Trancher une anomalie du prestataire : mettre en solde ou rembourser. */
  async paiementTrancherAnomalie(
    db: Requete,
    paiementId: string,
    decision: string,
    motif: string,
    reference: string | null,
    unites: string | null,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.paiement_trancher_anomalie($1, $2, $3, $4, $5::bigint) as r`,
      [
        saisie(Id, paiementId),
        saisie(Motif, decision),
        saisie(Motif, motif),
        reference === null ? null : saisie(Motif, reference),
        unites === null ? null : saisie(z.string().regex(/^\d{1,15}$/), unites),
      ],
    );
    return rows[0]!.r;
  },

  /** Constater un argent reçu chez le prestataire que ni le retour ni le webhook n'ont dit. */
  async paiementConstater(
    db: Requete,
    paiementId: string,
    reference: string,
    unites: string,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.paiement_constater($1, $2, $3::bigint, $4) as r`,
      [
        saisie(Id, paiementId),
        saisie(Motif, reference),
        saisie(z.string().regex(/^\d{1,15}$/), unites),
        saisie(Motif, motif),
      ],
    );
    return rows[0]!.r;
  },

  /** Reposer la demande d'une licence dont la demande n'avait pas pu se poser. */
  async demandeReposer(db: Requete, licenceId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.demande_reposer($1, $2) as r`,
      [saisie(Id, licenceId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Clore, par une décision signée, un blocage nommé qui n'a pas d'autre sortie. */
  async blocageClore(db: Requete, famille: string, objetId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.blocage_clore($1, $2, $3) as r`,
      [saisie(z.string().min(1).max(64), famille), saisie(Id, objetId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Reposter le courriel d'une notification dont le canal a échoué. */
  async notificationReposter(db: Requete, envoiId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.notification_reposter($1, $2) as r`,
      [saisie(Id, envoiId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Reprogrammer, aujourd'hui, une descente d'offre refusée. */
  async descenteReprogrammer(db: Requete, licenceId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.descente_reprogrammer($1, $2) as r`,
      [saisie(Id, licenceId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Clore, par une décision signée, une descente d'offre refusée. */
  async descenteClore(db: Requete, licenceId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.descente_clore($1, $2) as r`,
      [saisie(Id, licenceId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Rejouer une licence (PME) ou une comptabilité (cabinets) que le passage du jour a laissée en erreur. */
  async facturationRejouer(db: Requete, perimetre: string, objetId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.facturation_rejouer($1, $2, $3) as r`,
      [saisie(z.enum(["pme", "cabinets"]), perimetre), saisie(Id, objetId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Accorder un délai exceptionnel à une demande due : écrit, daté, signé, en ajout seul. */
  async demandeProlonger(db: Requete, demandeId: string, jusquAu: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.demande_prolonger($1, $2::date, $3) as r`,
      [saisie(Id, demandeId), saisie(Jour, jusquAu), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Constater un virement reçu pour un relevé, quel qu'en soit le montant : complet, partiel ou excédent. */
  async virementConstater(
    db: Requete,
    releveId: string,
    montant: string,
    le: string,
    reference: string,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.virement_constater($1, $2::numeric, $3::date, $4, $5) as r`,
      [
        saisie(Id, releveId),
        saisie(Montant, montant),
        saisie(Jour, le),
        saisie(Motif, reference),
        saisie(Motif, motif),
      ],
    );
    return rows[0]!.r;
  },

  /** Retirer une demande impayée : son paiement devient « remplacé » ; une demande payée est refusée. */
  async demandeRetirer(db: Requete, demandeId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.demande_retirer($1, $2) as r`,
      [saisie(Id, demandeId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Résilier une licence qu'aucune société ne sert, par la règle du titulaire ; ses demandes impayées se retirent. */
  async licenceResilier(db: Requete, licenceId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.licence_resilier($1, $2) as r`,
      [saisie(Id, licenceId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Prolonger l'essai ouvert d'une licence jusqu'au jour donné : écrit, daté, signé, en ajout seul. */
  async essaiProlonger(db: Requete, licenceId: string, jusquAu: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.essai_prolonger($1, $2::date, $3) as r`,
      [saisie(Id, licenceId), saisie(Jour, jusquAu), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Désigner la société d'une licence que le passage n'a pu facturer faute de société. */
  async licenceRattacher(db: Requete, licenceId: string, societeId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.licence_rattacher($1, $2, $3) as r`,
      [saisie(Id, licenceId), saisie(Id, societeId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Ouvrir la licence d'une société qui n'en porte aucune (bloquée tant qu'elle n'en a pas, S23). */
  async licenceOuvrir(db: Requete, societeId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.licence_ouvrir($1, $2) as r`,
      [saisie(Id, societeId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Désigner un autre titulaire quand l'actuel ne peut être nommé sur aucune facture. */
  async licenceDesignerTitulaire(
    db: Requete,
    licenceId: string,
    titulaireId: string,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.licence_designer_titulaire($1, $2, $3) as r`,
      [saisie(Id, licenceId), saisie(Id, titulaireId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Demander le relevé d'un mois que la fenêtre de rattrapage avait laissé passer. */
  async echeanceDemander(db: Requete, cabinetId: string, periode: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.echeance_demander($1, $2::date, $3) as r`,
      [saisie(Id, cabinetId), saisie(Jour, periode), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Passer en pertes une échéance de cabinet hors fenêtre : un acte signé, motivé, en ajout seul. */
  async echeancePasserEnPertes(db: Requete, cabinetId: string, periode: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.echeance_passer_en_pertes($1, $2::date, $3) as r`,
      [saisie(Id, cabinetId), saisie(Jour, periode), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Repasser ce qu'une coupure du périmètre a laissé (le même passage que le robot). */
  async facturationRattraper(db: Requete, perimetre: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.facturation_rattraper($1, $2) as r`,
      [saisie(z.enum(["pme", "cabinets"]), perimetre), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Envoyer une fois un courriel de facture que la préférence de la personne avait arrêté. */
  async courrielTransmettre(db: Requete, envoiId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.courriel_transmettre($1, $2) as r`,
      [saisie(Id, envoiId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /**
   * Décider si la catégorie du courriel d'un envoi abandonné passe outre les préférences : datée, motivée, en
   * ajout seul. La catégorie se lit en base, par le code de l'envoi (jamais un nom de gabarit ici).
   */
  async reglerTransactionnel(db: Requete, envoiId: string, passerOutre: boolean, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.transactionnel_regler(plateforme.transactionnel_categorie_du_courriel($1), $2, $3) as r`,
      [saisie(Id, envoiId), saisie(z.boolean(), passerOutre), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Clore une notification de paiement inconnue : l'argent est constaté, ou rien n'a été débité. */
  async notificationInconnueClasser(
    db: Requete,
    notificationId: string,
    decision: string,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.notification_inconnue_classer($1, $2, $3) as r`,
      [
        saisie(Id, notificationId),
        saisie(z.enum(["constatee", "sans_argent"]), decision),
        saisie(Motif, motif),
      ],
    );
    return rows[0]!.r;
  },

  /** Renvoyer le courriel d'une facture de société : une fois par facture dans la fenêtre. */
  async renvoyerFacture(db: Requete, factureId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.facture_renvoyer($1, $2) as r`,
      [saisie(Id, factureId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /**
   * Un avoir MANUEL sur une facture émise : la base refuse sans raison, au-delà du reste, pour
   * un motif déjà crédité. Aucun autre chemin n'en émet. Un montant absent vaut tout ce qui reste ;
   * un montant qui ne se lit pas se refuse, il ne devient jamais « tout ce qui reste ».
   */
  async emettreAvoir(
    db: Requete,
    factureId: string,
    raison: string,
    montantHt: string | number | null,
    choix: {
      erreur_de_notre_part: boolean;
      suite: string | null;
      arret_le: string | null;
      correction?: unknown;
    },
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.avoir_emettre($1, $2, $3::numeric, $4, $5, $6::date, $7::jsonb) as r`,
      [
        saisie(Id, factureId),
        saisie(Motif, raison),
        montantHt == null ? null : saisie(Montant, String(montantHt)),
        saisie(z.boolean(), choix.erreur_de_notre_part),
        saisie(SuiteALEmission.nullable(), choix.suite),
        saisie(Jour.nullable(), choix.arret_le),
        choix.correction == null ? null : JSON.stringify(saisie(Correction, choix.correction)),
      ],
    );
    return rows[0]!.r;
  },

  /** La facture neuve telle qu'elle serait : l'identité du dossier, l'offre corrigée, le reste à régler. */
  async remplacementLire(
    db: Requete,
    factureId: string,
    erreurDeNotrePart: boolean,
    correction: unknown,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.remplacement_lire($1, $2, $3::jsonb) as r`,
      [
        saisie(Id, factureId),
        saisie(z.boolean(), erreurDeNotrePart),
        correction == null ? null : JSON.stringify(saisie(Correction, correction)),
      ],
    );
    return rows[0]!.r;
  },

  /** Le hors-taxe des jours non servis si la période de cette facture s'arrête ce jour-là. */
  async creditALArret(db: Requete, factureId: string, arretLe: string) {
    const { rows } = await db.query<{ ht: string }>(
      `select plateforme.credit_a_l_arret($1, $2::date)::text as ht`,
      [saisie(Id, factureId), saisie(Jour, arretLe)],
    );
    return rows[0]!.ht;
  },

  /** Dire si l'abonnement continue ou s'arrête, pour un avoir émis sans ce choix sur une période en cours. */
  async avoirSuiteDire(
    db: Requete,
    avoirId: string,
    suite: string,
    arretLe: string | null,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.avoir_suite_dire($1, $2, $3::date, $4) as r`,
      [
        saisie(Id, avoirId),
        saisie(SuiteDeLAvoir, suite),
        saisie(Jour.nullable(), arretLe),
        saisie(Motif, motif),
      ],
    );
    return rows[0]!.r;
  },

  /** La seconde personne valide la demande d'avoir d'une autre (double validation ouverte). */
  async validerAvoir(db: Requete, demandeId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.avoir_valider($1, $2) as r`,
      [saisie(Id, demandeId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Refuser la demande d'avoir d'un autre, ou retirer la sienne. */
  async refuserAvoir(db: Requete, demandeId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.avoir_refuser($1, $2) as r`,
      [saisie(Id, demandeId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Les demandes d'avoir ouvertes, avec ce qu'un second opérateur doit savoir pour trancher. */
  async avoirsAValider(db: Requete) {
    const { rows } = await db.query(
      `select demande_id, facture, societe, raison, suite, arret_le::text, demandee_par,
              demandee_par_moi
         from plateforme.avoirs_a_valider_lire()`,
    );
    return rows;
  },

  /** À partir de quel montant un avoir attend un second opérateur. */
  async secondePersonne(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.seconde_personne_lire() as r`,
    );
    return rows[0]!.r;
  },

  async reglerSecondePersonne(db: Requete, des: string | null, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.seconde_personne_regler($1::numeric, $2) as r`,
      [saisie(Montant.nullable(), des), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Les annonces de changement de prix, la plus lointaine d'abord. */
  async annoncesDePrix(db: Requete) {
    const { rows } = await db.query(
      `select grille_id, effective_from::text, a_annoncer_avant::text, annoncee_le::text,
              destinataires, erreurs, restants, en_retard
         from plateforme.annonces_de_prix_lire()`,
    );
    return rows;
  },

  /** Reprendre l'annonce d'un changement de prix : idempotent, jamais d'envoi hors application. */
  async reprendreAnnonceDePrix(db: Requete, grilleId: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.annonce_de_prix_reprendre($1) as r`,
      [saisie(Id, grilleId)],
    );
    return rows[0]!.r;
  },

  /**
   * L'émission automatique : pour chaque périmètre (cabinets, PME), la décision
   * en vigueur, qui l'a prise, le dernier passage.
   */
  async reglageFacturationAuto(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.facturation_auto_etat() as r`,
    );
    return rows[0]?.r ?? null;
  },

  /** La tour ouvre ou coupe un périmètre de l'émission : daté, motivé, en ajout seul. */
  async reglerFacturationAuto(
    db: Requete,
    perimetre: string,
    actif: boolean,
    rattrapageMois: number,
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.facturation_auto_regler($1, $2, $3, $4) as r`,
      [perimetre, actif, rattrapageMois, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** Les fonctions du produit que la tour tient : pour chacune, la décision en vigueur. */
  async fonctions(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(`select plateforme.fonctions_etat() as r`);
    return rows[0]?.r ?? {};
  },

  /** La tour allume ou éteint une fonction : daté, motivé, en ajout seul. */
  async reglerFonction(db: Requete, fonction: string, actif: boolean, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.fonction_regler($1, $2, $3) as r`,
      [fonction, actif, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** Les questions à Malica : le réglage en vigueur, ce qui est donné, l'usage et le coût du mois. */
  async questions(db: Requete): Promise<QuestionsDeLaTour> {
    const { rows } = await db.query<{ r: QuestionsDeLaTour }>(
      `select plateforme.questions_de_la_tour() as r`,
    );
    return rows[0]!.r;
  },

  /** Les nombres par offre, l'essai, les comptabilités et les lots : daté, motivé, en ajout seul. */
  async reglerQuestions(db: Requete, reglage: ReglageDesQuestions, motif: string): Promise<void> {
    await db.query(`select plateforme.questions_regler($1, $2, $3, $4, $5)`, [
      JSON.stringify(reglage.parOffre),
      reglage.essai,
      reglage.comptabilite,
      JSON.stringify(reglage.lots),
      motif,
    ]);
  },

  async donnerQuestions(
    db: Requete,
    tenantId: string,
    nombre: number,
    chaqueMois: boolean,
    motif: string,
  ): Promise<void> {
    await db.query(`select plateforme.questions_donner($1, $2, $3, $4)`, [
      tenantId,
      nombre,
      chaqueMois,
      motif,
    ]);
  },

  /** Arrêter ce qui a été donné : ce qui reste ne sert plus. */
  async arreterDonDeQuestions(db: Requete, donId: string, motif: string): Promise<void> {
    await db.query(`select plateforme.questions_don_arreter($1, $2)`, [donId, motif]);
  },

  /**
   * Ce que la lecture peut envoyer à un fournisseur extérieur : `aucun`, `texte`,
   * `texte_et_image`. `tenantId` nul règle le défaut de la plateforme ; `niveau` nul rend une
   * organisation à ce défaut. Daté, motivé, en ajout seul. Rend le niveau désormais en vigueur.
   */
  async reglerEnvoiDeLaLecture(
    db: Requete,
    tenantId: string | null,
    niveau: string | null,
    motif: string,
  ): Promise<NiveauDEnvoi> {
    const { rows } = await db.query<{ r: NiveauDEnvoi }>(
      `select plateforme.envoi_lecture_regler($1, $2, $3) as r`,
      [tenantId, niveau, motif],
    );
    return rows[0]!.r;
  },

  /** Les rappels d'adresse et le plafond de comptes par provenance (`auth.reglages_de_l_adresse`). */
  async reglageDeLAdresse(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>("select plateforme.adresse_reglage() as r");
    return rows[0]!.r;
  },

  /** La tour les règle : daté, motivé, en ajout seul. */
  async reglerLAdresse(db: Requete, rappelsJours: number[], comptesParJour: number, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      "select plateforme.adresse_regler($1::integer[], $2, $3) as r",
      [rappelsJours, comptesParJour, motif],
    );
    return rows[0]!.r;
  },

  /**
   * La passe de nuit : le réglage en vigueur, et l'état du relecteur de nuit
   * avec son libellé dans la langue demandée (le français à défaut).
   */
  async reglageRelectureNuit(db: Requete, locale: string) {
    const { rows } = await db.query<{ reglage: unknown; compte: unknown }>(
      `select (select to_jsonb(r) - 'decide_par' from plateforme.reglages_relecture_nuit r
                order by r.decide_le desc, r.id desc limit 1) as reglage,
              (select jsonb_build_object('code', v.code, 'actif', v.actif, 'motif', v.motif,
                                         'decide_le', v.decide_le,
                                         'libelle', coalesce(l.value, f.value, v.code))
                 from identity.comptes_de_service_v v
                 left join ref_labels_v l on l.ns = 'compte_de_service' and l.key = v.code
                                         and l.locale = $1
                 left join ref_labels_v f on f.ns = 'compte_de_service' and f.key = v.code
                                         and f.locale = 'fr'
                order by v.code limit 1) as compte`,
      [locale],
    );
    return { reglage: rows[0]?.reglage ?? null, compte: rows[0]?.compte ?? null };
  },

  /** La tour règle la passe de nuit : daté, motivé, en ajout seul. */
  async reglerRelectureNuit(
    db: Requete,
    r: {
      actif: boolean;
      fenetreDebut: string;
      fenetreFin: string;
      plafondUsd24hPlateforme: string;
      plafondUsd24hDossier: string;
      relecturesMax24hDossier: number;
      partMaxPlafondMensuel: string;
      alerteRetardNuits: number;
    },
    motif: string,
  ) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.relecture_nuit_regler($1, $2::time, $3::time, $4::numeric, $5::numeric,
                                                $6, $7::numeric, $8, $9) as r`,
      [
        r.actif,
        r.fenetreDebut,
        r.fenetreFin,
        r.plafondUsd24hPlateforme,
        r.plafondUsd24hDossier,
        r.relecturesMax24hDossier,
        r.partMaxPlafondMensuel,
        r.alerteRetardNuits,
        motif,
      ],
    );
    return rows[0]?.r ?? null;
  },

  /** La tour active ou révoque un compte de service, sans déploiement : motivé, en ajout seul. */
  async reglerCompteDeService(db: Requete, code: string, actif: boolean, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select identity.compte_de_service_regler($1, $2, $3) as r`,
      [code, actif, motif],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * Ce que la passe de nuit a fait, par dossier et par jour local du dossier
   * (`plateforme.relectures_de_nuit_v`), et les derniers passages avec leur
   * raison d'arrêt. Les bornes ne sont qu'une borne d'affichage.
   */
  async relecturesDeNuit(db: Requete) {
    const [lignes, passages] = await Promise.all([
      db.query(
        `select jour, tenant_id, dossier, retenues, ecartees, abstentions, pannes, epuisees,
                en_attente, plus_ancienne_nuits, en_retard, cout_usd::text as cout_usd, sans_cout
           from plateforme.relectures_de_nuit_v
          order by jour desc nulls first, dossier
          limit 200`,
      ),
      db.query(
        `select id, ouvert_le, raison, ferme_le, compteurs
           from plateforme.passages_de_nuit_v
          order by ouvert_le desc
          limit 20`,
      ),
    ]);
    return { lignes: lignes.rows, passages: passages.rows };
  },

  /** L'émetteur des factures en vigueur, ou `null` tant qu'aucun n'est désigné. */
  async emetteur(db: Requete) {
    const { rows } = await db.query<{ r: unknown }>(`select plateforme.emetteur_en_vigueur() as r`);
    return rows[0]?.r ?? null;
  },

  /**
   * Qui appartient à une organisation, et qui est titulaire de sa licence
   * (4 novembre 2026) : en lecture, pour la plateforme seule. Sans cela, la
   * Tour refusait de confier une société « déjà dirigée » sans dire par qui.
   */
  async membresDeLOrganisation(db: Requete, organisationId: string) {
    const { rows } = await db.query(
      `select user_id, email, nom, role, depuis::text, titulaire_licence
         from public.plateforme_organisation_membres($1)`,
      [organisationId],
    );
    return rows;
  },

  /**
   * Confier une société SANS AUCUN membre à son premier dirigeant, un compte
   * existant (4 novembre 2026) : sa licence naît à son nom. Une société qui a
   * déjà des membres ne se confie pas — ses dirigeants invitent.
   */
  async confierOrganisation(db: Requete, organisationId: string, email: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select public.plateforme_organisation_confier($1, $2) as r`,
      [organisationId, email],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * Archiver une organisation, motif à l'appui : rien ne s'efface (R7), son
   * mandat et l'accès de son cabinet se terminent, son matricule redevient
   * libre. L'émetteur des factures en vigueur ne s'archive pas.
   */
  async archiverOrganisation(db: Requete, organisationId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select public.plateforme_organisation_archiver($1, $2) as r`,
      [organisationId, motif],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * Réactiver une société archivée, motif à l'appui : elle recompte dans les sociétés et les places
   * de sa licence. Le mandat et l'accès de son cabinet, terminés à l'archivage, ne reviennent pas.
   * Idempotent : une société qui n'est pas archivée reste telle qu'elle est.
   */
  async reactiverOrganisation(db: Requete, organisationId: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select public.plateforme_organisation_reactiver($1, $2) as r`,
      [organisationId, motif],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * Les sociétés archivées, de la plus récemment archivée : `clients` ne les montre plus, et sans
   * cette liste il n'y aurait aucun endroit d'où les réactiver. Comme `clients`, la lecture passe
   * par la RLS de l'appelant et porte `(select app.is_platform())`. `archivee_le` reste un instant :
   * il part en ISO 8601, que tout navigateur lit.
   */
  async societesArchivees(db: Requete): Promise<SocieteArchiveeDeLaTour[]> {
    const { rows } = await db.query<SocieteArchiveeDeLaTour>(
      `select o.id, o.name as nom, o.legal_id as matricule, o.jurisdiction as juridiction,
              o.archived_at as archivee_le, o.archived_reason as motif
         from identity.organizations o
        where o.kind = 'pme' and o.archived_at is not null and (select app.is_platform())
        order by o.archived_at desc, o.id`,
    );
    return rows;
  },

  /**
   * Qui a l'accès total à toutes les organisations (décision du 5 novembre
   * 2026) : depuis quand, pourquoi, et qui l'a donné.
   */
  async accesTotal(db: Requete) {
    const { rows } = await db.query(
      // `depuis` reste un instant : il part en ISO 8601, que tout navigateur lit.
      `select user_id, email, nom, depuis, motif, par_email, operateur
         from plateforme.acces_total_en_vigueur()`,
    );
    return rows;
  },

  /** Le journal d'audit de la tour : les trois journaux de la plateforme, lus ensemble, du plus récent. */
  async journal(
    db: Requete,
    avant: RepereDeLaTour | null,
    limite: number,
    prefixe: string | null,
  ): Promise<LigneDuJournalDeLaTour[]> {
    const repere = saisie(Repere, avant);
    const { rows } = await db.query<LigneDuJournalDeLaTour>(
      `select ${instantExact("j.le")} as le, j.id, j.source, j.action, j.par_email, j.par_nom,
              j.objet, j.motif, j.detail
         from plateforme.journal_lire($1::timestamptz, $2::int, $3::text, $4::uuid)
              with ordinality j
        order by j.ordinality`,
      [
        repere?.le ?? null,
        saisie(TailleDePage, limite),
        prefixe === null ? null : saisie(z.string().trim().max(80), prefixe),
        repere?.id ?? null,
      ],
    );
    return rows;
  },

  /** Les textes de courriel en vigueur, par clé et par langue, avec le nombre de leurs versions. */
  async gabarits(db: Requete): Promise<GabaritDeLaTour[]> {
    const { rows } = await db.query<GabaritDeLaTour>(
      `select cle, locale, texte, depuis::text as depuis, versions from plateforme.gabarits_lire()`,
    );
    return rows;
  },

  /** Les opérateurs de la plateforme : depuis quand, par qui, avec ou sans accès total. */
  async operateurs(db: Requete): Promise<OperateurDeLaTour[]> {
    const { rows } = await db.query<OperateurDeLaTour>(
      `select user_id, email, nom, depuis, par_email, note, acces_total from plateforme.operateurs_lire()`,
    );
    return rows;
  },

  /** Le catalogue des références : la base filtre, pagine et dit la confiance de chaque ligne. */
  async catalogue(db: Requete, filtre: FiltreDuCatalogue): Promise<CatalogueDeLaTour> {
    const f = saisie(
      z.object({
        juridiction: z.string().trim().min(1).max(10).optional(),
        confiance: z.string().max(20).optional(),
        recherche: z.string().trim().max(80).optional(),
        limite: z.number().int().min(1).max(500).optional(),
        decalage: z.number().int().min(0).max(100_000).optional(),
      }),
      filtre,
    );
    const { rows } = await db.query<{ r: CatalogueDeLaTour }>(
      `select plateforme.catalogue_lire($1, $2, $3, $4, $5) as r`,
      [
        f.juridiction ?? null,
        f.confiance ?? null,
        f.recherche ?? null,
        f.limite ?? 100,
        f.decalage ?? 0,
      ],
    );
    return rows[0]!.r;
  },

  /** Voir un client sans le devenir : en nombres, motif obligatoire, la consultation s'inscrit au journal. */
  async consulterUnClient(
    db: Requete,
    organisationId: string,
    motif: string,
  ): Promise<ClientVuParLeSupport> {
    const { rows } = await db.query<{ r: ClientVuParLeSupport }>(
      `select plateforme.support_consulter($1, $2) as r`,
      [saisie(Id, organisationId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Les lectures qui attendent au-delà du seuil d'alerte (la vue se garde elle-même). */
  async lecturesEnAttente(db: Requete): Promise<LectureEnAttente[]> {
    const { rows } = await db.query<LectureEnAttente>(
      `select tenant_id, dossier, etat, motif, pieces, plus_ancienne_min, seuil_min, alerte
         from plateforme.lectures_en_souffrance_v
        order by alerte desc, plus_ancienne_min desc, dossier`,
    );
    return rows;
  },

  /** Le chemin d'une pièce dans la lecture, sans montant ; la consultation s'inscrit au journal. */
  async parcoursDUnePiece(
    db: Requete,
    reference: string,
    motif: string,
  ): Promise<ParcoursDUnePiece> {
    const { rows } = await db.query<{ r: ParcoursDUnePiece }>(
      `select plateforme.piece_parcours($1, $2) as r`,
      [saisie(Reference, reference), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  async seuilsDeLecture(db: Requete, organisationId: string): Promise<SeuilDeLecture[]> {
    const { rows } = await db.query<{ r: SeuilDeLecture[] }>(
      `select plateforme.seuils_lire($1) as r`,
      [saisie(Id, organisationId)],
    );
    return rows[0]!.r;
  },

  /** Plus exigeant que le seuil général, jamais moins : la base le refuse. `null` retire le seuil propre. */
  async reglerSeuilDeLecture(
    db: Requete,
    organisationId: string,
    code: string,
    valeur: string | null,
    motif: string,
  ): Promise<SeuilDeLecture[]> {
    const { rows } = await db.query<{ r: SeuilDeLecture[] }>(
      `select plateforme.seuil_regler($1, $2, $3::numeric, $4) as r`,
      [
        saisie(Id, organisationId),
        saisie(Motif, code),
        valeur === null ? null : saisie(Taux, valeur),
        saisie(Motif, motif),
      ],
    );
    return rows[0]!.r;
  },

  async depenseIaDuMois(db: Requete): Promise<DepenseIaDuMois> {
    const { rows } = await db.query<{ r: DepenseIaDuMois }>(
      `select plateforme.depense_ia_du_mois() as r`,
    );
    return rows[0]!.r;
  },

  /** Ce qui part vers un modèle extérieur : le réglage commun, et les dossiers réglés à part. */
  async envois(db: Requete): Promise<EnvoisALEtranger> {
    const { rows } = await db.query<{ r: EnvoisALEtranger }>(
      `select plateforme.envois_lire() as r`,
    );
    return rows[0]!.r;
  },

  /**
   * Combien de matricules un cabinet vérifie par jour, et combien de sociétés déjà inscrites il y
   * rencontre. `cabinetId` nul règle le défaut ; des plafonds nuls y rendent un cabinet.
   */
  async reglerVerifications(
    db: Requete,
    cabinetId: string | null,
    parJour: number | null,
    decouvertes: number | null,
    motif: string,
  ): Promise<PlafondsDeVerification> {
    const { rows } = await db.query<{ r: PlafondsDeVerification }>(
      `select plateforme.verification_matricules_regler($1, $2, $3, $4) as r`,
      [
        cabinetId === null ? null : saisie(Id, cabinetId),
        parJour === null ? null : saisie(Verifications, parJour),
        decouvertes === null ? null : saisie(Verifications, decouvertes),
        saisie(Motif, motif),
      ],
    );
    return rows[0]!.r;
  },

  async plafondsPropres(db: Requete): Promise<PlafondPropre[]> {
    const { rows } = await db.query<{ r: PlafondPropre[] }>(
      `select plateforme.plafonds_propres_lire() as r`,
    );
    return rows[0]!.r;
  },

  async reglerPlafondPropre(
    db: Requete,
    organisationId: string,
    plafondUsd: string,
    motif: string,
  ): Promise<PlafondPropre[]> {
    const { rows } = await db.query<{ r: PlafondPropre[] }>(
      `select plateforme.plafond_propre_regler($1, $2::numeric, $3) as r`,
      [saisie(Id, organisationId), saisie(Montant, plafondUsd), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  async retirerPlafondPropre(
    db: Requete,
    organisationId: string,
    motif: string,
  ): Promise<PlafondPropre[]> {
    const { rows } = await db.query<{ r: PlafondPropre[] }>(
      `select plateforme.plafond_propre_retirer($1, $2) as r`,
      [saisie(Id, organisationId), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Trente jours de réponses jugées et de contrôles, en nombres : les conversations restent chez leur auteur. */
  async qualiteDeLAssistant(db: Requete): Promise<QualiteDeLAssistant> {
    const { rows } = await db.query<{ r: QualiteDeLAssistant }>(
      `select plateforme.assistant_qualite() as r`,
    );
    return rows[0]!.r;
  },

  async requisitions(db: Requete): Promise<RequisitionDeLaTour[]> {
    const { rows } = await db.query<{ r: RequisitionDeLaTour[] }>(
      `select plateforme.requisitions_lire() as r`,
    );
    return rows[0]!.r;
  },

  async deposerRequisition(db: Requete, demande: unknown): Promise<RequisitionDeLaTour[]> {
    const d = saisie(DemandeDeRequisition, demande);
    const { rows } = await db.query<{ r: RequisitionDeLaTour[] }>(
      `select plateforme.requisition_deposer($1, $2, $3, $4, $5, $6::date) as r`,
      [d.organisationId, d.autorite, d.reference, d.portee, d.motif, d.closeLe],
    );
    return rows[0]!.r;
  },

  async signerRequisition(db: Requete, id: string): Promise<RequisitionDeLaTour[]> {
    const { rows } = await db.query<{ r: RequisitionDeLaTour[] }>(
      `select plateforme.requisition_signer($1) as r`,
      [saisie(Id, id)],
    );
    return rows[0]!.r;
  },

  /** Remettre l'inventaire. La base exige les deux signatures et inscrit la remise au journal du client. */
  async servirRequisition(db: Requete, id: string): Promise<RequisitionServie> {
    const { rows } = await db.query<{ r: RequisitionServie }>(
      `select plateforme.servir_requisition($1) as r`,
      [saisie(Id, id)],
    );
    return rows[0]!.r;
  },

  async etablissements(db: Requete, organisationId: string): Promise<EtablissementDeLaTour[]> {
    const { rows } = await db.query<{ r: EtablissementDeLaTour[] }>(
      `select plateforme.etablissements_lire($1) as r`,
      [saisie(Id, organisationId)],
    );
    return rows[0]!.r;
  },

  async fermerEtablissement(
    db: Requete,
    id: string,
    motif: string,
  ): Promise<{ archive: boolean; pieces: number }> {
    const { rows } = await db.query<{ r: { archive: boolean; pieces: number } }>(
      `select plateforme.etablissement_fermer($1, $2) as r`,
      [saisie(Id, id), saisie(Motif, motif)],
    );
    return rows[0]!.r;
  },

  /** Accorder l'accès total à un opérateur (soi compris), motif à l'appui : journalisé. */
  async accorderAccesTotal(db: Requete, email: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.acces_total_accorder($1, $2) as r`,
      [email, motif],
    );
    return rows[0]?.r ?? null;
  },

  /** Retirer l'accès total, motif à l'appui : journalisé, en ajout seul. */
  async retirerAccesTotal(db: Requete, personne: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.acces_total_retirer($1, $2) as r`,
      [personne, motif],
    );
    return rows[0]?.r ?? null;
  },

  async chercherOrganisations(db: Requete, texte: string) {
    const { rows } = await db.query(
      `select organisation_id, nom, matricule, juridiction, devise
         from plateforme.organisations_chercher($1)`,
      [texte],
    );
    return rows;
  },

  async designerEmetteur(db: Requete, organisationId: string, valideDes: string, motif: string) {
    const { rows } = await db.query<{ r: unknown }>(
      `select plateforme.emetteur_designer($1, $2::date, $3) as r`,
      [organisationId, valideDes, motif],
    );
    return rows[0]?.r ?? null;
  },

  /**
   * Le calendrier d'une juridiction : les jours de repos et la règle de
   * report, les jours fériés, et les reports qu'ALGORIA a publiés pour tous.
   */
  async calendrier(db: Requete, juridiction: string) {
    const { rows } = await db.query<{ r: Record<string, unknown> }>(
      `select plateforme.calendrier_lire($1) as r`,
      [juridiction],
    );
    const r = rows[0]?.r ?? {};
    const regle = r["regle"] as
      { joursRepos: number[]; reportJourOuvrable: boolean; source: string } | null | undefined;
    return {
      regle: regle
        ? {
            joursRepos: (regle.joursRepos ?? []).map(Number),
            reportJourOuvrable: Boolean(regle.reportJourOuvrable),
            source: String(regle.source),
          }
        : null,
      joursFeries: ((r["joursFeries"] as Array<Record<string, unknown>> | undefined) ?? []).map(
        (f) => ({
          id: String(f["id"]),
          mois: f["mois"] == null ? null : Number(f["mois"]),
          jour: f["jour"] == null ? null : Number(f["jour"]),
          le: (f["le"] as string | null) ?? null,
          libelle: String(f["libelle"]),
          source: String(f["source"]),
        }),
      ),
      reports: ((r["reports"] as Array<Record<string, unknown>> | undefined) ?? []).map((x) =>
        versReport({ ...x, origine: "report_algoria" }),
      ),
      obligations: ((r["obligations"] as Array<Record<string, unknown>> | undefined) ?? [])
        .map((o) => ({
          code: String(o["code"]),
          libelle: String(o["libelle"]),
          periodicite: String(o["periodicite"]),
        }))
        .sort((a, b) => a.libelle.localeCompare(b.libelle)),
    };
  },

  /** Un jour férié : fixe (mois et jour) ou daté (`le`). Sourcé, toujours. */
  async poserJourFerie(
    db: Requete,
    input: {
      juridiction: string;
      mois: number | null;
      jour: number | null;
      le: string | null;
      libelle: string;
      source: string;
    },
  ): Promise<{ id: string }> {
    const { rows } = await db.query<{ r: { id: string } }>(
      `select plateforme.jour_ferie_poser($1, $2::smallint, $3::smallint, $4::date, $5, $6) as r`,
      [input.juridiction, input.mois, input.jour, input.le, input.libelle, input.source],
    );
    const id = rows[0]?.r.id;
    if (!id) throw new Error("jour_ferie.non_pose");
    return { id };
  },

  async retirerJourFerie(db: Requete, id: string, motif: string): Promise<{ id: string }> {
    await db.query(`select plateforme.jour_ferie_retirer($1, $2) as r`, [id, motif]);
    return { id };
  },

  /** Un report qui vaut pour toute la juridiction : un communiqué, une prorogation. */
  async publierReport(
    db: Requete,
    input: {
      juridiction: string;
      code: string;
      periode: string;
      nouvelleDate: string;
      motif: string;
      source: string;
    },
  ): Promise<{ id: string }> {
    const { rows } = await db.query<{ r: { id: string } }>(
      `select plateforme.report_publier($1, $2, $3, $4::date, $5, $6) as r`,
      [input.juridiction, input.code, input.periode, input.nouvelleDate, input.motif, input.source],
    );
    const id = rows[0]?.r.id;
    if (!id) throw new Error("report.non_publie");
    return { id };
  },

  async retirerReportPublie(db: Requete, id: string, motif: string): Promise<{ id: string }> {
    await db.query(`select plateforme.report_retirer($1, $2) as r`, [id, motif]);
    return { id };
  },
};
