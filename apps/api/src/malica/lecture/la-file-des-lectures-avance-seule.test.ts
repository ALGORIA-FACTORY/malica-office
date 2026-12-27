/**
 * La file des lectures avance seule : aucune pièce ne reste bloquée, ni « lue » à vide.
 *
 * Reproduit d'abord sur le coureur d'avant : 30 pièces déposées d'un coup, 20 travaux
 * exécutés, 10 « à faire » jusqu'au prochain dépôt. Ici, la vraie base et la vraie file ;
 * seul le lecteur est un faux — il compte ses appels.
 *
 *   npm run test -w @malica/api -- src/malica/lecture/la-file-des-lectures-avance-seule.test.ts
 */
import assert from "node:assert/strict";
import { after, afterEach, before, describe, it } from "node:test";
import { setTimeout as attendre } from "node:timers/promises";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  type Personne,
  type SocieteDEssai,
} from "../../circuit-d-essai.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../../db.ts";
import { fabrique } from "../../depots/fabrique.ts";
import {
  PanneFournisseur,
  qualifierEchec,
  executerUnTravail,
} from "../../fabrique/travaux-execution.ts";
import { creerAppelLocal, type AppelApi } from "../appel-local.ts";

import { balayerLesLectures } from "./balayage-des-lectures.ts";
import { creerLesCoureurs, type Coureurs } from "./coureur.ts";
import { readPieceFlow } from "./read-flow.ts";
import type { PageToken } from "./token-plan.ts";
import type { VisionRead, VisionSelection } from "./vision.ts";

/** Attend qu'une condition devienne vraie, sans dépasser le délai. */
async function jusquA(condition: () => Promise<boolean> | boolean, quoi: string, ms = 60_000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (await condition()) return;
    await attendre(50);
  }
  assert.fail(`délai dépassé : ${quoi}`);
}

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
const PASSE = { latencyMs: 1, tokensIn: null, tokensOut: null };

const FACTURE = {
  tokens: [
    jeton(0, "ATLAS DISTRIBUTION"),
    jeton(1, "02/09/2026"),
    jeton(2, "1000.000"),
    jeton(3, "190.000"),
    jeton(4, "1190.000"),
    { page: 1, ordinal: 6, text: "Total HT", x0: 0.0, y0: 0.12, x1: 0.09, y1: 0.14 },
  ],
  selection: {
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
  } as unknown as VisionSelection,
  lecteur: "vision",
  paddleTente: false,
  model: "lecteur-d-essai",
  readModel: "lecteur-d-essai",
  selectModel: "lecteur-d-essai",
  selectRole: "chat",
  latencyMs: 2,
  tokensIn: null,
  tokensOut: null,
  releve: PASSE,
  designation: PASSE,
} as VisionRead;

/** La vraie chaîne de lecture, sans octets ni modèle payant. */
const lireVraiment = (api: AppelApi, pieceId: string) =>
  readPieceFlow(
    {
      ...api,
      contenu: async () => ({ octets: new Uint8Array([1, 2, 3]), type: "image/jpeg" }),
    },
    pieceId,
    { lire: async () => FACTURE, secondLecteurDisponible: () => false },
  );

