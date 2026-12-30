/**
 * Le compte d'une vente, par la NATURE de ce qu'elle vend (réglage
 * `ventes.compte`, décidé par le CEO le 31 octobre 2026 ; plan NC 01).
 *
 * ================================================================= LA RÈGLE
 *
 * Chaque article vendu se range par sa désignation : le premier motif qui la
 * reconnaît, au plus petit rang (`ref.motifs_de_nature_de_vente`, sur le modèle
 * de `ref.biens_immobilisables`). Le compte d'une nature est celui de son rôle,
 * résolu comme tout rôle : le dossier, son cabinet, puis le pack (R10).
 *
 * Une ligne de taux prend la nature de ses articles. Une facture mêlée se
 * ventile, ligne par ligne, quand les montants des articles le PROUVENT : leur
 * somme, par nature, est exactement la base de la ligne. Sinon rien ne se
 * devine : TOUTE la vente reste sans compte, et la proposition porte la
 * réserve nommée « nature de la vente à préciser ».
 *
 * Un article que rien ne reconnaît laisse SON compte à choisir (25 décembre
 * 2026) : le 701 qui le recevait ne convient qu'à un bien que la société a
 * fabriqué, et la nomenclature ne donne aucun compte par défaut à une vente.
 * La comptabilité choisit la nature (`public.vente_classer`) ; retenue pour
 * l'article, elle se propose à la vente suivante. Dans l'ordre : ce qu'une
 * personne a choisi pour cette pièce, les motifs, puis l'habitude.
 *
 * L'option `unique_cabinet` range toute vente au compte du repli, que le
 * cabinet choisit dans son plan comptable : aucune réserve, c'est son choix.
 *
 * Aucun compte, aucun mot n'est écrit ici (R4) : les natures, leurs rôles et
 * leurs motifs sont au référentiel, datés.
 */
import type { NaturesDeLaVente } from "@malica/socle/ports/repositories";

import type { Requete } from "../db.ts";

import { LiaisonObligatoire } from "./controles-d-ecriture.ts";
import { AMBIGU, compteDuRole } from "./reglement.ts";
import type { ReglagesResolus } from "./reglages-comptables.ts";
import { ventilerParCompte, type NatureAPreciser, type Ventilation } from "./ventilation.ts";

export type { NatureAPreciser, Ventilation };

/** Le réglage que ce module applique, et ses deux options. */
const REGLAGE = "ventes.compte";
const OPTIONS = ["par_nature_article", "unique_cabinet"] as const;
type OptionDesVentes = (typeof OPTIONS)[number];

/** Une nature d'article vendu, son compte résolu et ses motifs. */
export interface NatureDeVente {
  code: string;
  compte: string;
  rang: number;
  repli: boolean;
  /**
   * Quand la TVA de ce qui est vendu devient exigible (`livraison` ou
   * `encaissement`) : `app.jour_d_imputation_tva` en décide le jour.
   */
  exigibilite: string;
  /** Les motifs (expressions régulières de JavaScript, lues sans casse et en Unicode). */
  motifs: readonly string[];
}

/** Ce qui est retenu en base pour un article ; `designation` nulle : une pièce lue sans article. */
export interface NatureRetenue {
  designation: string | null;
  /** La nature que la comptabilité a choisie sur cette pièce. */
  choisie: string | null;
  pourLArticle: boolean;
  /** Celle qu'elle a retenue pour le même article, sur une autre vente du dossier. */
  habitude: string | null;
}

/** Ce que la proposition d'une vente sait des comptes de vente du dossier. */
export interface VentesDuDossier {
  option: OptionDesVentes;
  natures: readonly NatureDeVente[];
  retenues: readonly NatureRetenue[];
}

/**
 * Le compte d'une ligne dont la nature reste à choisir, le temps du calcul : le pivot refuse un
 * compte vide. La proposition le vide ensuite (`COMPTE_A_CHOISIR`). Ce n'est pas un compte.
 */
