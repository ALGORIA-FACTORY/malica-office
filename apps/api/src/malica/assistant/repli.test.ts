/**
 * Le repli DeepSeek, le plafond propre de l'assistant et le fil qui garde ses
 * sources — sans réseau, sans base.
 *
 *   1. quand DeepSeek répond en repli, le FIL range la version contrôlée par la
 *      garde des chiffres, jamais la réponse brute — éprouvé à travers le vrai
 *      `askMalica`, son `fetch` remplacé par un DeepSeek fictif ;
 *   2. au-delà du plafond de l'assistant (150 $ par mois, défaut livré),
 *      Claude n'est pas appelé : DeepSeek répond, puis l'arrêt si DeepSeek est
 *      épuisé ;
 *   3. une réponse de Claude range ses sources et ses propositions avec elle.
 *
 *   node --experimental-strip-types --test src/malica/assistant/repli.test.ts
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { EvenementDeLAssistant } from "@malica/socle/ports/assistant";

import type { AppelApi } from "../appel-local.ts";
import {
  converserAvecRepli,
  type DependancesDeLAssistant,
  type FinMesuree,
  type DossierVerifie,
  type QuestionPosee,
} from "./agent.ts";
import type { ClientEnFlux, EvenementClaude } from "./claude-flux.ts";
import { lireConfigurationAssistant } from "./configuration.ts";
import { clientDeepSeekEnFlux } from "./deepseek-flux.ts";
import { repliParDeepSeek } from "./repli.ts";

const TENANT = "11111111-1111-4111-8111-111111111111";
const PIECE = "a0000000-0000-4000-8000-000000000001";

const DOSSIER: DossierVerifie = {
  organisation: {
    id: TENANT,
    name: "SOTUMAG d'essai",
    kind: "pme",
    jurisdiction: "TN",
    currency: "TND",
    role: "proprietaire",
  },
};

const CONSIGNE = "Tu es Malica. ".repeat(30);

function configuration(plafond: { depense: number; plafond?: number }) {
  return {
    consigne: { id: "consigne-1", texte: CONSIGNE, decide_le: "2026-11-08" },
    reglage: {
      modele_courant: "modele-courant",
      modele_difficile: "modele-difficile",
      longueur_difficile: 400,
      mots_difficiles: [],
      effort_courant: "medium",
      effort_difficile: "medium",
      reflexion_courant: "disabled",
      reflexion_difficile: "between_tools",
      iterations_max: 4,
      conseils_max: 4,
      sortie_max_jetons: 2048,
      tours_transmis: 8,
    },
    tarifs: [{ model: "modele-courant", role: "chat", in: 0.1, out: 0.5 }],
    plafond: {
      plafond: plafond.plafond ?? 150,
      periode: "mois",
      depense: plafond.depense,
      epuise: plafond.depense >= (plafond.plafond ?? 150),
    },
  };
}

const chaine = (anthropicEpuise: boolean, deepseekEpuise: boolean) => [
  {
    rang: 1,
    fournisseur: "anthropic",
    modele: "claude-haiku-5-5",
    role: "chat",
    periode: "mois",
    plafond: 500,
    depense: 1,
    epuise: anthropicEpuise,
  },
  {
    rang: 2,
    fournisseur: "deepseek",
    modele: "deepseek-chat",
    role: "chat",
    periode: "mois",
    plafond: 20,
    depense: 0,
    epuise: deepseekEpuise,
  },
];

/** Google tel que la base le rend quand la tour l'a réglé : avec son adresse et son accès. */
const maillonGoogle = (epuise: boolean) => ({
  rang: 2,
  fournisseur: "vertex-eu",
  modele: "gemini-essai",
  role: "chat",
  periode: "mois",
  plafond: 5,
  depense: 0,
  epuise,
  protocole: "gemini",
  url: "https://aiplatform.eu.rep.googleapis.com/v1/models/gemini-essai:generateContent",
  acces: "gcp",
  cle_env: null,
  delai_ms: 90_000,
});

interface MessageRange {
  role: "user" | "assistant";
  contenu: string;
  sources?: unknown[] | null;
  propositions?: unknown[] | null;
  clients?: string[] | null;
}

/**
 * Un dossier fictif : la chaîne, la configuration, le fil (qui range ce qu'on
 * lui donne, sources comprises) et le contexte que lit `askMalica`. Tout autre
 * appel échoue — comme une base qui n'a pas la fonction.
 */
