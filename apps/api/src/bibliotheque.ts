/** Lecture du dossier transmis. Les autorisations restent dans les vues RLS. */
import { z } from "zod";
import type {
  DocumentComptable,
  StatutPapier,
  DossierComptable,
  ControlesComptables,
  MoisDuDossier,
} from "@malica/socle/ports/repositories";
import type { Dit } from "@malica/socle/phrase";
import { refusAvecValeurs } from "@malica/socle/refus-a-dire";
import { sensRetenuDeLaPiece } from "@malica/socle/sens-de-la-piece";
import { depuisUniteMineure } from "@malica/socle/somme-decimale";
import type { Requete } from "./db.ts";
import { JOINTURE_DE_LA_DECLARATION } from "./depots/declaration.ts";
import { lireLaSaisie, refusMetier } from "./depots/refus-metier.ts";
import {
  COLONNES_DU_SUIVI,
  EST_ACCOMPAGNANTE,
  EST_JOINTE,
  statutAuCabinet,
} from "./depots/suivi.ts";
import {
  tiersRetenu,
  totalRetenu,
  valeursRetenuesDesPieces,
  type ValeursRetenues,
} from "./depots/valeurs-retenues.ts";

const Id = z.string().guid();
const Periode = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .nullable();
const Choix = z.array(Id).min(1).max(2000);

/** Une borne de restitution, pas une troncature silencieuse. */
const MAX_DOCUMENTS = 2000;
const tropDeDocuments = (cle: string) =>
  refusMetier(refusAvecValeurs(cle, { max: String(MAX_DOCUMENTS) }));

/*
 * ======================================== LE MOIS D'UN DOCUMENT, ET SON FUSEAU
 *
 * Une déclaration déposée se range au mois qu'elle déclare. Tout autre document
 * se range au mois de SA date quand la lecture l'a établie : une facture de
 * janvier transmise en mars appartient à janvier, et c'est la même date de
 * référence que l'analyse retient pour ses paramètres (`scan/analyse.ts`,
 * `dateRef`). À défaut, au mois de sa réception.
 *
 * La réception est un instant ; son mois dépend du fuseau. Celui-ci est celui
 * de la personne (`notif.preferences.fuseau`), jamais un fuseau écrit ici
 * (R4). Une personne sans préférence reçoit le défaut LIVRÉ de cette colonne,
 * inscrit dans sa ligne — visible et modifiable (R10), comme le fait déjà
 * `notif.remettre`.
 *
 * `$3` porte ce fuseau dans les deux lectures qui partagent ce gabarit.
 *
 * La date dite par une personne, et celle de l'en-tête d'une pièce typée, passent avant la lecture
 * (`valeursRetenuesDesPieces`) : elles arrivent en deux tableaux, `$4` les pièces et `$5` les jours.
 */
const DATES_RETENUES = `left join unnest($4::uuid[], $5::text[]) as rd(piece_id, jour)
    on rd.piece_id = p.id`;
const DATE_DU_DOCUMENT = `case when rd.piece_id is not null then rd.jour
       when x.payload ->> 'document_date' ~ '^\\d{4}-\\d{2}-\\d{2}$'
       then x.payload ->> 'document_date' end`;
const DATE_DE_CLASSEMENT = `coalesce(dcl.fin, ${DATE_DU_DOCUMENT},
       to_char(p.created_at at time zone $3::text, 'YYYY-MM-DD'))`;

/**
 * Le tiers d'une pièce : l'émetteur tel qu'une personne l'a corrigé
 * (`app.emetteur_dit`), sinon tel que la dernière lecture l'a lu. Rien pour
 * une facture de vente : son émetteur est le dossier lui-même.
 *
 * Une seule règle pour la bibliothèque et la file du cabinet : le même
 * fournisseur doit se lire pareil dans les deux écrans.
 */
export const tiersDeLaPiece = (piece: string, payload: string) =>
  `case when ${piece}.document_kind = 'facture_vente' then null
       else nullif(btrim(coalesce(app.emetteur_dit(${piece}.id), ${payload} ->> 'issuer')), '') end`;

