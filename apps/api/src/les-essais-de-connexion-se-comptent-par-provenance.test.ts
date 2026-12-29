/**
 * Les essais de connexion se comptent par provenance : qui insiste attend, le titulaire entre.
 *
 * Par le réseau, contre la vraie application : `X-Forwarded-For` dit d'où vient l'essai (l'API est
 * derrière un relais, `trust proxy`). Le temps ne s'attend pas : l'épreuve vieillit les compteurs.
 */
import assert from "node:assert/strict";
import { randomBytes, randomInt } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { setTimeout as delai } from "node:timers/promises";

import pg from "pg";

process.env["AUTH_ESSAIS_PAR_MINUTE"] = "5000";
process.env["AUTH_COURRIELS_PAR_ADRESSE"] = "50";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["DATABASE_URL_ADMIN"] && process.env["JWT_SECRET"],
);

describe("les essais de connexion se comptent par provenance", { skip: !BASE_CONFIGUREE }, () => {
  const marque = Date.now();
  const BON = "MotDePasseTresLong2026!";
  const FAUX = "UnAutreMotDePasseLong2026!";
  const MAISON = "198.51.100.10";
  const AILLEURS = "203.0.113.20";
  let base = "";
  let admin: pg.Client;
  let arret: (() => Promise<void>) | null = null;
  let empreinte: (email: string) => Buffer;
  const vraiFetch = globalThis.fetch;
  /** Les courriels partis vers Brevo, que l'épreuve intercepte. */
  const partis: Array<{ a: string; sujet: string; html: string }> = [];

  before(async () => {
    const { app } = await import("./app.ts");
    ({ empreinteDuCompte: empreinte } = await import("./auth.ts"));
    const serveur = app.listen(0);
    await new Promise((resoudre) => serveur.once("listening", resoudre));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((resoudre) => serveur.close(() => resoudre()));
    admin = new pg.Client({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    await admin.connect();
    globalThis.fetch = async (entree, init) => {
      if (!String(entree).startsWith("https://api.brevo.com/")) return vraiFetch(entree, init);
      const c = JSON.parse(String(init?.body)) as {
        to: Array<{ email: string }>;
        subject: string;
        htmlContent: string;
      };
      partis.push({ a: c.to[0]!.email, sujet: c.subject, html: c.htmlContent });
      return new Response("{}", { status: 201 });
    };
  });

  after(async () => {
    globalThis.fetch = vraiFetch;
    await admin?.end();
    await arret?.();
    const { fermerLePool } = await import("./db.ts");
    await fermerLePool();
  });

  interface Reponse {
    statut: number;
    corps: Record<string, unknown>;
    attente: number | null;
    /** Le cookie de l'appareil, tel que le navigateur le renverrait. */
    appareil: string | null;
    pose: string | null;
  }

  async function poster(
    chemin: string,
    corps: unknown,
    o: { ip?: string; cookie?: string | null; client?: string } = {},
  ): Promise<Reponse> {
    const r = await vraiFetch(`${base}${chemin}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-For": o.ip ?? AILLEURS,
        ...(o.cookie ? { Cookie: o.cookie } : {}),
        ...(o.client ? { "X-Malica-Client": o.client } : {}),
      },
      body: JSON.stringify(corps),
    });
    const pose = r.headers.getSetCookie().find((c) => c.startsWith("malica_appareil_")) ?? null;
    const attente = r.headers.get("retry-after");
    return {
      statut: r.status,
      corps: (await r.json()) as Record<string, unknown>,
      attente: attente === null ? null : Number(attente),
      appareil: pose?.split(";")[0] ?? null,
      pose,
    };
  }

  const connecter = (
    email: string,
    motDePasse: string,
    o: Parameters<typeof poster>[2] & { appareil?: string } = {},
  ) =>
    poster(
      "/auth/connexion",
      { email, motDePasse, ...(o.appareil ? { appareil: o.appareil } : {}) },
      o,
    );

  async function inscrire(nom: string): Promise<{ email: string; appareil: string }> {
    const email = `essais-${nom}-${marque}@essai.local`;
    const r = await poster("/auth/inscription", { email, motDePasse: BON }, { ip: MAISON });
    assert.equal(r.statut, 201);
    assert.ok(r.appareil, "l'appareil de l'inscription est connu");
    return { email, appareil: r.appareil };
  }

  /** L'attente du compte est écoulée ; la fenêtre, elle, court toujours. */
  const finDAttente = (email: string) =>
    admin.query(`update auth.essais_par_compte set attend_jusqua = null where compte = $1`, [
      empreinte(email),
    ]);
  /** Le temps passe : tout ce qui est compté date d'autant plus tôt. */
  async function vieillir(email: string, secondes: number) {
    const v = [empreinte(email), secondes];
    await admin.query(
      `update auth.essais_par_compte
            set depuis = depuis - make_interval(secs => $2),
                attend_jusqua = attend_jusqua - make_interval(secs => $2),
                averti_le = averti_le - make_interval(secs => $2) where compte = $1`,
      v,
    );
    await admin.query(
      `update auth.essais_par_provenance set depuis = depuis - make_interval(secs => $2)
          where compte = $1`,
      v,
    );
  }
  /**
   * `n` échecs, chacun d'une provenance différente, sans attendre. Le dernier passe par le réseau ;
   * les autres par la porte que l'API appelle, sans payer chaque fois la vérification.
   */
  async function echouerDePartout(email: string, n: number) {
    for (let i = 1; i < n; i++) {
      await finDAttente(email);
      const { rows } = await admin.query<{ issue: string }>(
        `select issue from auth.essai_compter($1, $2, null)`,
        [empreinte(email), randomBytes(32)],
      );
      assert.equal(rows[0]!.issue, "permis", `échec ${i}`);
    }
    await finDAttente(email);
    const r = await connecter(email, FAUX, { ip: `192.0.2.${randomInt(1, 250)}` });
    assert.equal(r.statut, 401, `échec ${n}`);
  }

  it("un inconnu qui insiste ne ferme pas l'accès du titulaire sur son appareil", async () => {
    const { email, appareil } = await inscrire("titulaire");
    await echouerDePartout(email, 30);
    const bloque = await connecter(email, BON);
    assert.equal(bloque.statut, 429, "les provenances inconnues attendent");
    assert.ok(bloque.attente! > 3_500 && bloque.attente! <= 3_600, `${bloque.attente}`);
    const chezLui = await connecter(email, BON, { ip: MAISON, cookie: appareil });
    assert.equal(chezLui.statut, 200);
    // Sa réussite n'efface que son propre compteur : l'inconnu attend toujours.
    assert.equal((await connecter(email, BON)).statut, 429);
  });

  it("quatre échecs restent libres, puis l'attente double jusqu'à trente secondes", async () => {
    const { email } = await inscrire("attente");
    await echouerDePartout(email, 4);
    const attentes: number[] = [];
    for (let i = 4; i < 10; i++) {
      await echouerDePartout(email, 1);
      const r = await connecter(email, BON, { ip: "192.0.2.251" });
      assert.equal(r.statut, 429);
      assert.deepEqual(r.corps, { erreur: "refus.connexion.trop_d_essais" });
      attentes.push(r.attente!);
    }
    assert.deepEqual(attentes, [2, 4, 8, 16, 30, 30]);
    // L'heure finie, tout repart, et une réussite efface.
    await vieillir(email, 3_600);
    assert.equal((await connecter(email, BON)).statut, 200);
    await echouerDePartout(email, 4);
  });

  it("dix échecs d'une provenance l'arrêtent un quart d'heure, et elle seule", async () => {
    const { email } = await inscrire("provenance");
    for (let i = 0; i < 10; i++) {
      await finDAttente(email);
      assert.equal((await connecter(email, FAUX)).statut, 401);
    }
    await finDAttente(email);
    const bloque = await connecter(email, BON);
    assert.equal(bloque.statut, 429);
    assert.ok(bloque.attente! > 800 && bloque.attente! <= 900, `${bloque.attente}`);
    await vieillir(email, 900);
    assert.equal((await connecter(email, FAUX)).statut, 401, "le quart d'heure fini, elle reprend");
    await finDAttente(email);
    assert.equal((await connecter(email, BON, { ip: "192.0.2.77" })).statut, 200);
  });

  it("deux adresses IPv6 du même abonné sont une seule provenance", async () => {
    const { email } = await inscrire("ipv6");
    for (let i = 0; i < 10; i++) {
      await finDAttente(email);
      const r = await connecter(email, FAUX, { ip: `2001:db8:1:2::${i + 1}` });
      assert.equal(r.statut, 401);
    }
    await finDAttente(email);
    assert.equal((await connecter(email, BON, { ip: "2001:db8:1:2:ffff::1" })).statut, 429);
    assert.equal((await connecter(email, BON, { ip: "2001:db8:1:3::1" })).statut, 200);
  });

  it("cent échecs de suite : le mot de passe ne sert plus que sur un appareil connu, jusqu'à sa réinitialisation", async () => {
    const { email, appareil } = await inscrire("plafond");
    await echouerDePartout(email, 1);
    await admin.query(`update auth.essais_par_compte set de_suite = 98 where compte = $1`, [
      empreinte(email),
    ]);
    await vieillir(email, 3_600);
    await echouerDePartout(email, 2);
    await vieillir(email, 48 * 3_600);
    const ferme = await connecter(email, BON, { ip: "192.0.2.200" });
    assert.equal(ferme.statut, 429);
    assert.deepEqual(ferme.corps, { erreur: "refus.connexion.reinitialiser" });
    assert.equal(ferme.attente, null, "aucune attente ne suffit");
    const chezLui = await connecter(email, BON, { ip: MAISON, cookie: appareil });
    assert.equal(chezLui.statut, 200);
    assert.equal((await connecter(email, BON)).statut, 429, "le plafond tient");

    const { demanderReinitialisation } = await import("./auth.ts");
    const { secret } = (await demanderReinitialisation(email))!;
    const NEUF = "EncoreUnMotDePasse2026!";
    const remis = await poster("/auth/reinitialiser", { secret, motDePasse: NEUF });
    assert.equal(remis.statut, 200);
    assert.equal((await connecter(email, NEUF, { ip: "192.0.2.201" })).statut, 200);
    // L'ancien appareil n'est plus connu : il compte comme une provenance.
    const { rows } = await admin.query<{ n: number }>(
      `select count(*)::int as n from auth.appareils_connus where compte = $1`,
      [empreinte(email)],
    );
    assert.equal(rows[0]!.n, 2, "celui de la réinitialisation et celui de la connexion");
    await echouerDePartout(email, 30);
    const ancien = await connecter(email, NEUF, { ip: MAISON, cookie: chezLui.appareil! });
    assert.equal(ancien.statut, 429);
  });

  it("dix échecs de suite retirent son statut à un appareil connu", async () => {
    const { email, appareil } = await inscrire("statut");
    const o = { ip: MAISON, cookie: appareil };
    for (let i = 0; i < 10; i++) assert.equal((await connecter(email, FAUX, o)).statut, 401);
    assert.equal((await connecter(email, BON, o)).statut, 429, "il attend, comme une provenance");
    assert.equal((await connecter(email, BON)).statut, 200, "ses échecs n'ont touché que lui");
    await vieillir(email, 900);
    await echouerDePartout(email, 30);
    assert.equal((await connecter(email, BON, o)).statut, 429, "il n'est plus connu");
  });

  it("un secret d'appareil ne vaut que pour son compte, et ne se fabrique pas", async () => {
    const a = await inscrire("secret-a");
    const b = await inscrire("secret-b");
    await echouerDePartout(a.email, 30);
    const nom = a.appareil.split("=")[0]!;
    for (const valeur of [b.appareil.split("=")[1]!, `${"A".repeat(43)}.${"A".repeat(43)}`, "x"]) {
      const r = await connecter(a.email, BON, { cookie: `${nom}=${valeur}` });
      assert.equal(r.statut, 429);
    }
  });

  it("le cookie de l'appareil est fermé aux scripts et ne part que vers les portes d'entrée", async () => {
    const { email } = await inscrire("cookie");
    const r = await connecter(email, BON);
    assert.match(r.pose!, /; HttpOnly/i);
    assert.match(r.pose!, /; SameSite=Lax/i);
    assert.match(r.pose!, /; Path=\/auth/i);
    assert.match(r.pose!, new RegExp(`Max-Age=${180 * 24 * 3600}`));
    assert.ok(!JSON.stringify(r.corps).includes("jetonAppareil"));
  });

  it("la coque garde son secret d'appareil elle-même ; une coque qui ne le connaît pas entre toujours", async () => {
    const { email } = await inscrire("coque");
    const client = "coque-android/0.3.1";
    const entree = await connecter(email, BON, { client });
    assert.equal(entree.statut, 200);
    assert.equal(entree.pose, null, "elle n'envoie pas de cookie");
    const appareil = entree.corps["jetonAppareil"] as string;
    assert.equal(typeof appareil, "string");
    await echouerDePartout(email, 30);
    assert.equal((await connecter(email, BON, { client })).statut, 429);
    assert.equal((await connecter(email, BON, { client, appareil })).statut, 200);
  });

  it("une adresse sans compte se compte de la même façon, avec les mêmes réponses", async () => {
    const { email } = await inscrire("existe");
    const inconnue = `essais-personne-${marque}@essai.local`;
    const suites = [];
    for (const adresse of [email, inconnue]) {
      const vues = [];
      for (let i = 0; i < 6; i++) {
        const { statut, corps, attente } = await connecter(adresse, FAUX);
        vues.push({ statut, corps, attente });
      }
      suites.push(vues);
    }
    assert.deepEqual(suites[1], suites[0]);
    assert.deepEqual(
      suites[0]!.map((v) => v.statut),
      [401, 401, 401, 401, 401, 429],
    );
  });

  it("des essais simultanés ne passent pas entre les compteurs", async () => {
    const { email } = await inscrire("rafale");
    const ensemble = (n: number) =>
      Promise.all(Array.from({ length: n }, async () => (await connecter(email, FAUX)).statut));
    const comptes = async () =>
      (
        await admin.query<{ echecs: number }>(
          "select echecs from auth.essais_par_compte where compte = $1",
          [empreinte(email)],
        )
      ).rows[0]!.echecs;

    assert.deepEqual(await ensemble(4), [401, 401, 401, 401], "quatre essais libres");
    assert.equal(await comptes(), 4, "chacun est compté");

    // L'attente qui suit est la plus longue du réglage : sur une machine lente, la rafale dure plus
    // que l'attente du cinquième échec, et un essai de plus y serait permis à bon droit.
    await admin.query("update auth.essais_par_compte set echecs = 8 where compte = $1", [
      empreinte(email),
    ]);
    const statuts = await ensemble(25);
    assert.equal(statuts.filter((s) => s === 401).length, 1, "un seul passe, puis l'attente");
    assert.equal(statuts.filter((s) => s === 429).length, 24);
    assert.equal(await comptes(), 9);
  });

  it("le titulaire est prévenu quand son compte est visé, une fois par jour au plus", async () => {
    Object.assign(process.env, {
      BREVO_API_KEY: "cle-d-essai",
      MALICA_COURRIEL_EXPEDITEUR: "essai@essai.local",
      MALICA_URL_PUBLIQUE: "https://essai.local",
    });
    try {
      const email = `essais-prevenu-${marque}@essai.local`;
      const { creerCompte } = await import("./auth.ts");
      await creerCompte(email, BON, "Personne d'essai", "ar");
      const inconnue = `essais-non-prevenu-${marque}@essai.local`;
      const recus = () => partis.filter((c) => c.a === email || c.a === inconnue);
      // L'envoi suit la réponse : on attend le courriel lui-même, dans un délai borné.
      const attendreLeCourriel = async (n: number) => {
        const fin = Date.now() + 10_000;
        while (recus().length < n && Date.now() < fin) await delai(20);
      };
      await echouerDePartout(email, 29);
      assert.equal(recus().length, 0);
      await echouerDePartout(email, 1);
      await attendreLeCourriel(1);
      await echouerDePartout(inconnue, 30);
      await vieillir(email, 3_600);
      await echouerDePartout(email, 30);
      assert.deepEqual(
        recus().map((c) => c.a),
        [email],
      );
      assert.match(recus()[0]!.sujet, /فشلت/, "dans sa langue");
      assert.match(recus()[0]!.html, /https:\/\/essai\.local\/auth\?mode=forgot/);
      await vieillir(email, 24 * 3_600);
      await echouerDePartout(email, 30);
      await attendreLeCourriel(2);
      assert.deepEqual(
        recus().map((c) => c.a),
        [email, email],
      );
    } finally {
      for (const cle of ["BREVO_API_KEY", "MALICA_COURRIEL_EXPEDITEUR", "MALICA_URL_PUBLIQUE"])
        delete process.env[cle];
    }
  });

  it("la purge retire ce qui ne sert plus, jamais un plafond atteint", async () => {
    const [ancien, plafond] = [
      empreinte(`purge-a-${marque}@essai.local`),
      empreinte(`purge-b-${marque}@essai.local`),
    ];
    await admin.query(
      `insert into auth.essais_par_compte (compte, depuis, echecs, de_suite, dernier_le)
         values ($1, now() - interval '1 year', 3, 3, now() - interval '1 year'),
                ($2, now() - interval '1 year', 30, 100, now() - interval '1 year')`,
      [ancien, plafond],
    );
    await admin.query(
      `insert into auth.appareils_connus (empreinte, compte, expire_le)
         values ($1, $1, now() - interval '1 day')`,
      [ancien],
    );
    const { purgerLesEssais } = await import("./db.ts");
    while ((await purgerLesEssais()) > 0);
    const { rows } = await admin.query<{ compte: Buffer }>(
      `select compte from auth.essais_par_compte where compte in ($1, $2)
         union all select compte from auth.appareils_connus where compte = $1`,
      [ancien, plafond],
    );
    assert.deepEqual(
      rows.map((r) => r.compte.equals(plafond)),
      [true],
    );
  });
});
