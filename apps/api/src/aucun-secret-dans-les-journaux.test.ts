/**
 * UX-12 (recette v29) — « aucun secret en clair dans l'URL ni les journaux » : la moitié « journaux ».
 *
 * La moitié « URL » est tenue côté écran (`aucun-secret-dans-l-adresse.test.ts` : le secret d'un lien vit dans
 * le fragment). Ici, on plante des secrets reconnaissables, on les fait passer par les VRAIES routes, et on
 * lit tout ce qui a pu les retenir :
 *
 *   - la console du serveur (console.log / info / warn / error / debug, ce que l'exploitant lit) ;
 *   - le journal d'observabilité (`observabilite.evenements`, la ligne entière, détail compris) ;
 *   - le journal d'audit (`audit.event_log`) et le journal de la plateforme, pour ce qui s'est écrit pendant l'épreuve.
 *
 * Les secrets plantés : le mot de passe d'un compte (juste, puis faux), le jeton d'accès, le jeton de
 * rafraîchissement, le secret d'un lien de réinitialisation (valide, rejoué, inconnu), le secret d'une
 * confirmation d'adresse inconnue, un jeton d'accès forgé, et le corps d'un courriel que le prestataire
 * renverrait en écho dans son refus. Aucun ne doit apparaître, en clair, nulle part.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/aucun-secret-dans-les-journaux.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { format } from "node:util";

import pg from "pg";

import { creerCompte, demanderReinitialisation, emettreJetonDeRafraichissement } from "./auth.ts";
import { envoyerReinitialisation } from "./courriel/liens-du-compte.ts";
import { libellesDEssai } from "./courriel/libelles-d-essai.ts";
import { fermerLePool } from "./db.ts";
import { attendreLeJournal } from "./observabilite/attendre-le-journal.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["DATABASE_URL_ADMIN"] && process.env["JWT_SECRET"],
);

const NIVEAUX = ["log", "info", "warn", "error", "debug"] as const;

describe("aucun secret dans les journaux (UX-12)", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `secret-${Date.now()}`;
  const email = `${marque}@essai.local`;
  const motDePasse = `MotDePasseSecret-${marque}-A!`;
  const fauxMotDePasse = `FauxMotDePasse-${marque}-B!`;
  const nouveauMotDePasse = `NouveauSecret-${marque}-C!`;
  let admin: pg.Pool;
  let base = "";
  let racine = "";
  let arret: (() => Promise<void>) | null = null;
  let debut = new Date();
  const traces: string[] = [];
  const sorties: string[] = [];
  const originaux = new Map<string, (...args: unknown[]) => void>();
  /** Ce qu'on a planté : le nom de l'épreuve, la valeur. Aucune ne doit se retrouver dans un journal. */
  const secrets = new Map<string, string>();

  function planter(nom: string, valeur: string): string {
    secrets.set(nom, valeur);
    return valeur;
  }

  async function appeler(
    chemin: string,
    corps: unknown,
    entetes: Record<string, string> = {},
  ): Promise<Response> {
    const trace = randomUUID();
    traces.push(trace);
    return fetch(`${base}${chemin}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-malica-trace": trace, ...entetes },
      body: JSON.stringify(corps),
    });
  }

  before(async () => {
    admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    racine = await mkdtemp(path.join(tmpdir(), "malica-secret-"));
    process.env["STOCKAGE_RACINE"] = racine;
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((resoudre) => serveur.once("listening", resoudre));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((resoudre) => serveur.close(() => resoudre()));
    // La console du serveur : tout ce qu'un niveau écrit, formaté comme l'exploitant le lirait.
    for (const niveau of NIVEAUX) {
      originaux.set(niveau, console[niveau].bind(console));
      console[niveau] = (...args: unknown[]) => void sorties.push(format(...args));
    }
    debut = new Date(Date.now() - 1000);
  });

  after(async () => {
    for (const niveau of NIVEAUX) console[niveau] = originaux.get(niveau)!;
    await arret?.();
    if (admin) {
      await admin.query("delete from auth.users where email = $1", [email]);
      await admin.end();
    }
    await fermerLePool();
    if (racine) await rm(racine, { recursive: true, force: true });
  });

  it("les secrets passent par les vraies routes : connexion, réinitialisation, jetons forgés, courriel refusé", async () => {
    const compte = await creerCompte(email, planter("mot de passe", motDePasse));
    assert.ok(compte);
    planter("mot de passe faux", fauxMotDePasse);
    planter("nouveau mot de passe", nouveauMotDePasse);

    // Connexion refusée, puis acceptée : le mot de passe, juste et faux, ne se journalise pas.
    const refusee = await appeler("/auth/connexion", { email, motDePasse: fauxMotDePasse });
    assert.equal(refusee.status, 401);
    const ouverte = await appeler("/auth/connexion", { email, motDePasse });
    assert.equal(ouverte.status, 200);
    const session = (await ouverte.json()) as { jeton: string };
    planter("jeton d'accès", session.jeton);
    const cookie = ouverte.headers.get("set-cookie") ?? "";
    const valeurCookie = /malica[^=]*=([^;]+)/.exec(cookie)?.[1] ?? "";
    if (valeurCookie) planter("cookie de session", decodeURIComponent(valeurCookie));
    planter("jeton de rafraîchissement", await emettreJetonDeRafraichissement(compte, "essai/1"));

    // Un appel métier sous le jeton, un refus, une saisie qui se trompe de forme.
    for (const [depot, methode, args] of [
      ["identite", "createOrganization", [{ kind: "pme", name: `Societe ${marque}` }]],
      ["identite", "createOrganization", ["pas-un-objet"]],
      ["acces", "monAcces", [`pas-un-uuid-${marque}`]],
    ] as const) {
      await appeler("/rpc", { depot, methode, args }, { Authorization: `Bearer ${session.jeton}` });
    }
    // Un jeton forgé et un jeton de rafraîchissement inconnu.
    const forge = planter(
      "jeton forgé",
      `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(marque).toString("base64url")}.signature-forgee-${marque}`,
    );
    await appeler(
      "/rpc",
      { depot: "identite", methode: "createOrganization", args: [] },
      { Authorization: `Bearer ${forge}` },
    );
    await appeler("/auth/rafraichir", {
      jetonRafraichissement: planter(
        "rafraîchissement inconnu",
        `rafraichissement-inconnu-${marque}`,
      ),
    });

    // Le lien du mot de passe oublié : valide, rejoué, inconnu — et la confirmation d'une adresse inconnue.
    const demande = await demanderReinitialisation(email);
    assert.ok(demande);
    planter("secret de réinitialisation", demande.secret);
    const change = await appeler("/auth/reinitialiser", {
      secret: demande.secret,
      motDePasse: nouveauMotDePasse,
    });
    assert.equal(change.status, 200);
    const rejoue = await appeler("/auth/reinitialiser", {
      secret: demande.secret,
      motDePasse: nouveauMotDePasse,
    });
    assert.equal(rejoue.status, 410);
    await appeler("/auth/reinitialiser", {
      secret: planter("secret inconnu", `secret-inconnu-${marque}-0123456789`),
      motDePasse: nouveauMotDePasse,
    });
    await appeler("/auth/adresse/confirmer", {
      secret: planter("confirmation inconnue", `confirmation-inconnue-${marque}-0123456789`),
    });

    // Le prestataire de courriel refuse et renvoie en écho tout ce qu'on lui a envoyé, lien compris.
    const secretDuLien = planter("secret du lien envoyé", `lien-envoye-${marque}-0123456789abcdef`);
    const echo = (async (_url: unknown, init?: RequestInit) =>
      new Response(String(init?.body ?? ""), { status: 400 })) as typeof fetch;
    const issue = await envoyerReinitialisation(
      { email, secret: secretDuLien, locale: "fr", libelles: libellesDEssai("fr") },
      {
        cle: planter("clé du prestataire", `cle-brevo-${marque}`),
        expediteur: { email: "expediteur@essai.local", nom: "Malica Office" },
        urlPublique: "http://localhost:8080",
      },
      echo,
    );
    assert.equal(issue, "echec");

    // Le journal écrit par lots, après coup : on attend que chaque appel ait laissé sa trace.
    await attendreLeJournal(async () => {
      const { rows } = await admin.query<{ n: number }>(
        "select count(distinct trace_id)::int as n from observabilite.evenements where trace_id = any($1)",
        [traces],
      );
      return rows[0]!.n >= traces.length;
    }, "une ligne de journal par appel");
    assert.ok(secrets.size >= 12, "les secrets sont plantés");
  });

  it("aucun secret planté dans la console du serveur", () => {
    const lu = sorties.join("\n");
    assert.ok(lu.length > 0, "la console a bien été lue");
    for (const [nom, valeur] of secrets) assert.ok(!lu.includes(valeur), `${nom} dans la console`);
  });

  it("aucun secret planté dans le journal d'observabilité, ligne entière", async () => {
    const { rows } = await admin.query<{ ligne: string }>(
      `select to_jsonb(e)::text as ligne
         from observabilite.evenements e join observabilite.traces t on t.id = e.trace_id
        where e.trace_id = any($1) or e.debut >= $2`,
      [traces, debut],
    );
    assert.ok(rows.length >= traces.length, "le journal a bien été lu");
    const lu = rows.map((r) => r.ligne).join("\n");
    for (const [nom, valeur] of secrets) assert.ok(!lu.includes(valeur), `${nom} dans le journal`);
  });

  it("aucun secret planté dans le journal d'audit ni dans celui de la plateforme", async () => {
    const audit = await admin.query<{ ligne: string }>(
      "select to_jsonb(a)::text as ligne from audit.event_log a where a.at >= $1",
      [debut],
    );
    const plateforme = await admin.query<{ ligne: string }>(
      "select to_jsonb(j)::text as ligne from audit.journal_plateforme j where j.horodatage >= $1",
      [debut],
    );
    const lu = [...audit.rows, ...plateforme.rows].map((r) => r.ligne).join("\n");
    for (const [nom, valeur] of secrets) assert.ok(!lu.includes(valeur), `${nom} dans l'audit`);
  });
});
