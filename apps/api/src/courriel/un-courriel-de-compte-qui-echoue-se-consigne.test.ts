/**
 * Un courriel de compte ou d'invitation qui échoue se consigne (lot S1b, audit des silences S27, R8).
 *
 * Avant : l'échec ne rendait qu'un `echec` à l'appelant et un `console.error`. L'appelant, lui, n'est
 * pas muet (la réponse porte le lien à transmettre) ; mais l'exploitant ne voyait rien : une clé Brevo
 * révoquée faisait échouer toutes les invitations et tous les liens, sans trace. Après : chaque échec
 * est une étape « courriel » en erreur du journal, avec la famille et la cause, sans l'adresse du
 * destinataire ni le lien (un secret).
 */
import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";

import { Journal, type Evenement } from "../observabilite/journal.ts";

import { envoyerInvitation } from "./invitation.ts";
import { envoyerConfirmationAdresse, envoyerReinitialisation } from "./liens-du-compte.ts";
import { libellesDEssai, textesDEssai } from "./libelles-d-essai.ts";

const config = {
  cle: "cle",
  expediteur: { email: "w.barouni@algoria-factory.com", nom: "Malica Office" },
  urlPublique: "http://localhost:8080",
};
const refuse = (async () => new Response("{}", { status: 401 })) as typeof fetch;
const accepte = (async () => new Response("{}", { status: 201 })) as typeof fetch;

function espionner() {
  const vus: Evenement[] = [];
  mock.method(Journal.prototype, "consigner", (e: Evenement) => void vus.push(e));
  return vus.filter.bind(vus, (e: Evenement) => e.etape === "courriel");
}

describe("un courriel de compte ou d'invitation qui échoue", () => {
  afterEach(() => mock.restoreAll());

  it("une invitation refusée par Brevo laisse une étape « courriel » en erreur", async () => {
    const consignes = espionner();
    const r = await envoyerInvitation(
      {
        cabinet: "Cabinet",
        pme: "Société",
        email: "contact@algoria-factory.com",
        jeton: "b".repeat(64),
        preuve: "p".repeat(43),
        expireLe: new Date("2026-10-18T10:00:00Z"),
        textes: textesDEssai("fr", "ar"),
      },
      config,
      refuse,
    );
    assert.equal(r.courriel, "echec");
    const l = consignes();
    assert.equal(l.length, 1);
    assert.equal(l[0]!.issue, "erreur");
    assert.equal(l[0]!.detail["famille"], "invitation");
    assert.match(String(l[0]!.detail["cause"]), /401/);
    const brut = JSON.stringify(l[0]);
    assert.ok(!brut.includes("contact@algoria-factory.com"), "pas d'adresse dans le journal");
    assert.ok(!brut.includes("b".repeat(64)), "pas de lien ni de jeton dans le journal");
  });

  for (const [nom, envoyer] of [
    ["réinitialisation", envoyerReinitialisation],
    ["confirmation", envoyerConfirmationAdresse],
  ] as const) {
    it(`un lien de ${nom} refusé par Brevo laisse une étape « courriel » en erreur`, async () => {
      const consignes = espionner();
      const r = await envoyer(
        {
          email: "contact@algoria-factory.com",
          secret: "c".repeat(64),
          locale: "fr",
          libelles: libellesDEssai("fr"),
        },
        config,
        refuse,
      );
      assert.equal(r, "echec");
      const l = consignes();
      assert.equal(l.length, 1);
      assert.equal(l[0]!.issue, "erreur");
      assert.equal(
        l[0]!.detail["famille"],
        nom === "réinitialisation" ? "reinitialisation" : "confirmation",
      );
      assert.ok(!JSON.stringify(l[0]).includes("c".repeat(64)));
    });
  }

  it("un courriel remis ne consigne rien en erreur", async () => {
    const consignes = espionner();
    await envoyerReinitialisation(
      { email: "a@b.tn", secret: "d".repeat(64), locale: "fr", libelles: libellesDEssai("fr") },
      config,
      accepte,
    );
    assert.equal(consignes().length, 0);
  });
});
