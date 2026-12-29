/**
 * Rejuger les pièces aux règles du jour.
 *
 * ================================================================= POURQUOI
 *
 * Le 30 octobre 2026 (PR 142), le Socle a appris à déduire ce que la facture
 * prouve, et propose bien plus souvent. Mais le jugement d'une pièce est posé
 * une fois, en ajout seul (`capture.analyses`), et le dernier passage fait
 * foi : sur le staging, le cabinet lisait encore « le Socle ne propose rien »
 * sur des pièces que les nouvelles règles proposent.
 *
 * ================================================================= CE QUI EST SÛR
 *
 *   — le jugement est celui de `capture.analyser`, rejoué tel quel
 *     (`rejugerLaPiece`) ; une analyse NOUVELLE ne s'ajoute que s'il change :
 *     rejouer deux fois n'ajoute rien ;
 *   — rien d'autre ne s'écrit : ni écriture, ni règlement, ni fait (R7). Une
 *     pièce qui porte une écriture (proposée, ou inscrite et vivante) n'est pas
 *     rejugée : son jugement a déjà servi ;
 *   — seules la version COURANTE d'une pièce, non archivée, et lue ;
 *   — la RLS et l'affectation décident : `app.peut_superviser` — le cabinet
 *     qui tient le dossier (l'expert, ou le collaborateur affecté), la société
 *     seulement quand elle tient ses livres. Un dossier qu'on ne supervise pas
 *     n'est pas dans le périmètre : il n'y a rien à refuser, il n'y est pas ;
 *   — par pages, sous un budget de temps : l'appel rend une `suite` à
 *     repasser tant qu'il en reste. Une pièce qui échoue est consignée au
 *     journal des pannes et n'arrête pas les autres.
 */

import type { Requete } from "../db.ts";
import { journal } from "../depots/journal.ts";

import {
  REGLES_DU_JUGEMENT,
  rejugerLaPiece,
  versionDuJugement,
  versionDuJugementSql,
} from "./analyse.ts";
import { propositionDePiece } from "./proposition.ts";

/*
 * Les bornes d'un appel. Ce ne sont pas des paramètres métier : elles disent
 * combien de travail tient dans UNE transaction de l'API (chaque requête y est
 * coupée à 30 s, `db.ts`). Une page se juge pièce par pièce ; le budget arrête
 * l'appel entre deux pages, et la `suite` reprend où il s'est arrêté.
 */
const PIECES_PAR_PAGE = 50;
const BUDGET_MS = 20_000;

/** L'endroit du code, tel que le journal des pannes le nomme. */
const OU = "api/scan/rejeu";

/**
 * Le périmètre, sur une pièce `p` : ce que l'appelant supervise, version
 * courante, non archivée, lue, sans écriture de pièce proposée ni vivante —
 * sur toute la chaîne des versions, comme toutes les gardes depuis le
 * 29 octobre 2026. La question part des versions de la pièce, jamais des
 * écritures : « piece_id in (versions) » relisait toutes celles du cabinet.
 */
const DANS_LE_PERIMETRE = `
      app.peut_superviser(p.tenant_id)
  and p.archivee_le is null
  and not exists (select 1 from capture.remplacements r where r.piece_id = p.id)
  and exists (select 1 from extractions_v x where x.piece_id = p.id)
  and not exists (
        select 1 from app.versions_de_la_piece(p.id) v (id)
          join ecritures_v e on e.piece_id = v.id
         where e.nature = 'piece'
           and (app.ecriture_vivante(e.id) or (e.status = 'proposee' and e.reverses_id is null)))`;

/**
 * Le dernier jugement `a` d'une pièce est-il à jour ? Sous les règles et les référentiels
 * de mots du jour (`du_jour.version`, `versionDuJugementSql`), ou revérifié sous eux ; ET
 * sur le cours et les réglages comptables du jour. Une seule écriture, pour l'ouverture
 * d'une pièce et pour le rejeu des jugements périmés d'un dossier.
 */
const JUGEMENT_A_JOUR = `coalesce((a.regles = (select version from du_jour) or exists (
              select 1 from capture.analyses_verifiees v
               where v.analyse_id = a.id and v.regles = (select version from du_jour)))
              and app.cours_du_jugement_a_jour(a.tenant_id, a.controles)
              and app.reglages_du_jugement_a_jour(a.tenant_id, a.controles), false)`;

