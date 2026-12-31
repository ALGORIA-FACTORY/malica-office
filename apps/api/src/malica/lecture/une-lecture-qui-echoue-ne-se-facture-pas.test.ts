/**
 * Une lecture qui échoue ne se facture pas — et une lecture rendue se facture
 * une fois.
 *
 * C'est le seul endroit de la livraison où une erreur coûte de l'argent réel :
 * une lecture comptée qui n'a rien rendu est un prélèvement sans contrepartie,
 * une lecture rendue et non comptée est un service offert à l'insu de tous.
 *
 * Cette épreuve n'éprouve PAS le plafond (voir `facturation/le-plafond-*`) : elle
 * éprouve le BRANCHEMENT — que `readPieceFlow` interroge la base avant le
 * premier appel payant, et ne compte qu'une lecture arrivée à son terme.
 *
 * Les deux organes payants sont des faux qui comptent leurs appels ; tout le
 * reste (contexte, persistance, analyse, compteur) est la vraie base. Le
 * décor des 65 lectures déjà comptées est monté sous `postgres` : seule
 * `lecture_consommer` écrit pour un utilisateur.
 *
 * R7 : `facturation.lectures` est en ajout seul ; les organisations d'essai
 * s'archivent, elles ne se suppriment pas.
 */
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, emettreJeton, type Utilisateur } from "../../auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../../db.ts";
import { executerRpc } from "../../rpc.ts";
import { VERSION_DU_LANGAGE } from "../../fabrique/recette.ts";
import { PanneFournisseur } from "../../fabrique/travaux-execution.ts";
import { askMalica } from "../conseil/ask.ts";
import { simulerLesFournisseurs } from "../conseil/fournisseurs-simules.ts";
import { creerAppelLocal, type AppelApi } from "../appel-local.ts";

import { googleDEssai } from "./lectures-d-essai.ts";
import { registre } from "./lectures-en-cours.ts";
import { LectureRefusee, readPieceFlow } from "./read-flow.ts";
import type { PageToken } from "./token-plan.ts";
import type { VisionRead, VisionSelection } from "./vision.ts";

import { matriculeDEssai } from "../../matricule-d-essai.ts";
import { identite } from "../../depots/identite.ts";
import { ouvrirLOffreEnBase } from "../../facturation/ouvrir-une-offre.ts";
const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

type Lecteurs = NonNullable<Parameters<typeof readPieceFlow>[2]>;

const jeton = (ordinal: number, text: string): PageToken => ({
  page: 1,
  ordinal,
  text,
  x0: 0.1,
  y0: 0.1 + ordinal / 100,
  x1: 0.3,
  y1: 0.12 + ordinal / 100,
});

const ref = (ordinal: number) => ({ page: 1, ordinal });

const TOKENS: PageToken[] = [
  jeton(0, "ATLAS DISTRIBUTION"),
  jeton(1, "02/09/2026"),
  jeton(2, "1000.000"),
  jeton(3, "190.000"),
  jeton(4, "1190.000"),
  // Le libellé du HT, sur sa rangée, à gauche : le sudoku ne prouve pas un total HT qui ne
  // porte pas son libellé (décision du 2 novembre 2026).
  { page: 1, ordinal: 6, text: "Total HT", x0: 0.0, y0: 0.12, x1: 0.09, y1: 0.14 },
];

/** Une facture que le contrat accepte en entier : extract.v1. */
function lectureComplete(readModel: string): VisionRead {
  const selection = {
    issuer: ref(0),
    document_date: ref(1),
    currency: "TND",
    document_kind: "facture_achat",
    lines: [
      {
        label: "Marchandises",
        tax_code: "TVA_19",
        base_ht: ref(2),
        vat_amount: ref(3),
        ttc: ref(4),
      },
    ],
    articles: [],
    other_charges: [],
    totals: { base_ht: ref(2), vat: ref(3), ttc: ref(4) },
    references: {},
    overall_confidence: 0.9,
  } as unknown as VisionSelection;
  return lecture(readModel, selection);
}

/** Une facture dont l'émetteur n'est pas désigné : le contrat sort partiel. */
function lecturePartielle(readModel: string): VisionRead {
  const complete = lectureComplete(readModel);
  return lecture(readModel, { ...complete.selection, issuer: null, document_date: null });
}

function lecture(readModel: string, selection: VisionSelection): VisionRead {
  const passe = { latencyMs: 1, tokensIn: null, tokensOut: null };
  return {
    tokens: TOKENS,
    selection,
    lecteur:
      readModel === "pdf-text" ? "pdf-text" : readModel.includes("PP-OCR") ? "paddle" : "vision",
    paddleTente: false,
    model: readModel,
    readModel,
    selectModel: readModel,
    selectRole: "chat",
    latencyMs: 2,
    tokensIn: null,
    tokensOut: null,
    releve: passe,
    designation: passe,
  };
}

/** Des lecteurs qui comptent leurs appels, et rendent ce qu'on leur donne. */
function lecteurs(
  reponses: Array<() => VisionRead>,
  secondDisponible = true,
): Lecteurs & { appels: number } {
  const l = {
    appels: 0,
    lire: async () => {
      const suivante = reponses[l.appels];
      l.appels += 1;
      if (!suivante) throw new Error("appel de modèle imprévu");
      return suivante();
    },
    secondLecteurDisponible: () => secondDisponible,
    ...(secondDisponible ? { google: googleDEssai() } : {}),
  };
  return l;
}

