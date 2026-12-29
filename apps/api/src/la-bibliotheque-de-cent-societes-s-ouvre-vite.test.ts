/**
 * La bibliothèque d'un propriétaire de nombreuses sociétés s'ouvre vite
 * (recette du 7 novembre 2026 : « le chargement est trop lent »).
 *
 * Trois preuves, contre la vraie base et sous l'identité de chacun :
 *
 *   1. L'appel groupé rend, société par société, EXACTEMENT ce que rend
 *      l'appel d'une société — mêmes pièces, même ordre, mêmes champs.
 *   2. La base filtre toujours : une société où l'appelant n'est pas membre
 *      revient vide, jamais en erreur, et rien d'elle ne fuit.
 *   3. Le budget : 150 sociétés et 10 000 pièces se lisent en UN appel — une
 *      requête, quel que soit le nombre de sociétés — et la base y lit un
 *      nombre borné de pages. Le budget se MESURE EN TRAVAIL (requêtes envoyées,
 *      pages lues par la transaction), jamais en millisecondes : le temps d'un
 *      appel dépend de la charge de la machine (1 589 ms contre 1 500 sur un poste
 *      occupé par d'autres suites, pour le même plan), le travail non. Un plan
 *      qui s'effondre (boucles imbriquées : 7,1 s contre 0,34 s, le 9 novembre
 *      2026) lit cent fois plus de pages, et le test le voit à coup sûr.
 *
 *   node --experimental-strip-types --test src/la-bibliotheque-de-cent-societes-s-ouvre-vite.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { PieceLue } from "@malica/socle/ports/repositories";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  type Personne,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur, type Requete } from "./db.ts";
import { organisationDEssai } from "./organisation-d-essai.ts";
import { executerRpc } from "./rpc.ts";

const SOCIETES = 150;
const PIECES = 10_000;
/*
 * Les budgets de pages, posés le 30 novembre 2026 sur le banc tel qu'il est ICI (avec ses
 * remplacements d'une autre société, voir plus bas) et sur deux états de base — neuve, et celle
 * d'une suite complète déjà jouée — puis SANS statistiques (le plan qui s'effondre) :
 *
 *                       base neuve     suite complète    sans statistiques    budget
 *   150 sociétés        194 900        253 100           387 700              320 000
 *   800 pièces vécues    90 700        114 200           176 500              145 000
 *
 * Chaque budget laisse ~25 % au pire état sain et se trouve ~20 % sous l'effondrement. La
 * cloche a son propre budget, par notification, plus bas : un budget absolu dépendait de
 * l'état de la base.
 */
const BUDGET_PAGES = 320_000;
/** Les pièces qui ont vécu : lues, envoyées, vues, précisées, prises en charge. */
const AVEC_HISTOIRE = 800;
const BUDGET_HISTOIRE_PAGES = 145_000;
/** Les remplacements d'une autre société, présents dans toute base qui a servi. */
const REMPLACEMENTS_ETRANGERS = 600;
/** Une cloche qui n'a pas été lue depuis longtemps (846 sur le serveur d'essai). */
const NOTIFICATIONS = 1500;
/** … et une personne fidèle : autant de notifications déjà lues, donc autant de suites à ne pas relire. */
const DEJA_LUES = 1500;
/*
 * LE BUDGET DE LA CLOCHE SE MESURE EN DIFFÉRENCE, PAS EN ABSOLU (29 novembre 2026).
 *
 * Un budget absolu de 6 000 pages était rouge dans les suites complètes (6 264 et 7 737 pages)
 * et vert seul sur une base neuve (3 080 à 3 230) : pour le MÊME code et le MÊME plan, la
 * cloche paie d'abord la résolution des accès de la personne (`app.member_orgs()` et
 * `app.engaged_orgs()`, appelées avant tout envoi), dont le coût dépend de la taille des tables
 * d'identité de la base — 493 pages sur une base neuve, 1 810 sur la base d'une suite complète —
 * et des pages d'index plus profondes quand les tests précédents ont rempli `notif.suites`.
 * Ce ticket d'entrée n'est pas la cloche : il est le même pour une personne sans aucune
 * notification, et le test le MESURE (même appel, sociétés sans notification) pour le retirer.
 *
 * Reste ce que la cloche coûte par notification rendue : une sonde de `notif.suites` par envoi
 * (lue, tranchée) et le tri. Mesuré : 10 pages par notification sur une base neuve, 12 sur celle d'une suite complète ;
 * une sonde qui balaie la table (index retiré) en coûte 84 avec les suites de ce banc (index retirés, mesuré).
 * Le plafond de 20 laisse 65 % au pire état sain mesuré.
 */