/** Le côté dit, et le côté proposé au cabinet : seulement pour un type rangé selon le sens. */
const COTE_DE_LA_PIECE = `left join lateral (
    select (array_agg(q.valeur order by q.decided_at desc) filter (where q.champ = 'sens'))[1] as dit,
           (array_agg(q.valeur order by q.decided_at desc)
              filter (where q.champ = 'sens_propose'))[1] as propose
      from precisions_v q
     where q.piece_id = p.id and q.champ in ('sens', 'sens_propose')
  ) c on dt.dossier_si_vente is not null`;

const DOCUMENTS = `select p.id, p.tenant_id as "tenantId", p.document_kind as type,
  p.status, p.created_at::text as "recuLe", p.sha256 as empreinte,
  (select parent.id from pieces_v parent where parent.id = p.source_piece_id
     and parent.tenant_id = p.tenant_id and parent.vis = 'partage') as "sourcePieceId",
  -- La devise de la PIÈCE, que son jugement a décidée (revue de #148) ; un
  -- jugement d'avant la devise de la pièce lisait celle du dossier.
  coalesce(a.normalisation ->> 'devise', o.currency) as devise, o.currency as "deviseDuDossier",
  d.exposant as "exposant",
  case when rd.piece_id is not null then rd.jour
       else nullif(x.payload ->> 'document_date', '') end as "dateDocument",
  ${DATE_DE_CLASSEMENT} as "dateDeClassement", dcl.declaration,
  ${tiersDeLaPiece("p", "x.payload")} as tiers,
  coalesce(nullif(x.payload -> 'references' ->> 'invoice_no', ''),
           nullif(x.payload -> 'references' ->> 'document_no', ''),
           nullif(x.payload -> 'references' ->> 'numero', ''),
           nullif(x.payload -> 'references' ->> 'reference', '')) as reference,
  case when a.normalisation ->> 'etat' in ('tranche', 'non_verifie') and a.extraction_id = x.id
       then a.normalisation -> 'montants' ->> 'ttc' end as "ttcMineur",
  -- Un reçu, un justificatif ou un document joint : visible, mais pas une pièce de plus.
  ${EST_ACCOMPAGNANTE} as accompagne,
  ${EST_JOINTE} as jointe,
  p.document_kind_statut as "statutDuType", x.payload ->> 'document_kind' as "sensLu",
  c.dit as "coteDit", c.propose as "cotePropose",
  p.cote_declare as "coteDeclare", dt.dossier_si_vente is not null as "selonLeSens"
  from pieces_v p
  left join ref.document_types dt on dt.code = p.document_kind
  ${JOINTURE_DE_LA_DECLARATION}
  join organizations_v o on o.id = p.tenant_id
  left join lateral (select id, payload from extractions_v x
                      where x.piece_id = p.id order by created_at desc, id desc limit 1) x on true
  left join lateral (select extraction_id, normalisation from capture.analyses a
                      where a.piece_id = p.id order by created_at desc, id desc limit 1) a on true
  ${COTE_DE_LA_PIECE}
  ${DATES_RETENUES}
  left join ref.devises d on d.code = coalesce(a.normalisation ->> 'devise', o.currency)`;

/** Ce qui dit de quel côté se range une pièce. */
interface CoteLu {
  type: string | null;
  statutDuType: string | null;
  sensLu: string | null;
  coteDit: string | null;
  cotePropose: string | null;
  /** Le côté déclaré à l'import (`capture.pieces.cote_declare`). */
  coteDeclare: string | null;
  /** Son type change de dossier selon le sens (`ref.document_types.dossier_si_vente`). */
  selonLeSens: boolean;
}

type LigneDocument = Omit<DocumentComptable, "montant" | "kind"> &
  CoteLu & {
    ttcMineur: string | null;
    /** L'exposant de la devise de la pièce (`ref.devises`) : celui de son unité mineure. */
    exposant: number | null;
    deviseDuDossier: string;
  };

type Retenues = ReadonlyMap<string, ValeursRetenues>;

/** `$4` et `$5` de `DATES_RETENUES`. */
const datesRetenues = (retenues: Retenues): [string[], Array<string | null>] => [
  [...retenues.keys()],
  [...retenues.values()].map((v) => v.date),
];

