/**
 * Les charges — familles, seuils d'anomalie, articles, questions.
 *
 * Les familles et les seuils viennent du pack, versionnés par date d'effet :
 * le filtre « en vigueur » n'est pas une commodité, c'est ce qui empêche de
 * lire le seuil d'un autre exercice.
 */

import type {
  BienDeLAchat,
  NatureDUneLigne,
  NaturesDeLAchat,
} from "@malica/socle/ports/repositories";
import { sommeDecimale } from "@malica/socle/somme-decimale";

import type { Requete } from "../db.ts";
import { exposantDuPack } from "../scan/analyse.ts";
import { rejugerLesPerimeesDuDossier } from "../scan/rejeu.ts";
import { dec, decOuNul, enVigueur } from "./decimal.ts";
import { conversionsDesPieces, montantConverti } from "./en-devise-du-dossier.ts";

/**
 * Les articles LUS qui sont des charges du mois (`charges_lues`) : un achat
 * qui compte, dont le cabinet n'a pas pris les montants (`source =
 * 'lecture'`), et qui n'est pas une immobilisation acquise (3 novembre 2026).
 * Une fois une écriture prise en charge (validée, ou forcée sans se lire comme
 * une facture), ce sont SES comptes qui décident ; avant, la famille de
 * l'article rangée au plan (`app.articles_immobilises`). Les articles sont lus
 * UNE fois et passés à la fonction : la vue des pièces n'est pas relue (revue
 * de #145). Une immobilisation est HT, jamais une charge du mois. `$1` est le
 * dossier.
 *
 * Les pièces qui comptent se lisent UNE fois (`comptent`), puis chacune va
 * chercher SES articles par l'index de la pièce (24 décembre 2026). Jointes
 * directement, les deux vues laissaient le planificateur choisir : ses
 * statistiques lui annonçaient sept articles pour le dossier quand il y en
 * avait quatre cents, et il relisait tous les articles du dossier, règles de
 * libellé comprises, pour chaque pièce (21 s pour 200 pièces). `offset 0`
 * retient la lecture à la pièce : le filtre du dossier reste dehors, sinon
 * l'index du dossier redevient un choix possible.
 */
const CHARGES_LUES = `with comptent as materialized (
         select q.id, case when t.signe < 0 then app.cote_de_la_piece(q.id)
                           else q.document_kind end as document_kind,
                q.source,
                -- Un avoir retranche. Celui qui imprime ses montants en négatif le dit déjà.
                case when app.est_un_avoir(q.id) and x.total is distinct from 'negatif'
                     then -1 else 1 end as signe
           from pieces_qui_comptent_v q
           join ref.document_types t on t.code = q.document_kind
           left join lateral (
             select case when coalesce(z.payload #>> '{totals,ttc}', z.payload #>> '{totals,base_ht}')
                              like '-%' then 'negatif' end as total
               from extractions_v z where z.piece_id = q.id
              order by z.created_at desc limit 1) x on true
          where q.tenant_id = $1
            -- Une vente n'est pas une charge ; un avoir ne l'est que du côté des achats, établi.
            and case when t.signe < 0 then app.cote_de_la_piece(q.id) = 'facture_achat'
                     else q.document_kind <> 'facture_vente' end
       ),
       lus as (
         select a.*, q.document_kind as kind, q.signe * a.total_ht as retenu_ht,
                coalesce(a.document_date,
                         (select v.recue_le from pieces_v v where v.id = q.id)) as jour,
                -- La devise de la pièce, telle que son jugement l'a décidée
                -- (deviseDeLaPiece), à défaut celle de sa lecture.
                coalesce((select y.normalisation ->> 'devise' from capture.analyses y
                           where y.piece_id = a.piece_id order by y.created_at desc limit 1),
                         (select z.payload ->> 'currency' from extractions_v z
                           where z.piece_id = a.piece_id order by z.created_at desc limit 1))
                  as devise
           from comptent q
           cross join lateral (select x.* from piece_articles_v x
                                where x.piece_id = q.id offset 0) a
          where a.tenant_id = $1 and q.source = 'lecture'
       ),
       immobilises as materialized (
         select x as id
           from app.articles_immobilises($1, (
                  select coalesce(jsonb_agg(jsonb_build_object(
                           'id', i.id, 'piece_id', i.piece_id, 'pack', i.pack_version_id,
                           'famille', i.famille_code, 'kind', i.kind, 'jour', i.jour)), '[]'::jsonb)
                    from lus i)) x
       ),
       charges_lues as (
         select l.* from lus l
          where not exists (select 1 from immobilises m where m.id = l.id)
       )`;

