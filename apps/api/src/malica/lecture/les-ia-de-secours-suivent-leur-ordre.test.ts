/**
 * Les IA de secours suivent l'ordre de la tour, sur TOUTES les pièces (27 décembre 2026).
 *
 * Décision du dirigeant : Google, Claude et DeepSeek dans un seul processus, chacun à la place que
 * la tour lui donne, dès que notre lecteur échoue. Ici, une carte d'identification fiscale FICTIVE
 * dont notre lecteur n'a pas vu le matricule : qui est appelé, dans quel ordre, et ce qui s'inscrit.
 *
 * Les lecteurs et les modèles sont SIMULÉS et comptent leurs appels ; le moteur, la grille, le
 * journal et la persistance sont les vrais. R2 : un modèle ne rend qu'un EMPLACEMENT.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/les-ia-de-secours-suivent-leur-ordre.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { moteurDisponible } from "@malica/sudoku";
import pg from "pg";

import { creerCompte, type Utilisateur } from "../../auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../../db.ts";
import { matriculeDEssai } from "../../matricule-d-essai.ts";
import { executerRpc } from "../../rpc.ts";
import { attendreLeJournal } from "../../observabilite/attendre-le-journal.ts";
import { creerAppelLocal, type AppelApi } from "../appel-local.ts";

import { complete, partielle, TOKENS } from "./lectures-d-essai.ts";
import { readPieceFlow } from "./read-flow.ts";
import type { PageToken } from "./token-plan.ts";
import type { VisionRead } from "./vision.ts";

const BASE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);
type Lecteurs = NonNullable<Parameters<typeof readPieceFlow>[2]>;

/** Un matricule fictif dont la lettre de contrôle est juste, et la forme pleine de la carte. */
const MF = "0909090S/A/M/000";

function plan(lignes: readonly string[]): PageToken[] {
  const tokens: PageToken[] = [];
  lignes.forEach((ligne, i) => {
    let x = 0.1;
    for (const mot of ligne.split(" ")) {
      const l = mot.length * 0.008;
      tokens.push({
        page: 1,
        ordinal: tokens.length,
        text: mot,
        x0: x,
        y0: 0.05 + i * 0.03,
        x1: x + l,
        y1: 0.064 + i * 0.03,
      });
      x += l + 0.008;
    }
  });
  return tokens;
}
const CARTE = [
  "République Tunisienne",
  "Ministère des Finances",
  "Carte d'Identification Fiscale",
  "Raison sociale : HSB JEWELRY SUARL",
  "Adresse : 9 RUE DU JASMIN, Tunis",
  "COMMERCE DE DETAIL",
  "Activité principale",
];
/** Notre lecteur : le matricule est imprimé sans intitulé, le moteur ne le rattache à rien. */
const NOTRE = plan([...CARTE, `Cachet ${MF}`]);
/** Google : la même carte, l'intitulé lu. */
const PAR_GOOGLE = plan([...CARTE, `Matricule Fiscal : ${MF}`]);
/** Où le matricule est imprimé dans NOTRE plan. */
const EMPLACEMENT = { page: 1, ordinal: NOTRE.find((t) => t.text === MF)!.ordinal };

function lecture(tokens: PageToken[], lecteur: "paddle" | "google"): VisionRead {
  const passe = { latencyMs: 1, tokensIn: null, tokensOut: null };
  const readModel = lecteur === "paddle" ? "PP-OCR" : "google-ocr";
  return {
    tokens,
    selection: {
      issuer: null,
      document_date: null,
      currency: null,
      document_kind: null,
      lines: [],
      articles: [],
      other_charges: [],
      totals: {},
      references: {},
      overall_confidence: null,
    } as unknown as VisionRead["selection"],
    lecteur,
    paddleTente: true,
    model: readModel,
    readModel,
    selectModel: readModel,
    selectRole: "chat",
    latencyMs: 1,
    tokensIn: null,
    tokensOut: null,
    releve: passe,
    designation: passe,
    sansModele: "arret.hors_facture",
  };
}

const maillon = (rang: number, fournisseur: string, modele: string, epuise = false) => ({
  rang,
  fournisseur,
  modele,
  role: "chat",
  periode: "mois",
  plafond: 5,
  depense: epuise ? 5 : 0,
  epuise,
});

