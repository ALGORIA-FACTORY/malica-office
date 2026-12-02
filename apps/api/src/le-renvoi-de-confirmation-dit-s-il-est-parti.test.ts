/**
 * ONB-19 : le renvoi du lien de confirmation dit ce qui s'est réellement passé.
 * Sans courrier configuré (cas du poste et de la CI : la garde coupe la clé),
 * rien ne part — la réponse ne doit pas laisser croire le contraire. La route
 * est celle d'une personne connectée, sur SON compte : rien d'un autre compte
 * ne s'y lit.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

process.env["AUTH_ESSAIS_PAR_MINUTE"] = "1000";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

describe("le renvoi de confirmation dit s'il est parti", { skip: !BASE_CONFIGUREE }, () => {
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

  it("sans courrier configuré, la réponse dit que rien n'est parti", async () => {
    const email = `renvoi-vrai-${Date.now()}@essai.local`;
    const inscription = await fetch(`${base}/auth/inscription`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, motDePasse: "MotDePasseTresLong2026!" }),
    });
    assert.equal(inscription.status, 201);
    const { jeton } = (await inscription.json()) as { jeton: string };

    const renvoi = await fetch(`${base}/auth/adresse/renvoyer`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${jeton}` },
      body: "{}",
    });
    assert.equal(renvoi.status, 202);
    const corps = (await renvoi.json()) as { demande: string; envoye?: boolean };
    assert.equal(corps.demande, "reçue");
    assert.equal(corps.envoye, false);
  });
});