export const VENTE_SANS_COMPTE = "a_choisir";

/** L'option du dossier ; nulle quand le pack ne porte pas le réglage. */
export function optionDesVentes(r: ReglagesResolus): OptionDesVentes | null {
  const v = r.get(REGLAGE);
  if (v === undefined) return null;
  const option = OPTIONS.find((o) => o === v);
  if (!option) throw new Error("reglage.ventes.illisible");
  return option;
}

/** Un jour d'un pack : ce qui fixe les natures en vigueur. */
interface JourDuPack {
  pack: string;
  jour: string;
}

interface NatureDuPack {
  code: string;
  role_code: string;
  rang: number;
  repli: boolean;
  exigibilite: string;
  compte_du_pack: string | null;
  motifs: string[];
}

const cleDuJour = (j: JourDuPack) => `${j.pack}|${j.jour}`;

/** Les natures en vigueur à chacun de ces jours, au plus petit rang d'abord : une instruction. */
async function naturesDesPacks(
  db: Requete,
  jours: readonly JourDuPack[],
): Promise<Map<string, NatureDuPack[]>> {
  const distincts = [...new Map(jours.map((j) => [cleDuJour(j), j])).values()];
  const parJour = new Map<string, NatureDuPack[]>(distincts.map((j) => [cleDuJour(j), []]));
  if (distincts.length === 0) return parJour;
  const { rows } = await db.query<NatureDuPack & JourDuPack>(
    `select j.pack, j.jour::text as jour, n.code, n.role_code, n.rang, n.repli, n.exigibilite, b.account_code as compte_du_pack,
            coalesce(array(select m.motif from ref.motifs_de_nature_de_vente m
                            where m.pack_version_id = n.pack_version_id and m.nature = n.code
                              and m.valid_from <= j.jour
                              and (m.valid_to is null or m.valid_to >= j.jour)
                            order by m.motif collate "C"), '{}') as motifs
       from unnest($1::uuid[], $2::date[]) as j (pack, jour)
       join ref.natures_de_vente n on n.pack_version_id = j.pack and n.valid_from <= j.jour
                                  and (n.valid_to is null or n.valid_to >= j.jour)
       left join ref.role_bindings b
              on b.pack_version_id = n.pack_version_id and b.role_code = n.role_code
      order by n.rang`,
    [distincts.map((j) => j.pack), distincts.map((j) => j.jour)],
  );
  for (const { pack, jour, ...nature } of rows)
    parJour.get(cleDuJour({ pack, jour }))!.push(nature);
  return parJour;
}

/**
 * Les natures en vigueur au jour dit, leurs motifs, et le compte de chacune :
 * pour un dossier, son paramétrage, celui de son cabinet, puis le pack ; sans
 * dossier (le relevé d'essai), le pack seul.
 */
export async function lireLesNaturesDeVente(
  db: Requete,
  pack: string,
  jour: string,
  dossier: string | null,
): Promise<NatureDeVente[]> {
  const natures: NatureDeVente[] = [];
  for (const n of (await naturesDesPacks(db, [{ pack, jour }])).values().next().value!) {
    const compte = dossier
      ? await compteDuRole(db, dossier, n.role_code, pack, null)
      : n.compte_du_pack;
    if (compte === AMBIGU) throw new Error("reglage.ventes.compte_ambigu");
    if (!compte) throw new LiaisonObligatoire(n.role_code);
    natures.push({
      code: n.code,
      compte,
      rang: n.rang,
      repli: n.repli,
      exigibilite: n.exigibilite,
      motifs: n.motifs,
    });
  }
  if (natures.length > 0 && natures.filter((n) => n.repli).length !== 1)
    throw new Error("reglage.ventes.repli");
  return natures;
}