describe("les IA de secours suivent leur ordre", { skip: !(BASE && moteurDisponible()) }, () => {
  const marque = `secours-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"], max: 1 });
  let u: Utilisateur;
  let org = "";
  let chaine: { modele: string; fournisseur: string }[] = [];

  before(async () => {
    u = (await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!"))!;
    org = await sousIdentiteDuServeur(u.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
        [`Secours ${marque}`, matriculeDEssai("A", "M")],
      );
      return rows[0]!.id;
    });
    // Les deux modèles que la base donne : leur tarif est en vigueur (R8).
    chaine = (await sousIdentiteDuServeur(u.id, (db) =>
      executerRpc(db, { depot: "capture", methode: "chaineDeDesignation", args: [] }, "serveur"),
    )) as typeof chaine;
  });
  after(async () => {
    await admin.query(
      `update identity.organizations set archived_at = now(),
              archived_reason = 'fixture de test automatisé' where id = $1`,
      [org],
    );
    await admin.end();
    await fermerLePool();
  });

  let n = 0;
  /** Lire la carte ; rend qui a été appelé, dans l'ordre, et ce que la base a gardé. */
  async function lire(o: {
    google?: { rang: number; lit?: PageToken[] | VisionRead | null; restantes?: number };
    claude?: "trouve" | "rien" | "panne" | "epuise";
    deepseek?: "trouve" | "rien" | "panne";
    premiere?: PageToken[] | VisionRead;
    /** La fiche du dossier, quand l'essai la compare à la carte. */
    fiche?: { raisonSociale: string; identifiantFiscal: string };
  }) {
    n += 1;
    const { id } = (await sousIdentiteDuServeur(u.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "enregistrer",
          args: [
            {
              tenantId: org,
              source: "photo",
              vis: "entite",
              idempotencyKey: `${marque}-${n}`,
              contentType: "image/jpeg",
              pageCount: 1,
            },
          ],
        },
        "serveur",
      ),
    )) as { id: string };
    const appels: string[] = [];
    const persistees: string[] = [];
    const enLecture = (lu: PageToken[] | VisionRead, lecteur: "paddle" | "google") =>
      Array.isArray(lu) ? lecture(lu, lecteur) : { ...lu, lecteur };
    const reelle = creerAppelLocal((t) => sousIdentite(u.id, t));
    const api: AppelApi = {
      ...reelle,
      contenu: async () => ({ octets: new Uint8Array([1, 2, 3]), type: "image/jpeg" }),
      rpc: async <T>(depot: string, m: string, args?: unknown[]): Promise<T> => {
        if (m === "chaineDeDesignation")
          return [
            maillon(1, chaine[0]!.fournisseur, chaine[0]!.modele, o.claude === "epuise"),
            maillon(2, chaine[1]!.fournisseur, chaine[1]!.modele),
          ] as T;
        if (m === "persisterLecture") persistees.push((args![0] as { mode: string }).mode);
        const r = await reelle.rpc<T>(depot, m, args);
        if (m !== "contexteLecture") return r;
        return {
          ...(r as object),
          ...(o.fiche ? { dossier: { ...(r as { dossier: object }).dossier, ...o.fiche } } : {}),
          envoi: "texte_et_image",
          google: o.google
            ? {
                url: "https://eu-documentai.googleapis.com/v1/essai:process",
                modele: "google-ocr",
                delai_ms: 1000,
                rang: o.google.rang,
                restantes: o.google.restantes ?? 10,
              }
            : null,
        } as T;
      },
    };
    const lecteurs: Lecteurs = {
      secondLecteurDisponible: () => false,
      visionDisponible: () => false,
      lire: async (p) => {
        if (!p.sansPaddle) {
          appels.push("notre lecteur");
          const premiere = enLecture(o.premiere ?? NOTRE, "paddle");
          // Une facture sans preuve : la chaîne donne son tour à Google (`vision.ts`).
          if (o.premiere && !Array.isArray(o.premiere)) await p.autreLecteur?.relire(premiere);
          return premiere;
        }
        appels.push("google");
        if (!o.google?.lit) throw new Error("Google en panne");
        return enLecture(o.google.lit, "google");
      },
      designer: async (m, invite) => {
        const qui = m.modele === chaine[0]!.modele ? "claude" : "deepseek";
        appels.push(qui);
        assert.ok(invite.user.includes("matricule_fiscal_complet"), "le champ qui manque");
        assert.ok(!invite.user.includes("raison_sociale —"), "jamais un champ déjà lu");
        const fait = o[qui];
        if (fait === "panne") throw new Error(`${qui} en panne`);
        return {
          answer: JSON.stringify({
            matricule_fiscal_complet: fait === "trouve" ? EMPLACEMENT : null,
          }),
          tokensIn: 1000,
          tokensOut: 20,
          latencyMs: 5,
        };
      },
    };
    await readPieceFlow(api, id, lecteurs);
    const { rows } = await admin.query<{ champ: string; valeur: string; statut: string }>(
      `select champ_code as champ, valeur, statut from capture.champs_lus
        where piece_id = $1 and valeur is not null`,
      [id],
    );
    const lu = (champ: string) => rows.find((r) => r.champ === champ) ?? null;
    const journal = await admin.query<{ model: string; status: string; tokens_in: number | null }>(
      `select model, status, tokens_in from agents.agent_runs where piece_id = $1`,
      [id],
    );
    return {
      appels,
      matricule: lu("matricule_fiscal_complet"),
      nom: lu("raison_sociale"),
      journal: journal.rows,
      persistees,
      /** Ce que le journal dit de la comparaison des deux lectures. */
      comparaison: async () => {
        const { detail } = await attendreLeJournal(async () => {
          const { rows: etapes } = await admin.query<{ detail: Record<string, unknown> }>(
            `select detail from observabilite.diagnostic_piece($1) where etape = 'rattrapage'`,
            [id],
          );
          return etapes.find((e) => e.detail["declenche"] === true);
        }, "la comparaison des deux lectures");
        return detail;
      },
    };
  }

  it("Google en premier, et il trouve : aucun modèle n'est appelé, la valeur est à vérifier", async () => {
    const r = await lire({ google: { rang: 1, lit: PAR_GOOGLE }, claude: "trouve" });
    assert.deepEqual(r.appels, ["notre lecteur", "google"]);
    assert.equal(r.matricule?.valeur, MF);
    assert.equal(r.matricule?.statut, "signale", "lue par Google seul : jamais affirmée");
  });

  it("la fiche du dossier confirme ce que Google a lu : le nom perd ses points, rien n'est à vérifier", async () => {
    const lit = PAR_GOOGLE.map((t) => (t.text === "JEWELRY" ? { ...t, text: "JEW.E.LRY" } : t));
    const fiche = { raisonSociale: "Hsb Jewelry Suarl", identifiantFiscal: MF };
    const r = await lire({ google: { rang: 1, lit }, fiche });
    assert.deepEqual([r.nom?.valeur, r.nom?.statut], ["HSB JEWELRY SUARL", "conforme"]);
    assert.deepEqual([r.matricule?.valeur, r.matricule?.statut], [MF, "conforme"]);

    const autre = await lire({
      google: { rang: 1, lit },
      fiche: { raisonSociale: "Une Autre Societe", identifiantFiscal: "0000001A/A/M/000" },
    });
    assert.deepEqual([autre.nom?.valeur, autre.nom?.statut], ["HSB JEW.E.LRY SUARL", "signale"]);
    assert.deepEqual([autre.matricule?.valeur, autre.matricule?.statut], [MF, "signale"]);
  });

  it("Google en panne : Claude prend le relais, sa dépense est au journal", async () => {
    const r = await lire({ google: { rang: 1, lit: null }, claude: "trouve" });
    assert.deepEqual(r.appels, ["notre lecteur", "google", "claude"]);
    assert.deepEqual([r.matricule?.valeur, r.matricule?.statut], [MF, "signale"]);
    assert.ok(
      r.journal.some((j) => j.model === chaine[0]!.modele && Number(j.tokens_in) === 1000),
      "ce que Claude a coûté se compte sur son budget",
    );
  });

  it("Google sans page ce mois-ci : il n'est pas appelé", async () => {
    const r = await lire({
      google: { rang: 1, lit: PAR_GOOGLE, restantes: 0 },
      claude: "trouve",
    });
    assert.deepEqual(r.appels, ["notre lecteur", "claude"]);
  });

  it("Google en deuxième : Claude d'abord, Google seulement s'il ne trouve pas", async () => {
    const trouve = await lire({ google: { rang: 2, lit: PAR_GOOGLE }, claude: "trouve" });
    assert.deepEqual(trouve.appels, ["notre lecteur", "claude"]);
    const rien = await lire({
      google: { rang: 2, lit: PAR_GOOGLE },
      claude: "rien",
      deepseek: "trouve",
    });
    assert.deepEqual(rien.appels, ["notre lecteur", "claude", "google"]);
    assert.equal(rien.matricule?.valeur, MF);
  });

  it("Google en troisième : après Claude au budget épuisé et DeepSeek en panne", async () => {
    const r = await lire({
      google: { rang: 3, lit: PAR_GOOGLE },
      claude: "epuise",
      deepseek: "panne",
    });
    assert.deepEqual(r.appels, ["notre lecteur", "deepseek", "google"]);
    assert.equal(r.matricule?.valeur, MF);
  });

  it("personne ne trouve : la première lecture reste, sans matricule inventé", async () => {
    const r = await lire({
      google: { rang: 1, lit: NOTRE },
      claude: "rien",
      deepseek: "rien",
    });
    assert.deepEqual(r.appels, ["notre lecteur", "google", "claude", "deepseek"]);
    assert.equal(r.matricule, null);
  });

  it("notre lecteur a tout lu : aucune IA n'est appelée", async () => {
    const r = await lire({
      premiere: PAR_GOOGLE,
      google: { rang: 1, lit: PAR_GOOGLE },
      claude: "trouve",
    });
    assert.deepEqual(r.appels, ["notre lecteur"]);
    assert.equal(r.matricule?.valeur, MF);
  });

  /* La même facture : prouvée par ses totaux, ou non (une TVA mal relevée, un HT sans libellé). */
  const autrement = (texte: string, par: string) =>
    TOKENS.map((t) => (t.text === texte ? { ...t, text: par } : t));
  const TVA_FAUSSE = autrement("190.000", "195.25");
  const SANS_LIBELLE = autrement("Total HT", "Divers");
  const COMPARAISONS = [
    {
      quoi: "prouvée, mais moins complète que la première : écartée",
      premiere: complete("PP-OCR", TVA_FAUSSE),
      lit: partielle("google-ocr"),
      gardee: false,
      qualites: [2, 1],
    },
    {
      quoi: "prouvée, à qualité égale : gardée",
      premiere: partielle("PP-OCR", SANS_LIBELLE),
      lit: partielle("google-ocr"),
      gardee: true,
      qualites: [1, 1],
    },
    {
      quoi: "bien plus complète, mais non prouvée : écartée",
      premiere: partielle("PP-OCR", TVA_FAUSSE),
      lit: complete("google-ocr", SANS_LIBELLE),
      gardee: false,
      qualites: [0, 3],
    },
  ];
  for (const { quoi, premiere, lit, gardee, qualites } of COMPARAISONS)
    it(`une facture relue par Google, ${quoi}`, async () => {
      const r = await lire({ premiere, google: { rang: 1, lit } });
      assert.deepEqual(r.appels, ["notre lecteur", "google"]);
      assert.deepEqual(r.persistees, [gardee ? "google-ocr" : "PP-OCR"]);
      const c = await r.comparaison();
      assert.deepEqual(
        [c["qualite_avant"], c["qualite_apres"], c["retenue"]],
        [...qualites, gardee],
      );
    });

  it("un type reconnu ne cède pas à une facture prouvée : ce qu'il a lu reste", async () => {
    const r = await lire({
      google: { rang: 1, lit: complete("google-ocr") },
      claude: "rien",
      deepseek: "rien",
    });
    assert.deepEqual(r.persistees, ["PP-OCR"]);
    assert.equal(r.nom?.valeur, "HSB JEWELRY SUARL");
    assert.equal((await r.comparaison())["retenue"], false);
  });

  it("Google en panne sur une facture : la première lecture est gardée", async () => {
    const premiere = complete("PP-OCR", TVA_FAUSSE);
    const r = await lire({ premiere, google: { rang: 1, lit: null } });
    assert.deepEqual(r.persistees, ["PP-OCR"]);
    assert.equal((await r.comparaison())["qualite_avant"], 2);
  });

  it("Google éteint : une facture non prouvée ne l'appelle jamais", async () => {
    const r = await lire({ premiere: complete("PP-OCR", TVA_FAUSSE) });
    assert.deepEqual(r.appels, ["notre lecteur"]);
    assert.deepEqual(r.persistees, ["PP-OCR"]);
  });
});
