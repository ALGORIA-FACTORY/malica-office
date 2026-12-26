/**
 * Trois dépenses échappaient au journal des agents, donc aux plafonds : la carte fiscale lue avant
 * que son dossier existe, l'appel coupé par un délai, la recherche sur internet de l'assistant.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import "./rpc.ts";
import { capture } from "./depots/capture.ts";
import type { AppelApi } from "./malica/appel-local.ts";
import { Assembleur } from "./malica/assistant/claude-flux.ts";
import { coutDeLAppel } from "./malica/conseil/cite.ts";
import { callDeepSeek } from "./malica/conseil/deepseek.ts";
import { journaliserClaude } from "./malica/journal-d-un-appel.ts";
import { coupeEnRoute, Depense } from "./malica/lecture/depense.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const VISION = { organe: "releve", modele: "m", role: "vision" } as const;
const delai = () => new DOMException("trop long", "TimeoutError");

describe("un appel coupé en route laisse une ligne à estimer", () => {
  it("le délai se reconnaît, nu ou porté par l'erreur du fournisseur ; une autre panne, non", async () => {
    assert.equal(coupeEnRoute(delai()), true);
    assert.equal(coupeEnRoute(new Error("DeepSeek inatteignable", { cause: delai() })), true);
    assert.equal(coupeEnRoute(new TypeError("fetch failed")), false);
    assert.equal(coupeEnRoute(undefined), false);

    const original = globalThis.fetch;
    globalThis.fetch = () => Promise.reject(delai());
    try {
      const e = await callDeepSeek({ apiKey: "x", role: "chat", messages: [] }).catch(
        (x: unknown) => x,
      );
      assert.equal(coupeEnRoute(e), true, "DeepSeek garde la cause de la coupure");
    } finally {
      globalThis.fetch = original;
    }
  });

  it("la dépense d'une lecture note l'appel coupé, une fois, et ignore l'appel jamais parti", async () => {
    const d = new Depense();
    await assert.rejects(d.payer(VISION, () => Promise.reject(delai())));
    await assert.rejects(d.payer(VISION, () => Promise.reject(new TypeError("fetch failed"))));
    // Le fournisseur a dit sa consommation avant la coupure : rien à estimer.
    await assert.rejects(
      d.payer(VISION, (dire) => {
        dire({ tokensIn: 10, tokensOut: 2 });
        return Promise.reject(delai());
      }),
    );
    assert.deepEqual(
      d.perdus.map((a) => [a.tokensIn, a.tokensOut, a.coupe ?? false, a.perdu]),
      [
        [null, null, true, "TimeoutError"],
        [10, 2, false, "TimeoutError"],
      ],
    );
  });
});

describe("une recherche sur internet se paie en plus des jetons", () => {
  const debut = { type: "message_start", message: { model: "c", usage: { input_tokens: 5 } } };
  const resultat = (index: number, content: unknown) => ({
    type: "content_block_start",
    index,
    content_block: { type: "web_search_tool_result", content },
  });

  it("l'usage du fournisseur fait foi ; un flux cassé compte les recherches rendues, pas les erreurs", () => {
    const entier = new Assembleur();
    entier.recevoir(debut);
    entier.recevoir({
      type: "message_delta",
      delta: { stop_reason: "end_turn" },
      usage: { output_tokens: 7, server_tool_use: { web_search_requests: 2 } },
    });
    assert.equal(entier.message().usage.recherches, 2);

    const casse = new Assembleur();
    casse.recevoir(debut);
    casse.recevoir(resultat(0, [{ type: "web_search_result" }]));
    casse.recevoir(resultat(1, { type: "web_search_tool_result_error" }));
    assert.equal(casse.message().usage.recherches, 1);
  });

  it("le coût d'une réponse la comprend, et reste inconnu si son tarif manque", () => {
    const chat = { model: "c", role: "chat", in: 1, out: 1 };
    const web = { model: "web_search", role: "recherche_web", in: 10_000, out: 0 };
    const usage = { entree: 0, sortie: 0, cacheLu: 0, cacheEcrit: 0, recherches: 3 };
    assert.equal(coutDeLAppel("c", usage, [chat, web]), 0.03);
    assert.equal(coutDeLAppel("c", usage, [chat]), null);
  });

  it("elle a sa ligne au journal, due même quand la réponse a été coupée ensuite", async () => {
    const lignes: Array<Record<string, unknown>> = [];
    const api = {
      rpc: (_d: string, _m: string, [l]: [Record<string, unknown>]) => {
        lignes.push(l);
        return Promise.resolve(null);
      },
    } as unknown as AppelApi;
    await journaliserClaude(api, {
      tenantId: "t",
      agent: "malica.assistant",
      modele: "c",
      usage: { entree: 900, sortie: 1, cacheLu: 0, cacheEcrit: 0, recherches: 1 },
      latencyMs: 4,
      erreur: "terminated",
      coupe: true,
    });
    assert.deepEqual(
      lignes.map((l) => [l["model"], l["role"], l["status"], l["tokensIn"], l["tokensOut"]]),
      [
        ["c", "chat", "error", 900, null],
        ["web_search", "recherche_web", "ok", 1, 0],
      ],
    );
  });
});

const BASE = Boolean(process.env["DATABASE_URL_ADMIN"]);

describe("la porte du journal compte ces trois dépenses", { skip: !BASE }, () => {
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  after(() => admin.end());

  type Ligne = Parameters<typeof capture.journaliserAgent>[1];
  interface Monde {
    a: string;
    dirigeant: string;
    inscrire: (l: Partial<Ligne>) => Promise<{
      cost: string;
      tokens_in: number | null;
      tokens_out: number | null;
      estime: boolean;
    }>;
    sous: (personne: string) => Promise<void>;
    db: pg.PoolClient;
  }

  async function aBlanc(corps: (m: Monde) => Promise<void>) {
    const db = await admin.connect();
    const sous = async (personne: string) => {
      await db.query("reset role");
      await db.query("select set_config('malica.origine', 'serveur', true)");
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [personne]);
    };
    try {
      await db.query("begin");
      const [dirigeant, autre] = [randomUUID(), randomUUID()];
      await personnesDEssai(db, dirigeant, autre);
      const { rows } = await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency)
         values ('pme', 'PME des coûts', 'TN', 'TND') returning id`,
      );
      const a = rows[0]!.id;
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [a, dirigeant],
      );
      // Un modèle à lui : la moyenne ne dépend pas de ce que la base porte déjà.
      await db.query(
        `insert into agents.model_pricing
           (provider, model, role, price_in_per_mtok, price_out_per_mtok, currency)
         values ('essai', 'essai-coupe', 'chat', 1000, 2000, 'USD')`,
      );
      await sous(dirigeant);
      const inscrire: Monde["inscrire"] = async (l) => {
        const id = await capture.journaliserAgent(db, {
          tenantId: a,
          agent: "malica.assistant",
          model: "essai-coupe",
          role: "chat",
          status: "ok",
          latencyMs: 1,
          ...l,
        });
        const lue = await db.query("select * from public.agent_runs_v where id = $1", [id]);
        return lue.rows[0];
      };
      await corps({ a, dirigeant, inscrire, sous, db });
    } finally {
      await db.query("rollback");
      db.release();
    }
  }

  it("un appel coupé prend la moyenne de son organe, sinon celle du modèle, et se dit estimé", async () => {
    await aBlanc(async ({ inscrire }) => {
      const coupe = { status: "error", coupe: true };
      const sansPasse = await inscrire(coupe);
      assert.deepEqual([Number(sansPasse.cost), sansPasse.estime], [0, true], "rien à moyenner");

      await inscrire({ tokensIn: 100, tokensOut: 10 });
      await inscrire({ tokensIn: 300, tokensOut: 30 });
      await inscrire({ agent: "malica.pv", tokensIn: 2000, tokensOut: 200 });
      // Un échec payé n'entre pas dans la moyenne.
      await inscrire({ status: "error", tokensIn: 9000, tokensOut: 0 });

      const meme = await inscrire(coupe);
      assert.deepEqual([meme.tokens_in, meme.tokens_out, meme.estime], [200, 20, true]);
      assert.equal(Number(meme.cost), 0.24);
      const perdu = await inscrire({ ...coupe, agent: "malica.assistant.perdu" });
      assert.equal(perdu.tokens_in, 200, "l'appel perdu est celui de son organe");
      const autre = await inscrire({ ...coupe, agent: "malica.briefing" });
      assert.equal(autre.tokens_in, 800, "à défaut de l'organe, le modèle");
      const moitie = await inscrire({ ...coupe, tokensIn: 50 });
      assert.deepEqual([moitie.tokens_in, moitie.tokens_out], [50, 20], "ce qui est dit est gardé");

      const pleine = await inscrire({ ...coupe, tokensIn: 5, tokensOut: 5 });
      assert.equal(pleine.estime, false);
      const panne = await inscrire({ status: "error" });
      assert.deepEqual([Number(panne.cost), panne.estime], [0, false], "une panne n'est pas due");
    });
  });

  it("la carte se compte sans dossier, au nom de la personne ; rien d'autre ne le peut", async () => {
    await aBlanc(async ({ inscrire, sous, db }) => {
      const depense = async () => {
        await db.query("reset role");
        const { rows } = await db.query<{ d: string }>(
          "select app.depense_du_fournisseur('essai', 'mois') as d",
        );
        return Number(rows[0]!.d);
      };
      const carte = await inscrire({ tenantId: null, agent: "malica.carte", tokensIn: 1000 });
      assert.equal(Number(carte.cost), 1);
      assert.equal(await depense(), 1, "le plafond du fournisseur la voit");

      // Une autre personne ne la voit pas.
      const { rows } = await db.query<{ id: string }>(
        "select id from auth.users where id <> (select created_by from agents.agent_runs where tenant_id is null and agent = 'malica.carte' order by created_at desc limit 1) limit 1",
      );
      await sous(rows[0]!.id);
      const vues = await db.query(
        "select 1 from public.agent_runs_v where tenant_id is null and model = 'essai-coupe'",
      );
      assert.equal(vues.rowCount, 0);

      await db.query("savepoint s");
      await assert.rejects(
        inscrire({ tenantId: null, agent: "malica.assistant", tokensIn: 1 }),
        /refus\.geste\.non_permis/,
      );
      await db.query("rollback to savepoint s");
    });
  });

  it("la recherche a son tarif, compté dans le plafond de l'assistant et connu de lui", async () => {
    await aBlanc(async ({ inscrire, db }) => {
      const l = await inscrire({ model: "web_search", role: "recherche_web", tokensIn: 3 });
      assert.equal(Number(l.cost), 0.03, "10 USD les 1 000 recherches");
      const { rows } = await db.query<{ c: { tarifs: Array<{ role: string; in: number }> } }>(
        "select public.assistant_configuration() as c",
      );
      const tarif = rows[0]!.c.tarifs.filter((t) => t.role === "recherche_web");
      assert.deepEqual(
        tarif.map((t) => Number(t.in)),
        [10_000],
      );
    });
  });
});
