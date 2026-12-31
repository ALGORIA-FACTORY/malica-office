/**
 * Les routes de Malica — tout ce qui fait parler un modèle.
 *
 * ============================================================== POURQUOI
 *
 * Ces gestes tournaient dans le serveur web, en fonctions serveur, parce que
 * les clés des modèles ne devaient pas atteindre le navigateur. Ils tournent
 * maintenant ici, pour trois raisons qui se renforcent : l'API est le seul
 * processus dont dépend un téléphone, le serveur web n'a plus aucun secret,
 * et le harnais d'épreuves — qui ne parle qu'à l'API — les couvre enfin.
 *
 * ============================================================ PAS DANS /rpc
 *
 * `/rpc` exécute chaque appel dans une transaction, sous l'identité, et la
 * base coupe une transaction inactive après dix secondes. Un appel de modèle
 * dure de dix secondes à quelques minutes : il n'a pas sa place dedans. Ces
 * routes s'exécutent hors transaction ; ce qu'elles lisent en base passe par
 * `creerAppelLocal`, qui ouvre une transaction courte par lecture.
 *
 * ================================================================ CE QUI SORT
 *
 * La chaîne de lecture parle en codes (« lecture.illisible ») et l'écran les
 * traduit. Le CODE d'une erreur de lecture est donc rendu, seul ; tout autre
 * message reste au serveur (règle du dirigeant, 6 novembre 2026 : aucun texte
 * technique à l'écran).
 */