/** Les valeurs retenues des pièces transmises d'une société, version courante. */
async function retenuesDuDossier(db: Requete, clientId: string): Promise<Retenues> {
  const { rows } = await db.query<{ id: string }>(
    `select id from pieces_v where tenant_id = $1 and vis = 'partage' and remplacee_par is null`,
    [clientId],
  );
  return valeursRetenuesDesPieces(
    db,
    rows.map((r) => r.id),
  );
}

/** La même règle que la liste de la société : les deux rives rangent l'avoir au même endroit. */
const coteDeLaPiece = (l: CoteLu): DocumentComptable["kind"] =>
  l.selonLeSens
    ? (sensRetenuDeLaPiece({
        type: l.type,
        statut: l.statutDuType,
        coteDit: l.coteDit,
        cotePropose: l.cotePropose,
        lu: l.sensLu,
        coteDeclare: l.coteDeclare,
      })?.sens ?? null)
    : null;

/** Le fuseau de la personne connectée : sa préférence, ou le défaut livré inscrit chez elle. */
export async function fuseauDeLaPersonne(db: Requete): Promise<string> {
  await db.query(`select public.mes_preferences_ouvrir()`);
  const { rows } = await db.query<{ fuseau: string | null }>(
    `select fuseau from notif.preferences where user_id = auth.uid()`,
  );
  const fuseau = rows[0]?.fuseau;
  if (!fuseau)
    throw Object.assign(new Error("fuseau horaire absent des préférences de la personne"), {
      code: "22023",
    });
  return fuseau;
}

/**
 * Le montant TTC en unités de la devise de la pièce, à l'exposant de cette
 * devise (`ref.devises`) : celui qui a produit l'unité mineure à l'analyse.
 * Une seule source d'exposant (revue de #148 : `money.decimals`, celui du
 * pack, lisait une facture en euros au millième).
 */
function avecMontants(lignes: LigneDocument[], retenues: Retenues): DocumentComptable[] {
  return lignes.map((ligne) => {
    const {
      ttcMineur,
      exposant,
      statutDuType,
      sensLu,
      coteDit,
      cotePropose,
      coteDeclare,
      selonLeSens,
      deviseDuDossier,
      ...doc
    } = ligne;
    if (ttcMineur !== null && exposant === null)
      throw new Error(`devise inconnue du référentiel : ${doc.devise}`);
    const dites = retenues.get(doc.id);
    const juge = ttcMineur === null ? null : depuisUniteMineure(Number(ttcMineur), exposant!);
    const montant = totalRetenu(dites, juge);
    return {
      ...doc,
      // Le total de l'en-tête est dans la devise du dossier, pas dans celle du jugement.
      ...(montant !== juge ? { devise: deviseDuDossier } : {}),
      ...(dites && doc.type !== "facture_vente" ? { tiers: tiersRetenu(dites) } : {}),
      kind: coteDeLaPiece({
        type: doc.type,
        statutDuType,
        sensLu,
        coteDit,
        cotePropose,
        coteDeclare,
        selonLeSens,
      }),
      montant,
    };
  });
}

/**
 * Les pièces comptabilisées parmi celles-ci, pour ce cabinet : l'écriture qui les porte a été
 * acceptée au dernier import confirmé de son lot (`pieces_comptabilisees_v`). Une seule
 * lecture pour la bibliothèque et le tampon d'impression.
 */
export async function piecesComptabilisees(
  db: Requete,
  cabinetId: string,
  pieces: readonly string[],
): Promise<Set<string>> {
  if (pieces.length === 0) return new Set();
  const { rows } = await db.query<{ piece_id: string }>(
    `select piece_id from pieces_comptabilisees_v
      where cabinet_id = $1 and piece_id = any($2::uuid[])`,
    [cabinetId, pieces],
  );
  return new Set(rows.map((r) => r.piece_id));
}

/** La référence d'une écriture, tirée de son identifiant : « E- » et ses douze premiers chiffres. */
function referenceDEcriture(id: string): string {
  return `E-${id.replaceAll("-", "").slice(0, 12).toUpperCase()}`;
}

/**
 * L'écriture validée de chaque pièce : la dernière inscrite, ni contre-passée ni contre-passation,
 * avec le jour de sa validation (la revue, sinon l'inscription) dans le fuseau de la personne.
 * Une pièce sans écriture validée n'a pas de cachet de validation.
 */