/** La nature d'une désignation : la première reconnue, au plus petit rang ; nulle sinon. */
function natureDe<N extends { motifs: readonly string[] }>(
  designation: string,
  natures: readonly N[],
): N | null {
  return natures.find((n) => n.motifs.some((m) => new RegExp(m, "iu").test(designation))) ?? null;
}

/**
 * Ce que ces ventes ont de retenu en base, article par article (`public.natures_de_la_vente`) :
 * les choix de la comptabilité sur la pièce, et l'habitude de l'article.
 */
export async function naturesRetenues(
  db: Requete,
  pieces: readonly string[],
): Promise<Map<string, NatureRetenue[]>> {
  const parPiece = new Map<string, NatureRetenue[]>(pieces.map((id) => [id, []]));
  if (pieces.length === 0) return parPiece;
  const { rows } = await db.query<NatureRetenue & { piece: string }>(
    `select piece_id as piece, designation, choisie, pour_l_article as "pourLArticle", habitude
       from public.natures_de_la_vente($1::uuid[])`,
    [pieces],
  );
  for (const { piece, ...retenue } of rows) parPiece.get(piece)!.push(retenue);
  return parPiece;
}

/** Le même article, écrit autrement : le miroir de `app.designation_comparable`. */
const comparable = (designation: string | null) =>
  designation?.replace(/\s+/g, " ").trim().toLowerCase() || null;

/** La nature d'un article et d'où elle vient ; nulle quand personne ne sait. Pure. */
function natureDeLArticle<N extends { code: string; motifs: readonly string[] }>(
  article: NatureRetenue,
  natures: readonly N[],
): { nature: N; source: "personne" | "regle" | "habitude" } | null {
  const deCode = (code: string | null) => natures.find((n) => n.code === code);
  const choisie = deCode(article.choisie);
  if (choisie) return { nature: choisie, source: "personne" };
  const reconnue = article.designation ? natureDe(article.designation, natures) : null;
  if (reconnue) return { nature: reconnue, source: "regle" };
  const habituelle = deCode(article.habitude);
  return habituelle ? { nature: habituelle, source: "habitude" } : null;
}

/**
 * La nature de chaque article d'une vente, d'où elle vient, et les natures du pack avec leur compte
 * dans ce dossier : la plus utilisée d'abord. « Utilisée » : les écritures de vente vivantes du
 * dossier qui créditent ce compte. Rien n'est choisi pour la comptabilité.
 */
export async function naturesDeLaVente(
  db: Requete,
  pieceId: string,
  locale: string,
): Promise<NaturesDeLaVente> {
  const { rows } = await db.query<{ dossier: string; pack: string | null; jour: string }>(
    `select p.tenant_id as dossier, app.pack_de_la_piece(p.id) as pack,
            app.jour_de_la_nature(p.id)::text as jour
       from pieces_v p where p.id = $1`,
    [pieceId],
  );
  const piece = rows[0];
  if (!piece?.pack) throw Object.assign(new Error("refus.introuvable.piece"), { code: "42501" });
  const natures = await lireLesNaturesDeVente(db, piece.pack, piece.jour, piece.dossier);
  const { rows: details } = await db.query<{ code: string; libelle: string; ecritures: number }>(
    `select c.code, coalesce(d.value, fr.value, c.code) as libelle,
            (select count(distinct e.id)::int
               from ecriture_lignes_v l
               join ecritures_v e on e.id = l.ecriture_id
              where e.tenant_id = $1 and e.status = 'booked' and e.nature = 'piece'
                and e.reverses_id is null and l.account_code = c.compte and l.credit > 0
                and not exists (select 1 from ecritures_v r where r.reverses_id = e.id)
            ) as ecritures
       from unnest($2::text[], $3::text[]) as c (code, compte)
       left join ref_labels_v d on d.ns = 'nature_de_vente' and d.key = c.code and d.locale = $4
       left join ref_labels_v fr on fr.ns = 'nature_de_vente' and fr.key = c.code
                                and fr.locale = 'fr'`,
    [piece.dossier, natures.map((n) => n.code), natures.map((n) => n.compte), locale],
  );
  const detail = new Map(details.map((d) => [d.code, d]));
  const offertes = natures
    .map((n) => ({ compte: n.compte, ...detail.get(n.code)! }))
    .sort((a, b) => b.ecritures - a.ecritures);
  return {
    lignes: (await naturesRetenues(db, [pieceId])).get(pieceId)!.map((article) => {
      const trouvee = natureDeLArticle(article, natures);
      return {
        designation: article.designation,
        nature: trouvee?.nature.code ?? null,
        source: trouvee?.source ?? null,
        pourLArticle: article.pourLArticle,
      };
    }),
    natures: offertes.map(({ code, libelle, compte, ecritures }, i) => ({
      code,
      libelle,
      compte,
      laPlusUtilisee: i === 0 && ecritures > 0,
    })),
  };
}