import { raw, Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";

import { codeDeLecture, estUnManqueDuLecteur } from "@malica/socle/issue-de-lecture";

import { sousIdentite } from "./db.ts";
import { creerAppelLocal, PieceIntrouvable } from "./malica/appel-local.ts";
import type { EvenementDeLAssistant } from "@malica/socle/ports/assistant";
import type { ReponseDeMalica } from "@malica/socle/ports/malica";

import { converserAvecRepli, verifierLeDossier } from "./malica/assistant/agent.ts";
import { clientClaudeEnFlux } from "./malica/assistant/claude-flux.ts";
import { Rafale } from "./malica/assistant/debit.ts";
import { clientDeepSeekEnFlux } from "./malica/assistant/deepseek-flux.ts";
import { clientGeminiEnFlux } from "./malica/assistant/gemini-flux.ts";
import { repliParDeepSeek } from "./malica/assistant/repli.ts";
import { redigerLeBriefing } from "./malica/briefing.ts";
import { askMalica, repondreAuCabinet } from "./malica/conseil/ask.ts";
import { demanderLAvis } from "./malica/conseil/avis.ts";
import { clientClaudeHttp } from "./malica/conseil/client-claude.ts";
import { conseilCite } from "./malica/conseil/conseil-cite.ts";
import { empreinteDeLaQuestion } from "./malica/conseil/corpus.ts";
import { coureurDeLectures } from "./malica/lecture/coureur.ts";
import { Depense } from "./malica/lecture/depense.ts";
import { porteDEnvoi } from "./malica/lecture/envoi-externe.ts";
import { creerLecteurGoogle, type ReglageDuLecteurGoogle } from "./malica/lecture/google-docai.ts";
import { registre } from "./malica/lecture/lectures-en-cours.ts";
import { PDF_QUI_NE_S_OUVRE_PAS } from "./malica/lecture/pdf-text.ts";
import { entierDeLEnvironnement, limiteParAppelant } from "./limite-par-appelant.ts";
import { journaliserDesReleves } from "./malica/journal-d-un-appel.ts";
import {
  GRILLE_DE_LA_CARTE,
  LecteurIndisponible,
  lireCarteFiscale,
  type ContexteDeLaCarte,
  type RegimeDisponible,
} from "./malica/lecture/lire-carte.ts";
import { lireLaChaine } from "./malica/lecture/designation.ts";
import {
  LectureRefusee,
  readPieceFlow,
  relireSousLeTypeChoisi,
} from "./malica/lecture/read-flow.ts";
import { refaireLaSimulation, SimulationARefaire } from "./malica/assistant/simulation.ts";
import { redigerLePv } from "./malica/pv/rediger.ts";
import { compterLaQuestion, demandeUnePrecision } from "./malica/question-comptee.ts";
import { introuvableLisible, REFUS_SANS_CLE, refusLisible } from "./refus.ts";
import { RpcIntrouvable } from "./rpc.ts";
import { classeurXlsx, TYPE_MIME_XLSX } from "./xlsx.ts";
import { exigerIdentite } from "./session.ts";

export const malica = Router();
malica.use(exigerIdentite);
/**
 * Limite par personne de toute la porte `/malica` : chaque geste d'ici peut
 * appeler un modèle payant ou lire un fichier de plusieurs mégaoctets. Posée
 * APRÈS l'identité. Elle borne un script ; le quota du jour et le plafond du
 * mois, eux, bornent la dépense (`exigerLeDebit`). Réglable :
 * `MALICA_APPELS_PAR_MINUTE`.
 */
malica.use(
  limiteParAppelant({
    porte: "malica",
    parMinute: entierDeLEnvironnement("MALICA_APPELS_PAR_MINUTE", 600),
  }),
);

/** Une saisie que la route refuse avant tout travail — un refus, pas une panne. */
class SaisieInvalide extends Error {}

const Uuid = z.string().guid();
const Locale = z.enum(["fr", "en", "ar"]).default("fr");

/** L'API vue de l'intérieur, sous l'identité de la requête. */
function api(req: Request) {
  const id = req.utilisateur!.id;
  return creerAppelLocal((travail) => sousIdentite(id, travail));
}

/**
 * La pièce est-elle visible de l'appelant ? Sinon : introuvable.
 *
 * Campagne du 21 octobre 2026 (ANO-003, critique) : le registre des lectures
 * en cours est indexé par la pièce, et la route rendait la lecture qui
 * tournait à quiconque connaissait son identifiant — une autre organisation
 * recevait verdict, drapeaux et modèle. Rejoindre est légitime entre membres
 * qui voient la pièce (deux onglets, un collègue) ; la RLS de `pieces_v` dit
 * qui la voit, et ce contrôle passe AVANT le registre.
 */
async function pieceVisible(req: Request, pieceId: string): Promise<boolean> {
  return sousIdentite(req.utilisateur!.id, async (db) => {
    const { rows } = await db.query("select 1 from pieces_v where id = $1", [pieceId]);
    return rows.length > 0;
  });
}

async function exigerPieceVisible(req: Request, pieceId: string): Promise<void> {
  if (!(await pieceVisible(req, pieceId))) {
    throw new PieceIntrouvable(`pièce introuvable : ${pieceId}`);
  }
}

/**
 * Exécute un geste et répond. Les refus rédigés et les introuvables gardent
 * leur statut, par leur clé ; une panne ne rend que le code de lecture
 * qu'elle porte (que l'écran sait traduire), ou « erreur interne ».
 */
function repondre(res: Response, next: NextFunction, travail: () => Promise<unknown>): void {
  travail()
    .then((resultat) => {
      res.json(resultat);
    })
    .catch((erreur: unknown) => {
      if (erreur instanceof z.ZodError) {
        res.status(400).json({ erreur: "refus.saisie.mal_formee" });
        return;
      }
      if (erreur instanceof SaisieInvalide) {
        res.status(400).json({ erreur: erreur.message });
        return;
      }
      // Une clé fixe : ni l'identifiant reçu, ni le nom de la méthode ne reviennent.
      if (erreur instanceof PieceIntrouvable) {
        res.status(404).json({ erreur: "refus.introuvable.piece" });
        return;
      }
      if (erreur instanceof RpcIntrouvable) {
        res.status(404).json({ erreur: erreur.message });
        return;
      }
      // Un refus de lecture est une décision de la base, pas une panne : 4xx,
      // avec son motif tel quel. La file hors ligne relance sur 5xx et
      // abandonne sur 4xx — un refus déguisé en panne se rejouerait sans fin.
      // Le lecteur de la carte est tombé (PaddleOCR muet, modèle de vision absent ou en
      // panne) : une indisponibilité, que l'écran dit — jamais « erreur interne ».
      if (erreur instanceof LecteurIndisponible) {
        console.error("[malica]", erreur);
        res.status(503).json({ erreur: erreur.message });
        return;
      }
      if (erreur instanceof LectureRefusee) {
        res.status(403).json({ erreur: erreur.motif, motif: erreur.motif });
        return;
      }
      const absent = introuvableLisible(erreur);
      if (absent) {
        res.status(404).json({ erreur: absent });
        return;
      }
      // Un fichier déposé qui n'est pas un PDF lisible est une faute du
      // fichier, pas une panne : pdf.js le nomme (ANO-036, PDF tronqué).
      if (erreur instanceof Error && PDF_QUI_NE_S_OUVRE_PAS.has(erreur.name)) {
        res.status(422).json({ erreur: "le fichier déposé n'est pas un PDF lisible" });
        return;
      }
      const refus = refusLisible(erreur);
      if (refus) {
        // Une phrase levée sans clé ne part pas à l'écran (R12) : le serveur la garde.
        if (refus === REFUS_SANS_CLE) console.error("[malica] refus sans clé", erreur);
        res.status(400).json({ erreur: refus });
        return;
      }
      if (!(erreur instanceof Error)) {
        next(erreur);
        return;
      }
      // Une panne : le détail au journal du serveur, jamais au client — le
      // message d'un moteur ou de la base nomme ses tables et ses fichiers.
      // Seul le CODE d'un échec de lecture (« lecture.illisible ») passe, sans
      // le libellé qui l'entoure : l'écran sait le dire dans la langue de la
      // personne.
      // La trace mène la ligne : l'écran en montre le début comme référence (« réf. 5D013FBA »).
      console.error(`[malica] trace ${String(res.getHeader("x-malica-trace") ?? "-")}`, erreur);
      const code = codeDeLecture(erreur.message);
      // Le lecteur a manqué : une indisponibilité, comme pour la carte, pas une panne d'ici.
      res.status(estUnManqueDuLecteur(code) ? 503 : 500).json({ erreur: code ?? "erreur interne" });
    });
}

/* ------------------------------------------------------------ la lecture */

/**
 * Lire une pièce — ou rejoindre la lecture qui tourne déjà pour elle.
 *
 * `?attendre=0` lance sans attendre : c'est ce que demande la file hors
 * ligne du téléphone, qui n'a pas à tenir une requête ouverte pendant des
 * minutes. Sans ce paramètre, la réponse est le résultat, comme avant.
 *
 * ===================================== L'ACCUSÉ PART APRÈS L'ÉCRITURE, PAS AVANT
 *
 * Cette route répondait `{enCours:true}` sur une promesse en MÉMOIRE DU
 * PROCESSUS. Le téléphone tenait donc un accusé de prise en charge que rien
 * ne portait : le processus meurt, la lecture meurt, et le refus d'une
 * lecture d'arrière-plan s'est déjà perdu de cette façon.
 *
 * Le travail s'enregistre maintenant D'ABORD, dans `fabrique.travaux`, et
 * l'accusé ne part qu'après ce retour. C'est la règle qui justifie toute la
 * file durable, et c'est l'ordre des deux instructions qui la tient.
 */
malica.post("/lectures/:pieceId", (req, res, next) => {
  repondre(res, next, async () => {
    const pieceId = Uuid.parse(req.params["pieceId"]);
    const depart = Date.now();

    if (req.query["attendre"] === "0") {
      // D'ABORD la trace durable. Si elle échoue, l'appelant le sait : on ne
      // répond pas « en cours » sur rien.
      const travail = await api(req).rpc<{ travailId: string; deja: boolean }>(
        "fabrique",
        "enregistrerLecture",
        [pieceId],
      );
      /*
       * ENSUITE le coureur, et c'est lui qui PREND le travail en base.
       *
       * La prise est un fait inscrit : si ce processus meurt pendant la
       * lecture, le travail redevient prenable tout seul passé son âge
       * d'abandon, et le balayage le reprend (`balayage-des-lectures.ts`).
       *
       * Il tourne sous l'identité de l'appelant, parce que `travail_prendre`
       * et `lecture_consommer` répondent à la RLS et qu'aucun chemin
       * utilisateur n'emprunte un rôle privilégié (R6).
       */
      coureurDeLectures(req.utilisateur!.id, pieceId);
      return { enCours: true, travailId: travail.travailId, deja: travail.deja };
    }

    await exigerPieceVisible(req, pieceId);
    const lecture = registre<Awaited<ReturnType<typeof readPieceFlow>>>().lireOuRejoindre(
      pieceId,
      () => readPieceFlow(api(req), pieceId),
    );
    const resultat = await lecture;
    // La durée réelle d'une lecture, mesurée côté serveur : c'est elle qui
    // dit si la personne attend dix secondes ou quatre minutes. Atelier
    // seulement — en service, cette mesure appartient à la télémétrie.
    if (process.env["NODE_ENV"] !== "production") {
      console.info(
        `[lecture] ${pieceId} terminée en ${Math.round((Date.now() - depart) / 1000)} s (${resultat.model})`,
      );
    }
    return resultat;
  });
});

/**
 * Une lecture est-elle en cours pour cette pièce ? L'écran le demande quand
 * il revient — après un verrouillage, un rechargement, une coupure — pour
 * attendre le résultat au lieu d'annoncer une panne ou de relancer.
 */
malica.get("/lectures/:pieceId", (req, res, next) => {
  repondre(res, next, async () => {
    const pieceId = Uuid.parse(req.params["pieceId"]);
    // Une pièce qu'on ne voit pas n'a, pour soi, aucune lecture en cours : la
    // même réponse que pour une pièce qui n'existe pas, et rien n'apprend
    // qu'elle existe ailleurs (ANO-003).
    if (!(await pieceVisible(req, pieceId))) return { enCours: false, depuisMs: null };
    const l = registre().etat(pieceId);
    return { enCours: l !== null, depuisMs: l ? Date.now() - l.depuis : null };
  });
});

/**
 * Relire une pièce déjà lue sous le type que la personne vient de choisir au crayon — par le
 * moteur seul, sur le plan gardé en base (`relireSousLeTypeChoisi`). Aucun lecteur ni modèle
 * n'est appelé et aucune lecture n'est décomptée : la route n'a donc ni quota ni débit à
 * tenir. La base garde l'écriture : seul le serveur inscrit des champs lus, et seulement sur
 * une pièce encore modifiable.
 */
malica.post("/lectures/:pieceId/sous-le-type", (req, res, next) => {
  repondre(res, next, async () => {
    const pieceId = Uuid.parse(req.params["pieceId"]);
    await exigerPieceVisible(req, pieceId);
    return relireSousLeTypeChoisi(api(req), pieceId);
  });
});

/* ---------------------------------------------------- la carte fiscale */

const TAILLE_MAX_CARTE = "12mb";

/**
 * L'œil lit la carte d'identification fiscale. Les octets arrivent tels
 * quels dans le corps — une image ou un PDF de plusieurs mégaoctets n'a pas
 * sa place dans un JSON, et `/rpc` s'arrête à un.
 *
 * Lire n'établit rien : la lecture propose ce qu'elle a vu, c'est l'expert
 * qui arrête la fiche (R10), par `identite.etablirFiche`.
 *
 * Elle se lit SANS modèle (le moteur et la grille `carte_identification_fiscale`,
 * `lire-carte.ts`, 7 décembre 2026) ; le relevé d'une image et le départage d'un
 * champ resté vide peuvent encore appeler un modèle payant, sur un corps de douze
 * mégaoctets : elle passe donc par le même débit que « Parler à Malica » (quota du jour, rafale de la
 * minute), APRÈS le refus d'un envoi vide et AVANT tout travail. Le plafond du
 * mois est celui d'un dossier : il s'applique quand l'appelant nomme le sien
 * (`tenantId`, que l'écran de la fiche envoie). Sans dossier — il n'existe pas
 * encore, ou l'application est ancienne —, le quota par personne reste exigé, et
 * la dépense s'inscrit au nom de la personne : elle compte chez le fournisseur.
 */
malica.post("/carte", raw({ type: () => true, limit: TAILLE_MAX_CARTE }), (req, res, next) => {
  repondre(res, next, async () => {
    const jurisdiction = z.string().min(2).max(8).parse(req.query["jurisdiction"]);
    const octets = req.body as Buffer;
    if (!Buffer.isBuffer(octets) || octets.length === 0) throw new SaisieInvalide("carte.vide");
    const dossier = Uuid.optional().parse(req.query["tenantId"]);
    const mime = req.headers["content-type"]?.split(";")[0]?.trim() || "image/jpeg";

    await exigerLeDebit(req);
    if (dossier) await api(req).rpc("conseil", "exigerBudget", [dossier]);

    // Les régimes et la grille de la carte viennent de la base AVANT la lecture : le moteur
    // lit dans le domaine du pack, il n'invente pas un intitulé (R4).
    // Et ce que l'organisation laisse partir chez un fournisseur extérieur (`envoi-externe.ts`).
    const [regimes, contexte, niveau, reglageGoogle] = await Promise.all([
      api(req).rpc<RegimeDisponible[]>("identite", "regimesDisponibles", [jurisdiction]),
      api(req).rpc<ContexteDeLaCarte>("capture", "contexteHorsDossier", [
        jurisdiction,
        GRILLE_DE_LA_CARTE,
      ]),
      api(req).rpc<string>("capture", "envoiDeLaLecture", [dossier ?? null]),
      api(req).rpc<ReglageDuLecteurGoogle | null>("capture", "lecteurGoogle", []),
    ]);

    const depense = new Depense();
    const lecture = lireCarteFiscale({
      dataUrl: `data:${mime};base64,${octets.toString("base64")}`,
      mime,
      bytes: new Uint8Array(octets),
      regimes,
      contexte,
      envoi: porteDEnvoi(niveau),
      ...(reglageGoogle ? { google: creerLecteurGoogle(api(req), reglageGoogle) } : {}),
      depense,
      // Les IA de secours, dans l'ordre et sous les budgets de la tour.
      chaine: async () =>
        lireLaChaine(await api(req).rpc<unknown>("capture", "chaineDeDesignation", [])),
    });
    // Lue ou non, la carte a payé ses appels : ils s'inscrivent avant la réponse.
    return lecture.finally(() =>
      journaliserDesReleves(api(req), dossier ?? null, "malica.carte", depense.tous),
    );
  });
});

/* ------------------------------------------------------------- Malica */

const Question = z.object({
  tenantId: Uuid,
  pieceId: Uuid.nullish(),
  question: z.string().trim().min(2).max(4000),
  locale: Locale,
  mode: z.enum(["reasoner", "chat"]).default("reasoner"),
  conversationId: Uuid.nullish(),
});

const rafale = new Rafale();

/**
 * Le débit d'une question à Malica, AVANT tout appel payant : le quota du jour
 * (compté en base, qui refuse d'elle-même) puis la rafale de la minute. Les
 * deux bornes viennent de la base, réglées dans la tour (R4).
 */
async function exigerLeDebit(req: Request): Promise<void> {
  const debit = await api(req).rpc<{ parMinute: number }>("conseil", "exigerDebit", []);
  if (!rafale.admettre(req.utilisateur!.id, debit.parMinute))
    throw new SaisieInvalide("refus.assistant.debit");
}

/**
 * Ce que le navigateur reçoit d'une réponse : jamais la mécanique. Le modèle, les
 * jetons, la durée et l'identifiant d'exécution restent au journal des agents
 * (lot C, 10 novembre 2026). Les clés demeurent — une application installée les
 * lit encore — à valeur neutre.
 */
function pourLeNavigateur<T extends ReponseDeMalica>(r: T): T {
  return {
    ...r,
    reasoning: null,
    model: "",
    latencyMs: 0,
    tokensIn: null,
    tokensOut: null,
    runId: null,
  };
}

malica.post("/demander", (req, res, next) => {
  repondre(res, next, async () => {
    const q = Question.parse(req.body);
    await exigerLeDebit(req);
    const appel = api(req);
    return pourLeNavigateur(
      await compterLaQuestion(appel, q.tenantId, () =>
        askMalica(appel, {
          tenantId: q.tenantId,
          pieceId: q.pieceId ?? null,
          question: q.question,
          locale: q.locale,
          mode: q.mode,
          conversationId: q.conversationId ?? null,
        }),
      ),
    );
  });
});

const Avis = z.object({ tenantId: Uuid, conversationId: Uuid, locale: Locale });

/**
 * « Demander l'avis de ma comptabilité » sur la dernière réponse d'un fil. Le
 * serveur relit le fil : le navigateur ne nomme que lui. Sans effet la
 * seconde fois (voir `demanderLAvis`).
 */
malica.post("/avis", (req, res, next) => {
  repondre(res, next, async () => demanderLAvis(api(req), Avis.parse(req.body)));
});

const QuestionDuCabinet = z.object({
  tenantId: Uuid,
  question: z.string().trim().min(3).max(4000),
  locale: Locale,
});

/** La question libre de l'expert au corpus — même moteur, sans dossier ni arbitrage. */
malica.post("/conseil", (req, res, next) => {
  repondre(res, next, async () => {
    const q = QuestionDuCabinet.parse(req.body);
    const appel = api(req);
    return compterLaQuestion(appel, q.tenantId, () => repondreAuCabinet(appel, q));
  });
});

const QuestionCitee = z.object({
  tenantId: Uuid,
  question: z.string().trim().min(3).max(2000),
  locale: Locale,
  /** La date d'effet : l'état du droit à ce jour. Absente : aujourd'hui à Tunis. */
  jour: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
});

/**
 * Le conseil CITÉ : Claude répond sur les passages du corpus, chaque
 * affirmation avec sa citation, et dit ce que les textes ne disent pas.
 */
malica.post("/conseil-cite", (req, res, next) => {
  repondre(res, next, async () => {
    const q = QuestionCitee.parse(req.body);
    const appel = api(req);
    return compterLaQuestion(
      appel,
      q.tenantId,
      () =>
        conseilCite(appel, q, {
          client: clientClaudeHttp({ apiKey: process.env["ANTHROPIC_API_KEY"] }),
          // Sous le corpus, pas sous le conseil cité : la tour y compte une réponse par latence.
          empreinte: (question) =>
            empreinteDeLaQuestion(
              appel,
              { tenantId: q.tenantId, agent: "malica.corpus" },
              question,
            ),
        }),
      // Aucun texte trouvé : aucun modèle n'a répondu.
      (r) => (r.horsCorpus ? "rendue" : "repondue"),
    );
  });
});

/* --------------------------------------------------- Parler à Malica */

const QuestionALAssistant = z.object({
  tenantId: Uuid,
  question: z.string().trim().min(1).max(4000),
  locale: Locale,
  conversationId: Uuid.nullish(),
  /** Les pièces jointes, déjà déposées et confiées à la lecture Malica (R2). */
  pieceIds: z.array(Uuid).max(5).default([]),
  /** La personne regarde « Toutes les sociétés » : le serveur décide lesquelles. */
  toutesLesSocietes: z.boolean().default(false),
});

/**
 * « Parler à Malica » — l'assistant conversationnel, en flux.
 *
 * Ce qui peut refuser refuse AVANT le flux, en 4xx ordinaire : saisie, dossier
 * hors des droits, juridiction absente, plafond du mois. Ensuite seulement la
 * réponse passe en `text/event-stream`, un événement par ligne `data:` (voir
 * `@malica/socle/ports/assistant`). Une panne en cours de flux devient un
 * événement `erreur` : les en-têtes sont partis, le statut ne change plus.
 */
malica.post("/assistant", (req, res, next) => {
  let fluxOuvert = false;
  const emettre = (ev: EvenementDeLAssistant) => {
    if (!res.writableEnded) res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
  };
  const travail = async () => {
    const q = QuestionALAssistant.parse(req.body);
    const appel = api(req);
    const dossier = await verifierLeDossier(appel, q.tenantId);
    await exigerLeDebit(req);

    const ouvrirLeFlux = () => {
      res.status(200);
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("X-Accel-Buffering", "no");
      res.flushHeaders();
      fluxOuvert = true;
    };

    const cleClaude = process.env["ANTHROPIC_API_KEY"]?.trim();
    const clientConseil = clientClaudeHttp({ apiKey: cleClaude });
    const outilConseil = { tenantId: q.tenantId, agent: "malica.assistant.conseil" };
    try {
      await compterLaQuestion(
        appel,
        q.tenantId,
        () => {
          ouvrirLeFlux();
          return converserAvecRepli(
            appel,
            dossier,
            {
              tenantId: q.tenantId,
              question: q.question,
              locale: q.locale,
              conversationId: q.conversationId ?? null,
              pieceIds: q.pieceIds,
              toutesLesSocietes: q.toutesLesSocietes,
            },
            {
              claude: cleClaude ? clientClaudeEnFlux({ apiKey: cleClaude }) : null,
              deepseek: process.env["DEEPSEEK_API_KEY"]?.trim()
                ? clientDeepSeekEnFlux({ apiKey: process.env["DEEPSEEK_API_KEY"] })
                : null,
              gemini: clientGeminiEnFlux,
              conseil: (question, jour) =>
                conseilCite(
                  appel,
                  { tenantId: q.tenantId, question, locale: q.locale, jour },
                  {
                    client: clientConseil,
                    // L'outil `conseil_fiscal` compte dans le plafond propre de l'assistant.
                    empreinte: (texte) => empreinteDeLaQuestion(appel, outilConseil, texte),
                    agent: outilConseil.agent,
                    rendreLesPassages: true,
                  },
                ),
              repli: repliParDeepSeek(appel, { tenantId: q.tenantId, locale: q.locale }),
            },
            emettre,
          );
        },
        (fin) =>
          fin.mesure.repli === "arret"
            ? "rendue"
            : demandeUnePrecision(fin)
              ? "precision"
              : "repondue",
      );
    } catch (e) {
      // La question n'était pas ouverte : un refus ordinaire, avant le flux.
      if (!fluxOuvert) throw e;
      console.error(`[assistant] ${e instanceof Error ? e.message : String(e)}`);
      emettre({ type: "erreur", erreur: refusLisible(e) ?? "assistant.indisponible" });
    }
    res.end();
  };
  travail().catch((erreur: unknown) => {
    if (fluxOuvert) {
      emettre({ type: "erreur", erreur: "assistant.indisponible" });
      res.end();
      return;
    }
    // Avant le flux : le même traitement que toute route de Malica.
    repondre(res, next, () => Promise.reject(erreur));
  });
});

/* ------------------------------------------------- l'export d'un bloc */

const CelluleDeFeuille = z.union([
  z.object({ texte: z.string().max(500) }).strict(),
  z.object({ montant: z.string().regex(/^-?\d{1,18}(\.\d{1,6})?$/) }).strict(),
]);
const LigneDeFeuille = z.array(CelluleDeFeuille).min(1).max(30);
const BlocAExporter = z.object({
  titre: z.string().trim().min(1).max(120),
  droiteAGauche: z.boolean().default(false),
  feuille: z.object({
    entete: z.array(z.string().max(120)).min(1).max(30),
    lignes: z.array(LigneDeFeuille).max(5000),
    totaux: z.array(LigneDeFeuille).max(10).optional(),
  }),
});

/**
 * Un bloc de réponse, en classeur Excel.
 *
 * L'écran envoie la feuille du bloc qu'il affiche (`BlocDeReponse.feuille`) ;
 * la route la met en forme — une feuille, des montants que le tableur additionne
 * — et rend les octets. Elle ne lit rien en base et ne calcule rien : elle
 * écrit ce qu'on lui donne, dans des bornes. L'écrivain est celui du journal du
 * jour (`xlsx.ts`) : un seul, pas deux.
 */
malica.post("/blocs/classeur", (req, res, next) => {
  let saisie: z.infer<typeof BlocAExporter>;
  try {
    saisie = BlocAExporter.parse(req.body);
  } catch {
    res.status(400).json({ erreur: "refus.saisie.mal_formee" });
    return;
  }
  try {
    const octets = classeurXlsx(
      {
        // Un nom de feuille Excel ne porte ni « / \\ ? * [ ] : ».
        nom: saisie.titre.replace(/[\\/?*[\]:]/g, " "),
        entete: saisie.feuille.entete,
        lignes: saisie.feuille.lignes,
        ...(saisie.feuille.totaux ? { totaux: saisie.feuille.totaux } : {}),
        droiteAGauche: saisie.droiteAGauche,
      },
      new Date(),
    );
    res.status(200).setHeader("Content-Type", TYPE_MIME_XLSX);
    res.send(Buffer.from(octets));
  } catch (erreur) {
    next(erreur);
  }
});

/** Refaire une simulation : les formules du bloc, aux valeurs que la personne vient d'écrire. */
malica.post("/simulation", (req, res, next) => {
  repondre(res, next, async () => {
    const { simulation, valeurs, locale } = SimulationARefaire.parse(req.body);
    try {
      return refaireLaSimulation(simulation, valeurs, locale);
    } catch {
      // Une valeur qui rend l'opération impossible (une division par zéro) : la personne la corrige.
      throw new SaisieInvalide("refus.saisie.mal_formee");
    }
  });
});

/* ------------------------------------------------------------ rédaction */

malica.post("/pv", (req, res, next) => {
  repondre(res, next, async () => {
    const saisie = z.object({ pvId: Uuid, locale: Locale }).parse(req.body);
    // Le même débit que « Parler à Malica » : la rédaction appelle un modèle
    // payant. Le plafond du mois du cabinet et le journal sont tenus dans
    // `redigerLePv`, qui connaît le cabinet du PV.
    await exigerLeDebit(req);
    return redigerLePv(api(req), saisie);
  });
});

const Briefing = z.object({
  cabinetId: Uuid,
  clientId: Uuid,
  /** L'adresse de la personne qui reçoit le dossier. */
  collaborateur: z.string().trim().min(1).max(200),
  langue: z.string().min(2).max(8),
});

malica.post("/briefing", (req, res, next) => {
  repondre(res, next, async () => {
    const saisie = Briefing.parse(req.body);
    return redigerLeBriefing(api(req), saisie);
  });
});
