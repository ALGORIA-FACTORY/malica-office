/**
 * Les conversations avec Malica.
 *
 * ============================================================= L'ISOLATION
 *
 * Aucune méthode de ce fichier ne filtre par personne. Pas de `where
 * created_by = ...`, nulle part. C'est R6 : l'isolation est portée par la
 * base. Les politiques d'`agents.conversations` n'ouvrent la lecture qu'à
 * l'auteur, et encore faut-il qu'il ait toujours accès au dossier.
 *
 * Un filtre écrit ici serait au mieux redondant, au pire trompeur : le jour où
 * quelqu'un l'oublie sur une nouvelle méthode, rien ne se voit — alors qu'une
 * politique oubliée REFUSE. C'est la différence entre les deux, et c'est
 * pourquoi le filtre ne vit pas dans ce fichier.
 *
 * ====================================================== CE QUI N'EST PAS ICI
 *
 * L'appel au modèle. Ce dépôt garde ce qui a été dit ; il ne fait dire rien à
 * personne. Le raisonnement, l'invite et le corpus vivent côté web.
 */

import type {
  PropositionDAction,
  SourceDeLAssistant,
  BlocDeReponse,
} from "@malica/socle/ports/assistant";

import { clientsDuFil, sansCesClients } from "../malica/assistant/clients-du-fil.ts";
import type { Requete } from "../db.ts";

export interface ConversationResume {
  id: string;
  titre: string;
  createdAt: string;
  updatedAt: string;
  messages: number;
}

export interface MessageDuFil {
  id: string;
  role: "user" | "assistant";
  contenu: string;
  raisonnement: string | null;
  model: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  latencyMs: number | null;
  createdAt: string;
  /** Les sources que la réponse citait ; nul pour une question ou un fil ancien. */
  sources: SourceDeLAssistant[] | null;
  /** Les actions que la réponse proposait ; nul s'il n'y en avait aucune. */
  propositions: PropositionDAction[] | null;
  /** Les clients d'une comptabilité dont la réponse tient quelque chose ; absent s'il n'y en a aucun. */
  clients?: string[];
  /** Les blocs que la réponse montrait ; nul s'il n'y en avait aucun. */
  blocs: BlocDeReponse[] | null;
  /** La réponse est d'un domaine que la comptabilité peut recevoir. */
  partageable: boolean;
  /** La réponse est déjà dans la file de la comptabilité. */
  auCabinet: boolean;
}

/**
 * La marque des clients se range au bout des sources, dans la colonne que la porte écrit déjà. Elle
 * n'est pas une source : `ouvrir` l'en sépare, et l'écran ne la reçoit jamais parmi elles.
 */
const MARQUE_DES_CLIENTS = "clients";
interface MarqueDesClients {
  marque: typeof MARQUE_DES_CLIENTS;
  clients: string[];
}
const estLaMarque = (s: unknown): s is MarqueDesClients =>
  (s as { marque?: unknown } | null)?.marque === MARQUE_DES_CLIENTS;

/** Le nombre de fils rendus à l'écran. Au-delà, on ne lit plus, on cherche. */
const PLAFOND_LISTE = 60;

function sourcesEtClients(rangees: unknown): Pick<MessageDuFil, "sources" | "clients"> {
  if (!Array.isArray(rangees)) return { sources: null };
  const sources = rangees.filter((s) => !estLaMarque(s)) as SourceDeLAssistant[];
  const marque = rangees.find(estLaMarque);
  return {
    sources: sources.length > 0 ? sources : null,
    ...(marque ? { clients: marque.clients } : {}),
  };
}