function dossierFictif(options: {
  anthropicEpuise?: boolean;
  deepseekEpuise?: boolean;
  /** La tour a réglé Google : `true`, son budget est épuisé. */
  googleEpuise?: boolean;
  depenseDeLAssistant?: number;
}) {
  const fils = new Map<string, MessageRange[]>();
  const appels: string[] = [];
  let n = 0;
  const api: AppelApi = {
    async rpc<T>(depot: string, methode: string, args: unknown[] = []): Promise<T> {
      const nom = `${depot}.${methode}`;
      appels.push(nom);
      const r = (x: unknown) => x as T;
      switch (nom) {
        case "conseil.exigerEnvoiDeTexte":
          return [] as T;
        case "conseil.exigerBudget":
          return r({ depense: "0", plafond: "10" });
        case "conseil.configurationAssistant":
          return r(configuration({ depense: options.depenseDeLAssistant ?? 0 }));
        case "conseil.chaineDeLAssistant":
          return r([
            ...chaine(options.anthropicEpuise ?? false, options.deepseekEpuise ?? false),
            ...(options.googleEpuise === undefined ? [] : [maillonGoogle(options.googleEpuise)]),
          ]);
        case "capture.journaliserAgent":
          return r("run");
        case "conversations.ouvrirNouvelle": {
          const id = `c0000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
          fils.set(id, []);
          return r({ id });
        }
        case "conversations.ouvrir":
          return r([...(fils.get(args[0] as string) ?? [])]);
        case "conversations.ajouter": {
          const a = args[0] as {
            conversationId: string;
            question: string;
            reponse: string;
            sources?: unknown[] | null;
            propositions?: unknown[] | null;
            blocs?: unknown[] | null;
            clients?: string[] | null;
          };
          fils.get(a.conversationId)?.push(
            { role: "user", contenu: a.question },
            {
              role: "assistant",
              contenu: a.reponse,
              sources: a.sources ?? null,
              propositions: a.propositions ?? null,
              ...(a.blocs?.length ? { blocs: a.blocs } : {}),
              ...(a.clients?.length ? { clients: a.clients } : {}),
            },
          );
          return r(undefined);
        }
        case "conversations.dernierMessage":
          return r({ id: "m1" });
        case "conversations.renommer":
        case "conversations.journaliserControles":
          return r(undefined);
        case "acces.monAcces":
          return r({ role: "dirigeant", droits: ["societe.tout_voir"] });
        case "conseil.contexte":
          return r({ cabinetId: null, appelantMembre: true });
        case "capture.contexteAssistant":
          return r({
            organisation: { id: TENANT, name: "SOTUMAG d'essai", jurisdiction: "TN" },
            pack: null,
            fiche: null,
            pieces: [{ status: "lue" }],
            ecritures: [
              { id: "e1", date: "2026-11-02", journal: "ACH", libelle: "TVA", status: "proposee" },
            ],
            lignes: [
              {
                ecritureId: "e1",
                compte: "4366",
                libelle: "TVA à payer",
                debit: 0,
                credit: 1090.504,
                taxCode: null,
              },
            ],
            echeances: [],
            motifs: [],
            roles: [],
            sousComptes: [],
            tiers: [],
            piece: null,
          });
        default:
          throw new Error(`appel non prévu par l'épreuve : ${nom}`);
      }
    },
    async contenu() {
      throw new Error("le modèle ne lit jamais les octets d'une pièce (R2)");
    },
  };
  return { api, fils, appels };
}

const QUESTION: QuestionPosee = {
  tenantId: TENANT,
  question: "Ma TVA ce mois-ci ?",
  locale: "fr",
  conversationId: null,
  pieceIds: [],
};

async function rejouer(
  api: AppelApi,
  deps: DependancesDeLAssistant,
  question: QuestionPosee = QUESTION,
): Promise<{ fin: FinMesuree; evenements: EvenementDeLAssistant[] }> {
  const evenements: EvenementDeLAssistant[] = [];
  let t = 0;
  const fin = await converserAvecRepli(
    api,
    DOSSIER,
    question,
    {
      ...deps,
      maintenant: () => (t += 50),
      aujourdhui: () => "2026-11-08",
      idProposition: () => "prop-1",
    },
    (e) => evenements.push(e),
  );
  return { fin, evenements };
}

const pasDeClaude: ClientEnFlux = () => {
  throw new Error("Claude ne devait pas être appelé");
};
const pasDeConseil: DependancesDeLAssistant["conseil"] = () => {
  throw new Error("le conseil ne devait pas être appelé");
};

/* --------------------------------------- DeepSeek fictif, derrière `fetch` -- */

const BRUTE =
  "Votre TVA à payer est de 1090.504 TND. Vous économiserez 300 dinars en déclarant tôt.";
const CONTROLEE = "Votre TVA à payer est de 1090.504 TND.";

let fetchOriginal: typeof fetch;
let cleOriginale: string | undefined;
let appelsDeepSeek = 0;

beforeEach(() => {
  fetchOriginal = globalThis.fetch;
  cleOriginale = process.env["DEEPSEEK_API_KEY"];
  process.env["DEEPSEEK_API_KEY"] = "cle-d-essai";
  appelsDeepSeek = 0;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const adresse = String(url instanceof Request ? url.url : url);
    if (!adresse.includes("deepseek")) throw new Error(`réseau interdit : ${adresse}`);
    appelsDeepSeek += 1;
    // Le premier appel répond ; le second nomme le fil.
    const contenu = appelsDeepSeek === 1 ? BRUTE : "TVA du mois";
    return new Response(
      JSON.stringify({
        model: "deepseek-chat",
        choices: [{ message: { content: contenu } }],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = fetchOriginal;
  if (cleOriginale === undefined) delete process.env["DEEPSEEK_API_KEY"];
  else process.env["DEEPSEEK_API_KEY"] = cleOriginale;
});

describe("le repli DeepSeek range la version contrôlée", () => {
  it("le fil garde la réponse sans la phrase chiffrée sans source — par le vrai askMalica", async () => {
    const { api, fils } = dossierFictif({ anthropicEpuise: true });
    const { fin, evenements } = await rejouer(api, {
      claude: pasDeClaude,
      conseil: pasDeConseil,
      repli: repliParDeepSeek(api, { tenantId: TENANT, locale: "fr" }),
    });
    assert.equal(fin.mesure.repli, "deepseek");
    assert.equal(fin.mesure.motifDuRepli, "budget_claude");
    assert.equal(fin.reponse, CONTROLEE);
    // Un compte, jamais la phrase : elle porte le chiffre sans source.
    assert.equal(fin.chiffresRetires, 1);
    assert.ok(
      !JSON.stringify(evenements).includes("300"),
      "la phrase retirée est partie à l'écran",
    );
    // Ce que le fil a rangé est exactement ce que l'écran a vu.
    const fil = fils.get(fin.conversationId)!;
    assert.equal(fil.at(-1)!.role, "assistant");
    assert.equal(fil.at(-1)!.contenu, CONTROLEE);
    assert.ok(!fil.some((m) => m.contenu.includes("300")), "la phrase retirée n'est pas rangée");
    const montre = evenements.flatMap((e) => (e.type === "texte" ? [e.texte] : [])).join("");
    assert.equal(montre, CONTROLEE);
  });

  it("un repli qui n'appellerait pas `garder` ne montre aucune phrase chiffrée", async () => {
    const { api } = dossierFictif({ anthropicEpuise: true });
    const { fin } = await rejouer(api, {
      claude: pasDeClaude,
      conseil: pasDeConseil,
      repli: async () => ({
        answer: BRUTE,
        model: "deepseek-chat",
        conversationId: "c-x",
        messageId: null,
        titre: null,
      }),
    });
    assert.equal(fin.chiffresRetires, 2);
    assert.doesNotMatch(fin.reponse, /\d/);
  });
});

describe("le plafond propre de l'assistant", () => {
  it("se lit en base, et son absence est une panne qui se dit (R4)", () => {
    const c = lireConfigurationAssistant(configuration({ depense: 12.5 }));
    assert.deepEqual(c.plafond, { plafond: 150, periode: "mois", depense: 12.5, epuise: false });
    const { plafond: _sans, ...sansPlafond } = configuration({ depense: 0 });
    assert.throws(() => lireConfigurationAssistant(sansPlafond), /assistant\.plafond_absent/);
  });

  it("atteint : Claude n'est pas appelé, DeepSeek répond — la chaîne commune, elle, n'est pas épuisée", async () => {
    const { api, fils } = dossierFictif({ depenseDeLAssistant: 150 });
    const { fin } = await rejouer(api, {
      claude: pasDeClaude,
      conseil: pasDeConseil,
      repli: repliParDeepSeek(api, { tenantId: TENANT, locale: "fr" }),
    });
    assert.equal(fin.mesure.repli, "deepseek");
    assert.equal(fin.mesure.motifDuRepli, "plafond_assistant");
    assert.equal(appelsDeepSeek >= 1, true);
    assert.equal(fils.get(fin.conversationId)!.at(-1)!.contenu, CONTROLEE);
  });

  it("atteint et DeepSeek épuisé : l'arrêt, sans aucun appel de modèle", async () => {
    const { api, appels } = dossierFictif({ depenseDeLAssistant: 151, deepseekEpuise: true });
    const { fin } = await rejouer(api, {
      claude: pasDeClaude,
      conseil: pasDeConseil,
      repli: () => {
        throw new Error("aucun modèle ne devait être appelé");
      },
    });
    assert.equal(fin.mesure.repli, "arret");
    assert.equal(fin.mesure.motifDuRepli, "plafond_assistant");
    assert.equal(appelsDeepSeek, 0);
    assert.equal(appels.includes("capture.journaliserAgent"), false);
  });

  it("sous le plafond : Claude répond", async () => {
    const { api } = dossierFictif({ depenseDeLAssistant: 149.99 });
    const { fin } = await rejouer(api, {
      claude: claudeQuiDit("Bonjour, que puis-je pour vous ?"),
      conseil: pasDeConseil,
      repli: () => {
        throw new Error("le repli ne devait pas être appelé");
      },
    });
    assert.equal(fin.mesure.repli, null);
    assert.equal(fin.mesure.motifDuRepli, null);
  });

  it("la lecture des pièces n'en dépend pas : l'agent ne touche pas à la chaîne commune", async () => {
    // Le plafond de l'assistant est lu dans SA configuration ; la chaîne de
    // désignation (que lit la lecture des pièces) n'est que consultée.
    const { api, appels } = dossierFictif({ depenseDeLAssistant: 200 });
    await rejouer(api, {
      claude: pasDeClaude,
      conseil: pasDeConseil,
      repli: repliParDeepSeek(api, { tenantId: TENANT, locale: "fr" }),
    });
    assert.equal(
      appels.some((a) => /designation|regler/i.test(a)),
      false,
    );
  });
});

/* ---------------------------------------------- les sources rangées au fil -- */

/** Un Claude qui appelle `pieces_chercher`, puis cite la pièce et propose de l'envoyer. */
function claudeQuiDit(texte: string, outils: Array<{ nom: string; entree: unknown }> = []) {
  let k = 0;
  const client: ClientEnFlux = async function* () {
    const etape = k++;
    const ev: EvenementClaude[] = [
      {
        type: "message_start",
        message: { model: "modele-courant", usage: { input_tokens: 10, output_tokens: 1 } },
      },
    ];
    const appelle = etape < outils.length;
    if (appelle) {
      const o = outils[etape]!;
      ev.push(
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: `toolu_${etape}`, name: o.nom, input: {} },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: JSON.stringify(o.entree) },
        },
        { type: "content_block_stop", index: 0 },
      );
    } else {
      ev.push(
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: texte } },
        { type: "content_block_stop", index: 0 },
      );
    }
    ev.push(
      {
        type: "message_delta",
        delta: { stop_reason: appelle ? "tool_use" : "end_turn" },
        usage: { output_tokens: 5 },
      },
      { type: "message_stop" },
    );
    for (const e of ev) yield e;
  };
  return client;
}

