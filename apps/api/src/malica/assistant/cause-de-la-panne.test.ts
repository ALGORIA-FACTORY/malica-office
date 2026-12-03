/**
 * AST-01 — le journal du serveur nomme la CLASSE de la cause d'une panne de
 * l'outil `conseil_fiscal` (config absente, encodeur injoignable ou trop lent,
 * refus HTTP, dimension inattendue, plafond du mois, juridiction absente),
 * sans clé, sans adresse, sans contenu client ; le message rendu à la personne
 * reste honnête. L'encodeur est SIMULÉ (fetch) : aucun appel réel.
 *
 * Ces épreuves ne disent PAS quelle est la cause sur le pilote — elles
 * prouvent que, quelle qu'elle soit, le journal la nommera.
 *
 *   node --experimental-strip-types --test src/malica/assistant/cause-de-la-panne.test.ts
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { AppelApi } from "../appel-local.ts";
import { conseilCite, type DependancesDuConseilCite } from "../conseil/conseil-cite.ts";
import { empreinteDeLaQuestion } from "../conseil/corpus.ts";
import { nommerLaCause } from "./cause-de-la-panne.ts";
import { executerOutil, type ContexteDesOutils } from "./outils.ts";

const CLE = "cle-secrete-xyz-123";
const ADRESSE = "https://encodeur-prive.example.invalid";
const QUESTION = "mon client Société Dupont doit-il payer 12 345 dinars ?";

const original = globalThis.fetch;
const env = { base: process.env["QWEN_BASE_URL"], cle: process.env["QWEN_API_KEY"] };
const apiDuCorpus = {
  rpc: async () => ({ model: "text-embedding-v4", dimensions: 3 }),
} as unknown as AppelApi;

beforeEach(() => {
  process.env["QWEN_BASE_URL"] = ADRESSE;
  process.env["QWEN_API_KEY"] = CLE;
});
afterEach(() => {
  globalThis.fetch = original;
  for (const [nom, v] of [
    ["QWEN_BASE_URL", env.base],
    ["QWEN_API_KEY", env.cle],
  ] as const) {
    if (v === undefined) delete process.env[nom];
    else process.env[nom] = v;
  }
});

/** Ce que l'outil écrit au journal et rend au modèle, pour une exception donnée. */
async function passerParLOutil(cause: () => Promise<never>) {
  const ctx = { conseil: cause } as unknown as ContexteDesOutils;
  const lignes: string[] = [];
  const bruit = console.error;
  console.error = (...a: unknown[]) => void lignes.push(a.join(" "));
  try {
    const r = await executerOutil(ctx, "conseil_fiscal", { question: QUESTION });
    return { journal: lignes.join("\n"), rendu: JSON.stringify(r) };
  } finally {
    console.error = bruit;
  }
}

/** Aucun secret, aucune adresse, aucun morceau de la question ni de la réponse du fournisseur. */
function assertSansFuite(texte: string) {
  assert.doesNotMatch(texte, new RegExp(CLE));
  assert.doesNotMatch(texte, /encodeur-prive/);
  assert.doesNotMatch(texte, /Dupont|12 345|corps-du-fournisseur/);
}