/** La devise des livres du dossier, et son exposant (`ref.devises`). */
async function deviseDuDossier(
  db: Requete,
  tenantId: string,
): Promise<{ code: string; exposant: number }> {
  const { rows } = await db.query<{ code: string; exposant: number | null }>(
    `select o.currency as code, d.exposant
       from organizations_v o left join ref.devises d on d.code = o.currency
      where o.id = $1`,
    [tenantId],
  );
  const d = rows[0];
  // Un dossier que l'appelant ne voit pas (celui d'une autre société, ou aucun) est un refus, pas
  // une panne : 404, sans rien dire de son existence (recette D du 3 décembre 2026, D-07).
  if (!d) throw Object.assign(new Error("refus.introuvable.dossier"), { code: "42501" });
  if (d.exposant === null) throw new Error(`devise inconnue du référentiel : ${d.code}`);
  return { code: d.code, exposant: Number(d.exposant) };
}

/**
 * Les articles lus d'une pièce en devise, dans la devise du dossier, au cours
 * de son jugement (`en-devise-du-dossier.ts`). Un article sans cours n'entre
 * dans aucun total : il est rendu à part (`sansCours`), et l'écran le compte
 * (`enAttenteDeCours`) — jamais en silence, jamais en devise étrangère.
 */
async function enDeviseDuDossier<
  T extends {
    piece_id: string;
    devise: string | null;
    total_ht: string | null;
    unit_price_ht?: string | null;
    unit_price_ttc?: string | null;
  },
>(db: Requete, tenantId: string, lignes: readonly T[]) {
  const dossier = await deviseDuDossier(db, tenantId);
  const enDevise = lignes.filter((l) => l.devise !== null && l.devise !== dossier.code);
  const conversions = await conversionsDesPieces(
    db,
    enDevise.map((l) => l.piece_id),
    "base",
  );
  const converties: T[] = [];
  const sansCours: T[] = [];
  for (const l of lignes) {
    if (l.devise === null || l.devise === dossier.code) {
      converties.push(l);
      continue;
    }
    const c = conversions.get(l.piece_id);
    if (!c || c.de.code !== l.devise) {
      sansCours.push(l);
      continue;
    }
    converties.push({
      ...l,
      total_ht: montantConverti(l.total_ht, c),
      ...(l.unit_price_ht !== undefined
        ? { unit_price_ht: montantConverti(l.unit_price_ht, c) }
        : {}),
      ...(l.unit_price_ttc !== undefined
        ? { unit_price_ttc: montantConverti(l.unit_price_ttc, c) }
        : {}),
    });
  }
  return { dossier, converties, sansCours };
}