/**
 * Parmi ces ventes, celles dont la nature reste à choisir : `valider` les refuse, la file ne les
 * range donc pas « prêtes ». Un dossier au compte unique n'a rien à choisir. Trois instructions
 * pour toute la file, quel que soit le nombre de pièces.
 */
export async function ventesANatureInconnue(
  db: Requete,
  pieces: readonly string[],
): Promise<Set<string>> {
  if (pieces.length === 0) return new Set();
  const { rows } = await db.query<{ piece: string; pack: string; jour: string }>(
    `with ventes as materialized (
       select p.id, p.tenant_id, k.pack_version_id as pack, j.jour
         from pieces_v p
         join app.packs_des_pieces($1::uuid[]) k on k.piece_id = p.id
         join app.jours_de_la_nature($1::uuid[]) j on j.piece_id = p.id
        where p.id = any($1::uuid[])),
     -- « materialized » : une fois par jour distinct, jamais une fois par pièce.
     reglages as materialized (
       select d.tenant_id, d.pack, d.jour, r.valeur
         from (select distinct tenant_id, pack, jour from ventes where pack is not null) d
         cross join lateral app.reglage_comptable(d.tenant_id, d.pack, d.jour) r
        where r.code = $2)
     select v.id as piece, v.pack, v.jour::text as jour
       from ventes v
       join reglages r on r.tenant_id = v.tenant_id and r.pack = v.pack and r.jour = v.jour
      where r.valeur = $3`,
    [pieces, REGLAGE, OPTIONS[0]],
  );
  const natures = await naturesDesPacks(db, rows);
  const retenues = await naturesRetenues(
    db,
    rows.map((r) => r.piece),
  );
  return new Set(
    rows
      .filter((r) =>
        retenues
          .get(r.piece)!
          .some((article) => natureDeLArticle(article, natures.get(cleDuJour(r))!) === null),
      )
      .map((r) => r.piece),
  );
}

/** La nature de chaque désignation d'une pièce, selon ce qui est retenu en base pour elle. */
const naturesParDesignation = (
  natures: readonly NatureDeVente[],
  retenues: readonly NatureRetenue[],
) => {
  const parArticle = new Map(retenues.map((r) => [comparable(r.designation), r]));
  return (designation: string | null) =>
    natureDeLArticle(
      parArticle.get(comparable(designation)) ?? {
        designation,
        choisie: null,
        pourLArticle: false,
        habitude: null,
      },
      natures,
    )?.nature ?? null;
};

/**
 * L'exigibilité de ce qu'une pièce vend — ou achète : c'est la vente du
 * fournisseur. Celle de ses natures quand tous ses articles en ont une seule ;
 * nulle (indécidable) sans article, avec un article dont personne ne sait la
 * nature (nommé dans `inconnus`), ou avec deux exigibilités. Pure.
 *
 * `retenues` : ce que la comptabilité a choisi pour cette vente, et l'habitude
 * de l'article. Le même ordre que le compte de vente, donc le même choix
 * déplace le compte ET le mois (26 décembre 2026). Vide pour un achat.
 */