describe("une comptabilité, ses clients et le modèle", () => {
  const OUVERT = "22222222-2222-4222-8222-222222222222";
  const FERME = "33333333-3333-4333-8333-333333333333";
  const FIL = "c0000000-0000-4000-8000-0000000000aa";

  /** Le fil d'une comptabilité dont un client a fermé l'envoi à l'IA depuis. */
  const monter = () => {
    const { api, fils } = dossierFictif({});
    fils.set(FIL, [
      { role: "user", contenu: "TVA de Fermé ?" },
      { role: "assistant", contenu: "SECRET DU CLIENT FERMÉ", clients: [FERME] },
      { role: "user", contenu: "TVA d'Ouvert ?" },
      { role: "assistant", contenu: "RÉPONSE SUR OUVERT", clients: [OUVERT] },
    ]);
    const deLaComptabilite: AppelApi = {
      async rpc<T>(depot: string, methode: string, args: unknown[] = []): Promise<T> {
        switch (`${depot}.${methode}`) {
          case "conseil.exigerEnvoiDeTexte":
            return (args[1] as string[]).filter((id) => id === FERME) as T;
          case "supervision.listClients":
            return [OUVERT, FERME].map((tenantId) => ({
              tenantId,
              name: tenantId === OUVERT ? "Ouvert" : "Fermé",
              jurisdiction: "TN",
              currency: "TND",
              engagementStatus: "actif",
              archive: false,
              mandatDepuis: "2026-01-01",
              mandatJusquau: null,
              aTraiter: 0,
              parStatut: {},
            })) as T;
          case "collab.echeances":
            return [] as T;
          default:
            return api.rpc<T>(depot, methode, args);
        }
      },
      contenu: (id) => api.contenu(id),
    };
    return { api: deLaComptabilite, fils };
  };

  it("le client fermé quitte le passé du modèle ; le client consulté sans être cité laisse sa marque", async () => {
    const { api, fils } = monter();
    const requetes: string[] = [];
    const claude = claudeQuiDit("Rien n'est inscrit à son calendrier.", [
      { nom: "echeances_fiscales", entree: { client: "Ouvert" } },
    ]);
    const fin = await converserAvecRepli(
      api,
      { organisation: { ...DOSSIER.organisation, kind: "cabinet" } },
      { ...QUESTION, conversationId: FIL, question: "Et ses échéances ?" },
      {
        claude: (requete, ...reste) => {
          requetes.push(JSON.stringify(requete));
          return claude(requete, ...reste);
        },
        conseil: pasDeConseil,
        repli: () => {
          throw new Error("le repli ne devait pas être appelé");
        },
        maintenant: () => 0,
        aujourdhui: () => "2026-11-08",
        idProposition: () => "p",
      },
      () => {},
    );
    assert.equal(fin.mesure.repli, null);
    assert.ok(requetes[0]!.includes("RÉPONSE SUR OUVERT"));
    assert.ok(requetes.every((r) => !/SECRET DU CLIENT|TVA de Fermé/.test(r)));
    // Rangée avec la réponse : le jour où le mandat finit, elle part avec lui.
    assert.deepEqual(fils.get(FIL)!.at(-1)!.clients, [OUVERT]);
  });

  it("« résume » ne relit rien et hérite pourtant de la marque du passé remis au modèle", async () => {
    const { api, fils } = monter();
    await converserAvecRepli(
      api,
      { organisation: { ...DOSSIER.organisation, kind: "cabinet" } },
      { ...QUESTION, conversationId: FIL, question: "Résume." },
      {
        claude: claudeQuiDit("Voici le résumé.", []),
        conseil: pasDeConseil,
        repli: () => {
          throw new Error("le repli ne devait pas être appelé");
        },
        maintenant: () => 0,
        aujourdhui: () => "2026-11-08",
        idProposition: () => "p",
      },
      () => {},
    );
    assert.deepEqual(fils.get(FIL)!.at(-1)!.clients, [OUVERT]);
  });
});