export async function validationsDesPieces(
  db: Requete,
  pieces: readonly string[],
): Promise<Map<string, { reference: string; le: string }>> {
  if (pieces.length === 0) return new Map();
  const fuseau = await fuseauDeLaPersonne(db);
  const { rows } = await db.query<{ piece_id: string; id: string; le: string }>(
    `select distinct on (v.piece_id) v.piece_id, v.id,
            to_char(v.valide_le at time zone $2::text, 'DD/MM/YYYY') as le
       from (select app.version_courante(e.piece_id) as piece_id, e.id,
                    coalesce(e.reviewed_at, e.booked_at) as valide_le
               from ecritures_v e
              where e.piece_id is not null and e.nature = 'piece' and e.status = 'booked'
                and e.reverses_id is null
                and e.review_outcome is distinct from 'retourne'
                and not exists (select 1 from ecritures_v c where c.reverses_id = e.id)) v
      where v.piece_id = any($1::uuid[])
      order by v.piece_id, v.valide_le desc`,
    [pieces, fuseau],
  );
  return new Map(rows.map((r) => [r.piece_id, { reference: referenceDEcriture(r.id), le: r.le }]));
}

/**
 * Le dernier lot d'export de chaque pièce, pour ce cabinet : le numéro que Logiciel › Historique
 * montre. Une pièce sans écriture exportée n'a pas de lot.
 */
async function lotsDesPieces(
  db: Requete,
  cabinetId: string,
  pieces: readonly string[],
): Promise<Map<string, number>> {
  if (pieces.length === 0) return new Map();
  const { rows } = await db.query<{ piece_id: string; numero: number }>(
    `select distinct on (v.piece_id) v.piece_id, v.numero
       from (select app.version_courante(e.piece_id) as piece_id, x.numero
               from ecritures_exportees_v x
               join socle.ecritures e on e.id = x.ecriture_id
              where x.tenant_id = $1 and e.piece_id is not null) v
      where v.piece_id = any($2::uuid[])
      order by v.piece_id, v.numero desc`,
    [cabinetId, pieces],
  );
  return new Map(rows.map((r) => [r.piece_id, Number(r.numero)]));
}

/**
 * Le statut papier de ces pièces pour ce cabinet : le dernier fait inscrit
 * (`papier_des_pieces_v`) ; une pièce comptabilisée sans fait est « à classer ».
 */
async function papierDesPieces(
  db: Requete,
  cabinetId: string,
  pieces: readonly string[],
  comptabilisees: ReadonlySet<string>,
): Promise<Map<string, { papier: StatutPapier; papierLe: string | null }>> {
  const papier = new Map<string, { papier: StatutPapier; papierLe: string | null }>();
  if (pieces.length === 0) return papier;
  const { rows } = await db.query<{ piece_id: string; etat: "imprimee" | "classee"; le: Date }>(
    `select piece_id, etat, le from papier_des_pieces_v
      where cabinet_id = $1 and piece_id = any($2::uuid[])`,
    [cabinetId, pieces],
  );
  for (const r of rows)
    papier.set(r.piece_id, { papier: r.etat, papierLe: new Date(r.le).toISOString() });
  for (const id of comptabilisees)
    if (!papier.has(id)) papier.set(id, { papier: "a_classer", papierLe: null });
  return papier;
}

/**
 * Le mot du cabinet pour chaque document (Reçue · Vue · Corrigée · Retournée ·
 * Validée · Forcée), dérivé au Socle des mêmes faits que la file, et s'il est comptabilisé.
 */
async function avecStatuts(
  db: Requete,
  cabinetId: string,
  documents: DocumentComptable[],
): Promise<DocumentComptable[]> {
  if (documents.length === 0) return documents;
  const ids = documents.map((d) => d.id);
  const { rows } = await db.query<Record<string, unknown>>(
    `select s.piece_id as id, ${COLONNES_DU_SUIVI} from app.suivis_des_pieces($1::uuid[]) s`,
    [ids],
  );
  const comptabilisees = await piecesComptabilisees(db, cabinetId, ids);
  const papier = await papierDesPieces(db, cabinetId, ids, comptabilisees);
  const lots = await lotsDesPieces(db, cabinetId, ids);
  const faits = new Map(rows.map((r) => [r["id"] as string, r]));
  return documents.map((d) => ({
    ...d,
    statut: statutAuCabinet(d.status, faits.get(d.id)),
    comptabilisee: comptabilisees.has(d.id),
    lotNumero: lots.get(d.id) ?? null,
    ...papier.get(d.id),
  }));
}