export function exigibiliteDesArticles(
  articles: ReadonlyArray<{ designation?: string | null }>,
  natures: readonly NatureDeVente[],
  retenues: readonly NatureRetenue[] = [],
): { exigibilite: string | null; inconnus: string[] } {
  const natureDeCelle = naturesParDesignation(natures, retenues);
  const designations = articles.flatMap((a) =>
    a.designation?.trim() ? [a.designation.trim()] : [],
  );
  // Une vente lue sans article : la nature choisie vaut pour toute la pièce.
  const reconnues = (designations.length > 0 ? designations : [null]).map((d) => ({
    d,
    nature: natureDeCelle(d),
  }));
  const inconnus = reconnues.flatMap((x) => (x.nature === null && x.d !== null ? [x.d] : []));
  const exigibilites = new Set(reconnues.map((x) => x.nature?.exigibilite ?? null));
  return { exigibilite: exigibilites.size === 1 ? [...exigibilites][0]! : null, inconnus };
}

/**
 * La ventilation d'une vente : pour chaque ligne de taux, ses comptes (et la
 * part de chacun quand elle se ventile), et la réserve s'il y a lieu. Pure.
 *
 * `lignes` porte le code et la base de chaque ligne en unités mineures de la
 * devise de la pièce (la normalisation du jugement) ; `enDevise` dit que la
 * pièce se convertit : une ventilation chiffrée y demanderait un arrondi que le
 * Socle ne tranche pas, son compte reste donc à choisir.
 */
export function ventilerLesVentes(p: {
  lignes: ReadonlyArray<{ code: string; ht: number }>;
  articles: ReadonlyArray<{
    designation?: string | null;
    total_ht?: string | null;
    tax_code?: string | null;
  }>;
  exposant: number;
  enDevise: boolean;
  ventes: VentesDuDossier;
}): { ventilation: Ventilation; reserve: NatureAPreciser | null } {
  const natures = [...p.ventes.natures].sort((a, b) => a.rang - b.rang);
  const repli = natures.find((n) => n.repli);
  if (!repli) throw new Error("reglage.ventes.repli");
  if (p.ventes.option === "unique_cabinet")
    return {
      ventilation: p.lignes.map(() => [{ account_code: repli.compte, montant: null }]),
      reserve: null,
    };
  const natureDeCelle = naturesParDesignation(natures, p.ventes.retenues);
  const compteDe = (designation: string | null) => natureDeCelle(designation)?.compte ?? null;
  const articles = p.articles.flatMap((a) => {
    const designation = a.designation?.trim();
    return designation ? [{ ...a, designation, compte: compteDe(designation) }] : [];
  });
  // Une vente lue sans article, dont la nature est choisie : elle vaut pour toutes ses lignes.
  const deLaPiece = articles.length === 0 ? compteDe(null) : null;
  if (deLaPiece)
    return {
      ventilation: p.lignes.map(() => [{ account_code: deLaPiece, montant: null }]),
      reserve: null,
    };
  // L'article inconnu garde sa part, sans compte : ce qui est reconnu à côté le reste.
  const inconnus = articles.filter((a) => a.compte === null).map((a) => a.designation);
  const { ventilation, reserve } = ventilerParCompte({
    code: "nature_de_vente",
    lignes: p.lignes,
    articles: articles.map((a) => ({ ...a, compte: a.compte ?? VENTE_SANS_COMPTE })),
    exposant: p.exposant,
    enDevise: p.enDevise,
    repli: VENTE_SANS_COMPTE,
    reserverSansArticle: true,
  });
  return {
    ventilation,
    reserve:
      inconnus.length > 0
        ? { code: "nature_de_vente", raison: "inconnue", articles: inconnus }
        : reserve,
  };
}
