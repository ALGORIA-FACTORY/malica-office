/**
 * Une saisie invalide ne consomme pas d'essai, et un refus pour trop d'essais dit son délai
 * (recette du 3 décembre 2026, A-02).
 *
 * Le mot de passe trop court était l'erreur la plus courante de l'inscription, et le limiteur par
 * adresse la comptait : au sixième essai, un mot de passe valable était refusé une heure. La
 * validation passe donc AVANT les limiteurs par adresse et par compte — un refus de saisie ne teste
 * aucun mot de passe et n'envoie aucun courriel, il n'apprend rien à qui force. La limite par
 * adresse IP, elle, reste en tête : elle ne s'épuise pas plus vite, elle ne s'épuise pas moins.
 *
 * Le refus 429 porte `Retry-After`, exposé au navigateur : l'écran dit combien de temps attendre.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { LONGUEUR_MIN_DU_MOT_DE_PASSE } from "@malica/socle/ports/auth";

process.env["AUTH_ESSAIS_PAR_MINUTE"] = "1000";
process.env["AUTH_ECHECS_PAR_COMPTE"] = "3";
process.env["AUTH_COURRIELS_PAR_ADRESSE"] = "3";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

describe("une saisie invalide ne consomme pas d'essai", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `saisie-${Date.now()}`;
  const BON = "MotDePasseTresLong2026!";
  const COURT = "x".repeat(LONGUEUR_MIN_DU_MOT_DE_PASSE - 1);
  let base = "";
  let arret: (() => Promise<void>) | null = null;

  before(async () => {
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

  const poster = (chemin: string, corps: unknown) =>
    fetch(`${base}${chemin}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
    });
  const adresse = (nom: string) => `${nom}-${marque}@essai.local`;

  it("inscription : cinq mots de passe trop courts, puis un bon — le compte est créé", async () => {
    const email = adresse("inscription");
    for (let i = 0; i < 5; i++) {
      assert.equal((await poster("/auth/inscription", { email, motDePasse: COURT })).status, 400);
    }
    assert.equal((await poster("/auth/inscription", { email, motDePasse: BON })).status, 201);
  });

  it("connexion : des saisies invalides ne verrouillent pas le compte", async () => {
    const email = adresse("connexion");
    assert.equal((await poster("/auth/inscription", { email, motDePasse: BON })).status, 201);
    for (let i = 0; i < 5; i++) {
      assert.equal((await poster("/auth/connexion", { email, motDePasse: COURT })).status, 400);
    }
    assert.equal((await poster("/auth/connexion", { email, motDePasse: BON })).status, 200);
  });

  it("mot de passe oublié : une adresse mal formée ne consomme pas le quota d'une autre", async () => {
    for (let i = 0; i < 5; i++) {
      assert.equal(
        (await poster("/auth/mot-de-passe-oublie", { email: "pas-une-adresse" })).status,
        400,
      );
    }
    const email = adresse("oubli");
    assert.equal((await poster("/auth/mot-de-passe-oublie", { email })).status, 202);
  });

  it("les vrais échecs comptent toujours, et le refus dit combien de temps attendre", async () => {
    const email = adresse("force");
    assert.equal((await poster("/auth/inscription", { email, motDePasse: BON })).status, 201);
    for (let i = 0; i < 3; i++) {
      assert.equal(
        (await poster("/auth/connexion", { email, motDePasse: `${BON}-faux` })).status,
        401,
      );
    }
    const refus = await poster("/auth/connexion", { email, motDePasse: BON });
    assert.equal(refus.status, 429);
    const attente = Number(refus.headers.get("retry-after"));
    assert.ok(attente > 0 && attente <= 15 * 60, `Retry-After plausible : ${attente}`);
  });

  it("le navigateur peut lire le délai (en-tête exposé par CORS)", async () => {
    const r = await fetch(`${base}/auth/connexion`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:8080" },
      body: JSON.stringify({ email: adresse("cors"), motDePasse: COURT }),
    });
    const exposes = (r.headers.get("access-control-expose-headers") ?? "").toLowerCase();
    assert.match(exposes, /retry-after/);
  });
});