/** Ce que le rejeu a fait — ou, en essai, ce qu'il aurait fait. */
export interface BilanDuRejeu {
  /** Pièces rejugées (jugement recalculé), y compris celles qui n'ont pas changé. */
  rejugees: number;
  /** Pièces dont le jugement a changé : une analyse nouvelle (en essai : l'aurait été). */
  changees: number;
  /** Pièces qui reçoivent une proposition d'écriture après le rejeu. */
  proposables: number;
  /**
   * Pièces toujours sans proposition, par raison : le code de chaque contrôle
   * en défaut quand le verdict bloque, sinon le code de la raison
   * (`RaisonSansEcriture`). Une pièce compte dans chacune de ses raisons.
   */
  nonProposables: Record<string, number>;
  /** Pièces en échec, consignées au journal des pannes. */
  enEchec: number;
  /** Le détail des pièces dont le jugement change, pour cet appel. */
  changements: Array<{ pieceId: string; tenantId: string; proposable: boolean }>;
  /** Où reprendre ; `null` quand tout le périmètre a été parcouru. */
  suite: string | null;
  /** La version appliquée : les règles et les référentiels de mots (`versionDuJugement`). */
  regles: string;
}

/** Les raisons d'une pièce sans proposition. */
function raisonsDe(p: Awaited<ReturnType<typeof propositionDePiece>>): string[] {
  if (p.ok) return [];
  if (p.controlesEnDefaut && p.controlesEnDefaut.length > 0) return p.controlesEnDefaut;
  return [p.raisonCode ?? `verdict.${p.verdictCode ?? "inconnu"}`];
}

/**
 * Consigner l'échec d'une pièce, sans jamais en créer un second. Au dossier de
 * la pièce si l'appelant en est membre, sinon au cabinet qui le tient : le
 * journal des pannes ne s'écrit que chez soi (RLS).
 */
async function consignerLEchec(db: Requete, tenantId: string, pieceId: string, e: unknown) {
  try {
    const { rows } = await db.query<{ ou: string | null }>(
      `select coalesce(
                (select $1::uuid where $1::uuid in (select app.member_orgs())),
                (select g.cabinet_org_id from identity.engagements g
                  where g.pme_org_id = $1 and g.status = 'actif'
                    and g.cabinet_org_id in (select app.member_orgs())
                  limit 1)) as ou`,
      [tenantId],
    );
    const chez = rows[0]?.ou;
    if (!chez) return;
    const erreur = e instanceof Error ? e : new Error(String(e));
    await journal.consigner(db, {
      tenantId: chez,
      ou: OU,
      message: `rejeu de la pièce ${pieceId} : ${erreur.message}`,
      pile: erreur.stack ?? null,
    });
  } catch {
    // Le journal lui-même a échoué : l'échec reste compté dans le bilan.
  }
}

/**
 * Ce que l'ouverture a fait : rien à faire (`a_jour`, ou `hors_perimetre`),
 * un jugement qui change (`change`), ou qui tient sous les règles du jour et
 * le dit (`verifie`). Seuls les deux derniers ont recalculé le jugement.
 */
export type IssueALOuverture = "a_jour" | "hors_perimetre" | "change" | "verifie";

/**
 * Rejuger, à l'ouverture, une pièce dont le jugement a été rendu sous des
 * règles plus anciennes — si l'appelant la supervise et qu'elle est dans le
 * périmètre. Un jugement est à jour quand sa dernière analyse porte la
 * version du jour (`versionDuJugement`), ou qu'un constat sous cette version la nomme
 * (`capture.analyses_verifiees`) : il ne se recalcule alors pas.
 */
export async function rejugerALOuverture(db: Requete, pieceId: string): Promise<IssueALOuverture> {
  // À jour : sous les règles du jour et les référentiels de mots du jour
  // (`versionDuJugementSql` : un motif ajouté périme le jugement), ET sur le
  // cours que la règle de change désigne aujourd'hui — un cours saisi,
  // importé ou corrigé depuis périme le jugement d'une pièce en devise
  // (`app.cours_du_jugement_a_jour`) —, ET sur les réglages comptables qu'il
  // a lus (`app.reglages_du_jugement_a_jour`).
  const { rows } = await db.query<{ a_jour: boolean; dans: boolean }>(
    `with du_jour as (select ${versionDuJugementSql("$2::text")} as version)
     select ${JUGEMENT_A_JOUR} as a_jour,
            exists (select 1 from capture.pieces p
                     where p.id = $1 and ${DANS_LE_PERIMETRE}) as dans
       from (select 1) un
       left join lateral (select y.id, y.regles, y.tenant_id, y.controles from capture.analyses y
                           where y.piece_id = $1 order by y.created_at desc limit 1) a on true`,
    [pieceId, REGLES_DU_JUGEMENT],
  );
  if (rows[0]?.a_jour) return "a_jour";
  if (!rows[0]?.dans) return "hors_perimetre";
  const { change, verifie } = await rejugerLaPiece(db, pieceId);
  return change ? "change" : verifie ? "verifie" : "a_jour";
}