export const conversations = {
  /** Le micro de la discussion est-il allumé à la tour ? La base répond, pour toute personne connectée. */
  async microOuvert(db: Requete): Promise<boolean> {
    const { rows } = await db.query<{ r: boolean }>(
      `select plateforme.fonction_ouverte('micro_malica') as r`,
    );
    return Boolean(rows[0]?.r);
  },

  /** Les fils de cette personne sur ce dossier, le plus récent d'abord. */
  async lister(db: Requete, tenantId: string): Promise<ConversationResume[]> {
    const { rows } = await db.query<Record<string, unknown>>(
      `select c.id, c.titre, c.created_at, c.updated_at,
              (select count(*) from agents.conversation_messages m
                where m.conversation_id = c.id) as messages
         from agents.conversations c
        where c.tenant_id = $1
        order by c.updated_at desc
        limit $2`,
      [tenantId, PLAFOND_LISTE],
    );
    return rows.map((r) => ({
      id: r["id"] as string,
      titre: r["titre"] as string,
      createdAt: String(r["created_at"]),
      updatedAt: String(r["updated_at"]),
      messages: Number(r["messages"]),
    }));
  },

  /** Le fil complet, dans l'ordre où il a été dit. */
  async ouvrir(db: Requete, conversationId: string): Promise<MessageDuFil[]> {
    const { rows } = await db.query<Record<string, unknown>>(
      `select m.id, m.role, m.contenu, m.created_at, m.sources, m.propositions, m.blocs,
              coalesce(d.partage_comptabilite, false) as partageable,
              -- Same rule as public.arbitrage_creer: a submission points to the question, or to
              -- nothing when it left before the exchange was stored; its text then names it.
              m.role = 'assistant' and exists (
                select 1 from agents.conversation_messages q
                  join agents.arbitrages a on a.conversation_id = q.conversation_id
                 where q.conversation_id = m.conversation_id and q.role = 'user'
                   and q.created_at = m.created_at
                   and (a.message_id = q.id
                        or (a.message_id is null and btrim(a.question) = btrim(q.contenu)))
              ) as au_cabinet
         from agents.conversation_messages m
         left join plateforme.domaines_du_conseil d on d.code = m.domaine
        where m.conversation_id = $1
        -- A question and its answer share one transaction, hence one created_at: at
        -- equal instants the question comes first (un-fil-se-relit-dans-l-ordre.test.ts).
        order by m.created_at, (m.role <> 'user'), m.id`,
      [conversationId],
    );
    const fil = rows.map((r): MessageDuFil => ({
      id: r["id"] as string,
      role: r["role"] as "user" | "assistant",
      contenu: r["contenu"] as string,
      // Gardés au journal des agents, jamais rendus au client : le raisonnement
      // (ANO-023, 21 octobre 2026), puis le modèle, les jetons et la durée (lot C,
      // 10 novembre 2026). Les clés restent — une application installée les lit —,
      // à valeur neutre.
      raisonnement: null,
      model: null,
      tokensIn: null,
      tokensOut: null,
      latencyMs: null,
      createdAt: String(r["created_at"]),
      // Ce que la réponse citait et proposait : un fil rouvert les réaffiche.
      ...sourcesEtClients(r["sources"]),
      propositions: Array.isArray(r["propositions"])
        ? (r["propositions"] as MessageDuFil["propositions"])
        : null,
      blocs: Array.isArray(r["blocs"]) ? (r["blocs"] as MessageDuFil["blocs"]) : null,
      partageable: r["partageable"] === true,
      auCabinet: r["au_cabinet"] === true,
    }));
    // Une réponse tirée du dossier d'un client ne survit pas au droit de le lire (R6 : c'est la
    // base qui dit lesquels restent ouverts à cette personne).
    const clients = clientsDuFil(fil);
    if (clients.length === 0) return fil;
    const { rows: ouverts } = await db.query<{ id: string }>(
      `select x.id::text as id from app.engaged_orgs() as x(id) where x.id = any($1::uuid[])`,
      [clients],
    );
    const lisibles = new Set(ouverts.map((o) => o.id.toLowerCase()));
    return sansCesClients(fil, new Set(clients.filter((c) => !lisibles.has(c))));
  },

  /** Un fil neuf, sans titre : Malica le nommera après le premier échange. */
  async ouvrirNouvelle(db: Requete, tenantId: string): Promise<{ id: string }> {
    const { rows } = await db.query<{ id: string }>(`select public.conversation_ouvrir($1) as id`, [
      tenantId,
    ]);
    return { id: rows[0]!.id };
  },

  /**
   * Une question du client, seule (21 octobre 2026, ANO-002).
   *
   * Le client écrit SES questions ; la réponse de Malica, elle, n'est écrite
   * que par le serveur (`ajouter`, réservée). Une question sans réponse est
   * un fil en attente — celui d'une question relue par le cabinet —, pas un
   * fil abîmé.
   */
  async poser(db: Requete, input: { conversationId: string; question: string }): Promise<void> {
    // La porte refuse une question vide et un fil qui n'est pas le sien.
    await db.query(`select public.conversation_poser($1, $2)`, [
      input.conversationId,
      input.question,
    ]);
  },

  /**
   * Un message au bout du fil.
   *
   * La question et la réponse arrivent ensemble : une question enregistrée
   * seule, si l'appel au modèle échoue ensuite, laisserait un fil qui pose une
   * question sans jamais y répondre.
   */
  async ajouter(
    db: Requete,
    input: {
      conversationId: string;
      question: string;
      reponse: string;
      raisonnement?: string | null;
      model?: string | null;
      tokensIn?: number | null;
      tokensOut?: number | null;
      latencyMs?: number | null;
      /** Les sources citées par la réponse, rangées avec elle. */
      sources?: unknown[] | null;
      /** Les actions proposées (boutons), rangées avec la réponse. */
      propositions?: unknown[] | null;
      /** Les blocs montrés (chiffre clé, tableau), rangés avec la réponse. */
      blocs?: unknown[] | null;
      /** Les clients d'une comptabilité dont la réponse tient quelque chose. */
      clients?: string[] | null;
      /** De quoi parle la réponse ; sans lui, elle ne se partage pas avec la comptabilité. */
      domaine?: string | null;
    },
  ): Promise<void> {
    const sources: unknown[] = [
      ...(input.sources ?? []),
      ...(input.clients?.length ? [{ marque: MARQUE_DES_CLIENTS, clients: input.clients }] : []),
    ];
    await db.query(
      `select public.conversation_repondre($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb, $12)`,
      [
        input.conversationId,
        input.question,
        input.reponse,
        input.raisonnement ?? null,
        input.model ?? null,
        input.tokensIn ?? null,
        input.tokensOut ?? null,
        input.latencyMs ?? null,
        sources.length > 0 ? JSON.stringify(sources) : null,
        input.propositions?.length ? JSON.stringify(input.propositions) : null,
        input.blocs?.length ? JSON.stringify(input.blocs) : null,
        input.domaine ?? null,
      ],
    );
  },

  /**
   * Ce que les contrôles ont trouvé sur une réponse.
   *
   * Écrit après coup, sur le message déjà rangé : le contrôle ne retient pas
   * la réponse, il la juge. Une réponse qui n'a rien déclenché n'écrit aucune
   * ligne — l'absence EST le vert, et compter les lignes suffit à mesurer.
   */
  async journaliserControles(
    db: Requete,
    input: {
      tenantId: string;
      messageId: string | null;
      verdicts: Array<{ code: string; suite: string; detail: string }>;
    },
  ): Promise<void> {
    if (!Array.isArray(input.verdicts) || input.verdicts.length === 0) return;
    // La porte tronque le détail à 500 caractères.
    await db.query(
      `select public.conversation_controles_journaliser($1, $2, $3::text[], $4::text[], $5::text[])`,
      [
        input.tenantId,
        input.messageId,
        input.verdicts.map((v) => v.code),
        input.verdicts.map((v) => v.suite),
        input.verdicts.map((v) => v.detail),
      ],
    );
  },

  /** Le dernier message d'assistant d'un fil — celui qu'on vient d'écrire. */
  async dernierMessage(db: Requete, conversationId: string): Promise<{ id: string } | null> {
    const { rows } = await db.query<{ id: string }>(
      `select id from agents.conversation_messages
        where conversation_id = $1 and role = 'assistant'
        order by created_at desc, id desc limit 1`,
      [conversationId],
    );
    return rows[0] ?? null;
  },

  /**
   * Le geste du comptable : juste, ou faux.
   *
   * `attendu` est facultatif, et c'est pourtant lui qui compte : sans la
   * bonne réponse, un « faux » dit qu'il y a un problème sans dire lequel.
   */
  async juger(
    db: Requete,
    input: {
      tenantId: string;
      messageId: string;
      verdict: "juste" | "faux";
      attendu?: string | null;
    },
  ): Promise<void> {
    await db.query(`select public.conversation_juger($1, $2, $3, $4)`, [
      input.tenantId,
      input.messageId,
      input.verdict,
      input.attendu ?? null,
    ]);
  },

  /**
   * Le titre du fil.
   *
   * Sert à Malica pour le nommer, et à la personne pour le renommer : c'est
   * le même geste, et la base ne distingue pas les deux. La politique de mise
   * à jour n'ouvre le droit qu'à l'auteur, dans les deux cas.
   */
  async renommer(db: Requete, input: { conversationId: string; titre: string }): Promise<void> {
    // La porte coupe le titre à 120 caractères et refuse un titre vide.
    await db.query(`select public.conversation_renommer($1, $2)`, [
      input.conversationId,
      input.titre,
    ]);
  },

  /**
   * Effacer un fil, et ses messages avec lui.
   *
   * Ce que la suppression n'emporte PAS : `agents.agent_runs`, le journal des
   * appels — modèle, jetons, coût. Il ne porte aucun texte, et il reste.
   */
  async supprimer(db: Requete, conversationId: string): Promise<void> {
    await db.query(`select public.conversation_supprimer($1)`, [conversationId]);
  },
};
