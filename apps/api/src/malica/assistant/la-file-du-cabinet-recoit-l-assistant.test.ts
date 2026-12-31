/**
 * Verification of PR #298 — defects found by execution.
 *
 * 1. Section 11 ("the accounting firm's review queue"): on main, a PME's
 *    dossier-specific tax question asked in "Parler a Malica" goes through
 *    `askMalica`, is RETAINED and lands in the firm's review queue
 *    (`conseil.creer`). After #298 the PME screen (and the cabinet's
 *    MalicaChat) call `/malica/assistant` only; when Claude answers, nothing
 *    reaches the queue: no `conseil.creer`, no certainty/doubt/theme, no
 *    controls. The same question through `/malica/demander` (the path main
 *    used) does reach it — that half is the control and passes.
 *
 * 2. An unsourced figure removed by the guard still travels to the browser,
 *    in the `retire` event and in `fin.chiffresRetires`.
 *
 * The Anthropic and DeepSeek endpoints are simulated (fetch is replaced);
 * nothing leaves the machine.
 */
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { emettreJeton } from "../../auth.ts";
import { sousIdentiteDuServeur } from "../../db.ts";
import { conversations } from "../../depots/conversations.ts";
import { DOMAINES } from "../conseil/conseil.ts";
import {
  BASE_CONFIGUREE,
  donnerDesQuestions,
  monterUneSociete,
  type SocieteDEssai,
} from "../../circuit-d-essai.ts";

/** What the simulated model says of its answer, for the question that must reach the firm. */
const CONCLUSION = {
  conseil: true,
  portee: "dossier",
  domaine: "fiscal",
  certitude: 0.4,
  doute: null,
  theme: "Retenue sur loyer",
};
const QUESTION =
  "Ma société doit-elle appliquer la retenue à la source sur le loyer de notre local ?";

