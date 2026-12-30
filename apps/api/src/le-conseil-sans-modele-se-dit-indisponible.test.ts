/**
 * Le conseil sans modèle se dit indisponible : quand la clé du modèle manque sur le serveur, une
 * question libre reçoit un refus que l'écran sait dire, jamais « erreur interne ».
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-conseil-sans-modele-se-dit-indisponible.test.ts
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { MESSAGES } from "@malica/socle/messages";

import { emettreJeton } from "./auth.ts";
import {
  BASE_CONFIGUREE,
  monterUneSociete,
  type Personne,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";
import { simulerLesFournisseurs, type Simulation } from "./malica/conseil/fournisseurs-simules.ts";

describe("le conseil sans modèle", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let sim: Simulation;
  let base = "";
  let arret: (() => Promise<void>) | null = null;

  const poser = async (qui: Personne, chemin: string, corps: unknown) => {
    const r = await fetch(`${base}/malica/${chemin}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${emettreJeton(s.gens[qui], new Date())}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(corps),
    });
    return { statut: r.status, corps: (await r.json()) as { erreur?: string } };
  };

  before(async () => {
    // Aucun appel payant ne part ; la clé du modèle manque, comme sur un serveur mal réglé.
    sim = simulerLesFournisseurs();
    const { app } = await import("./app.ts");
    delete process.env["DEEPSEEK_API_KEY"];
    const serveur = app.listen(0);
    await new Promise((r) => serveur.once("listening", r));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((r) => serveur.close(() => r()));
    s = await monterUneSociete(`conseil-${Date.now()}`);
  });
  after(async () => {
    sim?.restaurer();
    try {
      await s?.fermer();
    } finally {
      await arret?.();
      await fermerLePool();
    }
  });

  const QUESTIONS: Array<[string, Personne, string, () => object]> = [
    [
      "la question de la comptabilité aux textes",
      "expert",
      "conseil",
      () => ({ tenantId: s.cabinet }),
    ],
    ["la question d'une société à Malica", "amel", "demander", () => ({ tenantId: s.pme })],
  ];
  for (const [quoi, qui, chemin, dossier] of QUESTIONS)
    it(`${quoi} reçoit un refus que l'écran sait dire`, async () => {
      const r = await poser(qui, chemin, {
        ...dossier(),
        question: "Quel est le délai de dépôt de la déclaration mensuelle ?",
        locale: "fr",
      });
      assert.notEqual(r.corps.erreur, "erreur interne");
      assert.notEqual(r.statut, 500);
      for (const [langue, messages] of Object.entries(MESSAGES))
        assert.ok(
          r.corps.erreur && r.corps.erreur in messages,
          `une clé du dictionnaire « ${langue} » attendue, « ${r.corps.erreur} » reçu`,
        );
    });
});
