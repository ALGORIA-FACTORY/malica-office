/**
 * Une réponse coupée ou mal formée ne désigne pas : la chaîne passe au maillon suivant, et si aucun
 * ne fait mieux le moteur reste seul. Un champ secondaire mal formé, lui, ne coûte pas la lecture.
 *
 * Les vrais clients Claude et DeepSeek, devant un réseau remplacé : c'est la raison d'arrêt du
 * fournisseur (`stop_reason`, `finish_reason`) qui est éprouvée, pas un champ simulé.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import { PanneFournisseur } from "../../fabrique/travaux-execution.ts";
import {
  chaineDeBanc,
  designerEnChaine,
  erreurAuJournal,
  ReponseInutilisable,
} from "./designation.ts";
import { Depense } from "./depense.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import type { PageToken } from "./token-plan.ts";
import { runVisionRead, SYSTEM_SELECT } from "./vision.ts";

const PLAN: PageToken[] = ["ATLAS", "02/09/2026", "100,000", "19,000", "119,000"].map(
  (text, ordinal) => ({
    page: 1,
    ordinal,
    text,
    x0: 0.1,
    y0: 0.1 * ordinal,
    x1: 0.2,
    y1: 0.1 * ordinal + 0.02,
  }),
);
const ref = (ordinal: number | null) => ({ page: 1, ordinal });
const BONNE = {
  issuer: ref(0),
  document_date: ref(1),
  totals: { base_ht: ref(2), vat: ref(3), ttc: ref(4) },
  lines: [],
};

const CHAINE = [
  ...chaineDeBanc("anthropic", "claude-sonnet-5-5"),
  ...chaineDeBanc("deepseek", "deepseek-chat").map((m) => ({ ...m, rang: 2 })),
];

interface Rendu {
  corps: unknown;
  arret?: string;
}
const texte = (c: unknown) => (typeof c === "string" ? c : JSON.stringify(c));

describe("une réponse inutilisable passe au suivant", () => {
  const vraiFetch = globalThis.fetch;
  const CLES = ["ANTHROPIC_API_KEY", "DEEPSEEK_API_KEY"];
  const avant = new Map(CLES.map((c) => [c, process.env[c]]));
  beforeEach(() => {
    for (const c of CLES) process.env[c] = "cle-d-essai";
  });
  afterEach(() => {
    globalThis.fetch = vraiFetch;
    for (const [c, v] of avant)
      if (v === undefined) delete process.env[c];
      else process.env[c] = v;
  });

  async function lire(claude: Rendu, deepseek: Rendu = { corps: BONNE }) {
    const appels: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      const chezClaude = String(url instanceof Request ? url.url : url).includes("anthropic");
      appels.push(chezClaude ? "claude" : "deepseek");
      return new Response(
        JSON.stringify(
          chezClaude
            ? {
                content: [{ type: "text", text: texte(claude.corps) }],
                stop_reason: claude.arret ?? "end_turn",
                usage: { input_tokens: 10, output_tokens: 5 },
              }
            : {
                choices: [
                  {
                    message: { content: texte(deepseek.corps) },
                    finish_reason: deepseek.arret ?? "stop",
                  },
                ],
                usage: { prompt_tokens: 20, completion_tokens: 6 },
              },
        ),
      );
    }) as typeof fetch;
    const depense = new Depense();
    const lu = await runVisionRead({
      depense,
      dataUrl: "data:,",
      tokens: PLAN,
      taxCodes: [],
      envoi: porteDEnvoi("texte"),
      designation: { chaine: async () => CHAINE },
    });
    const perdus = depense.perdus.map((a) => [a.modele, a.tokensIn, a.tokensOut]);
    return { lu, appels, perdus };
  }

  // Coupée au milieu des articles : le JSON se referme, et les totaux manquent sans que rien le dise.
  const COUPEE =
    '{"issuer":{"page":1,"ordinal":0},"articles":[{"designation":{"page":1,"ordinal":1}},{"desi';

  it("Claude coupé : DeepSeek désigne, et Claude n'est pas rappelé", async () => {
    const { lu, appels, perdus } = await lire({ corps: COUPEE, arret: "max_tokens" });
    assert.deepEqual(appels, ["claude", "deepseek"]);
    assert.equal(lu.selectModel, "deepseek-chat");
    assert.equal(lu.selection.totals.ttc?.ordinal, 4);
    assert.match(lu.bascules?.[0]?.detail ?? "", /coupée/);
    // Payé quand même : noté à part, et la lecture rendue ne compte que DeepSeek.
    assert.deepEqual(perdus, [["claude-sonnet-5-5", 10, 5]]);
    assert.equal(lu.designation.tokensIn, 20);
  });

  it("Claude coupé avant son premier mot : coupé aussi", async () => {
    const { lu } = await lire({ corps: "", arret: "max_tokens" });
    assert.match(lu.bascules?.[0]?.detail ?? "", /coupée/);
  });

  it("deux réponses vides ou refusées : payées, notées, et le moteur reste seul", async () => {
    const { lu, perdus } = await lire({ corps: "", arret: "refusal" }, { corps: "" });
    assert.equal(lu.sansModele, "arret.reponse_inutilisable");
    assert.deepEqual(perdus, [
      ["claude-sonnet-5-5", 10, 5],
      ["deepseek-chat", 20, 6],
    ]);
  });

  it("les deux coupés : le moteur reste seul, rien n'est affirmé, la lecture ne se perd pas", async () => {
    const { lu, appels } = await lire(
      { corps: COUPEE, arret: "max_tokens" },
      { corps: COUPEE, arret: "length" },
    );
    assert.deepEqual(appels, ["claude", "deepseek"]);
    assert.equal(lu.sansModele, "arret.reponse_inutilisable");
    assert.equal(lu.selection.issuer, null);
    assert.equal(lu.tokens.length, PLAN.length);
    // La tour lit le code de la bascule : celui qu'elle sait déjà dire.
    assert.match(erreurAuJournal(lu.bascules![0]!, lu.sansModele!), /^bascule\.technique: /);
  });

  it("un total hors du schéma : le maillon suivant, et le journal ne cite pas la réponse", async () => {
    const { lu, appels } = await lire({
      corps: { ...BONNE, totals: { ttc: { page: 1, ordinal: "SECRET-119" } } },
    });
    assert.deepEqual(appels, ["claude", "deepseek"]);
    const detail = lu.bascules?.[0]?.detail ?? "";
    assert.match(detail, /totals\.ttc/);
    assert.doesNotMatch(detail, /SECRET/);
  });

  it("des champs secondaires mal formés ne coûtent ni la lecture ni un second appel", async () => {
    const { lu, appels } = await lire({
      corps: {
        ...BONNE,
        currency: "DT",
        document_kind: "avoir",
        overall_confidence: 95,
        references: { numero: "FA-12", matricule_fiscal: ref(0) },
        articles: [
          { designation: ref(0), quantity: "deux", tax_code: 19 },
          "ligne",
          ...Array.from({ length: 250 }, () => ({ designation: ref(0) })),
        ],
      },
    });
    assert.deepEqual(appels, ["claude"]);
    const s = lu.selection;
    assert.equal(s.totals.ttc?.ordinal, 4);
    assert.deepEqual([s.currency, s.document_kind, s.overall_confidence], [null, null, 0.5]);
    assert.equal(s.references["numero"], null);
    assert.equal(s.references["matricule_fiscal"]?.ordinal, 0);
    assert.equal(s.articles.length, 252, "aucun article perdu au-delà de deux cents");
    assert.equal(s.articles[0]?.tax_code, null);
  });

  it("un ordinal nul ne désigne rien : jamais le premier mot de la page", async () => {
    const { lu } = await lire({
      corps: { ...BONNE, issuer: ref(null), document_date: { page: null, ordinal: 1 } },
    });
    assert.equal(lu.selection.issuer, null);
    assert.equal(lu.selection.document_date, null);
  });

  it("une panne passagère l'emporte sur une réponse inutilisable : la file rejouera", async () => {
    const erreurs = [new PanneFournisseur("529"), new ReponseInutilisable("coupée")];
    for (const ordre of [erreurs, [...erreurs].reverse()]) {
      let i = 0;
      await assert.rejects(
        designerEnChaine({ chaine: CHAINE, appeler: () => Promise.reject(ordre[i++]) }),
        PanneFournisseur,
      );
    }
  });

  it("le gabarit demande les totaux avant les articles, qui viennent en dernier", () => {
    const place = (cle: string) => SYSTEM_SELECT.indexOf(`"${cle}":`);
    for (const cle of ["totals", "lines", "other_charges", "references", "overall_confidence"])
      assert.ok(place(cle) > 0 && place(cle) < place("articles"), cle);
    assert.ok(place("totals") < place("lines"));
  });
});
