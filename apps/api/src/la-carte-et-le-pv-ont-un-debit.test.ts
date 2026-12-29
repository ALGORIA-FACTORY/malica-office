/**
 * RC-4 — `/malica/carte` (corps jusqu'à 12 Mo, modèle payant) et `/malica/pv`
 * (modèle payant) n'avaient ni quota, ni plafond du mois, ni journal : seules
 * les routes du chat passaient par `exigerLeDebit`.
 *
 * L'application réelle sur un port local, la base réelle sous RLS ; seuls les
 * fournisseurs sont simulés (aucun appel payant ne part).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test --test-concurrency=1 src/la-carte-et-le-pv-ont-un-debit.test.ts
 */
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, emettreJeton, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { collab } from "./depots/collab.ts";
import { conseil } from "./depots/conseil.ts";
import { identite } from "./depots/identite.ts";
import {
  simulerLesFournisseurs,
  type OptionsDeSimulation,
  type Simulation,
} from "./malica/conseil/fournisseurs-simules.ts";
import { nommerLaCause } from "./malica/assistant/cause-de-la-panne.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

/**
 * Une carte d'identification fiscale complète, que le moteur lit SANS modèle : chaque champ
 * derrière son libellé (les repères et les motifs de la grille `carte_identification_fiscale`).
 * Assez de mots pour que la couche de texte se croie (le seuil est de douze).
 */
const MATRICULE_DE_LA_CARTE = matriculeDEssai();
const CARTE_D_ESSAI = [
  "CARTE D'IDENTIFICATION FISCALE",
  "Raison sociale : SOCIETE D ESSAI SARL",
  `Matricule fiscal : ${MATRICULE_DE_LA_CARTE}`,
  "Adresse : RUE DE L ESSAI TUNIS",
  "Activité : SERVICES AUX ENTREPRISES",
  "Régime : Réel",
  "Début d'activité : 1 janvier 2026",
];

/**
 * La même carte, sans libellé devant la raison sociale ni devant la date : le moteur ne les lit
 * pas, et le désignateur — quand sa clé est là — est appelé pour les départager.
 */
const CARTE_A_DEPARTAGER = [
  "CARTE D'IDENTIFICATION FISCALE",
  "SOCIETE D ESSAI SARL",
  `Matricule fiscal : ${MATRICULE_DE_LA_CARTE}`,
  "Adresse : RUE DE L ESSAI TUNIS",
  "Activité : SERVICES AUX ENTREPRISES",
  "Régime : Réel",
  "Depuis le 1 janvier 2026",
];