describe("le fil garde les sources et les propositions de la réponse", () => {
  it("une proposition faite par Claude est rangée avec la réponse, et revient à la réouverture", async () => {
    const { api, fils } = dossierFictif({});
    const avecPiece: AppelApi = {
      async rpc<T>(depot: string, methode: string, args: unknown[] = []): Promise<T> {
        if (`${depot}.${methode}` === "capture.dossier") {
          return {
            piece: {
              id: PIECE,
              tenantId: TENANT,
              status: "lue",
              documentKind: "facture_achat",
              vis: "entite",
              transmiseLe: null,
            },
            extraction: {
              contract: "extract.v1",
              payload: { issuer: "STEG", document_date: "2026-11-02" },
              flags: [],
            },
          } as T;
        }
        return api.rpc<T>(depot, methode, args);
      },
      contenu: (pieceId) => api.contenu(pieceId),
    };
    const { fin } = await rejouer(avecPiece, {
      claude: claudeQuiDit("Confirmez avec le bouton ci-dessous si vous le souhaitez.", [
        {
          nom: "action_proposer",
          entree: { action: "envoyer_au_cabinet", piece_id: PIECE, raison: "Vous l'avez demandé." },
        },
      ]),
      conseil: pasDeConseil,
      repli: () => {
        throw new Error("le repli ne devait pas être appelé");
      },
    });
    assert.equal(fin.propositions.length, 1);
    const range = fils.get(fin.conversationId)!.at(-1)!;
    assert.deepEqual(range.propositions, fin.propositions);
    assert.deepEqual(range.sources, fin.sources);
    // À la réouverture, le fil les rend tels quels.
    const relu = await api.rpc<MessageRange[]>("conversations", "ouvrir", [fin.conversationId]);
    assert.deepEqual(relu.at(-1)!.propositions, fin.propositions);
  });
});