const BUDGET_CLOCHE_PAGES_PAR_NOTIFICATION = 20;

type Lot = { tenantId: string; pieces: PieceLue[] };

/** Le travail d'un appel, tel que la base et le fil de requêtes le comptent — pas son temps. */
interface Travail {
  /** Les requêtes envoyées à la base pendant l'appel. */
  requetes: number;
  /** Les pages de tables et d'index que la transaction a demandées (en cache ou non). */
  pages: number;
}

/** Les pages demandées par la transaction en cours, hors catalogues (le compteur lui-même). */
const PAGES_DEMANDEES = `
  select coalesce(sum(pg_stat_get_xact_blocks_fetched(c.oid)), 0)::text as n
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')`;

/**
 * Un appel RPC sous l'identité de `qui`, avec le travail qu'il a coûté : le nombre de requêtes
 * envoyées et de pages demandées. Même porte que `s.fait`, même identité, même RLS.
 */
async function mesure(s: SocieteDEssai, qui: Personne, methode: string, ...args: unknown[]) {
  const [depot, nom] = methode.split(".") as [string, string];
  return sousIdentite(s.gens[qui].id, async (db: Requete) => {
    const lire = async () => Number((await db.query<{ n: string }>(PAGES_DEMANDEES)).rows[0]!.n);
    let requetes = 0;
    const compte = new Proxy(db, {
      get(cible, cle) {
        if (cle !== "query") return Reflect.get(cible, cle) as unknown;
        return (...a: Parameters<Requete["query"]>) => {
          requetes += 1;
          return (cible.query as (...x: unknown[]) => unknown)(...a);
        };
      },
    });
    const avant = await lire();
    const rendu = await executerRpc(compte, { depot, methode: nom, args });
    const travail: Travail = { requetes, pages: (await lire()) - avant };
    return { rendu, travail };
  });
}

/**
 * Les identifiants recopiés portent la marque de l'exécution : sans elle, un second passage sur la
 * même base (le poste, une base de test qui dure) butait sur les identifiants du premier.
 *
 * Recopie `vecue` et ses lignes (lecture, vues, circuit, précisions, écriture,
 * prise en charge) sur `AVEC_HISTOIRE` pièces. Déclencheurs coupés pour cette
 * seule connexion : ce banc pose des faits déjà passés par la vraie porte.
 */