/** Un PDF d'une page dont le texte est une vraie couche de texte (aucune image à lire). */
function pdfAvecTexte(lignes: string[]): Buffer {
  const flux =
    "BT /F1 12 Tf 14 TL 40 760 Td " +
    lignes.map((l) => `(${l.replace(/[()\\]/g, "")}) Tj T*`).join(" ") +
    " ET";
  const objets = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${flux.length} >>\nstream\n${flux}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  let corps = "%PDF-1.4\n";
  const decalages: number[] = [];
  objets.forEach((o, i) => {
    decalages.push(corps.length);
    corps += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = corps.length;
  corps += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`;
  for (const d of decalages) corps += `${String(d).padStart(10, "0")} 00000 n \n`;
  corps += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(corps, "latin1");
}

describe("la carte et le PV ont un débit", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `rc4-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  const modele: OptionsDeSimulation = {};
  let sim: Simulation;
  let base = "";
  let arret: (() => Promise<void>) | null = null;
  let expert: Utilisateur;
  let dirigeant: Utilisateur;
  let cabinet = "";
  let pme = "";
  const mdp = "MotDePasseTresLong2026!";

  const jeton = (u: Utilisateur) => `Bearer ${emettreJeton(u, new Date())}`;

  const poserPv = (corps: unknown, u: Utilisateur = expert) =>
    fetch(`${base}/malica/pv`, {
      method: "POST",
      headers: { authorization: jeton(u), "content-type": "application/json" },
      body: JSON.stringify(corps),
    }).then(async (r) => ({
      statut: r.status,
      corps: (await r.json()) as Record<string, unknown>,
    }));

  const poserCarte = (u: Utilisateur, octets: Buffer, requete = "jurisdiction=TN") =>
    fetch(`${base}/malica/carte?${requete}`, {
      method: "POST",
      headers: { authorization: jeton(u), "content-type": "application/pdf" },
      body: new Uint8Array(octets),
    }).then(async (r) => ({
      statut: r.status,
      corps: (await r.json()) as Record<string, unknown>,
    }));

  /** Les questions admises d'une personne (le registre du quota) depuis une minute. */
  const admises = async (u: Utilisateur) =>
    Number(
      (
        await admin.query<{ n: string }>(
          `select count(*)::text as n from agents.assistant_questions where user_id = $1`,
          [u.id],
        )
      ).rows[0]!.n,
    );

  /** Remplit le quota du jour d'une personne : la prochaine question est refusée. */
  const remplirLeQuota = async (u: Utilisateur) => {
    const { rows } = await admin.query<{ par_jour: number }>(
      `select par_jour from plateforme.assistant_debits order by decide_le desc, id desc limit 1`,
    );
    const dejaLa = await admises(u);
    await admin.query(
      `insert into agents.assistant_questions (user_id, created_at)
       select $1, now() - interval '10 minutes' from generate_series(1, $2::int)`,
      [u.id, Math.max(rows[0]!.par_jour - dejaLa, 0)],
    );
  };

  const journalDe = async (tenant: string, agent: string) =>
    (
      await admin.query<{ model: string; status: string; tokens_in: number | null; cost: string }>(
        `select model, status, tokens_in, cost::text as cost from agents.agent_runs
          where tenant_id = $1 and agent = $2 order by created_at`,
        [tenant, agent],
      )
    ).rows;

  before(async () => {
    process.env["STOCKAGE_RACINE"] = await mkdtemp(path.join(tmpdir(), "malica-rc4-"));
    sim = simulerLesFournisseurs(modele);
    const { app } = await import("./app.ts");
    const serveur = app.listen(0);
    await new Promise((r) => serveur.once("listening", r));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((r) => serveur.close(() => r()));

    const [x, d] = await Promise.all([
      creerCompte(`expert-${marque}@essai.local`, mdp),
      creerCompte(`dirigeant-${marque}@essai.local`, mdp),
    ]);
    assert.ok(x && d);
    expert = x;
    dirigeant = d;
    const legalId = matriculeDEssai();
    const creer = (u: Utilisateur, kind: string, nom: string, mf: string | null) =>
      sousIdentite(u.id, async (db) => {
        const { rows } = await db.query<{ id: string }>(
          `select public.create_organization($1, $2, 'autonome', $3, 'TN', 'TND') as id`,
          [kind, nom, mf],
        );
        return rows[0]!.id;
      });
    pme = await creer(dirigeant, "pme", `PME ${marque}`, legalId);
    cabinet = await creer(expert, "cabinet", `COMPTA ${marque}`, null);
    await sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, legalId));
    const [propose] = await sousIdentite(dirigeant.id, (db) => identite.mandatsProposes(db, pme));
    await sousIdentite(dirigeant.id, (db) => identite.repondreAuMandat(db, propose!.id, true));
  });

  after(async () => {
    sim.restaurer();
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[pme, cabinet].filter(Boolean)],
      );
    } finally {
      await admin.end();
      await arret?.();
      await fermerLePool();
    }
  });

  /* --------------------------------------------------------------- carte */

  it("carte : un envoi vide est refusé AVANT le débit — rien n'est compté", async () => {
    const avant = await admises(dirigeant);
    const r = await poserCarte(dirigeant, Buffer.alloc(0));
    assert.equal(r.statut, 400);
    assert.deepEqual(r.corps, { erreur: "carte.vide" });
    assert.equal(await admises(dirigeant), avant);
  });

  it("carte : sous le plafond, la carte se lit SANS modèle, et la question est comptée", async () => {
    const avant = await admises(dirigeant);
    const appelsAvant = sim.auModele().length;
    const r = await poserCarte(dirigeant, pdfAvecTexte(CARTE_D_ESSAI));
    assert.equal(r.statut, 200, JSON.stringify(r.corps));
    assert.equal(r.corps["contract"], "carte_fiscale.v1");
    const carte = r.corps["carte"] as Record<string, unknown>;
    assert.deepEqual(
      {
        raison_sociale: carte["raison_sociale"],
        matricule_fiscal: carte["matricule_fiscal"],
        adresse: carte["adresse"],
        activite: carte["activite"],
        debut_activite: carte["debut_activite"],
        regime_imposition: carte["regime_imposition"],
        regime_tva: carte["regime_tva"],
      },
      {
        raison_sociale: "SOCIETE D ESSAI SARL",
        matricule_fiscal: MATRICULE_DE_LA_CARTE,
        adresse: "RUE DE L ESSAI TUNIS",
        activite: "SERVICES AUX ENTREPRISES",
        debut_activite: "2026-01-01",
        regime_imposition: "reel",
        // Aucune phrase imprimée : la lettre A de la case TVA du matricule décide (11 décembre 2026).
        regime_tva: "assujetti",
      },
    );
    assert.equal(await admises(dirigeant), avant + 1);
    // Tout est lu : le désignateur n'est pas appelé, même avec sa clé.
    assert.equal(sim.auModele().length, appelsAvant);
  });

  it("carte : sans clé DeepSeek, la carte se lit quand même — jamais une erreur interne", async () => {
    const cle = process.env["DEEPSEEK_API_KEY"];
    delete process.env["DEEPSEEK_API_KEY"];
    try {
      const r = await poserCarte(dirigeant, pdfAvecTexte(CARTE_A_DEPARTAGER));
      assert.equal(r.statut, 200, JSON.stringify(r.corps));
      const carte = r.corps["carte"] as Record<string, unknown>;
      assert.equal(carte["matricule_fiscal"], MATRICULE_DE_LA_CARTE);
      assert.equal(carte["regime_imposition"], "reel");
      // Ce que le moteur ne lit pas reste vide, et le dit.
      assert.equal(carte["raison_sociale"], null);
      assert.equal(carte["debut_activite"], null);
      const flags = r.corps["flags"] as Array<{ field: string }>;
      assert.ok(
        flags.some((f) => f.field === "raison_sociale"),
        JSON.stringify(flags),
      );
    } finally {
      process.env["DEEPSEEK_API_KEY"] = cle;
    }
  });

  it("carte : au-delà du quota du jour, refus lisible et AUCUN appel au modèle", async () => {
    const u = await creerCompte(`quota-carte-${marque}@essai.local`, mdp);
    assert.ok(u);
    await remplirLeQuota(u);
    const appelsAvant = sim.sortants.length;
    const avant = await admises(u);
    const r = await poserCarte(u, pdfAvecTexte(CARTE_D_ESSAI));
    assert.equal(r.statut, 400);
    assert.deepEqual(r.corps, { erreur: "refus.assistant.quota_du_jour" });
    assert.equal(sim.sortants.length, appelsAvant);
    assert.equal(await admises(u), avant, "un refus ne s'inscrit pas");
  });

  it("carte : avec le dossier nommé, le plafond du mois est exigé et le départage est journalisé", async () => {
    const u = await creerCompte(`carte-${marque}@essai.local`, mdp);
    assert.ok(u);
    const orgC = await sousIdentite(u.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
        [`PME CARTE ${marque}`, matriculeDEssai()],
      );
      return rows[0]!.id;
    });
    try {
      // La raison sociale, seconde ligne de la carte : le moteur la laisse au départage.
      const raison = CARTE_A_DEPARTAGER[0]!.split(" ").length;
      modele.texte = JSON.stringify({
        raison_sociale: { page: 1, ordinal: raison, ordinal_end: raison + 3 },
      });
      modele.usage = { prompt_tokens: 1000, completion_tokens: 100 };
      const ok = await poserCarte(
        u,
        pdfAvecTexte(CARTE_A_DEPARTAGER),
        `jurisdiction=TN&tenantId=${orgC}`,
      );
      assert.equal(ok.statut, 200, JSON.stringify(ok.corps));
      const lignes = await journalDe(orgC, "malica.carte");
      assert.equal(lignes.length, 1);
      assert.equal(lignes[0]!.status, "ok");
      // Le modèle est celui de la file de la tour ; Claude, sans clé ici, a passé la main.
      assert.equal(lignes[0]!.model, "deepseek-chat");
      assert.equal(lignes[0]!.tokens_in, 1000);

      // Une réponse qui ne désigne rien, ou vide, est payée : le journal garde sa consommation
      // avec l'erreur.
      modele.texte = JSON.stringify({ raison_sociale: null });
      modele.usage = { prompt_tokens: 600, completion_tokens: 5 };
      await poserCarte(u, pdfAvecTexte(CARTE_A_DEPARTAGER), `jurisdiction=TN&tenantId=${orgC}`);
      const inutile = (await journalDe(orgC, "malica.carte")).find((l) => l.status === "error");
      assert.equal(inutile?.tokens_in, 600);
      modele.texte = "";
      modele.usage = { prompt_tokens: 700, completion_tokens: 5 };
      await poserCarte(u, pdfAvecTexte(CARTE_A_DEPARTAGER), `jurisdiction=TN&tenantId=${orgC}`);
      const vide = (await journalDe(orgC, "malica.carte")).filter((l) => l.status === "error");
      assert.ok(vide.some((l) => l.tokens_in === 700));

      // L'organisation ne laisse rien partir : la carte se lit, et aucun modèle n'est appelé.
      const avantLeReglage = sim.sortants.length;
      await admin.query(
        `insert into plateforme.reglages_envoi_lecture (tenant_id, niveau, motif, decide_par)
         values ($1, 'aucun', 'épreuve', $2)`,
        [orgC, u.id],
      );
      for (const dossier of [`&tenantId=${orgC}`, ""]) {
        const seule = await poserCarte(
          u,
          pdfAvecTexte(CARTE_A_DEPARTAGER),
          `jurisdiction=TN${dossier}`,
        );
        assert.equal(seule.statut, 200, JSON.stringify(seule.corps));
      }
      assert.equal(sim.sortants.length, avantLeReglage, "rien n'est sorti");

      // Un dossier qui n'est pas celui de l'appelant : refus de la base, aucun appel.
      const appelsAvant = sim.sortants.length;
      const etranger = await poserCarte(
        u,
        pdfAvecTexte(CARTE_A_DEPARTAGER),
        `jurisdiction=TN&tenantId=${pme}`,
      );
      assert.ok(etranger.statut >= 400 && etranger.statut < 500, JSON.stringify(etranger.corps));
      assert.equal(sim.sortants.length, appelsAvant);

      // Un identifiant mal formé : refus de saisie, avant le débit.
      const mal = await poserCarte(
        u,
        pdfAvecTexte(CARTE_A_DEPARTAGER),
        "jurisdiction=TN&tenantId=pas-un-uuid",
      );
      assert.equal(mal.statut, 400);
      assert.deepEqual(mal.corps, { erreur: "refus.saisie.mal_formee" });
    } finally {
      await admin.query(
        `update identity.organizations set archived_at = now(),
                archived_reason = 'fixture de test automatisé'
          where id = $1 and archived_at is null`,
        [orgC],
      );
    }
  });

  /*
   * 6 décembre 2026, le dirigeant : « l'import de la carte fiscale échoue ». Le désignateur
   * rend l'ABSENCE d'un champ sous la forme de son gabarit — {"page":null,"ordinal":null} —
   * ou une valeur mal formée. Un `ordinal` nul était COERCÉ en 0 : le premier token du plan
   * était cité. Ce que le modèle rend est une proposition ; ce qui ne désigne rien vaut `null`,
   * et ce que le moteur a lu reste.
   */
  it("carte : une désignation nulle ou mal formée se lit comme une absence, jamais comme un refus", async () => {
    modele.texte = JSON.stringify({
      raison_sociale: { page: null, ordinal: null },
      matricule_fiscal: { page: 1, ordinal: null },
      adresse: { page: "1", ordinal: "pas un nombre" },
      activite: null,
      debut_activite: { page: 0, ordinal: 2 },
      etablissement: "1.4",
    });
    const r = await poserCarte(dirigeant, pdfAvecTexte(CARTE_A_DEPARTAGER));
    assert.equal(r.statut, 200, JSON.stringify(r.corps));
    const carte = r.corps["carte"] as Record<string, unknown>;
    for (const champ of ["raison_sociale", "debut_activite", "etablissement"]) {
      assert.equal(carte[champ], null, `${champ} ne désigne rien : il vaut null`);
    }
    // Le moteur a lu le reste ; le départage ne l'a pas écrasé.
    assert.equal(carte["adresse"], "RUE DE L ESSAI TUNIS");
    assert.equal(carte["matricule_fiscal"], MATRICULE_DE_LA_CARTE);
    // Aucune citation n'a été fabriquée à partir d'un ordinal absent.
    const citations = r.corps["citations"] as Array<{ field: string }>;
    assert.ok(
      !citations.some((c) =>
        ["raison_sociale", "debut_activite", "etablissement"].includes(c.field),
      ),
      JSON.stringify(citations),
    );
  });

  it("carte : une plage désignée se relit entière — la raison sociale et la date en toutes lettres", async () => {
    // Le plan de CARTE_A_DEPARTAGER, mot par mot : la ligne 2 porte la raison sociale, la ligne 7
    // la date (« Depuis le 1 janvier 2026 »).
    const lignes = CARTE_A_DEPARTAGER.map((l) => l.split(" "));
    const debutDe = (ligne: number) => lignes.slice(0, ligne).reduce((n, l) => n + l.length, 0);
    // La couche de texte numérote ses tokens à partir de 0.
    const raison = debutDe(1);
    const jour = debutDe(6) + 2;
    modele.texte = JSON.stringify({
      raison_sociale: { page: 1, ordinal: raison, ordinal_end: raison + 3 },
      debut_activite: { page: 1, ordinal: jour, ordinal_end: jour + 2 },
    });
    const r = await poserCarte(dirigeant, pdfAvecTexte(CARTE_A_DEPARTAGER));
    assert.equal(r.statut, 200, JSON.stringify(r.corps));
    const carte = r.corps["carte"] as Record<string, unknown>;
    assert.equal(carte["raison_sociale"], "SOCIETE D ESSAI SARL");
    assert.equal(carte["debut_activite"], "2026-01-01");
    // Sans dossier, la dépense s'inscrit au nom de la personne.
    const { rows } = await admin.query<{ status: string }>(
      `select status from agents.agent_runs
        where tenant_id is null and agent = 'malica.carte' and created_by = $1`,
      [dirigeant.id],
    );
    assert.ok(rows.some((l) => l.status === "ok"));
  });

  it("carte : une réponse du désignateur illisible n'échoue pas la lecture du moteur", async () => {
    modele.texte = "Je ne peux pas lire cette carte.";
    const r = await poserCarte(dirigeant, pdfAvecTexte(CARTE_A_DEPARTAGER));
    assert.equal(r.statut, 200, JSON.stringify(r.corps));
    const carte = r.corps["carte"] as Record<string, unknown>;
    assert.equal(carte["matricule_fiscal"], MATRICULE_DE_LA_CARTE);
    assert.equal(carte["raison_sociale"], null);
  });

  it("carte : un document dont rien ne se lit est un code de lecture, pas une erreur interne", async () => {
    modele.texte = JSON.stringify({});
    const r = await poserCarte(
      dirigeant,
      pdfAvecTexte([
        "BON DE LIVRAISON NUMERO 42 DU MOIS",
        "LIVRE PAR LE TRANSPORTEUR HABITUEL",
        "AUCUNE MENTION FISCALE SUR CE PAPIER",
      ]),
    );
    assert.equal(r.statut, 500);
    assert.deepEqual(r.corps, { erreur: "lecture.illisible" });
  });

  it("carte : le lecteur d'image tombé est un code (503), pas une erreur interne", async () => {
    // Une photo, sans PaddleOCR joignable : le modèle de vision (simulé, injoignable) échoue.
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const r = await fetch(`${base}/malica/carte?jurisdiction=TN`, {
      method: "POST",
      headers: { authorization: jeton(dirigeant), "content-type": "image/png" },
      body: new Uint8Array(png),
    }).then(async (x) => ({
      statut: x.status,
      corps: (await x.json()) as Record<string, unknown>,
    }));
    assert.equal(r.statut, 503, JSON.stringify(r.corps));
    assert.deepEqual(r.corps, { erreur: "lecture.indisponible" });
  });

  /* ------------------------------------------------------------------ PV */

  it("pv : la rafale de la minute refuse la onzième demande, avant toute lecture du PV", async () => {
    const u = await creerCompte(`rafale-${marque}@essai.local`, mdp);
    assert.ok(u);
    const { rows } = await admin.query<{ par_minute: number }>(
      `select par_minute from plateforme.assistant_debits order by decide_le desc, id desc limit 1`,
    );
    const borne = rows[0]!.par_minute;
    const inconnu = "00000000-0000-4000-8000-0000000000aa";
    for (let i = 0; i < borne; i += 1) {
      const r = await poserPv({ pvId: inconnu, locale: "fr" }, u);
      assert.equal(r.statut, 200, `demande ${i + 1}`);
      assert.deepEqual(r.corps, { ok: false, raison: "introuvable", pv: null });
    }
    const refuse = await poserPv({ pvId: inconnu, locale: "fr" }, u);
    assert.equal(refuse.statut, 400);
    assert.deepEqual(refuse.corps, { erreur: "refus.assistant.debit" });
  });

  it("pv : au-delà du quota du jour, refus lisible et AUCUN appel au modèle", async () => {
    const u = await creerCompte(`quota-pv-${marque}@essai.local`, mdp);
    assert.ok(u);
    await remplirLeQuota(u);
    const appelsAvant = sim.sortants.length;
    const r = await poserPv({ pvId: "00000000-0000-4000-8000-0000000000bb", locale: "fr" }, u);
    assert.equal(r.statut, 400);
    assert.deepEqual(r.corps, { erreur: "refus.assistant.quota_du_jour" });
    assert.equal(sim.sortants.length, appelsAvant);
  });

  it("pv : sous le plafond la rédaction est inchangée et journalisée ; au plafond du mois, refus sans appel", async () => {
    const pvId = await sousIdentite(expert.id, (db) =>
      collab.addPv(db, {
        cabinetTenantId: cabinet,
        clientTenantId: pme,
        at: new Date().toISOString().slice(0, 10),
        titre: "Point mensuel",
        participants: "Les deux parties",
      }),
    );
    modele.texte = JSON.stringify({
      sections: [
        { kicker: "Faits", corps: "La réunion a fait le point sur le dossier." },
        { kicker: "Suite", corps: "Le cabinet reprendra contact bientôt." },
        { kicker: "Décisions", corps: "Rien n'est à décider pour le moment." },
      ],
    });
    // Un appel coûteux : 20 millions de jetons d'entrée dépassent le plafond de 0,001 posé plus bas.
    modele.usage = { prompt_tokens: 20_000_000, completion_tokens: 0 };

    const ok = await poserPv({ pvId, locale: "fr" });
    assert.equal(ok.statut, 200, JSON.stringify(ok.corps));
    assert.equal(ok.corps["ok"], true);

    const lignes = await journalDe(cabinet, "malica.pv");
    assert.equal(lignes.length, 1);
    assert.equal(lignes[0]!.status, "ok");
    assert.equal(lignes[0]!.model, "deepseek-chat");
    assert.equal(lignes[0]!.tokens_in, 20_000_000);
    assert.ok(Number(lignes[0]!.cost) > 0, "le coût est écrit au tarif de la base");

    // Une réponse vide se paie aussi, à chaque essai : ses jetons sont au journal.
    const redige = modele.texte;
    modele.texte = "";
    const vide = await poserPv({ pvId, locale: "fr" });
    assert.equal(vide.corps["ok"], false);
    modele.texte = redige;
    const vides = (await journalDe(cabinet, "malica.pv")).slice(1);
    assert.ok(vides.length > 0);
    assert.ok(vides.every((l) => l.status === "error" && l.tokens_in === 20_000_000));

    // Le cabinet abaisse son propre plafond sous ce qu'il a dépensé ce mois-ci.
    await admin.query(
      `insert into agents.budgets (tenant_id, monthly_cost_cap) values ($1, 0.001)
       on conflict (tenant_id) do update set monthly_cost_cap = excluded.monthly_cost_cap`,
      [cabinet],
    );
    const appelsAvant = sim.sortants.length;
    const refuse = await poserPv({ pvId, locale: "fr" });
    assert.equal(refuse.statut, 400, JSON.stringify(refuse.corps));
    assert.equal(sim.sortants.length, appelsAvant, "aucun appel payant au plafond");
    assert.equal((await journalDe(cabinet, "malica.pv")).length, 1 + vides.length);

    // Le refus de la base garde son hint à travers le pool : le journal du conseil
    // peut donc le nommer (AST-01, classe « plafond du mois »).
    const erreur = await sousIdentiteDuServeur(expert.id, (db) =>
      conseil.exigerBudget(db, cabinet),
    ).then(
      () => null,
      (e: unknown) => e,
    );
    assert.equal(nommerLaCause(erreur).classe, "plafond_du_mois");
  });

  it("pv : un échec du modèle laisse une ligne de journal en erreur, sans le message", async () => {
    const x2 = await creerCompte(`expert2-${marque}@essai.local`, mdp);
    assert.ok(x2);
    const legalId = matriculeDEssai();
    const creer = (u: Utilisateur, kind: string, nom: string, mf: string | null) =>
      sousIdentite(u.id, async (db) => {
        const { rows } = await db.query<{ id: string }>(
          `select public.create_organization($1, $2, 'autonome', $3, 'TN', 'TND') as id`,
          [kind, nom, mf],
        );
        return rows[0]!.id;
      });
    const d2 = await creerCompte(`dirigeant2-${marque}@essai.local`, mdp);
    assert.ok(d2);
    const pme2 = await creer(d2, "pme", `PME2 ${marque}`, legalId);
    const cab2 = await creer(x2, "cabinet", `COMPTA2 ${marque}`, null);
    await sousIdentite(x2.id, (db) => identite.proposerMandat(db, cab2, legalId));
    const [p] = await sousIdentite(d2.id, (db) => identite.mandatsProposes(db, pme2));
    await sousIdentite(d2.id, (db) => identite.repondreAuMandat(db, p!.id, true));
    const pvId = await sousIdentite(x2.id, (db) =>
      collab.addPv(db, {
        cabinetTenantId: cab2,
        clientTenantId: pme2,
        at: new Date().toISOString().slice(0, 10),
        titre: "Point",
      }),
    );
    const original = globalThis.fetch;
    globalThis.fetch = (async (e: string | URL | Request, init?: RequestInit) => {
      const url = typeof e === "string" ? e : e instanceof URL ? e.href : e.url;
      if (new URL(url).hostname === "api.deepseek.com")
        return new Response("secret-client-echo", { status: 400 });
      return original(e, init);
    }) as typeof fetch;
    try {
      const r = await poserPv({ pvId, locale: "fr" }, x2);
      assert.equal(r.statut, 200);
      assert.equal(r.corps["ok"], false);
      assert.equal(r.corps["raison"], "indisponible");
      const lignes = await journalDe(cab2, "malica.pv");
      assert.ok(lignes.length >= 1);
      assert.ok(lignes.every((l) => l.status === "error"));
      const brut = JSON.stringify(
        (await admin.query(`select * from agents.agent_runs where tenant_id = $1`, [cab2])).rows,
      );
      assert.doesNotMatch(brut, /secret-client-echo/);
    } finally {
      globalThis.fetch = original;
      await admin.query(
        `update identity.organizations set archived_at = now(),
                archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[pme2, cab2]],
      );
    }
  });
});