describe("la cause d'une panne du conseil fiscal est nommée au journal", () => {
  it("config absente : QWEN_BASE_URL ou QWEN_API_KEY manquante", async () => {
    delete process.env["QWEN_API_KEY"];
    const r = await passerParLOutil(() => empreinteDeLaQuestion(apiDuCorpus, QUESTION) as never);
    assert.match(r.journal, /outil conseil_fiscal en échec : cause=encodeur_non_configure/);
    assert.match(r.rendu, /QWEN_BASE_URL ou QWEN_API_KEY absente/);
    assertSansFuite(r.journal + r.rendu);
  });

  it("encodeur injoignable : le réseau échoue", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError(`fetch failed ${ADRESSE} ${CLE}`);
    }) as typeof fetch;
    const r = await passerParLOutil(() => empreinteDeLaQuestion(apiDuCorpus, QUESTION) as never);
    assert.match(r.journal, /cause=encodeur_injoignable erreur=TypeError/);
    assert.match(r.rendu, /injoignable ou trop lent/);
    assertSansFuite(r.journal + r.rendu);
  });

  it("encodeur trop lent : le délai de douze secondes est dépassé", async () => {
    globalThis.fetch = (async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    }) as typeof fetch;
    const r = await passerParLOutil(() => empreinteDeLaQuestion(apiDuCorpus, QUESTION) as never);
    assert.match(r.journal, /cause=encodeur_injoignable erreur=TimeoutError/);
    assertSansFuite(r.journal + r.rendu);
  });

  it("refus HTTP : le statut est nommé, le corps du fournisseur ne sort jamais", async () => {
    globalThis.fetch = (async () =>
      new Response(`corps-du-fournisseur: ${QUESTION} ${CLE}`, { status: 401 })) as typeof fetch;
    const r = await passerParLOutil(() => empreinteDeLaQuestion(apiDuCorpus, QUESTION) as never);
    assert.match(r.journal, /cause=encodeur_refus_http http=401/);
    assert.match(r.rendu, /refusé \(HTTP 401\)/);
    assertSansFuite(r.journal + r.rendu);
  });

  it("dimension inattendue : l'empreinte n'a pas la taille du corpus", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ data: [{ embedding: [1, 0] }] }), {
        status: 200,
      })) as typeof fetch;
    const r = await passerParLOutil(() => empreinteDeLaQuestion(apiDuCorpus, QUESTION) as never);
    assert.match(r.journal, /cause=encodeur_dimension/);
    assert.match(r.rendu, /dimension inattendue/);
    assertSansFuite(r.journal + r.rendu);
  });

  it("plafond du mois : le refus de la base (hint ia.plafond_atteint) est nommé", async () => {
    const refusDeLaBase = Object.assign(
      new Error("Le conseil de Malica a atteint son plafond du mois pour ce dossier"),
      { code: "22023", hint: "ia.plafond_atteint" },
    );
    const api = {
      rpc: async (depot: string, methode: string) => {
        if (methode === "listMyOrganizations") return [{ id: "org-1", jurisdiction: "TN" }];
        if (`${depot}.${methode}` === "conseil.exigerBudget") throw refusDeLaBase;
        throw new Error(`rpc inattendue : ${depot}.${methode}`);
      },
    } as unknown as AppelApi;
    // La chaîne réelle : conseilCite lève, l'outil nomme.
    const r = await passerParLOutil(
      () =>
        conseilCite(
          api,
          { tenantId: "org-1", question: QUESTION, locale: "fr" },
          {} as DependancesDuConseilCite,
        ) as never,
    );
    assert.match(r.journal, /cause=plafond_du_mois/);
    assert.match(r.rendu, /plafond mensuel du conseil atteint/);
    assertSansFuite(r.journal + r.rendu);
  });

  it("juridiction absente : le dossier n'a pas de juridiction", async () => {
    const api = {
      rpc: async (_depot: string, methode: string) => {
        if (methode === "listMyOrganizations") return [{ id: "org-1", jurisdiction: null }];
        throw new Error("rien d'autre ne doit être appelé");
      },
    } as unknown as AppelApi;
    const r = await passerParLOutil(
      () =>
        conseilCite(
          api,
          { tenantId: "org-1", question: QUESTION, locale: "fr" },
          {} as DependancesDuConseilCite,
        ) as never,
    );
    assert.match(r.journal, /cause=juridiction_absente/);
    assert.match(r.rendu, /juridiction du dossier n'est pas renseignée/);
    assertSansFuite(r.journal + r.rendu);
  });

  it("cause inconnue : classe « autre », nom et SQLSTATE seulement — jamais le message — et la personne n'a aucun motif inventé", async () => {
    const r = await passerParLOutil(async () => {
      throw Object.assign(new Error(`valeur du dossier : ${QUESTION} ${CLE}`), { code: "XX000" });
    });
    assert.match(r.journal, /cause=autre erreur=Error sqlstate=XX000/);
    assertSansFuite(r.journal + r.rendu);
    assert.match(r.rendu, /La lecture a échoué côté serveur\. Dis à la personne/);
    assert.doesNotMatch(r.rendu, /cause=|\(.*\)\. Dis/);
  });

  it("nommerLaCause : une erreur sans pile ni code reste nommée, et l'inconnu non-Error aussi", () => {
    assert.equal(nommerLaCause("texte").classe, "autre");
    assert.equal(nommerLaCause(null).classe, "autre");
    assert.equal(nommerLaCause(undefined).diagnostic, null);
  });

  it("un hint de plafond n'est reconnu que sur le hint, pas sur un message qui lui ressemble", () => {
    assert.equal(nommerLaCause(new Error("plafond du mois")).classe, "autre");
    assert.equal(nommerLaCause({ hint: "ia.plafond_atteint" }).classe, "plafond_du_mois");
  });
});