/* ------------------------- DeepSeek dans la boucle d'outils (lot B, parité) -- */

describe("DeepSeek répond dans la même boucle d'outils que Claude", () => {
  /** Une réponse de DeepSeek au format Messages, en flux SSE. */
  const sse = (evs: EvenementClaude[]) =>
    new Response(evs.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  const usage = { input_tokens: 120, output_tokens: 30 };
  const appelDOutil = (nom: string): EvenementClaude[] => [
    { type: "message_start", message: { model: "deepseek-chat", usage } },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "tool_use", id: "t1", name: nom, input: {} },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "input_json_delta", partial_json: "{}" },
    },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "tool_use" }, usage },
  ];
  const texte = (...morceaux: string[]): EvenementClaude[] => [
    { type: "message_start", message: { model: "deepseek-chat", usage } },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    ...morceaux.map((text): EvenementClaude => ({
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text },
    })),
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: "end_turn" }, usage },
  ];

  const lancer = async (reponses: EvenementClaude[][], options = { anthropicEpuise: true }) => {
    const { api, fils } = dossierFictif(options);
    const requetes: Array<Record<string, unknown>> = [];
    let n = 0;
    const deepseek = clientDeepSeekEnFlux({
      apiKey: "cle-d-essai",
      fetch: (async (_u: unknown, init?: RequestInit) => {
        requetes.push(JSON.parse(String(init?.body)));
        return sse(reponses[Math.min(n++, reponses.length - 1)]!);
      }) as typeof fetch,
    });
    const r = await rejouer(api, {
      claude: pasDeClaude,
      deepseek,
      conseil: pasDeConseil,
      repli: async () => {
        throw new Error("le repli ne devait pas être appelé : DeepSeek répond dans la boucle");
      },
    });
    return { ...r, requetes, fils };
  };

  it("appelle les mêmes outils, numérote les passages et cite comme Claude", async () => {
    const { fin, evenements, requetes, fils } = await lancer([
      appelDOutil("ecritures_proposees"),
      texte("Le compte TVA à payer porte 1090.504 TND ", "[S1]."),
    ]);
    assert.equal(fin.mesure.repli, "deepseek");
    assert.equal(fin.mesure.motifDuRepli, "budget_claude");
    assert.equal(fin.mesure.modele, "deepseek-chat");
    assert.deepEqual(fin.mesure.outils, ["ecritures_proposees"]);
    assert.equal(fin.chiffresRetires, 0);
    assert.match(fin.reponse, /1090\.504 TND/);
    assert.doesNotMatch(fin.reponse, /\[S\d/);
    // Le modèle a reçu le passage numéroté, pas un bloc que DeepSeek ne connaît pas.
    const second = JSON.stringify(requetes[1]);
    assert.match(second, /\[S1\]/);
    assert.doesNotMatch(second, /search_result|cache_control|output_config/);
    // La réflexion est coupée : DeepSeek exigerait de la recevoir en retour.
    assert.deepEqual(requetes[1]!["thinking"], { type: "disabled" });
    // La source citée est celle que la garde a relue, et le fil range ce que l'écran a vu.
    assert.ok(fin.sources.length >= 1);
    const montre = evenements.flatMap((e) => (e.type === "texte" ? [e.texte] : [])).join("");
    assert.equal(montre.trim(), fin.reponse.trim());
    assert.equal(fils.get(fin.conversationId)!.at(-1)!.contenu, fin.reponse);
    // Rien de la mécanique ne part au navigateur.
    assert.doesNotMatch(JSON.stringify(evenements), /deepseek|tokens|latency|thinking/i);
  });

  it("retire la phrase dont le chiffre n'est dans aucune source remise", async () => {
    const { fin, evenements } = await lancer([
      appelDOutil("ecritures_proposees"),
      texte("Le compte porte 1090.504 TND [S1]. Vous économiserez 300 dinars."),
    ]);
    assert.equal(fin.chiffresRetires, 1);
    assert.ok(!JSON.stringify(evenements).includes("300"));
  });

  it("la réflexion de DeepSeek ne part pas, même si le fournisseur l'envoie", async () => {
    const { fin, evenements } = await lancer([
      [
        { type: "message_start", message: { model: "deepseek-chat", usage } },
        { type: "content_block_start", index: 0, content_block: { type: "thinking" } },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "thinking_delta", thinking: "raisonnement-secret" },
        },
        { type: "content_block_stop", index: 0 },
        { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
        {
          type: "content_block_delta",
          index: 1,
          delta: { type: "text_delta", text: "L'inflation est la hausse des prix." },
        },
        { type: "content_block_stop", index: 1 },
        { type: "message_delta", delta: { stop_reason: "end_turn" }, usage },
      ],
    ]);
    assert.doesNotMatch(JSON.stringify({ fin, evenements }), /raisonnement-secret/);
    assert.match(fin.reponse, /inflation/);
  });

  /** Le dossier fictif, plus le calendrier fiscal que lit `echeances_fiscales`. */
  const avecCalendrier = (options: { anthropicEpuise?: boolean } = { anthropicEpuise: true }) => {
    const d = dossierFictif(options);
    const api: AppelApi = {
      ...d.api,
      async rpc<T>(depot: string, methode: string, args: unknown[] = []): Promise<T> {
        if (`${depot}.${methode}` === "collab.echeances")
          return [
            {
              id: "e1",
              label: "Déclaration de TVA",
              period: "2026-10",
              dueDate: "2026-10-28",
              enRetardApres: "2026-10-28",
              status: "a_faire",
            },
            {
              id: "e2",
              label: "Acompte provisionnel",
              period: null,
              dueDate: "2026-12-15",
              enRetardApres: "2026-12-15",
              status: "a_faire",
            },
          ] as T;
        return d.api.rpc<T>(depot, methode, args);
      },
    };
    return { ...d, api };
  };
  const jouer = async (api: AppelApi, reponses: EvenementClaude[][]) => {
    const requetes: Array<Record<string, unknown>> = [];
    let n = 0;
    const deepseek = clientDeepSeekEnFlux({
      apiKey: "cle-d-essai",
      fetch: (async (_u: unknown, init?: RequestInit) => {
        requetes.push(JSON.parse(String(init?.body)));
        return sse(reponses[Math.min(n++, reponses.length - 1)]!);
      }) as typeof fetch,
    });
    const r = await rejouer(api, {
      claude: pasDeClaude,
      deepseek,
      conseil: pasDeConseil,
      repli: async () => {
        throw new Error("le repli ne devait pas être appelé");
      },
    });
    return { ...r, requetes };
  };

  it("le visuel d'un outil s'affiche de lui-même : composé par le serveur, un événement, rangé au fil", async () => {
    const { api, fils } = avecCalendrier();
    const { fin, evenements, requetes } = await jouer(api, [
      appelDOutil("echeances_fiscales"),
      texte("Une échéance est en retard : la déclaration de TVA."),
    ]);
    // Rien n'est demandé au modèle : ni outil pour montrer, ni ligne ajoutée à son tour.
    assert.doesNotMatch(JSON.stringify(requetes), /visuel est disponible|afficher_visuel/);
    const partis = evenements.flatMap((e) => (e.type === "bloc" ? [e.bloc] : []));
    assert.equal(partis.length, 1);
    const bloc = partis[0]!;
    assert.equal(bloc.type, "tableau");
    if (bloc.type !== "tableau") return;
    // Les valeurs sont celles du calendrier, l'état est dit par le serveur (aujourd'hui : 2026-11-08).
    assert.deepEqual(
      bloc.lignes.map((l) => [l["echeance"], l["limite"], l["etat"]]),
      [
        ["Déclaration de TVA", "28/10/2026", "En retard"],
        ["Acompte provisionnel", "15/12/2026", "À faire"],
      ],
    );
    assert.equal(bloc.perimetre, "SOTUMAG d'essai");
    // Le bloc sait où Malica l'a montré : après ce qu'elle avait déjà écrit (rien, ici).
    assert.equal(bloc.apres, 0);
    assert.deepEqual(fin.blocs, partis);
    // Rangé avec la réponse : un fil rouvert le remontre.
    const range = fils.get(fin.conversationId)!.at(-1)! as MessageRange & {
      blocs?: unknown[] | null;
    };
    assert.deepEqual(range.blocs, partis);
    assert.deepEqual(fin.mesure.outils, ["echeances_fiscales"]);
  });

  it("Claude : un résultat d'outil ne porte QUE des blocs de recherche, et rien ne s'y ajoute", async () => {
    // Essai réel du 10 novembre 2026 : l'API refuse un résultat d'outil qui mêle des
    // blocs `search_result` à un autre type, et toute réponse à outil était interrompue.
    const { api } = avecCalendrier({});
    const requetes: Array<Record<string, unknown>> = [];
    const suites = [appelDOutil("echeances_fiscales"), texte("Une échéance est en retard.")];
    let n = 0;
    const claude: ClientEnFlux = async function* (requete) {
      requetes.push(JSON.parse(JSON.stringify(requete)));
      yield* suites[Math.min(n++, suites.length - 1)]!;
    };
    const { fin } = await rejouer(api, {
      claude,
      conseil: pasDeConseil,
      repli: async () => {
        throw new Error("pas de repli");
      },
    });
    assert.equal(fin.mesure.repli, null);
    assert.equal(fin.blocs.length, 1);
    type Bloc = { type: string; content?: unknown; text?: string };
    const dernier = (requetes[1]!["messages"] as Array<{ role: string; content: Bloc[] }>).at(-1)!;
    assert.equal(dernier.role, "user");
    for (const b of dernier.content.filter((x) => x.type === "tool_result")) {
      const contenu = b.content as Bloc[];
      assert.ok(contenu.length > 0);
      assert.ok(
        contenu.every((c) => c.type === "search_result"),
        "un résultat d'outil mêle les types",
      );
    }
    // Aucune ligne de texte n'accompagne les résultats : le modèle n'a rien à commenter.
    assert.deepEqual(
      dernier.content.map((b) => b.type),
      ["tool_result"],
    );
  });

  it("le bloc se place là où Malica en est : avant la réponse qui le commente", async () => {
    const { api } = avecCalendrier();
    const { fin, evenements } = await jouer(api, [
      appelDOutil("echeances_fiscales"),
      texte("Une échéance est en retard."),
    ]);
    assert.equal(fin.blocs[0]!.apres, 0);
    // À l'écran, dans cet ordre : le bloc, puis ce que Malica en dit — une seule fois.
    const ordre = evenements.flatMap((e) =>
      e.type === "texte" || e.type === "bloc" ? [e.type] : [],
    );
    assert.deepEqual(ordre, ["bloc", "texte"]);
    assert.equal(fin.reponse, "Une échéance est en retard.");
  });

  it("la comparaison des sociétés n'est offerte au modèle que si la personne regarde « Toutes les sociétés » et en a plusieurs", async () => {
    const outilsOfferts = async (dossier: DossierVerifie, toutes: boolean) => {
      const { api } = dossierFictif({ anthropicEpuise: true });
      let offerts: string[] = [];
      const deepseek = clientDeepSeekEnFlux({
        apiKey: "cle-d-essai",
        fetch: (async (_u: unknown, init?: RequestInit) => {
          offerts = (JSON.parse(String(init?.body)).tools as Array<{ name: string }>).map(
            (o) => o.name,
          );
          return sse(texte("Bonjour."));
        }) as typeof fetch,
      });
      await converserAvecRepli(
        api,
        dossier,
        { ...QUESTION, toutesLesSocietes: toutes },
        {
          claude: pasDeClaude,
          deepseek,
          conseil: pasDeConseil,
          repli: async () => {
            throw new Error("pas de repli");
          },
          aujourdhui: () => "2026-11-08",
        },
        () => undefined,
      );
      return offerts;
    };
    const DEUX = {
      ...DOSSIER,
      societes: [
        { id: TENANT, name: "SOTUMAG d'essai", currency: "TND" },
        { id: "22222222-2222-4222-8222-222222222222", name: "Nordex", currency: "TND" },
      ],
    };
    assert.ok((await outilsOfferts(DEUX, true)).includes("comparer_les_societes"));
    // Elle regarde une société : l'outil n'existe pas pour le modèle.
    assert.ok(!(await outilsOfferts(DEUX, false)).includes("comparer_les_societes"));
    // Elle regarde « toutes », mais n'en a qu'une : rien à comparer.
    assert.ok(
      !(await outilsOfferts({ ...DOSSIER, societes: [DEUX.societes[0]!] }, true)).includes(
        "comparer_les_societes",
      ),
    );
    assert.ok(!(await outilsOfferts(DOSSIER, true)).includes("comparer_les_societes"));
  });

  it("le même outil appelé deux fois ne montre qu'un bloc", async () => {
    const { api } = avecCalendrier();
    const { fin } = await jouer(api, [
      appelDOutil("echeances_fiscales"),
      appelDOutil("echeances_fiscales"),
      texte("Voilà."),
    ]);
    assert.equal(fin.blocs.length, 1);
  });

  it("DeepSeek épuisé : l'ancien repli ne répond pas non plus, on s'arrête avec un message", async () => {
    const { api } = dossierFictif({ anthropicEpuise: true, deepseekEpuise: true });
    const { fin } = await rejouer(api, {
      claude: pasDeClaude,
      deepseek: () => {
        throw new Error("DeepSeek épuisé : il ne devait pas être appelé");
      },
      conseil: pasDeConseil,
      repli: async () => {
        throw new Error("le repli ne devait pas être appelé");
      },
    });
    assert.equal(fin.mesure.repli, "arret");
  });
});