/**
 * Un compte membre des deux espaces ne doit pas restituer ses pièces privées.
 * Rend ce qui ouvre le dossier : le mandat en vigueur, ou l'archive.
 */
async function exigerMandat(
  db: Requete,
  cabinetId: string,
  clientId: string,
): Promise<"mandat" | "archive"> {
  lireLaSaisie(Id, cabinetId);
  lireLaSaisie(Id, clientId);
  const { rows } = await db.query<{ acces: "mandat" | "archive" }>(
    `select 'mandat' as acces from engagements_v g
      where g.cabinet_org_id = $1 and g.pme_org_id = $2 and g.status = 'actif'
        and g.starts_on <= current_date and (g.ends_on is null or g.ends_on >= current_date)
        and g.pme_org_id in (select app.mandats_visibles($1))
     union all
     -- Mandat terminé : l'archive de la comptabilité, bornée par la base (1.6).
     select 'archive' from app.mes_archives() a where a.cabinet = $1 and a.pme = $2`,
    [cabinetId, clientId],
  );
  if (!rows[0]) throw Object.assign(new Error("refus.introuvable.dossier"), { code: "42501" });
  return rows[0].acces;
}

export async function documents(
  db: Requete,
  cabinetId: string,
  clientId: string,
  periode: string | null,
): Promise<DocumentComptable[]> {
  lireLaSaisie(Periode, periode);
  await exigerMandat(db, cabinetId, clientId);
  const fuseau = await fuseauDeLaPersonne(db);
  const retenues = await retenuesDuDossier(db, clientId);
  const { rows } = await db.query<LigneDocument>(
    `${DOCUMENTS}
    where p.tenant_id = $1 and p.vis = 'partage'
      -- Une version précédente se lit depuis la photo qui la remplace.
      and p.remplacee_par is null
      and ($2::text is null or left(${DATE_DE_CLASSEMENT}, 7) = $2)
    order by p.created_at desc, p.id limit $6`,
    [clientId, periode, fuseau, ...datesRetenues(retenues), MAX_DOCUMENTS + 1],
  );
  if (rows.length > MAX_DOCUMENTS)
    throw tropDeDocuments(
      periode === null
        ? "refus.bibliotheque.dossier_volumineux"
        : "refus.bibliotheque.mois_volumineux",
    );
  return avecStatuts(db, cabinetId, avecMontants(rows, retenues));
}

/**
 * Le sommaire du dossier : combien de pièces transmises par mois de
 * classement et par type, et la borne au-delà de laquelle `documents` exige
 * un mois. La bibliothèque s'ouvre ainsi sur ses mois même quand le dossier
 * entier ne se restitue pas d'un coup (revue de #219) : rien n'est tronqué,
 * l'écran charge alors le seul mois ouvert.
 */
