/**
 * L'inscription et la connexion ne disent rien de l'existence d'un compte, et la force brute s'épuise
 * (recette v28 : ONB-04, ONB-08 ; audit de sécurité F-07).
 *
 * Par le réseau, contre la vraie application :
 *   ONB-04 — s'inscrire avec une adresse déjà inscrite ne crée rien (le mot de passe d'origine vaut
 *            toujours, l'autre ne vaut pas), n'ouvre aucune session, et la réponse ne nomme ni
 *            l'adresse ni le fait qu'elle existe.
 *   ONB-08 — un mauvais mot de passe reçoit la même réponse pour un compte qui existe et pour une
 *            adresse inconnue ; après trop d'échecs, le compte est limité de la même façon dans les
 *            deux cas, et le bon mot de passe n'y passe plus le temps de la fenêtre.
 *   F-07   — les portes qui envoient un courriel (mot de passe oublié, inscription) sont aussi limitées
 *            PAR ADRESSE : on ne peut pas inonder une boîte tierce en changeant d'adresse IP.
 *
 * Les limites se lisent à l'import de l'application : l'environnement est posé avant.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

process.env["AUTH_ESSAIS_PAR_MINUTE"] = "1000";
process.env["AUTH_ECHECS_PAR_COMPTE"] = "3";
process.env["AUTH_COURRIELS_PAR_ADRESSE"] = "3";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

describe(
  "l'inscription et la connexion ne disent rien du compte",
  { skip: !BASE_CONFIGUREE },
  () => {
    const marque = `sans-indice-${Date.now()}`;
    const MOT_DE_PASSE = "MotDePasseTresLong2026!";
    const AUTRE_MOT_DE_PASSE = "UnAutreMotDePasseLong2026!";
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

    async function inscrire(email: string): Promise<void> {
      const r = await poster("/auth/inscription", { email, motDePasse: MOT_DE_PASSE });
      assert.equal(r.status, 201);
    }

    it("ONB-04 : une adresse déjà inscrite ne crée rien et ne se dit pas", async () => {
      const email = adresse("doublon");
      await inscrire(email);

      const encore = await poster("/auth/inscription", { email, motDePasse: AUTRE_MOT_DE_PASSE });
      assert.equal(encore.status, 409);
      assert.equal(encore.headers.get("set-cookie"), null, "aucune session n'est ouverte");
      const corps = await encore.text();
      assert.doesNotMatch(corps, /jeton|utilisateur/);
      assert.doesNotMatch(corps, new RegExp(marque), "l'adresse n'est pas répétée");
      assert.doesNotMatch(
        corps,
        /existe|déjà|already|exist/i,
        "la réponse ne dit pas que le compte existe",
      );

      // La majuscule ne contourne pas : c'est la même adresse.
      const majuscule = await poster("/auth/inscription", {
        email: email.toUpperCase(),
        motDePasse: AUTRE_MOT_DE_PASSE,
      });
      assert.equal(majuscule.status, 409);

      // Pas de doublon : le mot de passe d'origine vaut toujours, l'autre ne vaut pas.
      assert.equal(
        (await poster("/auth/connexion", { email, motDePasse: MOT_DE_PASSE })).status,
        200,
      );
      assert.equal(
        (await poster("/auth/connexion", { email, motDePasse: AUTRE_MOT_DE_PASSE })).status,
        401,
      );
    });

    it("ONB-08 : un mauvais mot de passe reçoit la même réponse, que le compte existe ou non", async () => {
      const existant = adresse("existe");
      await inscrire(existant);
      const inconnu = adresse("inconnu");

      const a = await poster("/auth/connexion", {
        email: existant,
        motDePasse: AUTRE_MOT_DE_PASSE,
      });
      const b = await poster("/auth/connexion", { email: inconnu, motDePasse: AUTRE_MOT_DE_PASSE });
      assert.equal(a.status, 401);
      assert.equal(b.status, a.status);
      assert.equal(await b.text(), await a.text());
      assert.equal(a.headers.get("set-cookie"), null);
    });

    it("ONB-08 : après trop d'échecs, le compte est limité — de même pour une adresse inconnue", async () => {
      const existant = adresse("force-brute");
      await inscrire(existant);
      const inconnu = adresse("force-brute-inconnu");

      const essayer = async (email: string, motDePasse: string) => {
        const r = await poster("/auth/connexion", { email, motDePasse });
        return { statut: r.status, corps: await r.text() };
      };

      const derniers: Array<{ statut: number; corps: string }> = [];
      for (const email of [existant, inconnu]) {
        for (let i = 0; i < 3; i++)
          assert.equal((await essayer(email, AUTRE_MOT_DE_PASSE)).statut, 401);
        derniers.push(await essayer(email, AUTRE_MOT_DE_PASSE));
      }
      assert.equal(derniers[0]!.statut, 429);
      assert.equal(derniers[1]!.statut, 429);
      assert.equal(derniers[1]!.corps, derniers[0]!.corps, "le même message pour les deux");

      // Le bon mot de passe n'y passe plus le temps de la fenêtre : la limite ne se contourne pas en
      // devinant juste, et l'attaquant n'apprend pas quel essai était le bon.
      assert.equal((await essayer(existant, MOT_DE_PASSE)).statut, 429);
    });

    it("F-07 : le mot de passe oublié est limité par adresse, la même réponse pour toute adresse", async () => {
      const existant = adresse("oubli");
      await inscrire(existant);
      const inconnu = adresse("oubli-inconnu");
      const reponses: Array<{ statut: number; corps: string }> = [];
      for (const email of [existant, inconnu]) {
        for (let i = 0; i < 4; i++) {
          const r = await poster("/auth/mot-de-passe-oublie", { email });
          reponses.push({ statut: r.status, corps: await r.text() });
        }
      }
      const [e, i] = [reponses.slice(0, 4), reponses.slice(4)];
      assert.deepEqual(
        e.map((r) => r.statut),
        [202, 202, 202, 429],
        "trois demandes passent, la quatrième est limitée",
      );
      assert.deepEqual(
        i.map((r) => r.statut),
        e.map((r) => r.statut),
        "une adresse inconnue est limitée de la même façon",
      );
      assert.deepEqual(
        i.map((r) => r.corps),
        e.map((r) => r.corps),
      );
    });

    it("F-07 : l'inscription est aussi limitée par adresse", async () => {
      const email = adresse("inscrit-souvent");
      const statuts: number[] = [];
      for (let k = 0; k < 4; k++) {
        statuts.push(
          (await poster("/auth/inscription", { email, motDePasse: MOT_DE_PASSE })).status,
        );
      }
      assert.deepEqual(statuts, [201, 409, 409, 429]);
    });

    it("F-07 : le renvoi du lien de confirmation est limité par compte", async () => {
      const email = adresse("renvoi");
      const r = await poster("/auth/inscription", { email, motDePasse: MOT_DE_PASSE });
      assert.equal(r.status, 201);
      const { jeton } = (await r.json()) as { jeton: string };
      const statuts: number[] = [];
      for (let k = 0; k < 4; k++) {
        const renvoi = await fetch(`${base}/auth/adresse/renvoyer`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${jeton}` },
          body: "{}",
        });
        statuts.push(renvoi.status);
      }
      assert.deepEqual(statuts, [202, 202, 202, 429]);
    });
  },
);