describe("la file des lectures avance seule", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let voisine: SocieteDEssai;

  before(async () => {
    const marque = Date.now();
    s = await monterUneSociete(`file-${marque}`);
    voisine = await monterUneSociete(`file-voisine-${marque}`);
  });

  after(async () => {
    try {
      await s?.fermer();
      await voisine?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  /**
   * Les serveurs d'une épreuve s'arrêtent avec elle. Un coureur redemande un travail APRÈS avoir
   * inscrit le dernier : laissé en marche, il prend la pièce de l'épreuve suivante, et la lit.
   */
  const serveurs: ReturnType<typeof creerLesCoureurs>[] = [];
  function unServeur(lire: Parameters<typeof creerLesCoureurs>[0]) {
    const c = creerLesCoureurs(lire);
    serveurs.push(c);
    return c;
  }
  afterEach(async () => {
    await Promise.all(serveurs.splice(0).map((c) => c.arreter(5_000)));
  });

  async function enFile(
    qui: Personne = "amel",
    chez: SocieteDEssai = s,
    vis: "entite" | "personnel" = "entite",
  ): Promise<string> {
    const piece = await chez.deposer(qui, vis);
    await sousIdentiteDuServeur(chez.gens[qui].id, (db) => fabrique.enregistrerLecture(db, piece));
    return piece;
  }

  const etat = async (piece: string) =>
    (
      await s.admin.query<{ etat: string; tentatives: number; dernier_motif: string | null }>(
        `select etat, tentatives, dernier_motif from fabrique.etat_des_travaux_v
          where piece_id = $1 and nature = 'lecture_piece'`,
        [piece],
      )
    ).rows[0]!;

  const finies = async (pieces: string[]) =>
    Number(
      (
        await s.admin.query<{ n: string }>(
          `select count(*) as n from fabrique.etat_des_travaux_v
            where piece_id = any($1::uuid[]) and etat = 'termine'`,
          [pieces],
        )
      ).rows[0]!.n,
    );

  /** Le temps passe : les faits d'une pièce reculent (sous `postgres`, garde levée). */
  async function vieillir(piece: string, secondes: number) {
    const c = await s.admin.connect();
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      await c.query(
        `update fabrique.travail_faits f set inscrit_le = inscrit_le - make_interval(secs => $2)
           from fabrique.travaux t where t.id = f.travail_id and t.piece_id = $1`,
        [piece, secondes],
      );
      await c.query("commit");
    } finally {
      c.release();
    }
  }

  /**
   * Le balayage de l'épreuve ne réveille que ses deux sociétés : la base d'essai peut
   * porter les travaux d'autres épreuves, qui ne sont pas à lire ici.
   */
  const balayer = (coureurs: Coureurs) =>
    balayerLesLectures({
      reveiller: (tenantId, qui, piece) => {
        if ([s.pme, voisine.pme].includes(tenantId)) coureurs.reveiller(tenantId, qui, piece);
      },
    });

  it("30 pièces déposées d'un coup finissent toutes lues, sans nouveau dépôt", async () => {
    const pieces: string[] = [];
    for (let i = 0; i < 30; i += 1) pieces.push(await enFile());
    const lues: string[] = [];
    const c = unServeur(async (_api, piece) => void lues.push(piece));
    // Les 30 demandes arrivent avant que la première lecture soit finie.
    for (const p of pieces) c.reveiller(s.pme, s.gens.amel.id, p);

    await jusquA(async () => (await finies(pieces)) === 30, "30 lectures");
    assert.deepEqual([...lues].sort(), [...pieces].sort(), "chaque pièce, une seule fois");
  });

  it("une demande reçue pendant qu'un coureur tourne est servie, sous sa propre identité", async () => {
    const deSonia = await enFile("sonia");
    let pieceDeSami = "";
    const c = unServeur(async (_api, piece) => {
      // Sami dépose une pièce personnelle pendant la lecture de Sonia, qui ne la voit pas.
      if (piece !== deSonia) return;
      pieceDeSami = await enFile("sami", s, "personnel");
      c.reveiller(s.pme, s.gens.sami.id, pieceDeSami);
    });
    c.reveiller(s.pme, s.gens.sonia.id, deSonia);
    await jusquA(
      async () => pieceDeSami !== "" && (await etat(pieceDeSami)).etat !== "a_faire",
      "la pièce de Sami",
    );
    // Prise et rejouable : une pièce personnelle n'est pas refusée par la FILE.
    await jusquA(async () => (await etat(pieceDeSami)).etat === "termine", "lue sous Sami");
  });

  it("une société chargée n'affame pas l'autre : les places tournent", async () => {
    const chargees: string[] = [];
    for (let i = 0; i < 8; i += 1) chargees.push(await enFile());
    const seule = await enFile("amel", voisine);
    const { rows } = await s.admin.query<{ n: string }>(
      "select lectures_simultanees as n from fabrique.reglages_de_la_file()",
    );
    const ordre: string[] = [];
    let enCours = 0;
    let auPlus = 0;
    const c = unServeur(async (_api, piece) => {
      enCours += 1;
      auPlus = Math.max(auPlus, enCours);
      await attendre(150);
      ordre.push(piece);
      enCours -= 1;
    });
    for (const p of chargees) c.reveiller(s.pme, s.gens.amel.id, p);
    c.reveiller(voisine.pme, voisine.gens.amel.id, seule);
    await jusquA(async () => (await finies([...chargees, seule])) === 9, "les neuf lectures");
    assert.ok(ordre.indexOf(seule) <= 2, `la pièce voisine est passée ${ordre.indexOf(seule)}e`);
    assert.ok(auPlus <= Number(rows[0]!.n), "jamais plus de lectures à la fois que le réglage");
  });

  it("une panne passagère repart seule : le balayage la reprend après son repli", async () => {
    const piece = await enFile();
    let essais = 0;
    const c = unServeur(async () => {
      essais += 1;
      if (essais === 1) throw new PanneFournisseur("lecture.lecteur_indisponible : saturé");
    });
    c.reveiller(s.pme, s.gens.amel.id, piece);
    await jusquA(async () => (await etat(piece)).etat === "en_panne", "la panne inscrite");

    // Avant le repli, le balayage ne la réveille pas.
    await balayer(c);
    await attendre(300);
    assert.equal(essais, 1);

    await vieillir(piece, 61);
    assert.ok((await balayer(c)) >= 1);
    await jusquA(async () => (await etat(piece)).etat === "termine", "la reprise");
    assert.equal(essais, 2);
  });

  it("un travail laissé par un serveur mort repart seul, passé son âge d'abandon", async () => {
    const piece = await enFile();
    // Le serveur mort : il a pris, et n'a jamais rien inscrit.
    void executerUnTravail(
      (t) => sousIdentiteDuServeur(s.gens.amel.id, t),
      s.pme,
      ["lecture_piece"],
      () => new Promise<void>(() => undefined),
    );
    await jusquA(async () => (await etat(piece)).etat === "en_cours", "la prise");
    await vieillir(piece, 901);
    await balayer(unServeur(async () => undefined));
    await jusquA(async () => (await etat(piece)).etat === "termine", "la reprise");
  });

  it("deux serveurs qui balaient ensemble ne prennent jamais le même travail", async () => {
    const pieces: string[] = [];
    for (let i = 0; i < 12; i += 1) pieces.push(await enFile());
    const lues: string[] = [];
    const parServeur = [0, 0];
    const deux = [0, 1].map((n) =>
      unServeur(async (_api, piece) => {
        lues.push(piece);
        parServeur[n]! += 1;
        await attendre(40);
      }),
    );
    await Promise.all(deux.map((c) => balayer(c)));
    await jusquA(async () => (await finies(pieces)) === 12, "12 lectures");
    assert.deepEqual([...lues].sort(), [...pieces].sort(), "aucune lecture en double");
    assert.ok(parServeur[0]! > 0 && parServeur[1]! > 0, "les deux ont travaillé");
    for (const p of pieces) assert.equal((await etat(p)).tentatives, 1);
  });

  it("à l'arrêt, une lecture qui ne finit pas est rendue à la file, une autre finit", async () => {
    const lente = await enFile();
    let commencee = false;
    // Sans `unServeur` : cette lecture ne finit jamais, l'épreuve l'arrête elle-même.
    const c = creerLesCoureurs(() => {
      commencee = true;
      return new Promise<void>(() => undefined);
    });
    c.reveiller(s.pme, s.gens.amel.id, lente);
    await jusquA(() => commencee, "la lecture lente");
    assert.equal(await c.arreter(100), 1);
    const e = await etat(lente);
    assert.equal(e.etat, "en_panne", "rejouable après le repli, pas « en cours » 15 minutes");
    assert.match(e.dernier_motif ?? "", /^lecture\.lecteur_indisponible/);

    const apres = await enFile();
    c.reveiller(s.pme, s.gens.amel.id, apres);
    await attendre(200);
    assert.equal((await etat(apres)).etat, "a_faire", "un serveur qui s'arrête ne prend plus rien");

    const rapide = unServeur(() => attendre(200));
    rapide.reveiller(s.pme, s.gens.amel.id, apres);
    await jusquA(async () => (await etat(apres)).etat === "en_cours", "la lecture rapide");
    assert.equal(await rapide.arreter(5_000), 0);
    assert.equal((await etat(apres)).etat, "termine");
  });

  it("la lecture et ses champs s'inscrivent ensemble, ou pas du tout — et l'échec se reprend", async () => {
    const piece = await enFile();
    const porte = async () =>
      (
        await s.admin.query<{ statut: string; lectures: string; champs: string }>(
          `select p.status as statut,
                  (select count(*) from capture.extractions e where e.piece_id = p.id) as lectures,
                  (select count(*) from capture.champs_lus l where l.piece_id = p.id) as champs
             from capture.pieces p where p.id = $1`,
          [piece],
        )
      ).rows[0]!;

    // La base tombe pendant l'inscription des champs, après celle de la lecture.
    await s.admin.query(`
      create function capture.panne_d_essai() returns trigger language plpgsql as $$
      begin raise exception 'panne d''essai' using errcode = '40001'; end $$`);
    await s.admin.query(`
      create trigger panne_d_essai before insert on capture.champs_lus
        for each row when (new.piece_id = '${piece}') execute function capture.panne_d_essai()`);
    const c = unServeur(lireVraiment);
    try {
      c.reveiller(s.pme, s.gens.amel.id, piece);
      await jusquA(async () => (await etat(piece)).tentatives === 1, "la prise");
      await jusquA(async () => (await etat(piece)).etat !== "en_cours", "l'issue");
    } finally {
      await s.admin.query("drop trigger panne_d_essai on capture.champs_lus");
      await s.admin.query("drop function capture.panne_d_essai()");
    }
    assert.deepEqual(await porte(), { statut: "capturee", lectures: "0", champs: "0" });
    const e = await etat(piece);
    assert.equal(e.etat, "en_panne");
    assert.match(e.dernier_motif ?? "", /panne d'essai/);

    await vieillir(piece, 61);
    await balayer(c);
    await jusquA(async () => (await etat(piece)).etat === "termine", "la reprise");
    const lue = await porte();
    assert.equal(lue.statut, "lue");
    assert.equal(lue.lectures, "1");
    assert.ok(Number(lue.champs) > 0, "les champs sont là");
  });

  it("une reprise après une lecture déjà persistée la juge, sans la relire ni la refuser", async () => {
    const piece = await enFile();
    let appels = 0;
    const c = unServeur(async (api, id) => {
      appels += 1;
      await lireVraiment(api, id);
      // Le serveur est tombé après la persistance, avant d'inscrire l'issue.
      throw new PanneFournisseur("essai");
    });
    c.reveiller(s.pme, s.gens.amel.id, piece);
    await jusquA(async () => (await etat(piece)).etat === "en_panne", "la panne");
    await vieillir(piece, 61);
    await balayer(c);
    await jusquA(async () => (await etat(piece)).etat === "termine", "la reprise");
    assert.equal(appels, 1, "aucun lecteur rappelé");
    assert.equal((await etat(piece)).dernier_motif, "reprise.lecture_deja_persistee");
  });

  it("deux lectures persistées en même temps : une seule reste (R7)", async () => {
    const piece = await s.deposer("amel", "entite");
    const api = creerAppelLocal((t) => sousIdentite(s.gens.amel.id, t));
    const issues = await Promise.allSettled([lireVraiment(api, piece), lireVraiment(api, piece)]);
    assert.deepEqual(issues.map((i) => i.status).sort(), ["fulfilled", "rejected"]);
    const { rows } = await s.admin.query<{ n: string }>(
      "select count(*) as n from capture.extractions where piece_id = $1",
      [piece],
    );
    assert.equal(rows[0]!.n, "1");
  });

  it("le balayage est à l'ordonnanceur seul : une personne ne liste pas les files", async () => {
    for (const f of ["files_a_reveiller", "reglages_de_la_file"]) {
      await assert.rejects(
        sousIdentite(s.gens.amel.id, (db) => db.query(`select * from fabrique.${f}()`)),
        /permission denied/,
      );
    }
  });

  it("une pièce archivée ne réveille personne", async () => {
    const piece = await enFile("bilel");
    const attend = async () =>
      (
        await s.admin.query("select 1 from fabrique.files_a_reveiller() where demandeur = $1", [
          s.gens.bilel.id,
        ])
      ).rowCount;
    assert.equal(await attend(), 1);
    await s.admin.query("update capture.pieces set archivee_le = now() where id = $1", [piece]);
    assert.equal(await attend(), 0);
  });

  it("un demandeur parti ne réveille personne, et son travail reste à prendre", async () => {
    const piece = await enFile("sonia");
    const { rows } = await s.admin.query<{ n: string }>(
      `select count(*) as n from fabrique.files_a_reveiller() where demandeur = $1`,
      [s.gens.sonia.id],
    );
    assert.equal(rows[0]!.n, "1");
    await s.admin.query("delete from identity.memberships where tenant_id = $1 and user_id = $2", [
      s.pme,
      s.gens.sonia.id,
    ]);
    const { rows: apres } = await s.admin.query<{ n: string }>(
      `select count(*) as n from fabrique.files_a_reveiller() where demandeur = $1`,
      [s.gens.sonia.id],
    );
    assert.equal(apres[0]!.n, "0");
    // Le travail n'est pas perdu : un membre qui voit la pièce le prend à sa demande.
    const c = unServeur(async () => undefined);
    c.reveiller(s.pme, s.gens.amel.id, null);
    await jusquA(async () => (await etat(piece)).etat === "termine", "reprise par Amel");
  });
});

describe("une panne de la base se rejoue, un défaut de notre code non", () => {
  const erreurPg = (code: string) => Object.assign(new Error("essai"), { severity: "ERROR", code });
  it("connexion perdue, arrêt, conflit : rejoués", () => {
    for (const code of ["08006", "57P01", "25P03", "40P01", "53300"])
      assert.equal(qualifierEchec(erreurPg(code)), "panne_fournisseur", code);
    assert.equal(
      qualifierEchec(new Error("Connection terminated unexpectedly")),
      "panne_fournisseur",
    );
  });
  it("saisie refusée, table absente, délai dépassé : jamais", () => {
    for (const code of ["22023", "42P01", "42501", "57014", "23514"])
      assert.equal(qualifierEchec(erreurPg(code)), "erreur_technique", code);
  });
});