async function recopierLaPieceVecue(
  s: SocieteDEssai,
  vecue: string,
  societes: string[],
  marque: string,
) {
  const c = await s.admin.connect();
  const cible = `($2::uuid[])[1 + (g % array_length($2::uuid[], 1))]`;
  const piece = `md5($4::text || 'banc-histoire-' || g)::uuid`;
  const ecriture = `md5($4::text || 'banc-ecriture-' || g)::uuid`;
  const recopier = async (table: string, ou: string, champs: string) => {
    const avecId = await c.query(
      `select 1 from information_schema.columns
        where table_schema || '.' || table_name = $1 and column_name = 'id'`,
      [table],
    );
    const id = avecId.rowCount ? `'id', gen_random_uuid(),` : "";
    await c.query(
      `insert into ${table}
       select (jsonb_populate_record(null::${table},
                 to_jsonb(x) || jsonb_build_object(${id} ${champs}))).*
         from ${table} x, generate_series(1, $3::int) g
        where ${ou}`,
      [vecue, societes, AVEC_HISTOIRE, marque],
    );
  };
  try {
    await c.query("set session_replication_role = replica");
    await c.query(
      `insert into capture.pieces
       select (jsonb_populate_record(null::capture.pieces,
                 to_jsonb(p) || jsonb_build_object(
                   'id', ${piece}, 'tenant_id', ${cible},
                   'idempotency_key', 'banc-histoire-' || g,
                   'storage_path', 'banc-histoire/' || g, 'sha256', null,
                   'created_at', now() - make_interval(hours => g)))).*
         from capture.pieces p, generate_series(1, $3::int) g
        where p.id = $1`,
      [vecue, societes, AVEC_HISTOIRE, marque],
    );
    const parPiece = `'piece_id', ${piece}, 'tenant_id', ${cible}`;
    for (const t of ["capture.extractions", "capture.circuit", "capture.precisions"]) {
      await recopier(t, "x.piece_id = $1", parPiece);
    }
    await recopier(
      "capture.vues",
      "x.piece_id = $1",
      `${parPiece}, 'cabinet_org_id',
       case when x.cabinet_org_id = x.tenant_id then ${cible} else x.cabinet_org_id end`,
    );
    await c.query(
      `insert into socle.ecritures
       select (jsonb_populate_record(null::socle.ecritures,
                 to_jsonb(x) || jsonb_build_object(
                   'id', ${ecriture}, 'piece_id', ${piece}, 'tenant_id', ${cible},
                   'numero', x.numero + g))).*
         from socle.ecritures x, generate_series(1, $3::int) g
        where x.piece_id = $1`,
      [vecue, societes, AVEC_HISTOIRE, marque],
    );
    await c.query(
      `insert into socle.prises_en_charge
       select (jsonb_populate_record(null::socle.prises_en_charge,
                 to_jsonb(x) || jsonb_build_object(
                   'ecriture_id', ${ecriture}, 'client_tenant_id', ${cible}))).*
         from socle.prises_en_charge x
         join socle.ecritures e on e.id = x.ecriture_id,
              generate_series(1, $3::int) g
        where e.piece_id = $1`,
      [vecue, societes, AVEC_HISTOIRE, marque],
    );
  } finally {
    await c.query("set session_replication_role = origin").catch(() => undefined);
    c.release();
  }
}