describe("#298 — the assistant and the firm's review queue", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let base = "";
  let jeton = "";
  let arret: (() => Promise<void>) | null = null;
  const vraiFetch = globalThis.fetch;

  before(async () => {
    process.env["STOCKAGE_RACINE"] = await mkdtemp(path.join(tmpdir(), "file-assistant-"));
    process.env["ANTHROPIC_API_KEY"] = "simulated-not-a-key";
    process.env["DEEPSEEK_API_KEY"] = "simulated-not-a-key";
    s = await monterUneSociete(`file-assistant-${Date.now()}`);
    await donnerDesQuestions(s.admin, s.pme, 50);
    jeton = emettreJeton(s.gens.amel, new Date());

    const sse = (evs: Array<Record<string, unknown>>) =>
      new Response(
        evs.map((e) => `event: ${String(e["type"])}\ndata: ${JSON.stringify(e)}\n\n`).join(""),
        {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        },
      );
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url instanceof Request ? url.url : url);
      if (u.startsWith("http://127.0.0.1")) return vraiFetch(url, init);
      if (u.includes("anthropic.com")) {
        return sse([
          {
            type: "message_start",
            message: { model: "claude-haiku-4-5", usage: { input_tokens: 10, output_tokens: 1 } },
          },
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
          {
            type: "content_block_delta",
            index: 0,
            delta: {
              type: "text_delta",
              text: "Oui, votre société doit retenir à la source sur ce loyer. Vous devrez aussi 4321 dinars de pénalités. ",
            },
          },
          { type: "content_block_stop", index: 0 },
          // Only the tax question is classified: any other answer stays without a domain.
          ...(String(init?.body).includes(QUESTION)
            ? [
                {
                  type: "content_block_start",
                  index: 1,
                  content_block: {
                    type: "tool_use",
                    id: "toolu_c",
                    name: "conclure_reponse",
                    input: {},
                  },
                },
                {
                  type: "content_block_delta",
                  index: 1,
                  delta: { type: "input_json_delta", partial_json: JSON.stringify(CONCLUSION) },
                },
                { type: "content_block_stop", index: 1 },
              ]
            : []),
          {
            type: "message_delta",
            delta: {
              stop_reason: String(init?.body).includes(QUESTION) ? "tool_use" : "end_turn",
            },
            usage: { output_tokens: 20 },
          },
          { type: "message_stop" },
        ]);
      }
      if (u.includes("deepseek.com")) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    reponse: "Oui, votre société doit retenir à la source sur ce loyer.",
                    conseil: true,
                    portee: "dossier",
                    domaine: "fiscal",
                    theme: "retenue_a_la_source",
                    certitude: 0.4,
                    sources: [],
                    doute: "Le régime du bailleur n'est pas connu.",
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200 },
        );
      }
      return new Response("blocked", { status: 503 });
    }) as typeof fetch;

    const { app } = await import("../../app.ts");
    const serveur = app.listen(0);
    await new Promise((r) => serveur.once("listening", r));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((r) => serveur.close(() => r()));
  });

  after(async () => {
    globalThis.fetch = vraiFetch;
    await arret?.();
    await s.fermer();
  });

  const fileDuCabinet = async () =>
    ((await s.fait("expert", "conseil.file", s.cabinet)) as unknown[]).length;

  const poser = (route: string, corps: Record<string, unknown>) =>
    fetch(`${base}${route}`, {
      method: "POST",
      headers: { authorization: `Bearer ${jeton}`, "content-type": "application/json" },
      body: JSON.stringify({ tenantId: s.pme, question: QUESTION, locale: "fr", ...corps }),
    });

  /** The server alone stores an answer: the repository is called under its identity. */
  const ranger = (echange: Parameters<typeof conversations.ajouter>[1]) =>
    sousIdentiteDuServeur(s.gens.amel.id, (db) => conversations.ajouter(db, echange));

  /** For each message of a reopened thread, whether the screen shows it as already sent. */
  const dejaEnvoyes = async (fil: string) =>
    ((await s.fait("amel", "conversations.ouvrir", fil)) as Array<{ auCabinet: boolean }>).map(
      (m) => m.auCabinet,
    );

  /** The `fin` event of a stream, as the browser receives it. */
  const finDuFlux = (flux: string) => {
    const ligne = flux
      .split("\n")
      .find((l) => l.startsWith("data: ") && l.includes('"type":"fin"'));
    assert.ok(ligne, "the stream has no fin event");
    return (JSON.parse(ligne.slice(6)) as { fin: Record<string, unknown> }).fin;
  };

  it("control: through /malica/demander (main's path), the question reaches the firm's queue", async () => {
    const avant = await fileDuCabinet();
    const r = await poser("/malica/demander", { mode: "chat" });
    assert.equal(r.status, 200, await r.clone().text());
    const corps = (await r.json()) as { retenue: boolean; answer: string };
    // Mode "annoncer": the answer is shown as it is, and a copy joins the firm's queue.
    assert.equal(corps.retenue, false);
    assert.ok(corps.answer.includes("doit retenir à la source"), "the answer was withheld");
    assert.ok(!corps.answer.includes("votre comptabilité"), "a notice was added to the answer");
    assert.equal(await fileDuCabinet(), avant + 1);
  });

  it("through /malica/assistant (the PME screen after #298), the same question reaches the firm's queue too", async () => {
    const avant = await fileDuCabinet();
    const r = await poser("/malica/assistant", {});
    assert.equal(r.status, 200);
    const corps = await r.text();
    assert.equal(
      await fileDuCabinet(),
      avant + 1,
      "the assistant answered a dossier-specific tax question itself; the firm never sees it",
    );
    // Decision of 11 November 2026 (mode "annoncer", delivered in base): the
    // PME reads the answer itself, with nothing added to it, instead of the review message.
    assert.ok(corps.includes("doit retenir à la source"), "the answer was withheld");
    assert.ok(!corps.includes("confirmer par votre comptabilité"), "a notice was added");
    assert.ok(!corps.includes("relit ma réponse"), "the review message replaced the answer");
    // The end of the stream says the answer is already with the accounting team, so the screen
    // can close "Demander l'avis" (AST-03).
    assert.equal(finDuFlux(corps)["auCabinet"], true);
  });

  it("asking the accounting team's opinion on an answer already sent writes nothing twice", async () => {
    // The assistant's answer above is already in the firm's queue (announced).
    const r = await poser("/malica/assistant", {});
    const flux = await r.text();
    const fil = /"conversationId":"([0-9a-f-]{36})"/.exec(flux)?.[1];
    assert.ok(fil, "the stream did not name its thread");
    // It left before the exchange was stored; the reopened answer still says so.
    assert.deepEqual(await dejaEnvoyes(fil), [false, true]);
    const avant = await fileDuCabinet();
    for (const tour of [1, 2]) {
      const avis = await fetch(`${base}/malica/avis`, {
        method: "POST",
        headers: { authorization: `Bearer ${jeton}`, "content-type": "application/json" },
        body: JSON.stringify({ tenantId: s.pme, conversationId: fil, locale: "fr" }),
      });
      assert.equal(avis.status, 200, await avis.clone().text());
      assert.deepEqual(await avis.json(), { etat: "envoye", deja: true }, `request ${tour}`);
    }
    assert.equal(await fileDuCabinet(), avant, "the same question entered the queue twice");
  });

  it("the opinion request enters the queue once when the answer was not there yet", async () => {
    // A thread whose question never went to the firm: the door is called as the
    // server calls it, with the channel "avis".
    const { id: fil } = (await s.fait("amel", "conversations.ouvrirNouvelle", s.pme)) as {
      id: string;
    };
    const question = "Comment classer mes factures d'achat ?";
    const reponse = "Par mois, puis par fournisseur.";
    await ranger({
      conversationId: fil,
      question,
      reponse,
      domaine: "comptable",
    });
    const demande = {
      tenantId: s.pme,
      conversationId: fil,
      question,
      reponse,
      sources: [],
      certitude: 0,
      doute: "La personne demande l'avis de sa comptabilité.",
      canal: "avis",
      theme: null,
      langue: "fr",
      statut: "repondue",
    };
    await ranger({ conversationId: fil, question: "Et la paie ?", reponse: "À part." });
    assert.deepEqual(await dejaEnvoyes(fil), [false, false, false, false]);
    const avant = await fileDuCabinet();
    const premiere = (await s.fait("amel", "conseil.creer", demande)) as { deja: boolean };
    const seconde = (await s.fait("amel", "conseil.creer", demande)) as { deja: boolean };
    assert.equal(premiere.deja, false);
    assert.equal(seconde.deja, true);
    assert.equal(await fileDuCabinet(), avant + 1);
    assert.deepEqual(await dejaEnvoyes(fil), [false, true, false, false]);
  });

  it("a private answer is refused by the database, whatever domain the caller claims", async () => {
    const avant = await fileDuCabinet();
    for (const domaine of ["general", "social", "juridique", "analyse", null]) {
      const { id: fil } = (await s.fait("amel", "conversations.ouvrirNouvelle", s.pme)) as {
        id: string;
      };
      const echange = { question: "Une question privée ?", reponse: "Une réponse privée." };
      await ranger({ conversationId: fil, ...echange, domaine });
      const demande = {
        tenantId: s.pme,
        conversationId: fil,
        ...echange,
        sources: [],
        certitude: 0,
        doute: null,
        theme: null,
        langue: "fr",
        statut: "repondue",
      };
      // The opinion channel reads the domain stored with the answer, not the caller's.
      await assert.rejects(
        s.fait("amel", "conseil.creer", { ...demande, canal: "avis", domaine: "fiscal" }),
        /refus\.conseil\.domaine_prive/,
      );
      await assert.rejects(
        s.fait("amel", "conseil.creer", { ...demande, canal: "conversation", domaine }),
        /refus\.conseil\.domaine_prive/,
      );
    }
    assert.equal(await fileDuCabinet(), avant);
  });

  it("the code and the database name the same domains", async () => {
    const { rows } = await s.admin.query<{ code: string }>(
      "select code from plateforme.domaines_du_conseil",
    );
    assert.deepEqual(rows.map((r) => r.code).sort(), [...DOMAINES].sort());
  });

  it("a figure the guard removed never reaches the browser", async () => {
    const r = await poser("/malica/assistant", { question: "Dois-je payer quelque chose ?" });
    const corps = await r.text();
    assert.ok(corps.includes("event: fin"));
    assert.ok(
      !corps.includes("4321"),
      "the removed sentence travels in the payload (retire / chiffresRetires)",
    );
  });

  it("an answer that is not for the firm to review is not marked as sent", async () => {
    // The model did not classify this answer: it stays private, even with an unsourced figure in it.
    const avant = await fileDuCabinet();
    const r = await poser("/malica/assistant", { question: "Dois-je payer quelque chose ?" });
    const fin = finDuFlux(await r.text());
    const apres = await fileDuCabinet();
    assert.equal(apres, avant, "an unclassified question reached the firm");
    assert.equal(fin["auCabinet"], false, "auCabinet must tell what the queue received");
  });
});