/** Des lecteurs qu'aucune lecture ne doit jamais atteindre. */
function lecteursInterdits(): Lecteurs & { appels: number } {
  const l = {
    appels: 0,
    lire: async (): Promise<VisionRead> => {
      l.appels += 1;
      throw new Error("un modèle payant a été appelé alors que la lecture était refusée");
    },
    secondLecteurDisponible: () => {
      l.appels += 1;
      return true;
    },
  };
  return l;
}

describe("une lecture qui échoue ne se facture pas", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `compteur-${Date.now()}`;
  let u: Utilisateur;
  let orgLibre = "";
  let orgPleine = "";
  const cabinets: string[] = [];
  let base = "";
  let arret: (() => Promise<void>) | null = null;

  const admin = new pg.Pool({
    connectionString: process.env["DATABASE_URL_ADMIN"],
    max: 1,
  });

  /** L'API réelle, sauf le contenu : la pièce n'a pas d'octets sur disque. */
  function apiDEssai(surcharges: Partial<AppelApi> = {}, qui = u.id): AppelApi {
    return {
      ...creerAppelLocal((t) => sousIdentite(qui, t)),
      contenu: async () => ({ octets: new Uint8Array([1, 2, 3]), type: "image/jpeg" }),
      ...surcharges,
    };
  }

  /** Une API dont l'appel `depot.methode` lève, le reste étant réel. */
  function apiQuiLeveSur(methode: string): AppelApi {
    const reelle = apiDEssai();
    return {
      ...reelle,
      rpc: (depot, m, args) =>
        m === methode ? Promise.reject(new Error(`${m} refusée`)) : reelle.rpc(depot, m, args),
    };
  }

  /**
   * L'API réelle, le sudoku en observation. Depuis le 1er novembre 2026 le pack le
   * branche par défaut, et une pièce qu'il prouve n'est plus relue : les épreuves du
   * rattrapage le remettent en observation, comme un cabinet peut le faire.
   */
  function apiEnObservation(): AppelApi {
    const reelle = apiDEssai();
    return {
      ...reelle,
      rpc: async <T>(depot: string, m: string, args?: unknown[]): Promise<T> => {
        const r = await reelle.rpc<T>(depot, m, args);
        return m === "contexteSudoku" ? ({ ...(r as object), mode: "observe" } as T) : r;
      },
    };
  }

  async function deposer(tenantId: string, cle: string, vis: "personnel" | "partage") {
    const p = (await sousIdentiteDuServeur(u.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "enregistrer",
          args: [
            {
              tenantId,
              source: "photo",
              vis,
              idempotencyKey: `${marque}-${cle}`,
              contentType: "image/jpeg",
              pageCount: 1,
            },
          ],
        },
        "serveur",
      ),
    )) as { id: string };
    return p.id;
  }

  async function compter(pieceId: string): Promise<number> {
    const { rows } = await admin.query<{ n: string }>(
      "select count(*) as n from facturation.lectures where piece_id = $1",
      [pieceId],
    );
    return Number(rows[0]!.n);
  }

  async function verdictDeLaBase(pieceId: string) {
    return sousIdentiteDuServeur(u.id, async (db) => {
      const { rows } = await db.query<{ v: { autorisee: boolean; motif: string } }>(
        "select public.lecture_autorisee($1) as v",
        [pieceId],
      );
      return rows[0]!.v;
    });
  }

  async function nouvelleOrganisation(nom: string, proprietaire = u.id): Promise<string> {
    return sousIdentiteDuServeur(proprietaire, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome',
                                           '${matriculeDEssai("A", "M")}', 'TN', 'TND') as id`,
        [nom],
      );
      return rows[0]!.id;
    });
  }

  // Une société naît avec sa licence (Basic d'office) : on la retrouve, on ne
  // l'invente pas.
  async function licencier(tenantId: string): Promise<string> {
    const { rows } = await admin.query<{ id: string }>(
      "select licence_id as id from facturation.licence_organisations where tenant_id = $1",
      [tenantId],
    );
    assert.ok(rows[0], "la société est née sans licence");
    return rows[0]!.id;
  }

  before(async () => {
    const c = await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(c);
    u = c;

    // La vraie application : un refus se juge sur ce que le réseau en voit.
    const { app } = await import("../../app.ts");
    const serveur = app.listen(0);
    await new Promise((resoudre) => serveur.once("listening", resoudre));
    base = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;
    arret = () => new Promise<void>((resoudre) => serveur.close(() => resoudre()));

    orgLibre = await nouvelleOrganisation(`Compteur libre ${marque}`);
    await licencier(orgLibre);

    // Une organisation au plafond : toutes ses lectures déjà comptées. Le droit
    // n'est pas écrit ici — la base le connaît (`droits_v`) ; on remplit jusqu'à
    // ce qu'elle dise non, puis on le vérifie dans l'épreuve.
    // Deux sociétés, deux licences : depuis le 15 novembre 2026, une offre à une
    // société n'en accueille pas une seconde (20261228110000). La société au plafond
    // naît donc chez un second propriétaire, avec SA licence ; il passe à l'offre
    // qui ouvre des places (la vraie porte), et le compte de l'épreuve y entre comme
    // dirigeant : les deux compteurs restent séparés.
    const second = await creerCompte(`${marque}-plein@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(second);
    orgPleine = await nouvelleOrganisation(`Compteur plein ${marque}`, second.id);
    await ouvrirLOffreEnBase(second.id, orgPleine, "team");
    await admin.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
      [orgPleine, u.id],
    );
    const licencePleine = await licencier(orgPleine);
    await admin.query(
      `with neuves as (
         insert into capture.pieces
           (tenant_id, vis, source, storage_path, status, idempotency_key, created_by)
         select $1, 'partage', 'photo', 'q/' || i, 'lue', $3 || '-deja-' || i, $2
           from generate_series(1, (select lectures_droit from facturation.droits_v
                                   where licence_id = $4)) as i
         returning id
       )
       insert into facturation.lectures (tenant_id, licence_id, piece_id, periode, consommee_par)
       select $1, $4, id, date_trunc('month', current_date)::date, $2 from neuves`,
      [orgPleine, u.id, marque, licencePleine],
    );
  });

  after(async () => {
    await admin.query(
      `update identity.organizations set archived_at = now(),
              archived_reason = 'fixture de test automatisé' where id = any($1)`,
      [[orgLibre, orgPleine, ...cabinets]],
    );
    if (arret) await arret();
    await admin.end();
    await fermerLePool();
  });

  it("une lecture qui lève (modèle indisponible) ne laisse aucune ligne", async () => {
    const piece = await deposer(orgLibre, "modele-en-panne", "partage");
    const modele = lecteurs([
      () => {
        throw new Error("modèle indisponible");
      },
    ]);

    await assert.rejects(readPieceFlow(apiDEssai(), piece, modele), /modèle indisponible/);

    assert.equal(modele.appels, 1, "le modèle a bien été tenté");
    assert.equal(await compter(piece), 0, "rien n'a été rendu, rien n'est compté");
  });

  it("une persistance refusée ne laisse aucune ligne : le compteur vient APRÈS", async () => {
    const piece = await deposer(orgLibre, "persistance-refusee", "partage");
    const modele = lecteurs([() => lectureComplete("pdf-text")]);

    await assert.rejects(
      readPieceFlow(apiQuiLeveSur("persisterLecture"), piece, modele),
      /persisterLecture refusée/,
    );

    assert.equal(modele.appels, 1, "le modèle a été payé, et c'est ce que l'ordre protège");
    assert.equal(await compter(piece), 0, "mais la personne n'a rien reçu");
  });

  it("une analyse qui lève après la persistance ne laisse aucune ligne non plus", async () => {
    const piece = await deposer(orgLibre, "analyse-refusee", "partage");
    const modele = lecteurs([() => lectureComplete("pdf-text")]);

    await assert.rejects(
      readPieceFlow(apiQuiLeveSur("analyser"), piece, modele),
      /analyser refusée/,
    );

    assert.equal(await compter(piece), 0, "le comptage est le dernier geste avant de rendre");
  });

  it("une lecture qui aboutit laisse exactement une ligne", async () => {
    const piece = await deposer(orgLibre, "aboutie", "partage");
    const modele = lecteurs([() => lectureComplete("pdf-text")]);

    const rendu = await readPieceFlow(apiDEssai(), piece, modele);

    assert.equal(rendu.contract, "extract.v1", "le décor est bien une lecture complète");
    assert.equal(modele.appels, 1);
    assert.equal(await compter(piece), 1);
  });

  it("une recette en observation s'exécute après la lecture, et n'y change rien", async () => {
    const piece = await deposer(orgLibre, "observee", "partage");
    const reelle = apiDEssai();
    const inscrites: Array<Record<string, unknown>> = [];
    const api: AppelApi = {
      ...reelle,
      rpc: async <T>(depot: string, m: string, args?: unknown[]): Promise<T> => {
        if (m === "inscrireExecution") {
          inscrites.push(args![0] as Record<string, unknown>);
          return undefined as T;
        }
        const r = await reelle.rpc<T>(depot, m, args);
        if (m !== "contexteDeDesignation") return r;
        // Le format est reconnu (ses exemples sont la pièce même), mais sa recette ne vaut rien.
        const version = {
          versionId: "observee",
          recetteId: "recette",
          rang: 1,
          libelle: "épreuve",
          etat: "observation",
          definition: {},
          plansDApprentissage: [TOKENS, TOKENS],
        };
        return { ...(r as object), versions: [version] } as T;
      },
    };
    const lu = await readPieceFlow(api, piece, lecteurs([() => lectureComplete("pdf-text")]));
    assert.equal(lu.valid, true);
    assert.equal(inscrites.length, 1);
    assert.equal(inscrites[0]!["issue"], "echec");
    assert.deepEqual(inscrites[0]!["comparaison"], {});
  });

  it("le rattrapage lit deux fois mais ne compte qu'une lecture", async () => {
    const piece = await deposer(orgLibre, "rattrapee", "partage");
    const modele = lecteurs([
      () => lecturePartielle("google-ocr"),
      () => lectureComplete("PP-OCR"),
    ]);

    const rendu = await readPieceFlow(apiEnObservation(), piece, modele);

    assert.equal(modele.appels, 2, "la pièce a bien été relue par l'autre lecteur");
    assert.equal(rendu.contract, "extract.v1", "et c'est la seconde lecture qui a été retenue");
    assert.equal(await compter(piece), 1, "une pièce lue, une lecture comptée — jamais deux");
  });

  it("un rattrapage qui échoue garde la première lecture, et la compte une fois", async () => {
    // Audit du 24 octobre 2026 : seule une `PanneFournisseur` était épargnée.
    // Une erreur ordinaire du second lecteur (clé absente, réponse tronquée)
    // faisait échouer TOUTE la lecture, la première comprise.
    const piece = await deposer(orgLibre, "rattrapage-en-echec", "partage");
    const modele = lecteurs([
      () => lecturePartielle("PP-OCR"),
      () => {
        throw new Error("lecteur Google absent : la pièce ne peut pas être lue");
      },
    ]);

    const rendu = await readPieceFlow(apiEnObservation(), piece, modele);

    assert.equal(modele.appels, 2, "le rattrapage a bien été tenté");
    assert.equal(rendu.contract, "extract.v1.partiel", "la première lecture est rendue");
    assert.equal(await compter(piece), 1, "et elle est comptée, puisqu'elle a été rendue");
  });

  it("branché par défaut : une pièce prouvée n'attend pas l'autre lecteur", async () => {
    // Décision du dirigeant, 1er novembre 2026 : le pack branche le sudoku. La
    // pièce que ses preuves tiennent n'est pas relue — c'est le gain mesuré
    // (5,8 s au lieu de 19,5 s), et la lecture reste comptée une fois.
    const piece = await deposer(orgLibre, "prouvee-sans-rattrapage", "partage");
    // lue par l'OCR : les sommes d'un lecteur génératif ne prouvent pas seules (ci-dessous)
    const modele = lecteurs([
      () => lecturePartielle("PP-OCR"),
      () => lectureComplete("google-ocr"),
    ]);

    await readPieceFlow(apiDEssai(), piece, modele);

    assert.equal(modele.appels, 1, "l'autre lecteur n'a pas été appelé");
    assert.equal(await compter(piece), 1);
  });

  it("un lecteur génératif ne prouve pas seul : sa pièce attend l'autre lecteur", async () => {
    // Banc Qwen du 8 novembre 2026 : un modèle de vision répète la même erreur de chiffre
    // dans le HT, la TVA et le TTC, et les sommes ferment. Sans le montant en lettres qui
    // vérifie le total, sa lecture n'est pas prouvée : l'OCR la reprend.
    const piece = await deposer(orgLibre, "generatif-rattrape", "partage");
    const modele = lecteurs([
      () => lecturePartielle("google-ocr"),
      () => lectureComplete("PP-OCR"),
    ]);

    await readPieceFlow(apiDEssai(), piece, modele);

    assert.equal(modele.appels, 2, "l'autre lecteur a été appelé");
    assert.equal(await compter(piece), 1);
  });

  it("le lecteur qui vient de lire ne relit jamais : le modèle de vision seul ne se rattrape pas", async () => {
    const piece = await deposer(orgLibre, "vision-seule", "partage");
    const modele = lecteurs([() => lecturePartielle("google-ocr")], false);

    const rendu = await readPieceFlow(apiDEssai(), piece, modele);

    assert.equal(modele.appels, 1, "aucun second appel payant pour la même réponse");
    assert.equal(rendu.contract, "extract.v1.partiel");
  });

  /*
   * ============================ CE QUI NE SE FACTURE PAS SE COMPTE QUAND MÊME (25 décembre 2026)
   *
   * Le client ne paie que ce qui lui est rendu ; le fournisseur, lui, facture chaque appel. Les
   * plafonds lisent `agents.agent_runs` : une lecture écartée ou échouée y manquait.
   */
  const VISION = "gemini-3.5-flash-lite";
  const paye = (l: VisionRead, jetons: number): VisionRead => ({
    ...l,
    readModel: VISION,
    selectModel: "deepseek-chat",
    releve: { latencyMs: 1, tokensIn: jetons, tokensOut: 1 },
    designation: { latencyMs: 1, tokensIn: jetons + 1, tokensOut: 1 },
  });
  /** Les lignes payées du journal d'une pièce : agent, état, jetons d'entrée. */
  async function payees(pieceId: string): Promise<string[]> {
    const { rows } = await admin.query<{ l: string }>(
      `select agent || ' ' || status || ' ' || tokens_in as l from agents.agent_runs
        where piece_id = $1 and tokens_in is not null order by tokens_in`,
      [pieceId],
    );
    return rows.map((r) => r.l);
  }
  /** Un lecteur qui paie un appel perdu (`jetons`) avant de rendre, ou de tomber. */
  const avecUnPerdu = (l: Lecteurs, jetons: number): Lecteurs => ({
    ...l,
    lire: async (p) => {
      await p.depense
        ?.payer({ organe: "designation", modele: "claude-sonnet-5-5", role: "chat" }, async (u) => {
          u({ tokensIn: jetons, tokensOut: 1 });
          throw new Error("coupée");
        })
        .catch(() => undefined);
      return l.lire(p);
    },
  });

  it("un rattrapage écarté se journalise à part, sans doubler la lecture retenue", async () => {
    const piece = await deposer(orgLibre, "cout-ecarte", "partage");
    const modele = lecteurs([
      () => paye(lecturePartielle("google-ocr"), 100),
      () => paye(lecturePartielle("PP-OCR"), 200),
    ]);
    const rendu = await readPieceFlow(apiEnObservation(), piece, modele);
    assert.equal(modele.appels, 2);
    assert.deepEqual(await payees(piece), [
      "malica.lecture.releve ok 100",
      "malica.lecture.designation ok 101",
      "malica.lecture.releve.ecartee ok 200",
      "malica.lecture.designation.ecartee ok 201",
    ]);
    assert.deepEqual(
      rendu.journal?.map((j) => j.agent),
      ["malica.lecture.releve", "malica.lecture.designation"],
      "la lecture rendue ne dit que les siennes",
    );
    assert.equal(await compter(piece), 1, "le client ne paie qu'une lecture");
  });

  it("une lecture qui tombe après des appels payés les journalise, et ne se facture pas", async () => {
    const perdue = await deposer(orgLibre, "cout-lecteur-tombe", "partage");
    await assert.rejects(
      readPieceFlow(
        apiDEssai(),
        perdue,
        avecUnPerdu(
          lecteurs([
            () => {
              throw new Error("modèle indisponible");
            },
          ]),
          300,
        ),
      ),
      /modèle indisponible/,
    );
    assert.deepEqual(await payees(perdue), ["malica.lecture.designation.perdu error 300"]);
    assert.equal(await compter(perdue), 0);

    const refusee = await deposer(orgLibre, "cout-persistance-refusee", "partage");
    await assert.rejects(
      readPieceFlow(
        apiQuiLeveSur("persisterLecture"),
        refusee,
        lecteurs([() => paye(lectureComplete("PP-OCR"), 400)]),
      ),
      /persisterLecture refusée/,
    );
    assert.deepEqual(await payees(refusee), [
      "malica.lecture.releve.ecartee ok 400",
      "malica.lecture.designation.ecartee ok 401",
    ]);
    assert.equal(await compter(refusee), 0);
  });

  it("un échec APRÈS le journal n'inscrit pas la dépense deux fois", async () => {
    const piece = await deposer(orgLibre, "cout-une-fois", "partage");
    await assert.rejects(
      readPieceFlow(
        apiQuiLeveSur("analyser"),
        piece,
        avecUnPerdu(lecteurs([() => paye(lectureComplete("PP-OCR"), 500)]), 499),
      ),
      /analyser refusée/,
    );
    assert.deepEqual(await payees(piece), [
      "malica.lecture.designation.perdu error 499",
      "malica.lecture.releve ok 500",
      "malica.lecture.designation ok 501",
    ]);
  });

  it("une pièce déjà lue est refusée AVANT tout modèle, et reste comptée une fois", async () => {
    const piece = await deposer(orgLibre, "relue", "partage");
    await readPieceFlow(apiDEssai(), piece, lecteurs([() => lectureComplete("pdf-text")]));
    assert.equal(await compter(piece), 1);

    /*
     * Avant la ronde de correction 1, la base répondait `relecture_gratuite`
     * (autorisée) ; le modèle était appelé et PAYÉ, puis la persistance
     * refusait la seconde lecture (R7) : « cette pièce a déjà été lue ».
     * Dépense sans résultat. La porte dit désormais non avant le modèle.
     */
    const attendu = await verdictDeLaBase(piece);
    assert.equal(attendu.autorisee, false);
    assert.equal(attendu.motif, "piece_deja_lue");
    const modele = lecteursInterdits();

    await assert.rejects(readPieceFlow(apiDEssai(), piece, modele), (e: unknown) => {
      assert.ok(e instanceof LectureRefusee);
      assert.equal(e.motif, attendu.motif, "le motif de la base, mot pour mot");
      return true;
    });

    assert.equal(modele.appels, 0, "aucun appel payant");
    assert.equal(await compter(piece), 1, "toujours une seule lecture comptée");
  });

  it("un refus d'arrière-plan s'inscrit : le motif de la base reste lisible, la capture intacte", async () => {
    const piece = await deposer(orgPleine, "arriere-plan", "partage");
    const attendu = await verdictDeLaBase(piece);
    assert.equal(attendu.autorisee, false);
    const jeton = emettreJeton(u, new Date());

    // Ce que fait la file hors ligne : la lecture part sans qu'on l'attende.
    const reponse = await fetch(`${base}/malica/lectures/${piece}?attendre=0`, {
      method: "POST",
      headers: { Authorization: `Bearer ${jeton}` },
    });
    assert.equal(reponse.status, 200, "la route répond avant la lecture, comme avant");

    /*
     * ============================ CE QU'ON ATTEND A CHANGÉ, ET C'EST LE POINT
     *
     * On attendait que la pièce quitte le REGISTRE EN MÉMOIRE. C'était le
     * seul signal qui existait, et il valait ce que vaut une promesse dans un
     * processus : rien si le processus meurt, et rien non plus tant que la
     * promesse n'a pas commencé — ce qui rendait l'attente fausse dès que la
     * lecture ne démarrait plus dans le tour de boucle de la réponse.
     *
     * Depuis le 19 octobre, l'accusé porte un `travailId` INSCRIT en base
     * avant d'être rendu, et son état se demande. C'est ce que l'écran fera,
     * et c'est donc ce que cette épreuve attend : le dernier fait du travail,
     * pas une promesse.
     */
    const { travailId } = (await reponse.json()) as { travailId: string };
    assert.ok(travailId, "l'accusé porte le travail inscrit, pas une promesse");

    const TERMINAUX = ["termine", "refuse", "en_erreur", "en_panne", "epuise", "abandonne"];
    // L'attente s'arrête à l'état terminal ; 2 400 tours (au moins deux minutes) ne bornent que le
    // cas où il n'arriverait jamais : dix secondes ne tenaient pas sur une machine chargée.
    for (let i = 0; i < 2400; i++) {
      const etat = (await sousIdentiteDuServeur(u.id, (db) =>
        executerRpc(
          db,
          { depot: "fabrique", methode: "etatDeLaLecture", args: [travailId] },
          "serveur",
        ),
      )) as { etat: string } | null;
      if (etat && TERMINAUX.includes(etat.etat)) break;
      await new Promise((resoudre) => setTimeout(resoudre, 50));
    }

    const dossier = (await sousIdentiteDuServeur(u.id, (db) =>
      executerRpc(db, { depot: "capture", methode: "dossier", args: [piece] }, "serveur"),
    )) as { lectureRefusee: { motif: string } | null; extraction: unknown };
    assert.ok(dossier.lectureRefusee, "le refus est lisible après coup, il n'est pas avalé");
    assert.equal(dossier.lectureRefusee.motif, attendu.motif, "le code de la base, mot pour mot");

    const liste = (await sousIdentiteDuServeur(u.id, (db) =>
      executerRpc(
        db,
        { depot: "capture", methode: "listAvecLecture", args: [orgPleine] },
        "serveur",
      ),
    )) as Array<{ id: string; status: string; lectureRefusee: { motif: string } | null }>;
    const ligne = liste.find((p) => p.id === piece);
    assert.ok(ligne, "la capture a réussi : la pièce existe");
    assert.equal(ligne.status, "capturee", "… et elle est seulement non lue");
    assert.equal(ligne.lectureRefusee?.motif, attendu.motif);
    assert.equal(dossier.extraction, null);
    assert.equal(await compter(piece), 0, "aucune lecture comptée");

    // Une pièce non refusée n'en porte pas.
    const autre = liste.find((p) => p.id !== piece && p.lectureRefusee === null);
    assert.ok(autre, "les pièces non refusées restent sans motif");
  });

  it("un refus de lecture est un 4xx qui porte le motif de la base", async () => {
    const lue = await deposer(orgLibre, "http-lue", "partage");
    await readPieceFlow(apiDEssai(), lue, lecteurs([() => lectureComplete("pdf-text")]));
    const privee = await deposer(orgLibre, "http-privee", "personnel");
    const auDela = await deposer(orgPleine, "http-au-dela", "partage");

    for (const piece of [lue, privee, auDela]) {
      const attendu = await verdictDeLaBase(piece);
      const reponse = await fetch(`${base}/malica/lectures/${piece}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${emettreJeton(u, new Date())}` },
      });
      const corps = (await reponse.json()) as { erreur?: string; motif?: string };

      assert.ok(
        reponse.status >= 400 && reponse.status < 500,
        `un refus n'est pas une panne : ${reponse.status}`,
      );
      assert.equal(corps.motif, attendu.motif);
      assert.equal(corps.erreur, attendu.motif, "lisible par l'écran comme par la file");
    }
  });

  it("le lecteur ne répond pas : 503 et son code, jamais « erreur interne » ni le détail", async () => {
    const piece = await deposer(orgLibre, "lecteur-muet", "partage");
    // La lecture qui tourne déjà pour cette pièce échoue comme `vision.ts` le dit : la route la rejoint.
    let echouer: (e: Error) => void = () => undefined;
    const enCours = registre().lireOuRejoindre(
      piece,
      () => new Promise((_, rejeter) => (echouer = rejeter)),
    );
    enCours.catch(() => undefined);
    const reponse = fetch(`${base}/malica/lectures/${piece}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${emettreJeton(u, new Date())}` },
    });
    await new Promise((r) => setTimeout(r, 500));
    echouer(new PanneFournisseur("lecture.lecteur_indisponible : relevé page 1 : 500 : clé"));
    const r = await reponse;
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { erreur: "lecture.lecteur_indisponible" });
  });

  it("au plafond, la chaîne s'arrête avant tout appel de modèle, avec le motif de la base", async () => {
    const piece = await deposer(orgPleine, "au-dela", "partage");
    const attendu = await verdictDeLaBase(piece);
    assert.equal(attendu.autorisee, false, "le décor est bien au plafond");
    const modele = lecteursInterdits();

    await assert.rejects(readPieceFlow(apiDEssai(), piece, modele), (e: unknown) => {
      assert.ok(e instanceof LectureRefusee);
      // Mot pour mot ce que la base a répondu : aucune retraduction ici (R4).
      assert.equal(e.motif, attendu.motif);
      assert.equal(e.message, attendu.motif);
      return true;
    });

    assert.equal(modele.appels, 0, "ni lecteur, ni second lecteur : aucun appel payant");
    assert.equal(await compter(piece), 0);
  });

  it("une pièce personnelle est refusée avec le motif de la base, sans appel de modèle", async () => {
    const piece = await deposer(orgLibre, "privee", "personnel");
    const attendu = await verdictDeLaBase(piece);
    assert.equal(attendu.autorisee, false);
    const modele = lecteursInterdits();

    await assert.rejects(readPieceFlow(apiDEssai(), piece, modele), (e: unknown) => {
      assert.ok(e instanceof LectureRefusee);
      assert.equal(e.motif, attendu.motif);
      return true;
    });

    assert.equal(modele.appels, 0);
    assert.equal(await compter(piece), 0);
  });

  /* ------------------------------------------ LE CABINET ENGAGÉ LIT POUR SON CLIENT */

  /** Un cabinet et son expert ; engagé sur `orgLibre` par le vrai chemin, si on le demande. */
  async function cabinetAvec(nom: string, engage: boolean): Promise<{ id: string; org: string }> {
    const expert = await creerCompte(`${marque}-${nom}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(expert);
    const { rows: fiche } = await admin.query<{ mf: string }>(
      "select legal_id as mf from identity.organizations where id = $1",
      [orgLibre],
    );
    const org = await sousIdentiteDuServeur(expert.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('cabinet', $1, 'mandate', null, 'TN', 'TND') as id`,
        [`Cabinet ${nom} ${marque}`],
      );
      if (engage) await identite.proposerMandat(db, rows[0]!.id, fiche[0]!.mf);
      return rows[0]!.id;
    });
    cabinets.push(org);
    if (engage)
      await sousIdentiteDuServeur(u.id, async (db) => {
        const [propose] = await identite.mandatsProposes(db, orgLibre);
        assert.ok(propose);
        await identite.repondreAuMandat(db, propose.id, true);
      });
    return { id: expert.id, org };
  }

  /** Ce que la lecture a laissé en base, table par table. */
  async function inscrit(piece: string) {
    const { rows } = await admin.query<Record<string, number>>(
      `select (select count(*)::int from capture.extractions where piece_id = $1) as lectures,
              (select count(*)::int from capture.token_plan where piece_id = $1) as jetons,
              (select count(*)::int from capture.pages_lues where piece_id = $1) as pages,
              (select count(*)::int from capture.citations where piece_id = $1) as citations,
              (select count(*)::int from capture.champs_lus where piece_id = $1) as champs,
              (select count(*)::int from capture.piece_articles where piece_id = $1) as articles,
              (select count(*)::int from capture.analyses where piece_id = $1) as analyses`,
      [piece],
    );
    return rows[0]!;
  }

  /** La même lecture complète, avec un article : la table des articles s'écrit aussi. */
  const avecUnArticle = (lue: VisionRead): VisionRead => ({
    ...lue,
    selection: {
      ...lue.selection,
      articles: [{ designation: ref(0), total_ht: ref(2) }],
    } as unknown as VisionSelection,
  });

  describe("le cabinet engagé", () => {
    let expert: { id: string; org: string };
    let collaborateur = "";

    before(async () => {
      expert = await cabinetAvec("engage", true);
      const c = await creerCompte(`${marque}-colla@essai.local`, "MotDePasseTresLong2026!");
      assert.ok(c);
      collaborateur = c.id;
      await admin.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
        [expert.org, collaborateur],
      );
      await admin.query(
        `insert into collab.assignments (cabinet_tenant_id, client_tenant_id, collaborator_id, active)
         values ($1, $2, $3, true)`,
        [expert.org, orgLibre, collaborateur],
      );
    });

    it("lit la pièce partagée de son client : tout s'inscrit comme pour un membre", async () => {
      const temoin = await deposer(orgLibre, "temoin-membre", "partage");
      await readPieceFlow(
        apiDEssai(),
        temoin,
        lecteurs([() => avecUnArticle(lectureComplete("pdf-text"))]),
      );
      const attendu = await inscrit(temoin);
      assert.equal(attendu["articles"], 1, "le décor écrit bien un article");

      for (const [qui, id] of [
        ["expert", expert.id],
        ["collaborateur affecté", collaborateur],
      ] as const) {
        const piece = await deposer(orgLibre, `cabinet-${qui}`, "partage");
        const modele = lecteurs([() => avecUnArticle(lectureComplete("pdf-text"))]);
        const rendu = await readPieceFlow(apiDEssai({}, id), piece, modele);
        assert.equal(rendu.contract, "extract.v1", qui);
        assert.equal(modele.appels, 1, qui);
        assert.deepEqual(await inscrit(piece), attendu, qui);
        const { rows } = await admin.query(
          `select l.tenant_id, l.consommee_par from facturation.lectures l where l.piece_id = $1`,
          [piece],
        );
        assert.deepEqual(rows, [{ tenant_id: orgLibre, consommee_par: id }], qui);
      }
    });

    it("sa relecture de nuit et l'exécution d'une recette s'inscrivent aussi", async () => {
      const piece = await deposer(orgLibre, "cabinet-suites", "partage");
      await readPieceFlow(
        apiDEssai({}, expert.id),
        piece,
        lecteurs([() => lectureComplete("pdf-text")]),
      );

      // La tour coupe la relecture par défaut, pour toute la base : on l'ouvre dans une
      // transaction qui se défait, et la vraie porte s'y joue sous l'identité de l'expert.
      const c = await admin.connect();
      try {
        await c.query("begin");
        await c.query(`create or replace function app.relecture_de_nuit(p_dossier uuid)
          returns numeric language sql stable security definer set search_path to ''
          as 'select 1::numeric'`);
        await c.query(
          `select set_config('request.jwt.claim.sub', $1, true),
                  set_config('malica.origine', 'serveur', true)`,
          [expert.id],
        );
        await c.query("set local role authenticated");
        const { rows } = await c.query<{ r: { deja: boolean } }>(
          `select fabrique.relecture_inscrire($1, '{"lecteur":"vision","paddleTente":false}') as r`,
          [piece],
        );
        assert.equal(rows[0]!.r.deja, false);
      } finally {
        await c.query("rollback");
        c.release();
      }

      const version = await sousIdentiteDuServeur(u.id, async (db) => {
        const { rows } = await db.query<{ v: unknown }>(
          `select fabrique.candidate_inscrire($1, $2, $2, 'organisation', $4::jsonb, $3,
                                               '{}'::jsonb, '{}'::uuid[], 'essai')`,
          [
            orgLibre,
            `format-${marque}`,
            "a".repeat(64),
            { version: VERSION_DU_LANGAGE, sens_de_lecture: "ltr", chiffres: "latins", champs: {} },
          ],
        );
        assert.equal(rows.length, 1);
        const v = await db.query<{ id: string }>(
          "select id from fabrique.recette_versions where tenant_id = $1",
          [orgLibre],
        );
        return v.rows[0]!.id;
      });
      await sousIdentiteDuServeur(expert.id, (db) =>
        db.query(
          `select fabrique.execution_inscrire($1, $2, $3, 'abstention', 'essai', 0::smallint, 1)`,
          [orgLibre, version, piece],
        ),
      );
    });

    it("une question posée sur le dossier du client se paie : elle compte dans son plafond", async () => {
      const depense = async () =>
        Number(
          (await admin.query<{ d: string }>("select app.depense_ia_du_mois($1) as d", [orgLibre]))
            .rows[0]!.d,
        );
      const simulation = simulerLesFournisseurs();
      try {
        for (const id of [expert.id, collaborateur]) {
          const avant = await depense();
          const rendu = await askMalica(apiDEssai({}, id), {
            tenantId: orgLibre,
            question: "Combien de pièces à lire ?",
            locale: "fr",
          });
          assert.ok(rendu.runId, "l'appel payé n'a laissé aucune trace");
          assert.ok((await depense()) > avant);
        }
      } finally {
        simulation.restaurer();
      }
    });

    it("rien ne s'inscrit hors du serveur : ni par la table, ni par la porte", async () => {
      const piece = await deposer(orgLibre, "cabinet-client", "partage");
      const refus = (sql: string, args: unknown[]) =>
        sousIdentite(expert.id, (db) => db.query(sql, args)).then(
          () => "accepté",
          (e: { code?: string }) => e.code,
        );
      for (const table of [
        "capture.extractions",
        "capture.token_plan",
        "capture.pages_lues",
        "capture.citations",
        "capture.champs_lus",
        "capture.piece_articles",
        "capture.analyses",
        "fabrique.executions",
        "fabrique.travaux",
      ])
        assert.equal(
          await refus(`insert into ${table} (tenant_id, piece_id) values ($1, $2)`, [
            orgLibre,
            piece,
          ]),
          "42501",
          table,
        );
      assert.equal(
        await refus(
          `select public.capture_read_persist($1, '[]', 'partial_extract.v1', '{}', '[]')`,
          [piece],
        ),
        "42501",
      );
      assert.equal((await inscrit(piece))["lectures"], 0);

      // La porte des articles efface avant de réécrire : hors du serveur, elle n'efface rien.
      await readPieceFlow(
        apiDEssai(),
        piece,
        lecteurs([() => avecUnArticle(lectureComplete("pdf-text"))]),
      );
      await refus(`select public.capture_articles_persist($1, null, null, null, '[]')`, [piece]);
      assert.equal((await inscrit(piece))["articles"], 1);
    });

    it("pièce non partagée, cabinet non engagé, mandat fini : refus AVANT le modèle", async () => {
      const etranger = await cabinetAvec("etranger", false);
      const refusee = async (piece: string, id: string, cas: string) => {
        const modele = lecteursInterdits();
        await assert.rejects(readPieceFlow(apiDEssai({}, id), piece, modele), /./, cas);
        assert.equal(modele.appels, 0, cas);
        assert.equal((await inscrit(piece))["lectures"], 0, cas);
        assert.equal(await compter(piece), 0, cas);
      };
      await refusee(await deposer(orgLibre, "cab-privee", "personnel"), expert.id, "personnelle");
      await refusee(await deposer(orgLibre, "cab-autre", "partage"), etranger.id, "non engagé");
      const finie = await deposer(orgLibre, "cab-finie", "partage");
      const finir = (fin: string) =>
        admin.query(`update identity.engagements set ends_on = ${fin} where cabinet_org_id = $1`, [
          expert.org,
        ]);
      await finir("current_date - 1");
      try {
        await refusee(finie, expert.id, "mandat fini");
      } finally {
        await finir("null");
      }
    });
  });
});