/* ------------------------------------- Google, troisième, dans la même boucle -- */

describe("Google répond quand Claude et DeepSeek ne le peuvent pas", () => {
  const quiTombe = (nom: string, appeles: string[]): ClientEnFlux =>
    async function* () {
      appeles.push(nom);
      yield* [];
      throw new Error(`${nom} en panne`);
    };
  const quiRepond = (nom: string, appeles: string[]): ClientEnFlux =>
    async function* (requete) {
      appeles.push(`${nom}:${String(requete["model"])}`);
      yield* claudeQuiDit("Bonjour, que puis-je pour vous ?")(requete);
    };
  const pasDeRepli = () => {
    throw new Error("l'ancienne conversation ne devait pas être appelée");
  };

  it("les deux tombent avant leur premier mot : Google reprend, sur le même fil", async () => {
    const { api, fils } = dossierFictif({ googleEpuise: false });
    const appeles: string[] = [];
    const { fin } = await rejouer(api, {
      claude: quiTombe("claude", appeles),
      deepseek: quiTombe("deepseek", appeles),
      gemini: (acces) => {
        assert.deepEqual(acces.acces, { acces: "gcp" });
        return quiRepond("google", appeles);
      },
      conseil: pasDeConseil,
      repli: pasDeRepli,
    });
    assert.deepEqual(appeles, ["claude", "deepseek", "google:gemini-essai"]);
    assert.equal(fin.mesure.repli, "gemini");
    assert.equal(fin.mesure.motifDuRepli, "panne");
    assert.match(fin.reponse, /Bonjour/);
    assert.equal(fils.size, 1, "un seul fil, pas un par essai");
  });

  it("DeepSeek passe avant Google", async () => {
    const { api } = dossierFictif({ anthropicEpuise: true, googleEpuise: false });
    const appeles: string[] = [];
    const { fin } = await rejouer(api, {
      claude: pasDeClaude,
      deepseek: quiRepond("deepseek", appeles),
      gemini: () => quiRepond("google", appeles),
      conseil: pasDeConseil,
      repli: pasDeRepli,
    });
    assert.deepEqual(appeles, ["deepseek:deepseek-chat"]);
    assert.equal(fin.mesure.repli, "deepseek");
  });

  it("les deux budgets épuisés : Google répond ; le sien aussi, c'est l'arrêt", async () => {
    for (const googleEpuise of [false, true]) {
      const { api } = dossierFictif({ anthropicEpuise: true, deepseekEpuise: true, googleEpuise });
      const appeles: string[] = [];
      const { fin } = await rejouer(api, {
        claude: pasDeClaude,
        deepseek: quiRepond("deepseek", appeles),
        gemini: () => quiRepond("google", appeles),
        conseil: pasDeConseil,
        repli: pasDeRepli,
      });
      assert.deepEqual(appeles, googleEpuise ? [] : ["google:gemini-essai"]);
      assert.equal(fin.mesure.repli, googleEpuise ? "arret" : "gemini");
    }
  });

  it("les trois tombent : la conversation finit, sans tourner en rond", async () => {
    const { api } = dossierFictif({ googleEpuise: false });
    const appeles: string[] = [];
    const { evenements } = await rejouer(api, {
      claude: quiTombe("claude", appeles),
      deepseek: quiTombe("deepseek", appeles),
      gemini: () => quiTombe("google", appeles),
      conseil: pasDeConseil,
      repli: pasDeRepli,
    });
    assert.deepEqual(appeles, ["claude", "deepseek", "google"]);
    assert.equal(evenements.at(-1)!.type, "fin");
    assert.doesNotMatch(JSON.stringify(evenements), /google|gemini|deepseek|claude/i);
  });
});