export async function moisDuDossier(
  db: Requete,
  cabinetId: string,
  clientId: string,
): Promise<{ plafond: number; mois: MoisDuDossier[] }> {
  await exigerMandat(db, cabinetId, clientId);
  const fuseau = await fuseauDeLaPersonne(db);
  const { rows } = await db.query<CoteLu & { mois: string; n: number; documents: number }>(
    // Le côté ne se lit que pour un type rangé selon le sens : ailleurs, une ligne par type.
    // Le compte est celui des PIÈCES : un reçu, un justificatif ou un document joint ne fait
    // pas une pièce de plus (même règle que la société, décision du CEO du 23 décembre 2026).
    `select left(${DATE_DE_CLASSEMENT.replace("$3", "$2")}, 7) as mois, p.document_kind as type,
            dt.dossier_si_vente is not null as "selonLeSens",
            case when dt.dossier_si_vente is not null then p.document_kind_statut end as "statutDuType",
            case when dt.dossier_si_vente is not null then x.payload ->> 'document_kind' end as "sensLu",
            c.dit as "coteDit", c.propose as "cotePropose",
            p.cote_declare as "coteDeclare",
            count(*) filter (where not ${EST_ACCOMPAGNANTE} and not ${EST_JOINTE})::int as n,
            -- Tout ce que « documents » rend, joints compris : la borne se compare à lui.
            count(*)::int as documents
       from pieces_v p
       left join ref.document_types dt on dt.code = p.document_kind
       ${JOINTURE_DE_LA_DECLARATION}
       left join lateral (select payload from extractions_v x
                           where x.piece_id = p.id order by created_at desc, id desc limit 1) x on true
       ${COTE_DE_LA_PIECE}
       ${DATES_RETENUES.replace("$4", "$3").replace("$5", "$4")}
      where p.tenant_id = $1 and p.vis = 'partage' and p.remplacee_par is null
      group by 1, 2, 3, 4, 5, 6, 7, 8
      order by 1 desc, 2`,
    [clientId, fuseau, ...datesRetenues(await retenuesDuDossier(db, clientId))],
  );
  const parCote = new Map<string, MoisDuDossier>();
  for (const { mois, n, documents, ...lu } of rows) {
    const kind = coteDeLaPiece(lu);
    const cle = `${mois}|${lu.type ?? ""}|${kind ?? ""}`;
    const deja = parCote.get(cle);
    if (deja) {
      deja.n += n;
      deja.documents += documents;
    } else parCote.set(cle, { mois, type: lu.type, kind, n, documents });
  }
  return { plafond: MAX_DOCUMENTS, mois: [...parCote.values()] };
}

export async function documentsLies(
  db: Requete,
  cabinetId: string,
  clientId: string,
  pieces: string[],
): Promise<DossierComptable> {
  lireLaSaisie(Choix, pieces);
  // Même garde de licence et de dates que les exports existants. L'archive
  // d'un mandat terminé n'en dépend pas : elle est à la comptabilité qui a
  // travaillé, et la base la borne à ce qu'elle a pris en charge.
  if ((await exigerMandat(db, cabinetId, clientId)) === "mandat")
    await db.query(`select app.export_mandats($1, $2)`, [cabinetId, clientId]);
  // Les deux bouts de chaque arête sont joints aux pièces autorisées AVANT
  // la récursion. Une pièce cachée ne peut pas servir de pont vers une autre.
  // Chaque bout est lu à sa VERSION COURANTE : un lien saisi sur une photo
  // reprise mène à celle qui l'a remplacée, sans que le fait change (R7).
  const { rows: ids } = await db.query<{ id: string }>(
    `with recursive
    visibles as materialized (select id, source_piece_id from pieces_v
      where tenant_id = $1 and vis = 'partage' and remplacee_par is null),
    liens as (
      select l.a, app.version_courante(l.b) as b from (
        select id as a, source_piece_id as b from visibles where source_piece_id is not null
        union select app.version_courante(pa.piece_id), pa.justificatif_piece_id from paiements_v pa
          where pa.tenant_id = $1 and pa.justificatif_piece_id is not null
        union select r.piece_id, r.piece_liee_id
          from rattachements_v r where r.tenant_id = $1 and r.fait = 'rattache'
      ) l
    ),
    aretes as (select l.a, l.b from liens l join visibles a on a.id = l.a join visibles b on b.id = l.b),
    parcours(id) as (
      select id from visibles where id = any($2::uuid[])
      union
      select case when l.a = p.id then l.b else l.a end
        from parcours p join aretes l on l.a = p.id or l.b = p.id
    ) select id from parcours limit $3`,
    [clientId, pieces, MAX_DOCUMENTS + 1],
  );
  if (ids.length > MAX_DOCUMENTS) throw tropDeDocuments("refus.bibliotheque.choix_volumineux");
  const selection = new Set(ids.map((p) => p.id));
  if (pieces.some((id) => !selection.has(id)))
    throw Object.assign(new Error("refus.introuvable.piece"), { code: "42501" });
  const tous = [...selection];
  const fuseau = await fuseauDeLaPersonne(db);
  const retenues = await valeursRetenuesDesPieces(db, tous);
  const { rows: lignes } = await db.query<LigneDocument>(
    `${DOCUMENTS}
    where p.tenant_id = $1 and p.vis = 'partage' and p.id = any($2::uuid[])
    order by p.created_at, p.id`,
    [clientId, tous, fuseau, ...datesRetenues(retenues)],
  );
  const docs = avecMontants(lignes, retenues);
  const { rows: ecritures } = await db.query<DossierComptable["ecritures"][number]>(
    // Écritures et règlements d'une pièce : ceux de toutes ses versions, au nom
    // de la photo courante.
    `select e.id, app.version_courante(e.piece_id) as "pieceId", e.paiement_id as "paiementId", e.nature,
            e.journal, e.date_ecriture::text as date, e.libelle, e.status as statut,
            l.account_code as compte, e.devise, e.review_outcome as revue,
            coalesce((select pa.label from plan_comptable_v pa
                       where pa.account_code = l.account_code and pa.tenant_id in ($1, $3)
                       order by (pa.tenant_id = $1) desc limit 1),
                     (select ra.label from ref_accounts_v ra
                       where ra.pack_version_id = e.pack_version_id and ra.account_code = l.account_code), '') as "compteLibelle",
            l.debit::text, l.credit::text
       from ecritures_v e join ecriture_lignes_v l on l.ecriture_id = e.id
      where e.tenant_id = $1 and e.vis = 'partage' and app.version_courante(e.piece_id) = any($2::uuid[])
      order by e.date_ecriture, e.id, l.ordinal`,
    [clientId, tous, cabinetId],
  );
  const controles = await lireControles(db, tous);
  const { rows: paiements } = await db.query<NonNullable<DossierComptable["paiements"]>[number]>(
    `select p.id, app.version_courante(p.piece_id) as "pieceId", p.moyen_code as moyen,
            p.montant_mineur::text as "montantMineur", p.devise, p.paye_le::text as date,
            p.reference, j.id as "justificatifId", p.eteint as annule
       from paiements_v p
       left join pieces_v j on j.id = p.justificatif_piece_id and j.tenant_id = $1 and j.vis = 'partage'
      where p.tenant_id = $1 and app.version_courante(p.piece_id) = any($2::uuid[])
       order by p.created_at, p.id`,
    [clientId, tous],
  );
  return { documents: docs, ecritures, controles, paiements };
}