describe("la bibliothèque de cent sociétés s'ouvre vite", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let autre: SocieteDEssai;
  const societes: string[] = [];

  before(async () => {
    const marque = `cent-${Date.now()}`;
    s = await monterUneSociete(marque);
    autre = await monterUneSociete(`${marque}-voisin`);

    // Quelques pièces réelles, déposées et lues par la vraie porte.
    const lue = await s.deposer("amel", "entite");
    await s.lire("amel", lue);
    await s.deposer("amel", "personnel");
    await s.deposer("bilel", "entite");
    const etrangere = await autre.deposer("amel", "entite");

    // Les autres sociétés du même propriétaire, par la vraie porte aussi.
    societes.push(s.pme);
    for (let i = 1; i < SOCIETES; i++) {
      const id = await sousIdentiteDuServeur(s.gens.amel.id, async (db) => {
        const { rows } = await organisationDEssai(db, `'pme', $1, 'autonome', null, 'TN', 'TND'`, [
          `SOCIETE ${marque} ${i}`,
        ]);
        return rows[0]!.id;
      });
      societes.push(id);
    }

    /*
     * Dix mille pièces réparties sur les 150 sociétés, recopiées d'une pièce
     * déposée par la porte : seuls l'identifiant, la société, la clé
     * d'idempotence, le chemin et la date changent. Privées, comme une pièce
     * qui attend encore « Pour qui ? » — la liste les rend aussi.
     */
    const modele = await s.deposer("amel", "personnel");
    await s.admin.query(
      `insert into capture.pieces
       select (jsonb_populate_record(null::capture.pieces,
                 to_jsonb(p) || jsonb_build_object(
                   'id', gen_random_uuid(),
                   'tenant_id', ($2::uuid[])[1 + (g % array_length($2::uuid[], 1))],
                   'idempotency_key', 'banc-' || g,
                   'storage_path', 'banc/' || g,
                   'sha256', null,
                   'created_at', now() - make_interval(mins => g)))).*
         from capture.pieces p, generate_series(1, $3::int) g
        where p.id = $1`,
      [modele, societes, PIECES],
    );

    /*
     * ET DES PIÈCES QUI ONT VÉCU (recette du 8 novembre 2026). Les 10 000
     * ci-dessus n'ont aucune histoire : elles passent par le chemin court. En
     * vrai, une pièce est lue, envoyée, vue, précisée, prise en charge — 761
     * pièces réelles coûtaient 14 s. Une pièce qui a fait tout le chemin, par
     * la vraie porte, recopiée avec toutes ses lignes.
     */
    const vecue = await s.deposer("sami", "entite");
    await s.lire("sami", vecue);
    await s.fait("sami", "collab.envoyer", vecue);
    await s.fait("amel", "supervision.voir", vecue);
    await s.fait("sami", "capture.preciser", vecue, "document_date", "2026-10-01");
    await s.fait("amel", "collab.envoyer", vecue);
    await s.fait("expert", "supervision.voir", vecue);
    await s.priseEnCharge(vecue);
    await recopierLaPieceVecue(s, vecue, societes.slice(0, 60), marque);
    // Le centre de la personne : une ligne par notification, à son nom.
    await s.admin.query(
      `insert into notif.envois (tenant_id, destinataire, code, canal, sujet_cle, decision, donnees)
       select ($1::uuid[])[1 + (g % array_length($1::uuid[], 1))], $4::uuid, 'piece.retournee', 'app',
              'banc-' || g, 'a_remettre',
              jsonb_build_object('piece_id', md5($5::text || 'banc-histoire-' || (1 + g % $2::int))::uuid)
         from generate_series(1, $3::int) g`,
      [societes.slice(0, 60), AVEC_HISTOIRE, NOTIFICATIONS, s.gens.amel.id, marque],
    );

    /*
     * Des remplacements qui ne sont PAS à la personne (« Reprendre la photo », société voisine).
     * Dans une base qui a servi, il y en a toujours : les politiques de lecture les rencontrent
     * à chaque ouverture de la bibliothèque. Les poser ici met toutes les bases dans le même
     * état — sans eux, une base neuve ne paie ni leurs sondes d'index (32 000 pages de moins pour
     * 10 805 pièces) ni, avant 20261231398000, le jugement de chacun par `piece_lisible`
     * (2 200 pages chacun) : 108 000 pages sur une base neuve, 295 500 sur celle d'une suite
     * complète, pour le même code.
     */
    await s.admin.query(
      `with nouvelles as (
         insert into capture.pieces
         select (jsonb_populate_record(null::capture.pieces,
                   to_jsonb(p) || jsonb_build_object(
                     'id', gen_random_uuid(), 'tenant_id', $2::uuid,
                     'idempotency_key', 'banc-etranger-' || g,
                     'storage_path', 'banc-etranger/' || g, 'sha256', null,
                     'created_at', now() - make_interval(mins => g)))).*
           from capture.pieces p, generate_series(1, $3::int) g
          where p.id = $1
         returning id, created_at),
       rangees as (
         select id, row_number() over (order by created_at, id) as n from nouvelles)
       insert into capture.remplacements (tenant_id, piece_id, remplacee_par)
       select $2::uuid, a.id, b.id
         from rangees a join rangees b on b.n = a.n + 1
        where a.n % 2 = 1`,
      [etrangere, autre.pme, 2 * REMPLACEMENTS_ETRANGERS],
    );

    // La même personne, des notifications déjà lues il y a longtemps : leurs suites (« lue »)
    // existent, et la cloche ne doit pas les relire pour chacune des notifications qu'elle rend.
    await s.admin.query(
      `with vieux as (
         insert into notif.envois (tenant_id, destinataire, code, canal, sujet_cle, decision, donnees, cree_le)
         select ($1::uuid[])[1 + (g % array_length($1::uuid[], 1))], $3::uuid, 'piece.retournee', 'app',
                'banc-lu-' || g, 'a_remettre', '{}'::jsonb,
                now() - interval '400 days' - make_interval(mins => g)
           from generate_series(1, $2::int) g
         returning id, tenant_id)
       insert into notif.suites (envoi_id, tenant_id, destinataire, nature)
       select id, tenant_id, $3::uuid, 'lue' from vieux`,
      [societes.slice(0, 60), DEJA_LUES, s.gens.amel.id],
    );

    /*
     * Les statistiques d'un serveur qui tourne (9 novembre 2026). Les milliers
     * de lignes ci-dessus arrivent d'un coup : sans statistiques, le
     * planificateur les croit vides et choisit des boucles imbriquées. Mesuré
     * sur une base neuve : 7,1 s sans, 0,34 s avec ; en CI, 8 s, 13,5 s puis
     * le délai de 30 s, selon que l'autovacuum était passé ou non. Un serveur
     * a ses statistiques (l'autovacuum les tient) : c'est ce plan-là que le
     * budget garde.
     */
    // Toute la base : les 150 sociétés et leurs droits comptent autant que
    // les pièces (3,3 s en n'analysant que les tables des pièces).
    await s.admin.query("analyze");
  });

  after(async () => {
    try {
      await s?.admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [societes.slice(1)],
      );
      await autre?.fermer();
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("rend, société par société, ce que rend l'appel d'une société", async () => {
    const seule = (await s.fait("amel", "capture.listAvecLecture", s.pme)) as PieceLue[];
    const lots = (await s.fait("amel", "capture.listAvecLectureDesSocietes", [
      s.pme,
      societes[1],
    ])) as Lot[];
    assert.deepEqual(
      lots.map((l) => l.tenantId),
      [s.pme, societes[1]],
      "une entrée par société, dans l'ordre demandé",
    );
    assert.deepEqual(lots[0]!.pieces, seule);
    const deLaSeconde = (await s.fait(
      "amel",
      "capture.listAvecLecture",
      societes[1],
    )) as PieceLue[];
    assert.deepEqual(lots[1]!.pieces, deLaSeconde);
  });

  it("une société étrangère revient vide, sans erreur et sans fuite", async () => {
    const lots = (await s.fait("amel", "capture.listAvecLectureDesSocietes", [
      s.pme,
      autre.pme,
    ])) as Lot[];
    assert.equal(lots[1]!.tenantId, autre.pme);
    assert.deepEqual(lots[1]!.pieces, [], "la RLS ne laisse rien passer");
    // Le siège ne voit, dans sa société, que ce que l'appel d'une société lui rend.
    const seule = (await s.fait("sami", "capture.listAvecLecture", s.pme)) as PieceLue[];
    const [lot] = (await s.fait("sami", "capture.listAvecLectureDesSocietes", [s.pme])) as Lot[];
    assert.deepEqual(lot!.pieces, seule);
  });

  it("une société écrite en majuscules rend les mêmes pièces", async () => {
    const seule = (await s.fait("amel", "capture.listAvecLecture", s.pme)) as PieceLue[];
    const enCapitales = (await s.fait(
      "amel",
      "capture.listAvecLecture",
      s.pme.toUpperCase(),
    )) as PieceLue[];
    assert.deepEqual(enCapitales, seule);
    const [lot] = (await s.fait("amel", "capture.listAvecLectureDesSocietes", [
      s.pme.toUpperCase(),
    ])) as Lot[];
    assert.deepEqual(lot!.pieces, seule);
  });

  it("refuse ce qui n'est pas une liste bornée de sociétés", async () => {
    await assert.rejects(s.fait("amel", "capture.listAvecLectureDesSocietes", "pas-une-liste"));
    await assert.rejects(s.fait("amel", "capture.listAvecLectureDesSocietes", ["pas-un-uuid"]));
  });

  it(`${SOCIETES} sociétés et ${PIECES} pièces : un appel, une requête, au plus ${BUDGET_PAGES} pages`, async () => {
    // Le travail d'une société seule : la requête ne se répète pas avec le nombre de sociétés.
    const une = await mesure(s, "amel", "capture.listAvecLectureDesSocietes", [s.pme]);
    const { rendu, travail } = await mesure(
      s,
      "amel",
      "capture.listAvecLectureDesSocietes",
      societes,
    );
    const lots = rendu as Lot[];
    const total = lots.reduce((n, l) => n + l.pieces.length, 0);
    console.log(
      `  ${SOCIETES} sociétés, ${total} pièces : ${travail.requetes} requête(s), ${travail.pages} pages`,
    );
    assert.equal(lots.length, SOCIETES);
    assert.ok(total >= PIECES, `${total} pièces rendues`);
    assert.equal(
      travail.requetes,
      une.travail.requetes,
      "autant de requêtes pour 150 sociétés que pour une : pas une requête par société",
    );
    assert.ok(travail.pages <= BUDGET_PAGES, `${travail.pages} pages, budget ${BUDGET_PAGES}`);
  });

  it(`${AVEC_HISTOIRE} pièces qui ont vécu : un appel, au plus ${BUDGET_HISTOIRE_PAGES} pages`, async () => {
    const dossiers = societes.slice(0, 60);
    const { rendu, travail } = await mesure(
      s,
      "amel",
      "capture.listAvecLectureDesSocietes",
      dossiers,
    );
    const vecues = (rendu as Lot[]).flatMap((l) => l.pieces).filter((p) => p.suivi?.priseLe);
    console.log(`  ${vecues.length} pièces prises en charge : ${travail.pages} pages`);
    assert.ok(vecues.length >= AVEC_HISTOIRE, `${vecues.length} pièces qui ont vécu`);
    assert.ok(
      travail.pages <= BUDGET_HISTOIRE_PAGES,
      `${travail.pages} pages, budget ${BUDGET_HISTOIRE_PAGES}`,
    );
  });

  it(`une cloche de ${NOTIFICATIONS} notifications : un appel, au plus ${BUDGET_CLOCHE_PAGES_PAR_NOTIFICATION} pages par notification`, async () => {
    const dossiers = societes.slice(0, 60);
    // Le ticket d'entrée : le même appel sur des sociétés sans autre notification que l'avis de
    // leur rattachement à la licence (R-15, une par société ; même personne, mêmes accès à
    // résoudre). Mesuré deux fois ; seule la seconde compte, la première chauffe les mêmes
    // chemins pour les deux mesures. Le coût par notification se compte hors de ces avis-là.
    const sansNotification = societes.slice(60);
    await mesure(s, "amel", "collab.notifications", sansNotification);
    const entree = await mesure(s, "amel", "collab.notifications", sansNotification);
    const avisDEntree = entree.rendu as Array<{ kind: string; tenantId: string }>;
    assert.ok(
      avisDEntree.every((n) => n.kind === "licence.rattachee"),
      "ces sociétés n'ont que l'avis de leur rattachement",
    );
    assert.equal(
      new Set(avisDEntree.map((n) => n.tenantId)).size,
      avisDEntree.length,
      "un avis par société, pas plus",
    );

    await mesure(s, "amel", "collab.notifications", dossiers);
    const { rendu, travail } = await mesure(s, "amel", "collab.notifications", dossiers);
    const lues = rendu as unknown[];
    const parNotification =
      (travail.pages - entree.travail.pages) / (lues.length - avisDEntree.length);
    console.log(
      `  ${lues.length} notifications : ${travail.pages} pages dont ${entree.travail.pages} d'entrée, ${parNotification.toFixed(1)} par notification`,
    );
    assert.ok(lues.length >= NOTIFICATIONS, `${lues.length} notifications`);
    assert.ok(
      parNotification <= BUDGET_CLOCHE_PAGES_PAR_NOTIFICATION,
      `${parNotification.toFixed(1)} pages par notification, budget ${BUDGET_CLOCHE_PAGES_PAR_NOTIFICATION}`,
    );
  });
});