export const charges = {
  /**
   * Les familles de charges du pack, traduites.
   *
   * Le libellé vient de `ref.labels`, pas de la colonne `label` de la table,
   * qui est FRANÇAISE. L'espace de noms `charge_famille` existait depuis le 24 août 2026
   * et aucun code ne le joignait : un écran en arabe affichait du français au
   * milieu de l'arabe, alors que la traduction était à côté. Le repli sur le
   * français est explicite — un libellé sans traduction s'affiche, il ne vide
   * pas l'écran.
   */
  async familles(db: Requete, packId: string, locale = "fr") {
    const { rows } = await db.query(
      `select f.code, f.ordinal, f.is_fallback, f.valid_from, f.valid_to,
              coalesce(demandee.value, francais.value, f.label) as label
         from ref_charge_familles_v f
         left join ref_labels_v demandee
           on demandee.ns = 'charge_famille' and demandee.key = f.code
          and demandee.locale = $2
         left join ref_labels_v francais
           on francais.ns = 'charge_famille' and francais.key = f.code
          and francais.locale = 'fr'
        where f.pack_version_id = $1`,
      [packId, locale],
    );
    return enVigueur(rows as Record<string, unknown>[])
      .map((r) => ({
        code: r["code"] as string,
        label: r["label"] as string,
        ordinal: Number(r["ordinal"] ?? 999),
        isFallback: Boolean(r["is_fallback"]),
      }))
      .sort((a, b) => a.ordinal - b.ordinal);
  },

  /**
   * La nature choisie pour une ligne d'achat (22 novembre 2026, élargie le 24 décembre) : une
   * famille du pack, ou les mots de la personne. La base décide de qui le peut, vérifie que la
   * famille est en vigueur à la date de la pièce, et refuse une pièce déjà comptabilisée
   * (`public.charge_classer`).
   */
  async classer(
    db: Requete,
    pieceId: string,
    ordinal: number,
    famille: string | null,
    options: { libre?: string; pourLeFournisseur?: boolean; motif?: string; enLot?: boolean } = {},
  ) {
    const { rows } = await db.query<{ id: string }>(
      "select public.charge_classer($1, $2, $3, $4, $5, $6, $7) as id",
      [
        pieceId,
        ordinal,
        famille,
        options?.libre ?? null,
        options?.pourLeFournisseur === true,
        options?.motif ?? null,
        options?.enLot === true,
      ],
    );
    return { id: rows[0]!.id };
  },

  /**
   * La nature de chaque ligne d'un achat (24 décembre 2026) : ce qui est retenu, d'où cela vient,
   * et trois propositions au plus quand personne ne sait (quatre pour un bien). Tout vient de la base, daté de la
   * pièce : ni liste ni compte écrits ici (R4).
   */
  async naturesDeLAchat(db: Requete, pieceId: string, locale = "fr"): Promise<NaturesDeLAchat> {
    const { rows: lignes } = await db.query<NatureDUneLigne>(
      `select n.ordinal::int as ordinal, n.designation, n.famille_code as famille, n.source,
              n.origine, n.nature_libre as libre, n.pour_le_fournisseur as "pourLeFournisseur",
              n.motif, case when n.bien is not null then jsonb_build_object(
                'auDessus', coalesce((n.bien ->> 'auDessus')::boolean, false),
                'lot', coalesce((n.bien ->> 'lot')::boolean, false)) end as bien,
              n.en_lot as "enLot",
              case when n.source = 'repli' or n.nature_libre is not null then coalesce(
                (select jsonb_agg(jsonb_build_object('famille', p.famille_code, 'raison', p.raison)
                                  order by p.rang)
                   from public.natures_proposees($1, concat_ws(' ', n.nature_libre, n.designation))
                        with ordinality as p (famille_code, raison, rang)), '[]'::jsonb)
              else '[]'::jsonb end as proposees
         from public.natures_de_l_achat($1) n order by n.ordinal`,
      [pieceId],
    );
    if (lignes.length === 0 || lignes[0]!.famille === null)
      throw Object.assign(new Error("refus.introuvable.piece"), { code: "42501" });
    const { rows: natures } = await db.query<NaturesDeLAchat["natures"][number]>(
      `select f.code, coalesce(d.value, fr.value, f.label) as libelle,
              -- Le compte d'un véhicule suit l'usage que la comptabilité a dit.
              coalesce(case when not c.usage_a_dire then c.compte end, f.main_account) as compte,
              coalesce(f.nature_d_un_bien = 'charge', false) as "bienEnCharge",
              f.bien is not null as "bienALActif"
         from ref_charge_familles_v f
         cross join (select app.jour_de_la_nature($1) as jour) j
         left join lateral app.categorie_du_bien($1, f.pack_version_id, f.code, null) c on true
         left join ref_labels_v d on d.ns = 'charge_famille' and d.key = f.code and d.locale = $2
         left join ref_labels_v fr on fr.ns = 'charge_famille' and fr.key = f.code
                                  and fr.locale = 'fr'
        where f.pack_version_id = app.pack_de_la_piece($1) and not f.is_fallback
          and f.valid_from <= j.jour and (f.valid_to is null or f.valid_to > j.jour)
        order by f.ordinal, f.code`,
      [pieceId, locale],
    );
    const { rows: emetteurs } = await db.query<{ nom: string | null }>(
      `select nullif(coalesce(app.emetteur_dit($1),
                (select x.payload ->> 'issuer' from extractions_v x where x.piece_id = $1
                  order by x.created_at desc limit 1)), '') as nom`,
      [pieceId],
    );
    return { fournisseur: emetteurs[0]?.nom ?? null, lignes, natures };
  },

  async biensDeLAchat(db: Requete, pieceId: string, locale = "fr"): Promise<BienDeLAchat[]> {
    const { rows } = await db.query<BienDeLAchat>(
      `select b.ordinal::int as ordinal, b.designation, coalesce(d.value, c.label) as categorie,
              b.nombre, round(b.valeur, v.exposant)::text as valeur, v.code as devise,
              b.en_lot as "enLot", b.fiches
         from public.biens_de_l_achat($1) b
         join capture.pieces p on p.id = $1
         join identity.organizations o on o.id = p.tenant_id
         join ref.devises v on v.code = o.currency
         join ref_immo_categories_v c on c.id = b.categorie_id
         left join ref_labels_v d on d.ns = 'immo_categorie' and d.key = c.code and d.locale = $2
        order by b.ordinal`,
      [pieceId, locale],
    );
    return rows;
  },

  async immobiliserLAchat(db: Requete, pieceId: string, ordinal: number, miseEnService: string) {
    const { rows } = await db.query<{ fiches: number }>(
      "select public.immobiliser_l_achat($1, $2, $3) as fiches",
      [pieceId, ordinal, miseEnService],
    );
    return rows[0]!.fiches;
  },

  async anomalyThreshold(db: Requete, packId: string, code: string) {
    const { rows } = await db.query(
      `select code, min_periods, deviation_ratio, min_amount, valid_from, valid_to
         from ref_anomaly_thresholds_v where pack_version_id = $1 and code = $2`,
      [packId, code],
    );
    const ligne = enVigueur(rows as Record<string, unknown>[])[0];
    if (!ligne) return null;
    return {
      code: ligne["code"] as string,
      minPeriods: Number(ligne["min_periods"]),
      deviationRatio: dec(ligne["deviation_ratio"], 4),
      // Un seuil du pack, dans la devise du pack, à son exposant (revue de #148).
      minAmount: dec(ligne["min_amount"], await exposantDuPack(db, packId)),
    };
  },

  /**
   * Ce qui attend sa date, et n'entre donc dans aucun mois.
   *
   * Depuis le 5 octobre 2026, une pièce sans date lue a une période NULLE : le
   * filtre `period >= … and period <= …` d'`articles` l'écarte, et c'est voulu.
   * Mais l'écarter d'un total sans le dire reviendrait à remplacer un chiffre
   * faux par un silence — l'écran doit pouvoir nommer ce qui manque et dire
   * quel geste le débloque.
   */
  async enAttenteDeDate(db: Requete, tenantId: string) {
    // Forcée, la pièce a la date de l'écriture du cabinet : elle n'est pas lue ici.
    // Additionnée dans la devise du dossier : une pièce en devise sans cours
    // n'y entre pas — elle attend aussi son cours (`enAttenteDeCours`).
    const { rows } = await db.query<{
      piece_id: string;
      devise: string | null;
      total_ht: string | null;
    }>(
      `${CHARGES_LUES}
       select a.piece_id, a.devise, a.retenu_ht::text as total_ht
         from charges_lues a
        where a.period is null`,
      [tenantId],
    );
    const { dossier, converties, sansCours } = await enDeviseDuDossier(db, tenantId, rows);
    const totaux = converties.flatMap((l) => (l.total_ht === null ? [] : [l.total_ht]));
    /*
     * Les comptes et la somme ne portent pas sur les mêmes pièces (revue de
     * #148) : une pièce en devise sans cours attend sa date, mais son montant
     * n'est pas dans le total. Chaque compte se dit.
     */
    const sansCoursIds = new Set(sansCours.map((r) => r.piece_id));
    return {
      articles: rows.length,
      pieces: new Set(rows.map((r) => r.piece_id)).size,
      totalHt: totaux.length === 0 ? null : sommeDecimale(totaux, dossier.exposant),
      piecesSansCours: sansCoursIds.size,
    };
  },

  /**
   * Ce qui attend son cours de change : les articles lus d'une pièce en devise
   * dont le jugement n'a trouvé aucun cours (31 octobre 2026). Ils n'entrent
   * dans aucun total — un montant en euros ne s'additionne pas à des dinars —,
   * et l'écran le dit, comme ce qui attend sa date.
   */
  async enAttenteDeCours(db: Requete, tenantId: string) {
    const { rows } = await db.query<{
      piece_id: string;
      devise: string | null;
      total_ht: string | null;
    }>(
      `${CHARGES_LUES}
       select a.piece_id, a.devise, a.total_ht::text as total_ht from charges_lues a`,
      [tenantId],
    );
    const { sansCours } = await enDeviseDuDossier(db, tenantId, rows);
    return {
      articles: sansCours.length,
      pieces: new Set(sansCours.map((r) => r.piece_id)).size,
      devises: [...new Set(sansCours.flatMap((r) => (r.devise ? [r.devise] : [])))].sort(),
    };
  },

  /**
   * Les articles des ACHATS du mois qui comptent (ANO-005, 21 octobre 2026).
   *
   * L'écran additionnait toutes les pièces lues : la vente, le doublon, la
   * pièce de l'espace personnel, l'avoir, la pièce pas encore confirmée —
   * « Vos charges » montrait 16 189,550 pour 8 944,600 de charges. La pièce
   * qui compte est définie une fois, en base (`pieces_qui_comptent_v`) ; une
   * charge est une pièce qui compte et qui n'est pas une vente.
   */
  async articles(db: Requete, tenantId: string, fromPeriod: string, toPeriod: string) {
    // Une société qui tient ses livres : ses jugements périmés se rejugent ici, sinon une
    // facture que les règles du jour tranchent resterait hors de ses charges (`scan/rejeu.ts`).
    await rejugerLesPerimeesDuDossier(db, tenantId);
    const { rows } = await db.query(
      `${CHARGES_LUES}
       select * from (
         select a.piece_id, a.ordinal, a.designation, a.quantity, a.unit_price_ht::text,
                a.unit_price_ttc::text, a.retenu_ht::text as total_ht, a.devise, a.famille_code,
                a.famille_source,
                a.nature_libre, a.period,
                a.document_date, a.citation_field, a.citation_quantity,
                a.citation_unit_price_ht, a.citation_unit_price_ttc, a.citation_total_ht,
                'lecture' as source
           from charges_lues a
         union all
         -- Prise en charge (1er novembre 2026) : la charge est ce que le
         -- cabinet a inscrit en base, au mois de son écriture, rangée dans sa
         -- famille par le même résolveur que les articles lus — le compte
         -- d'abord, puis le libellé. La PME y lit l'émetteur, pas l'écriture.
         select q.id, l.ordinal, coalesce(app.emetteur_dit(q.id), x.payload ->> 'issuer', ''),
                null::numeric, null::text, null::text, l.montant::text, null::text, l.famille_code,
                l.famille_source, null::text, to_char(l.date_ecriture, 'YYYY-MM'), l.date_ecriture,
                null, null, null, null, null, 'cabinet'
           from comptent q
           cross join lateral app.charges_prises_en_charge(q.id) l
           left join lateral (select z.payload from extractions_v z where z.piece_id = q.id
                               order by z.created_at desc limit 1) x on true
          where q.source = 'cabinet'
         union all
         /*
          * UNE PIÈCE LUE SANS ARTICLES COMPTE QUAND MÊME (pilote, 22 novembre 2026) :
          * « Vos charges » disait 0,000 en septembre au-dessus d'une facture d'achat
          * de 150,000 HT, faute de lignes lues une par une. Son HT entre au total, dans
          * la famille de repli du pack — « à classer » —, signé comme les
          * autres (un avoir retranche), au HT corrigé s'il l'a été.
          */
         select q.id, 0::smallint, coalesce(app.emetteur_dit(q.id), x.payload ->> 'issuer', ''),
                null::numeric, null::text, null::text,
                (q.signe * coalesce(ht.valeur, x.payload #>> '{totals,base_ht}')::numeric)::text,
                coalesce((select y.normalisation ->> 'devise' from capture.analyses y
                           where y.piece_id = q.id order by y.created_at desc limit 1),
                         x.payload ->> 'currency'),
                -- La famille qu'une personne a choisie (« Les classer », 22 novembre 2026),
                -- à défaut celle de repli du pack.
                coalesce(fc.famille_code, f.code),
                case when fc.famille_code is not null then 'personne' else 'fallback' end,
                fc.nature_libre,
                to_char(coalesce((x.payload ->> 'document_date')::date, v.recue_le), 'YYYY-MM'),
                coalesce((x.payload ->> 'document_date')::date, v.recue_le),
                'totals.base_ht', null, null, null, 'totals.base_ht', 'lecture'
           from comptent q
           join pieces_v v on v.id = q.id
           join lateral (select z.payload from extractions_v z where z.piece_id = q.id
                          order by z.created_at desc limit 1) x on true
           left join lateral (select d.valeur from precisions_v d
                               where d.piece_id = q.id and d.champ = 'totals.base_ht'
                               order by d.decided_at desc limit 1) ht on true
           join lateral (select r.code from ref_charge_familles_v r
                          where r.pack_version_id = app.pack_de_la_piece(q.id) and r.is_fallback
                            and r.valid_from <= coalesce((x.payload ->> 'document_date')::date,
                                                         v.recue_le)
                            and (r.valid_to is null
                                 or r.valid_to > coalesce((x.payload ->> 'document_date')::date,
                                                          v.recue_le))
                          order by r.valid_from desc limit 1) f on true
           left join lateral (select c.famille_code, c.nature_libre from capture.familles_choisies c
                               where c.piece_id = q.id and c.ordinal = 0
                               order by c.decided_at desc limit 1) fc on true
          where q.source = 'lecture'
            and coalesce(ht.valeur, x.payload #>> '{totals,base_ht}') ~ '^-?[0-9]+([.][0-9]+)?$'
            and not exists (select 1 from piece_articles_v pa where pa.piece_id = q.id)
       ) a
       where a.period >= $2 and a.period <= $3
       order by a.period desc, a.document_date desc nulls last, a.piece_id, a.ordinal`,
      [tenantId, fromPeriod, toPeriod],
    );
    // Une pièce en devise, convertie au cours de son jugement ; sans cours,
    // hors du total, et comptée à part (`enAttenteDeCours`).
    const { dossier, converties } = await enDeviseDuDossier(
      db,
      tenantId,
      rows as Array<{
        piece_id: string;
        devise: string | null;
        total_ht: string | null;
        unit_price_ht: string | null;
        unit_price_ttc: string | null;
      }>,
    );
    return converties.map((r) => {
      const row = r as Record<string, unknown>;
      return {
        pieceId: row["piece_id"] as string,
        ordinal: Number(row["ordinal"] ?? 0),
        designation: row["designation"] as string,
        quantity: decOuNul(row["quantity"], 3),
        unitPriceHt: decOuNul(row["unit_price_ht"], dossier.exposant),
        unitPriceTtc: decOuNul(row["unit_price_ttc"], dossier.exposant),
        totalHt: decOuNul(row["total_ht"], dossier.exposant),
        familleCode: row["famille_code"] as string,
        familleSource: (row["famille_source"] as string) ?? "fallback",
        natureLibre: (row["nature_libre"] as string | null) ?? null,
        period: row["period"] as string,
        documentDate: (row["document_date"] as string | null) ?? null,
        citationField: (row["citation_field"] as string | null) ?? null,
        citationQuantity: (row["citation_quantity"] as string | null) ?? null,
        citationUnitPriceHt: (row["citation_unit_price_ht"] as string | null) ?? null,
        citationUnitPriceTtc: (row["citation_unit_price_ttc"] as string | null) ?? null,
        citationTotalHt: (row["citation_total_ht"] as string | null) ?? null,
        source: row["source"] as "lecture" | "cabinet",
      };
    });
  },

  async questions(db: Requete, tenantId: string) {
    const dossier = await deviseDuDossier(db, tenantId);
    const { rows } = await db.query(
      `select id, period, famille_code, observed, baseline, deviation_ratio,
              threshold_code, answer, answered_at, answered_side
         from charge_questions_v where tenant_id = $1 order by created_at desc`,
      [tenantId],
    );
    return rows.map((r) => {
      const row = r as Record<string, unknown>;
      return {
        id: row["id"] as string,
        period: row["period"] as string,
        familleCode: row["famille_code"] as string,
        // Des montants du dossier, à l'exposant de sa devise (revue de #148).
        observed: dec(row["observed"], dossier.exposant),
        baseline: dec(row["baseline"], dossier.exposant),
        deviationRatio: dec(row["deviation_ratio"], 4),
        thresholdCode: row["threshold_code"] as string,
        answer: (row["answer"] as string | null) ?? null,
        answeredAt: (row["answered_at"] as string | null) ?? null,
        // « pme » ou « cabinet » : un « exceptionnel » dit par l'expert est un
        // avis professionnel, pas une déclaration du dirigeant.
        answeredSide: (row["answered_side"] as string | null) ?? null,
      };
    });
  },

  async answer(
    db: Requete,
    input: {
      tenantId: string;
      period: string;
      familleCode: string;
      observed: string;
      baseline: string;
      deviationRatio: string;
      thresholdCode: string;
      packVersionId: string;
      answer: string;
    },
  ): Promise<string> {
    // Les montants restent des CHAÎNES décimales jusqu'à la base : aucun passage
    // par un flottant JavaScript (R1). `pg` les transmet telles quelles au type
    // `numeric`, ce que le client précédent ne pouvait pas garantir.
    const { rows } = await db.query<{ id: string }>(
      `select public.charge_question_answer($1, $2, $3, $4, $5, $6, $7, $8, $9) as id`,
      [
        input.tenantId,
        input.period,
        input.familleCode,
        input.observed,
        input.baseline,
        input.deviationRatio,
        input.thresholdCode,
        input.packVersionId,
        input.answer,
      ],
    );
    return rows[0]!.id;
  },
};