/** Une société dont des pièces s'impriment : ce que sa page de garde en dit. */
export interface SocieteAImprimer {
  tenantId: string;
  nom: string;
  matricule: string | null;
  documents: DocumentComptable[];
}

/**
 * Les pièces d'une impression, société par société, dans l'ordre du dossier
 * téléchargé (`documentsLies` : réception, puis identifiant).
 *
 * Une société dont la personne n'est pas membre — qu'elle nomme un cabinet ou
 * non — se lit par la comptabilité : la MÊME lecture que l'archive (mandat,
 * garde de l'export, documents liés). Une société dont elle est membre, sans
 * cabinet nommé : les pièces que la base lui rend (RLS), les siennes ou
 * celles de sa société, transmises ou gardées. Dans les deux cas l'espace privé
 * (`personnel`) n'y entre jamais, et une pièce
 * demandée que la personne ne voit pas fait refuser l'impression entière.
 */
export async function documentsAImprimer(
  db: Requete,
  cabinetId: string | null,
  pieces: string[],
): Promise<SocieteAImprimer[]> {
  lireLaSaisie(Choix, pieces);
  const { rows: vues } = await db.query<{ id: string; tenant_id: string }>(
    `select id, tenant_id from pieces_v where id = any($1::uuid[]) and vis <> 'personnel'`,
    [pieces],
  );
  if (new Set(pieces).size !== vues.length)
    throw Object.assign(new Error("refus.introuvable.piece"), { code: "42501" });
  const parSociete = new Map<string, string[]>();
  for (const p of vues) parSociete.set(p.tenant_id, [...(parSociete.get(p.tenant_id) ?? []), p.id]);
  const { rows: societes } = await db.query<{ id: string; nom: string; matricule: string | null }>(
    `select id, name as nom, legal_id as matricule from organizations_v
      where id = any($1::uuid[]) order by name, id`,
    [[...parSociete.keys()]],
  );
  if (societes.length !== parSociete.size)
    throw Object.assign(new Error("refus.introuvable.dossier"), { code: "42501" });
  /*
   * Le chemin ne se choisit pas dans la requête (relecture de #366) : une
   * société dont la personne n'est pas membre ne se lit que par une
   * comptabilité, donc sous son mandat et la garde d'export (une licence
   * suspendue n'imprime pas plus qu'elle n'exporte). Le cabinet nommé, s'il
   * l'est, doit être celui-là ; sinon, c'est celui dont la personne est
   * membre et qui tient le mandat actif.
   */
  const { rows: chemins } = await db.query<{ id: string; membre: boolean; cabinet: string | null }>(
    `select o.id, o.id in (select app.member_orgs()) as membre,
            coalesce(
              (select g.cabinet_org_id from engagements_v g
                where g.pme_org_id = o.id and g.status = 'actif'
                  and g.cabinet_org_id in (select app.member_orgs())
                  and ($2::uuid is null or g.cabinet_org_id = $2)
                order by g.starts_on desc, g.cabinet_org_id limit 1),
              -- Mandat terminé : l'archive en lecture seule de la comptabilité
              -- (1.6), lue ensuite par documentsLies comme son téléchargement.
              (select a.cabinet from app.mes_archives() a
                where a.pme = o.id and ($2::uuid is null or a.cabinet = $2)
                order by a.clos_le desc, a.cabinet limit 1)) as cabinet
       from unnest($1::uuid[]) as o(id)`,
    [[...parSociete.keys()], cabinetId],
  );
  const chemin = new Map(chemins.map((c) => [c.id, c]));
  let fuseau: string | null = null;
  const resultat: SocieteAImprimer[] = [];
  for (const s of societes) {
    const choix = parSociete.get(s.id)!;
    const par = chemin.get(s.id)!;
    const sousMandat = cabinetId !== null || !par.membre;
    let docs: DocumentComptable[];
    if (sousMandat) {
      if (!par.cabinet)
        throw Object.assign(new Error("refus.introuvable.dossier"), { code: "42501" });
      docs = (await documentsLies(db, par.cabinet, s.id, choix)).documents;
    } else {
      fuseau ??= await fuseauDeLaPersonne(db);
      const retenues = await valeursRetenuesDesPieces(db, choix);
      const { rows } = await db.query<LigneDocument>(
        `${DOCUMENTS}
        where p.tenant_id = $1 and p.vis <> 'personnel' and p.id = any($2::uuid[])
        order by p.created_at, p.id`,
        [s.id, choix, fuseau, ...datesRetenues(retenues)],
      );
      docs = avecMontants(rows, retenues);
    }
    resultat.push({ tenantId: s.id, nom: s.nom, matricule: s.matricule, documents: docs });
  }
  return resultat;
}