/**
 * Rejuger les pièces du périmètre — d'un dossier, ou de tous ceux que
 * l'appelant supervise. `essai` : tout est joué puis annulé (point de reprise
 * de la transaction), le bilan dit ce qui changerait.
 */
export async function rejugerLesPieces(
  db: Requete,
  options: { tenantId?: string | null; apres?: string | null; essai?: boolean } = {},
): Promise<BilanDuRejeu> {
  const debut = Date.now();
  const bilan: BilanDuRejeu = {
    rejugees: 0,
    changees: 0,
    proposables: 0,
    nonProposables: {},
    enEchec: 0,
    changements: [],
    suite: null,
    regles: await versionDuJugement(db),
  };
  // En essai, tout se joue puis s'annule — les traces de panne comprises :
  // l'essai n'écrit rien, ses échecs se lisent dans le bilan.
  if (options.essai) await db.query("savepoint rejeu_essai");

  let apres = options.apres ?? null;
  for (;;) {
    const { rows: page } = await db.query<{ id: string; tenant_id: string }>(
      `select p.id, p.tenant_id from capture.pieces p
        where ($1::uuid is null or p.tenant_id = $1)
          and ($2::uuid is null or p.id > $2)
          and ${DANS_LE_PERIMETRE}
        order by p.id
        limit $3`,
      [options.tenantId ?? null, apres, PIECES_PAR_PAGE],
    );
    for (const piece of page) {
      await db.query("savepoint rejeu_piece");
      try {
        const { change } = await rejugerLaPiece(db, piece.id, { essai: options.essai ?? false });
        const proposition = await propositionDePiece(db, piece.id);
        await db.query("release savepoint rejeu_piece");
        bilan.rejugees += 1;
        if (proposition.ok) bilan.proposables += 1;
        for (const r of raisonsDe(proposition))
          bilan.nonProposables[r] = (bilan.nonProposables[r] ?? 0) + 1;
        if (change) {
          bilan.changees += 1;
          bilan.changements.push({
            pieceId: piece.id,
            tenantId: piece.tenant_id,
            proposable: proposition.ok,
          });
        }
      } catch (e) {
        await db.query("rollback to savepoint rejeu_piece");
        bilan.enEchec += 1;
        await consignerLEchec(db, piece.tenant_id, piece.id, e);
      }
    }
    if (page.length < PIECES_PAR_PAGE) break;
    apres = page[page.length - 1]!.id;
    if (Date.now() - debut >= BUDGET_MS) {
      bilan.suite = apres;
      break;
    }
  }

  if (options.essai) await db.query("rollback to savepoint rejeu_essai");
  return bilan;
}

/**
 * Rejuger les jugements PÉRIMÉS d'une société qui tient ses livres (pilote, 22 novembre
 * 2026).
 *
 * Le rejeu à l'ouverture ne passe que par les écrans du cabinet (la proposition, la
 * validation) : une société sans comptabilité ne les ouvre jamais. Ses pièces gardaient le
 * jugement d'avant les règles du jour, et « Vos charges » restait à 0 sur une facture que
 * les règles du jour tranchent (MAP, Phoenix de juin). Les écrans de la société qui lisent
 * ces chiffres appellent donc ce rejeu : seules les pièces dont le dernier jugement est
 * périmé sont rejugées, une page à la fois ; à jour, il ne coûte qu'une requête. Une société
 * dont le cabinet tient les livres n'est pas concernée : son cabinet rejuge à l'ouverture.
 */
export async function rejugerLesPerimeesDuDossier(db: Requete, tenantId: string): Promise<number> {
  const { rows: page } = await db.query<{ id: string }>(
    `with du_jour as (select ${versionDuJugementSql("$2::text")} as version)
     select p.id from capture.pieces p
       join lateral (select y.id, y.regles, y.tenant_id, y.controles from capture.analyses y
                      where y.piece_id = p.id order by y.created_at desc limit 1) a on true
      where p.tenant_id = $1
        and not app.livres_tenus_par_le_cabinet(p.tenant_id)
        and ${DANS_LE_PERIMETRE}
        and not ${JUGEMENT_A_JOUR}
      order by p.id
      limit $3`,
    [tenantId, REGLES_DU_JUGEMENT, PIECES_PAR_PAGE],
  );
  let rejugees = 0;
  for (const piece of page) {
    await db.query("savepoint rejeu_perimee");
    try {
      await rejugerLaPiece(db, piece.id);
      await db.query("release savepoint rejeu_perimee");
      rejugees += 1;
    } catch (e) {
      await db.query("rollback to savepoint rejeu_perimee");
      await consignerLEchec(db, tenantId, piece.id, e);
    }
  }
  return rejugees;
}
