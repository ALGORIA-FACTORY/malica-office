/**
 * On entre aussitôt ; l'adresse se prouve par ce qu'on y reçoit (29 décembre 2026).
 *
 * Par le réseau, contre la vraie application et le vrai rôle de l'API ; les courriels vers Brevo sont
 * interceptés, et leurs liens sont ceux que la personne aurait touchés.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import pg from "pg";

process.env["AUTH_ESSAIS_PAR_MINUTE"] = "5000";
process.env["AUTH_COURRIELS_PAR_ADRESSE"] = "50";

import { arreterLesRappels, demanderConfirmationAdresse } from "./adresse-du-compte.ts";
import { creerCompte, demanderReinitialisation } from "./auth.ts";
import { BASE_CONFIGUREE } from "./circuit-d-essai.ts";
import { compteParGoogle } from "./connexion-google.ts";
import { configurationCourriel } from "./courriel/brevo.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { organisationDEssai } from "./organisation-d-essai.ts";
import { tourDesRappels } from "./relances/demarrer-les-rappels-d-adresse.ts";
import { executerRpc } from "./rpc.ts";

const COURRIER = {
  BREVO_API_KEY: "cle-d-essai",
  MALICA_COURRIEL_EXPEDITEUR: "essai@essai.local",
  MALICA_URL_PUBLIQUE: "https://essai.local",
};
const MIEN = "MotDePasseTresLong2026!";
const AUTRE = "UnAutreMotDePasseLong2026!";

interface Reponse {
  statut: number;
  corps: {
    erreur?: string;
    nouveau?: boolean;
    utilisateur?: { id: string; email: string | null };
    reprise?: { jeton: string; adresse: string; google: boolean };
    [cle: string]: unknown;
  };
  cookies: string;
}

describe(
  "on entre aussitôt, et l'adresse se prouve par ce qu'on y reçoit",
  { skip: !BASE_CONFIGUREE },
  () => {
    const marque = randomUUID().slice(0, 8);
    const vraiFetch = globalThis.fetch;
    const partis: Array<{ a: string; sujet: string; html: string; texte: string }> = [];
    let attendus: Array<() => void> = [];
    let base = "";
    let admin: pg.Client;
    let arret: (() => Promise<void>) | null = null;
    let brevoRepond = 201;

    before(async () => {
      const { app } = await import("./app.ts");
      const serveur = app.listen(0);
      await new Promise((r) => serveur.once("listening", r));
      base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
      arret = () => new Promise<void>((r) => serveur.close(() => r()));
      admin = new pg.Client({ connectionString: process.env["DATABASE_URL_ADMIN"] });
      await admin.connect();
      globalThis.fetch = async (entree, init) => {
        if (!String(entree).startsWith("https://api.brevo.com/")) return vraiFetch(entree, init);
        const c = JSON.parse(String(init?.body)) as {
          to: Array<{ email: string }>;
          subject: string;
          htmlContent: string;
          textContent: string;
        };
        if (brevoRepond === 201)
          partis.push({
            a: c.to[0]!.email,
            sujet: c.subject,
            html: c.htmlContent,
            texte: c.textContent,
          });
        for (const dire of attendus.splice(0)) dire();
        return new Response("{}", { status: brevoRepond });
      };
      Object.assign(process.env, COURRIER);
    });

    after(async () => {
      globalThis.fetch = vraiFetch;
      for (const cle of Object.keys(COURRIER)) delete process.env[cle];
      await admin?.end();
      await arret?.();
      await fermerLePool();
    });

    beforeEach(() => {
      partis.length = 0;
      attendus = [];
      brevoRepond = 201;
    });

    const adresse = (nom: string) => `entree-${nom}-${marque}@essai.local`;
    const appeler = async (
      methode: "GET" | "POST",
      chemin: string,
      corps?: unknown,
      cookies = "",
    ): Promise<Reponse> => {
      const r = await vraiFetch(`${base}${chemin}`, {
        method: methode,
        headers: { "Content-Type": "application/json", ...(cookies ? { Cookie: cookies } : {}) },
        ...(corps ? { body: JSON.stringify(corps) } : {}),
      });
      return {
        statut: r.status,
        corps: (await r.json()) as Reponse["corps"],
        cookies: r.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .join("; "),
      };
    };
    const poster = (chemin: string, corps: unknown, cookies = "") =>
      appeler("POST", chemin, corps, cookies);
    /** Fait un geste, et attend le courriel : il part après la réponse. */
    const avecSonCourriel = async <T>(geste: () => Promise<T>): Promise<T> => {
      const parti = new Promise<void>((dire) => attendus.push(dire));
      const r = await geste();
      await parti;
      return r;
    };
    const inscrire = (email: string, motDePasse = MIEN) =>
      avecSonCourriel(() =>
        poster("/auth/inscription", { email, motDePasse, nom: "Personne", langue: "fr" }),
      );
    const connecter = (email: string, motDePasse: string) =>
      poster("/auth/connexion", { email, motDePasse });
    const etat = async (cookies: string) =>
      (await appeler("GET", "/auth/adresse", null, cookies)).corps;
    const secretDe = (c: { html: string }) => /confirmer-adresse#([\w-]{43})/.exec(c.html)![1]!;
    const google = (email: string, faitAutorite = true) => ({
      sujet: randomUUID(),
      email,
      nom: "Personne",
      faitAutorite,
    });
    const inconnu = { session: null, appareil: () => null };
    const societe = (id: string, nom: string) =>
      sousIdentiteDuServeur(
        id,
        async (db) =>
          (
            await organisationDEssai(db, `'pme', $1, 'mandate', $2, 'TN', 'TND'`, [
              nom,
              matriculeDEssai(),
            ])
          ).rows[0]!.id,
      );
    const faire = (id: string, depot: string, methode: string, ...args: unknown[]) =>
      sousIdentiteDuServeur(id, (db) => executerRpc(db, { depot, methode, args }));

    it("l'inscription ouvre la session, et la bienvenue porte un seul bouton utile", async () => {
      const email = adresse("neuve");
      const r = await inscrire(email);
      assert.equal(r.statut, 201);
      assert.equal(r.corps.nouveau, true);
      assert.deepEqual(await etat(r.cookies), {
        confirmee: false,
        adresse: email,
        rendue: null,
        attendue: true,
        bandeau: false,
        mot_de_passe: true,
      });
      const [courriel] = partis;
      assert.equal(courriel!.a, email);
      assert.equal(courriel!.sujet, "Bienvenue chez Malica");
      assert.match(courriel!.html, /ce n(&#39;|')est pas moi/);
      assert.match(courriel!.texte, /confirmer-adresse\?arret=1#/);
    });

    it("une adresse qui a un compte : son mot de passe l'ouvre, un autre prévient le titulaire", async () => {
      const email = adresse("existante");
      const id = (await inscrire(email)).corps.utilisateur!.id;
      const bon = await poster("/auth/inscription", { email, motDePasse: MIEN });
      assert.equal(bon.statut, 200);
      assert.equal(bon.corps.utilisateur!.id, id);
      assert.equal(bon.corps.nouveau, false);
      partis.length = 0;
      const faux = await inscrire(email, AUTRE);
      assert.equal(faux.statut, 409);
      assert.equal(faux.corps.erreur, "refus.inscription.adresse_prise");
      assert.equal(faux.cookies, "");
      assert.equal(partis[0]!.a, email);
      assert.doesNotMatch(partis[0]!.html, /confirmer-adresse/, "aucun secret");
    });

    it("l'inscription ne permet pas plus d'essais de mot de passe que la connexion", async () => {
      const email = adresse("forcee");
      await creerCompte(email, MIEN);
      const statuts: number[] = [];
      for (let i = 0; i < 8; i += 1)
        statuts.push(
          (await poster("/auth/inscription", { email, motDePasse: `Faux-mot-de-passe-${i}!` }))
            .statut,
        );
      assert.ok(statuts.includes(429), statuts.join());
    });

    it("trop de comptes d'une même provenance le même jour : la connexion, elle, reste ouverte", async () => {
      await admin.query("begin");
      try {
        // Le plafond du réglage, posé par la tour ; le compteur se lit dans la même base.
        const { rows } = await admin.query<{ p: number }>(
          "select (auth.reglage_de_l_adresse()).comptes_par_jour as p",
        );
        const cle = Buffer.from(randomUUID());
        const compter = async () =>
          (await admin.query<{ ok: boolean }>("select auth.naissance_compter($1) as ok", [cle]))
            .rows[0]!.ok;
        assert.equal(await compter(), true);
        await admin.query(
          "update auth.naissances_par_provenance set nombre = $2 where provenance = $1",
          [cle, rows[0]!.p],
        );
        assert.equal(await compter(), false);
      } finally {
        await admin.query("rollback");
      }
    });

    it("le lien prouve l'adresse du compte connecté, et d'aucun autre ; sans session il ne prouve rien", async () => {
      const email = adresse("lien");
      const moi = await inscrire(email);
      const secret = secretDe(partis[0]!);
      const autre = await inscrire(adresse("lien-autre"));

      assert.equal((await poster("/auth/adresse/confirmer", { secret })).statut, 401);
      assert.equal(
        (await poster("/auth/adresse/confirmer", { secret }, autre.cookies)).statut,
        409,
      );
      assert.equal(
        (await etat(moi.cookies))["confirmee"],
        false,
        "un robot ou un inconnu n'a rien prouvé",
      );
      assert.equal((await poster("/auth/adresse/confirmer", { secret }, moi.cookies)).statut, 200);
      assert.equal((await etat(moi.cookies))["confirmee"], true);
      // Touché une seconde fois : la personne lit la même chose, pas une erreur.
      assert.equal((await poster("/auth/adresse/confirmer", { secret }, moi.cookies)).statut, 200);
    });

    it("une adresse corrigée : le lien parti à l'ancienne ne prouve plus rien", async () => {
      const faute = adresse("faute");
      const juste = adresse("juste");
      const moi = await inscrire(faute);
      const ancien = secretDe(partis[0]!);
      const { secret: aussiAncien } = (await demanderReinitialisation(faute))!;

      const changer = (corps: unknown) => poster("/auth/adresse/changer", corps, moi.cookies);
      assert.equal((await changer({ email: juste })).statut, 403, "le mot de passe est redemandé");
      assert.equal((await changer({ email: juste, motDePasse: AUTRE })).statut, 403);
      partis.length = 0;
      const r = await avecSonCourriel(() => changer({ email: juste, motDePasse: MIEN }));
      assert.equal(r.statut, 200);
      assert.equal(r.corps["adresse"], juste);
      assert.equal(partis[0]!.a, juste);

      assert.equal(
        (await poster("/auth/adresse/confirmer", { secret: ancien }, moi.cookies)).statut,
        410,
      );
      const mdp = { secret: aussiAncien, motDePasse: AUTRE };
      assert.equal((await poster("/auth/reinitialiser", mdp)).statut, 410);
      // L'adresse de la session se lit en base, pas dans le jeton émis avant.
      const session = await appeler("GET", "/auth/session", null, moi.cookies);
      assert.equal(session.corps.utilisateur!.email, juste);
      const secret = secretDe(partis[0]!);
      assert.equal((await poster("/auth/adresse/confirmer", { secret }, moi.cookies)).statut, 200);
      assert.equal(
        (await changer({ email: adresse("encore"), motDePasse: MIEN })).statut,
        409,
        "prouvée, elle ne se change plus ici",
      );
    });

    it("un renvoi et un changement d'adresse qui se croisent ne prouvent jamais la mauvaise", async () => {
      for (let tour = 0; tour < 5; tour += 1) {
        const [avant, apres] = [adresse(`course-${tour}-a`), adresse(`course-${tour}-b`)];
        const moi = await inscrire(avant);
        const id = moi.corps.utilisateur!.id;
        const [renvoi] = await Promise.all([
          demanderConfirmationAdresse(id),
          poster("/auth/adresse/changer", { email: apres, motDePasse: MIEN }, moi.cookies),
        ]);
        const r = await poster("/auth/adresse/confirmer", { secret: renvoi!.secret }, moi.cookies);
        assert.equal(r.statut, renvoi!.email === apres ? 200 : 410);
      }
    });

    it("l'adresse d'un autre compte ne se prend pas", async () => {
      const prise = adresse("prise");
      await creerCompte(prise, AUTRE);
      const moi = await inscrire(adresse("preneur"));
      const r = await poster(
        "/auth/adresse/changer",
        { email: prise, motDePasse: MIEN },
        moi.cookies,
      );
      assert.equal(r.statut, 409);
      assert.equal(r.corps.erreur, "refus.adresse.prise");
    });

    it("sans preuve : on tient sa société, on n'invite pas, on n'ouvre pas de clé", async () => {
      const moi = await inscrire(adresse("garde"));
      const id = moi.corps.utilisateur!.id;
      const secret = secretDe(partis[0]!);
      const pme = await societe(id, `GARDE ${marque}`);
      const inviter = () => faire(id, "identite", "inviterMaComptabilite", pme, adresse("invitee"));
      await assert.rejects(inviter(), /refus\.adresse\.a_prouver/);
      // La garde vit en base : elle tient quelle que soit la porte.
      const triggers = await admin.query<{ t: string }>(
        `select tgrelid::regclass::text as t from pg_trigger
          where tgfoid = 'app.adresse_prouvee_exiger'::regproc order by 1`,
      );
      assert.deepEqual(
        [...new Set(triggers.rows.map((r) => r.t))],
        ["identity.api_keys", "identity.engagements", "identity.invitations"],
      );
      assert.equal((await poster("/auth/adresse/confirmer", { secret }, moi.cookies)).statut, 200);
      await inviter();
    });

    it("le courriel d'invitation prouve l'adresse invitée ; le lien que voit celui qui invite, non", async () => {
      const hote = await creerCompte(adresse("hote"), MIEN);
      const invitee = adresse("comptable");
      const pme = await societe(hote!.id, `HOTE ${marque}`);
      const vue = (await avecSonCourriel(() =>
        faire(hote!.id, "identite", "inviterMaComptabilite", pme, invitee),
      )) as { jeton: string; lien: string };
      const recu = /\/invitation#([0-9a-f]{64}\.[\w-]{43})/.exec(partis[0]!.html)![1]!;
      assert.equal(vue.lien, `https://essai.local/invitation#${vue.jeton}`);

      const moi = await inscrire(invitee);
      const prouver = (secret: string, cookies: string) =>
        poster("/auth/adresse/confirmer", { secret }, cookies);
      assert.equal((await prouver(vue.jeton, moi.cookies)).statut, 410);
      assert.equal((await prouver(`${vue.jeton}.${"A".repeat(43)}`, moi.cookies)).statut, 410);
      const tiers = await inscrire(adresse("tiers"));
      assert.equal((await prouver(recu, tiers.cookies)).statut, 410, "une autre adresse");
      assert.equal((await prouver(recu, moi.cookies)).statut, 200);
    });

    it("mot de passe oublié : l'adresse d'un compte jamais prouvé ne livre pas ce compte", async () => {
      const email = adresse("oubli");
      const premier = await inscrire(email, AUTRE);
      const id = premier.corps.utilisateur!.id;
      await societe(id, `OUBLI ${marque}`);
      const { secret } = (await demanderReinitialisation(email))!;

      // Ailleurs, sans session : rien ne change, la personne choisit.
      const r = await poster("/auth/reinitialiser", { secret, motDePasse: MIEN });
      assert.equal(r.statut, 409);
      assert.equal(r.cookies, "");
      const { jeton, google: parGoogle } = r.corps.reprise!;
      assert.equal(parGoogle, false);
      assert.equal(JSON.stringify(r.corps).includes("OUBLI"), false, "rien du dossier ne se lit");
      assert.equal((await connecter(email, AUTRE)).statut, 200);
      const mien = { jeton, choix: "mien", motDePasse: AUTRE };
      assert.equal((await poster("/auth/reprise", mien)).statut, 410);

      const neuf = await poster("/auth/reprise", { jeton, choix: "neuf", motDePasse: MIEN });
      assert.equal(neuf.statut, 201);
      assert.notEqual(neuf.corps.utilisateur!.id, id);
      assert.equal((await etat(neuf.cookies))["confirmee"], true);
      const repris = await poster("/auth/reprise", { jeton, choix: "neuf", motDePasse: MIEN });
      assert.equal(repris.statut, 410, "un choix ne se fait qu'une fois");

      // Le premier garde sa session, ses données et son mot de passe ; il redonne une adresse.
      const vu = await etat(premier.cookies);
      assert.equal(vu["adresse"], null);
      assert.equal(vu["rendue"], email);
      assert.equal(vu["bandeau"], true);
      const retour = await connecter(email, AUTRE);
      assert.equal(retour.statut, 200);
      assert.deepEqual(retour.corps.utilisateur, { id, email: null });
      const ailleurs = { email: adresse("oubli-ailleurs"), motDePasse: AUTRE };
      assert.equal((await poster("/auth/adresse/changer", ailleurs, retour.cookies)).statut, 200);
      assert.equal((await connecter(email, AUTRE)).statut, 401);
      assert.equal((await connecter(email, MIEN)).statut, 200);
    });

    it("mot de passe oublié, depuis l'appareil où l'on est entré : un seul geste", async () => {
      const email = adresse("oubli-ici");
      const moi = await inscrire(email, AUTRE);
      const { secret } = (await demanderReinitialisation(email))!;
      const seulAppareil = moi.cookies
        .split("; ")
        .filter((c) => c.startsWith("malica_appareil_"))
        .join("; ");
      const r = await poster("/auth/reinitialiser", { secret, motDePasse: MIEN }, seulAppareil);
      assert.equal(r.statut, 200);
      assert.equal(r.corps.utilisateur!.id, moi.corps.utilisateur!.id);
      assert.equal((await etat(r.cookies))["confirmee"], true);
      assert.equal((await appeler("GET", "/auth/session", null, moi.cookies)).statut, 401);
    });

    it("l'appareil d'un autre compte ne vaut pas reconnaissance, même pour la même adresse", async () => {
      const email = adresse("appareil");
      const premier = await inscrire(email, AUTRE);
      const appareil = premier.cookies.split("; ").find((c) => c.startsWith("malica_appareil_"))!;
      const demande = (await demanderReinitialisation(email))!;
      const r = await poster("/auth/reinitialiser", { secret: demande.secret, motDePasse: MIEN });
      const jeton = r.corps.reprise!.jeton;
      const neuf = await poster("/auth/reprise", { jeton, choix: "neuf", motDePasse: MIEN });
      await admin.query("update auth.users set adresse_confirmee_le = null where id = $1", [
        neuf.corps.utilisateur!.id,
      ]);
      const encore = (await demanderReinitialisation(email))!;
      const vol = { secret: encore.secret, motDePasse: AUTRE };
      assert.equal((await poster("/auth/reinitialiser", vol, appareil)).statut, 409);
    });

    it("un compte sans adresse se connecte autant qu'il veut sans fermer la porte du titulaire", async () => {
      const email = adresse("compteurs");
      await inscrire(email, AUTRE);
      const { secret } = (await demanderReinitialisation(email))!;
      const r = await poster("/auth/reinitialiser", { secret, motDePasse: MIEN });
      const { jeton } = r.corps.reprise!;
      await poster("/auth/reprise", { jeton, choix: "neuf", motDePasse: MIEN });
      for (let i = 0; i < 8; i += 1) assert.equal((await connecter(email, AUTRE)).statut, 200);
      assert.equal((await connecter(email, MIEN)).statut, 200);
      // Et sa réussite n'efface pas les échecs d'un inconnu sur cette adresse.
      for (let i = 0; i < 2; i += 1) await connecter(email, `Faux-mot-de-passe-${i}!`);
      const echecs = async () =>
        (
          await admin.query<{ n: number }>(
            `select max(echecs)::int as n from auth.essais_par_compte
              where dernier_le > now() - interval '5 seconds'`,
          )
        ).rows[0]!.n;
      const avant = await echecs();
      assert.equal((await connecter(email, AUTRE)).statut, 200);
      assert.equal(await echecs(), avant);
    });

    it("Google fait autorité : le compte en attente ne s'ouvre pas, la personne choisit", async () => {
      const { emettreUneReprise } = await import("./adresse-du-compte.ts");
      const issues: Array<"mien" | "neuf"> = ["mien", "neuf"];
      for (const choix of issues) {
        const email = adresse(`google-${choix}`);
        const premier = await inscrire(email, AUTRE);
        const id = premier.corps.utilisateur!.id;
        const profil = google(email);
        const vu = await compteParGoogle(profil, "fr", { courrier: true, porteur: inconnu });
        assert.deepEqual(vu, { issue: "reprise", compte: id });
        const jeton = emettreUneReprise({
          compte: id,
          adresse: email,
          google: { sujet: profil.sujet, nom: profil.nom },
        });
        if (choix === "mien") {
          const faux = { jeton, choix, motDePasse: MIEN };
          assert.equal((await poster("/auth/reprise", faux)).statut, 401);
        }
        const r = await poster("/auth/reprise", { jeton, choix, motDePasse: AUTRE });
        assert.equal(r.statut, choix === "mien" ? 200 : 201);
        assert.equal(r.corps.utilisateur!.id === id, choix === "mien");
        assert.equal((await etat(r.cookies))["confirmee"], true);
        // Le sien : ses autres sessions se ferment. Un autre : le premier garde la sienne.
        const session = await appeler("GET", "/auth/session", null, premier.cookies);
        assert.equal(session.statut, choix === "mien" ? 401 : 200);
        const ensuite = await compteParGoogle(profil, "fr", { courrier: true, porteur: inconnu });
        assert.equal(ensuite.issue, "ouvert");
      }
    });

    it("Google sans autorité : un compte neuf attend sa preuve, un compte existant garde sa porte", async () => {
      const contexte = { courrier: true, porteur: inconnu };
      const neuf = await compteParGoogle(google(adresse("g-sans"), false), "fr", contexte);
      assert.ok(neuf.issue === "ouvert" && neuf.nouveau);
      const { rows } = await admin.query<{ attend: boolean }>(
        "select app.adresse_a_prouver($1) as attend",
        [neuf.utilisateur.id],
      );
      assert.equal(rows[0]!.attend, true);

      const email = adresse("g-existe");
      const compte = await creerCompte(email, MIEN);
      const profil = google(email, false);
      assert.deepEqual(await compteParGoogle(profil, "fr", contexte), { issue: "mot_de_passe" });
      const chezMoi = { courrier: true, porteur: { ...inconnu, session: compte!.id } };
      assert.equal((await compteParGoogle(profil, "fr", chezMoi)).issue, "ouvert");
      assert.equal((await connecter(email, MIEN)).statut, 200, "son mot de passe reste");
    });

    it("trois rappels au plus, aucun après la preuve ni après « Ce n'est pas moi »", async () => {
      const [suivi, arrete, prouve, ancien] = ["suivi", "arrete", "prouve", "ancien"].map((n) =>
        adresse(`rappel-${n}`),
      ) as [string, string, string, string];
      const moi = await inscrire(suivi);
      await inscrire(arrete);
      const secretArrete = secretDe(partis.find((c) => c.a === arrete)!);
      const p = await inscrire(prouve);
      const secret = secretDe(partis.find((c) => c.a === prouve)!);
      await poster("/auth/adresse/confirmer", { secret }, p.cookies);
      await creerCompte(ancien, MIEN);
      assert.equal((await poster("/auth/adresse/arreter", { secret: secretArrete })).statut, 202);
      await arreterLesRappels("inconnu-inconnu-inconnu");
      const reste = await connecter(arrete, MIEN);
      assert.equal(reste.statut, 200, "« Ce n'est pas moi » n'ôte rien au compte");

      const vieillir = (jours: number) =>
        admin.query(
          `update auth.users set adresse_posee_le = now() - make_interval(days => $2)
            where email = any($1::text[])`,
          [[suivi, arrete, prouve, ancien], jours],
        );
      const tour = async () => {
        partis.length = 0;
        await tourDesRappels(configurationCourriel(process.env));
        return partis.filter((c) => c.a.startsWith("entree-rappel-") && c.a.includes(marque));
      };
      assert.deepEqual(await tour(), []);
      await vieillir(1);
      brevoRepond = 500;
      assert.deepEqual(await tour(), []);
      brevoRepond = 201;
      const [premier, ...autres] = await tour();
      assert.equal(premier!.a, suivi, "un envoi manqué se reprend");
      assert.deepEqual(autres, []);
      assert.match(premier!.sujet, /vous attend/);
      assert.deepEqual(await tour(), [], "jamais deux fois");
      assert.equal((await etat(moi.cookies))["bandeau"], false);
      // Un serveur arrêté : les échéances passées ne partent pas en rafale.
      await vieillir(11);
      assert.equal((await tour()).length, 1);
      await vieillir(60);
      assert.deepEqual(await tour(), []);
      assert.equal((await etat(moi.cookies))["bandeau"], true, "l'application prend la suite");
    });

    it("un compte d'avant garde tout ; il attend une preuve dès qu'il change d'adresse", async () => {
      const compte = await creerCompte(adresse("avant"), MIEN);
      const id = compte!.id;
      const pme = await societe(id, `AVANT ${marque}`);
      await faire(id, "identite", "inviterMaComptabilite", pme, adresse("avant-invitee"));
      const { cookies } = await connecter(adresse("avant"), MIEN);
      assert.equal((await etat(cookies))["attendue"], false);
      const corps = { email: adresse("avant-change"), motDePasse: MIEN };
      const r = await avecSonCourriel(() => poster("/auth/adresse/changer", corps, cookies));
      assert.equal(r.corps["attendue"], true);
    });

    it("à une adresse non prouvée : les courriels de paiement partent, le travail reste dans l'application", async () => {
      const moi = await inscrire(adresse("poster"));
      const id = moi.corps.utilisateur!.id;
      const pme = await societe(id, `POSTER ${marque}`);
      const { rows: codes } = await admin.query<{ code: string; paiement: boolean }>(
        `select distinct on (paiement) g.code, t.code is not null as paiement
           from notif.gabarits g left join notif.codes_transactionnels t on t.code = g.code
          where g.canal = 'email' order by paiement, g.code`,
      );
      for (const { code, paiement } of codes) {
        await admin.query("begin");
        try {
          await admin.query("select notif.poster($1, $2, $3, '{}', $4, 'email')", [
            id,
            code,
            randomUUID(),
            pme,
          ]);
          const { rows } = await admin.query<{ motif_abandon: string | null }>(
            "select motif_abandon from notif.envois where destinataire = $1 and code = $2",
            [id, code],
          );
          assert.equal(rows[0]!.motif_abandon === "adresse_a_prouver", !paiement, code);
        } finally {
          await admin.query("rollback");
        }
      }
    });

    it("sans courrier sur le serveur, personne n'attend une preuve qui ne viendra pas", async () => {
      const cle = process.env["BREVO_API_KEY"];
      delete process.env["BREVO_API_KEY"];
      try {
        const r = await poster("/auth/inscription", { email: adresse("sans"), motDePasse: MIEN });
        assert.equal(r.statut, 201);
        assert.equal((await etat(r.cookies))["attendue"], false);
      } finally {
        process.env["BREVO_API_KEY"] = cle;
      }
    });

    it("la réponse part avant le courriel : un envoi lent ne retient personne", async () => {
      const intercepte = globalThis.fetch;
      let liberer = () => {};
      const envoi = new Promise<void>((r) => (liberer = r));
      globalThis.fetch = async (entree, init) => {
        await envoi;
        return intercepte(entree, init);
      };
      try {
        const email = adresse("lente");
        assert.equal((await poster("/auth/inscription", { email, motDePasse: MIEN })).statut, 201);
        assert.equal((await poster("/auth/mot-de-passe-oublie", { email })).statut, 202);
        assert.equal(partis.length, 0);
      } finally {
        const tous = [0, 1].map(() => new Promise<void>((dire) => attendus.push(dire)));
        liberer();
        await Promise.all(tous);
        globalThis.fetch = intercepte;
      }
    });
  },
);