export async function controlesPiece(
  db: Requete,
  cabinetId: string,
  pieceId: string,
): Promise<ControlesComptables | null> {
  lireLaSaisie(Id, pieceId);
  const { rows: pieces } = await db.query<{ tenant_id: string }>(
    `select tenant_id from pieces_v where id = $1 and vis = 'partage'`,
    [pieceId],
  );
  if (!pieces[0]) throw Object.assign(new Error("refus.introuvable.piece"), { code: "42501" });
  await exigerMandat(db, cabinetId, pieces[0].tenant_id);
  return (await lireControles(db, [pieceId]))[0] ?? null;
}

async function lireControles(db: Requete, pieces: string[]): Promise<ControlesComptables[]> {
  const { rows } = await db.query<{
    id: string;
    piece_id: string;
    controles: unknown;
    a_jour: boolean;
  }>(
    `select distinct on (a.piece_id) a.id, a.piece_id, a.controles, a.extraction_id = x.id as a_jour
       from capture.analyses a
       left join lateral (select id from extractions_v x where x.piece_id = a.piece_id
                           order by created_at desc, id desc limit 1) x on true
      where a.piece_id = any($1::uuid[]) order by a.piece_id, a.created_at desc, a.id desc`,
    [pieces],
  );
  const controle = z.object({
    code: z.string(),
    statut: z.string(),
    motif: z.string(),
    dites: z.custom<readonly Dit[]>(Array.isArray).optional(),
  });
  return rows.map((a) => ({
    pieceId: a.piece_id,
    analyseId: a.id,
    aJour: a.a_jour === true,
    controles: z.array(controle).parse(a.controles),
  }));
}
