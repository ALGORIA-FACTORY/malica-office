/**
 * Le jeton de rafraîchissement, par le réseau.
 *
 * Ce qu'il établit : seule une coque en reçoit un ; il tourne à chaque usage
 * et l'ancien ne vaut plus rien ; la déconnexion le révoque ; et le jeton
 * d'accès qu'il produit ouvre bien une session. L'appareil peut proposer le
 * secret suivant : si la réponse se perd, il l'a déjà.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

describe("le jeton de rafraîchissement", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `rafraichir-${Date.now()}`;
  const COQUE = { "X-Malica-Client": "coque-android/0.1.0" };
  let base = "";
  let arret: (() => Promise<void>) | null = null;

  before(async () => {
    process.env["AUTH_ESSAIS_PAR_MINUTE"] = "300";
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((resoudre) => serveur.once("listening", resoudre));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((resoudre) => serveur.close(() => resoudre()));
  });

  after(async () => {
    await arret?.();
    const { fermerLePool } = await import("./db.ts");
    await fermerLePool();
  });

  const json = (entetes: Record<string, string>, corps: unknown) => ({
    method: "POST",
    headers: { "Content-Type": "application/json", ...entetes },
    body: JSON.stringify(corps),
  });

  async function inscrire(suffixe: string, entetes: Record<string, string>) {
    const r = await fetch(
      `${base}/auth/inscription`,
      json(entetes, {
        email: `${suffixe}-${marque}@essai.local`,
        motDePasse: "MotDePasseTresLong2026!",
      }),
    );
    assert.equal(r.status, 201);
    return (await r.json()) as { jeton: string; jetonRafraichissement?: string };
  }

  it("le navigateur n'en reçoit pas ; la coque, oui", async () => {
    const web = await inscrire("web", {});
    assert.equal(web.jetonRafraichissement, undefined);
    const coque = await inscrire("coque", COQUE);
    assert.equal(typeof coque.jetonRafraichissement, "string");
    assert.ok(coque.jetonRafraichissement!.length >= 32);
  });

  it("tourne à chaque usage : l'ancien ne vaut plus rien, le neuf ouvre une session", async () => {
    const { jetonRafraichissement: premier } = await inscrire("rotation", COQUE);

    const r = await fetch(
      `${base}/auth/rafraichir`,
      json(COQUE, { jetonRafraichissement: premier }),
    );
    assert.equal(r.status, 200);
    const tourne = (await r.json()) as {
      jeton: string;
      jetonRafraichissement: string;
      utilisateur: { email: string };
    };
    assert.notEqual(tourne.jetonRafraichissement, premier);
    assert.equal(tourne.utilisateur.email, `rotation-${marque}@essai.local`);

    // Le jeton d'accès rendu est un vrai jeton : il ouvre la session, en porteur.
    const session = await fetch(`${base}/auth/session`, {
      headers: { Authorization: `Bearer ${tourne.jeton}` },
    });
    assert.equal(session.status, 200);

    // L'ancien est tourné : le présenter encore est refusé.
    const rejoue = await fetch(
      `${base}/auth/rafraichir`,
      json(COQUE, { jetonRafraichissement: premier }),
    );
    assert.equal(rejoue.status, 401);

    // Le neuf, lui, tourne à son tour.
    const encore = await fetch(
      `${base}/auth/rafraichir`,
      json(COQUE, { jetonRafraichissement: tourne.jetonRafraichissement }),
    );
    assert.equal(encore.status, 200);
  });

  const tourner = (jetonRafraichissement: unknown, prochain?: unknown) =>
    fetch(`${base}/auth/rafraichir`, json(COQUE, { jetonRafraichissement, prochain }));
  const tirer = () => randomBytes(32).toString("base64url");

  it("la réponse perdue : le secret proposé par l'appareil ouvre la suite, l'ancien jamais", async () => {
    const { jetonRafraichissement: premier } = await inscrire("perdue", COQUE);
    const prochain = tirer();
    // Le corps de cette réponse n'arrive jamais à l'appareil.
    assert.equal((await tourner(premier, prochain)).status, 200);

    // L'ancien reste refusé, même accompagné du même secret.
    assert.equal((await tourner(premier, prochain)).status, 401);

    const suite = await tourner(prochain, tirer());
    assert.equal(suite.status, 200);
    // Et lui aussi ne sert qu'une fois.
    assert.equal((await tourner(prochain, tirer())).status, 401);
  });

  it("le secret proposé est celui que la réponse rend", async () => {
    const { jetonRafraichissement } = await inscrire("propose", COQUE);
    const prochain = tirer();
    const r = await tourner(jetonRafraichissement, prochain);
    const corps = (await r.json()) as { jetonRafraichissement: string };
    assert.equal(corps.jetonRafraichissement, prochain);
  });

  it("un secret proposé avec un jeton refusé n'ouvre rien", async () => {
    const { jetonRafraichissement } = await inscrire("refuse", COQUE);
    assert.equal((await tourner(jetonRafraichissement)).status, 200);
    const prochain = tirer();
    assert.equal((await tourner(jetonRafraichissement, prochain)).status, 401);
    assert.equal((await tourner(prochain)).status, 401);
  });

  it("un secret trop court, ou déjà pris, ne tourne rien : le jeton présenté vaut encore", async () => {
    const { jetonRafraichissement } = await inscrire("forme", COQUE);
    for (const court of ["abc", "x".repeat(42), "x".repeat(200), 12, null]) {
      assert.equal((await tourner(jetonRafraichissement, court)).status, 400);
    }
    assert.equal((await tourner(jetonRafraichissement, jetonRafraichissement)).status, 401);
    assert.equal((await tourner(jetonRafraichissement, tirer())).status, 200);
  });

  it("la même demande envoyée deux fois en même temps ne tourne qu'une fois", async () => {
    const { jetonRafraichissement } = await inscrire("double", COQUE);
    const prochain = tirer();
    const statuts = await Promise.all([
      tourner(jetonRafraichissement, prochain).then((r) => r.status),
      tourner(jetonRafraichissement, prochain).then((r) => r.status),
    ]);
    assert.deepEqual(statuts.sort(), [200, 401]);
    assert.equal((await tourner(prochain, tirer())).status, 200);
  });

  it("la déconnexion révoque le jeton long", async () => {
    const { jetonRafraichissement } = await inscrire("deconnexion", COQUE);
    const sortie = await fetch(`${base}/auth/deconnexion`, json(COQUE, { jetonRafraichissement }));
    assert.equal(sortie.status, 204);
    const apres = await fetch(`${base}/auth/rafraichir`, json(COQUE, { jetonRafraichissement }));
    assert.equal(apres.status, 401);
  });

  it("révoquer un jeton long, seul, ne ferme pas la session d'un autre compte", async () => {
    const a = await inscrire("ferme-a", COQUE);
    const b = await inscrire("ferme-b", COQUE);
    // Redite par l'appareil après coup, deux fois : la seconde ne change rien.
    for (let i = 0; i < 2; i++) {
      const corps = { jetonRafraichissement: a.jetonRafraichissement };
      const sortie = await fetch(`${base}/auth/deconnexion`, json(COQUE, corps));
      assert.equal(sortie.status, 204);
    }
    assert.equal((await tourner(a.jetonRafraichissement)).status, 401);
    const session = await fetch(`${base}/auth/session`, {
      headers: { Authorization: `Bearer ${b.jeton}` },
    });
    assert.equal(session.status, 200);
    assert.equal((await tourner(b.jetonRafraichissement)).status, 200);
  });

  it("un jeton inventé ou mal formé ne dit rien de plus qu'un refus", async () => {
    const invente = await fetch(
      `${base}/auth/rafraichir`,
      json(COQUE, { jetonRafraichissement: "x".repeat(43) }),
    );
    assert.equal(invente.status, 401);
    const court = await fetch(
      `${base}/auth/rafraichir`,
      json(COQUE, { jetonRafraichissement: "abc" }),
    );
    assert.equal(court.status, 400);
  });
});
