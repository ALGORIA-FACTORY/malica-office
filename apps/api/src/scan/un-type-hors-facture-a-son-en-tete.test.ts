/**
 * Un type hors facture a son en-tête dans ses champs (OCR-26, OCR-27, OCR-38).
 *
 * La liste (et l'écran « Vérifier la lecture ») ne connaissait que l'en-tête d'une facture : un
 * procès-verbal lu disait « Pièce non lue », une quittance n'avait ni date ni total. Ici, sur la
 * vraie base : la lecture de facture ne dit rien (émetteur, date, total nuls), le sudoku a inscrit
 * les champs du type sous sa grille, et la liste lit l'en-tête par `ref.grille_en_tete`.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/scan/un-type-hors-facture-a-son-en-tete.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../db.ts";
import { matriculeDEssai } from "../matricule-d-essai.ts";
import { organisationDEssai } from "../organisation-d-essai.ts";
import { executerRpc } from "../rpc.ts";
import { JOUR_D_ESSAI, lecture as lectureDEssai } from "./lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("un type hors facture a son en-tête", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `entete-${Date.now()}`;
  // Le dossier est celui dont les pièces sont lues : une pièce à un autre nom se dit « autre société »
  // (`une-piece-typee-a-son-titulaire-et-sa-vue.test.ts`) ; ici, l'en-tête se lit dans les champs.
  const nomDuDossier = `PME ${marque}`;
  const mdp = "MotDePasseTresLong2026!";
  const mf = matriculeDEssai("A", "M");
  let dirigeant: Utilisateur;
  let societe = "";
  let packId = "";
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  const rpc = (u: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(u.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };
  const serveur = (depot: string, methode: string, ...args: unknown[]) =>
    sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(db, { depot, methode, args }, "serveur"),
    );

  let n = 0;
  /** Une pièce DONT LA LECTURE DE FACTURE N'A RIEN LU : ni émetteur, ni date, ni total. */
  async function pieceVideDeFacture() {
    n += 1;
    const p = (await rpc(dirigeant, "capture.enregistrer", {
      tenantId: societe,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    const l = lectureDEssai({ clientMf: mf, numero: `F-${n}` });
    const extract = l.extract as Record<string, unknown>;
    extract["issuer"] = null;
    extract["document_date"] = null;
    (extract["totals"] as Record<string, unknown>)["ttc"] = null;
    extract["lines"] = (extract["lines"] as Array<Record<string, unknown>>).map((x) => ({
      ...x,
      ttc: null,
    }));
    const vides = new Set(["issuer", "document_date", "totals.ttc"]);
    l.citations.splice(0, l.citations.length, ...l.citations.filter((c) => !vides.has(c.field)));
    await serveur("capture", "persisterLecture", {
      pieceId: p.id,
      packId,
      tokens: l.tokens,
      contract: "extract.v1",
      extract: l.extract,
      citations: l.citations,
      flags: [],
      articles: [],
      documentKind: "autre_document",
      documentDate: null,
      mode: "pdf-text",
      confianceParChamp: {},
    });
    return p.id;
  }

  const inscrire = (pieceId: string, grille: string, champs: Array<[string, string, string]>) =>
    serveur("capture", "inscrireChampsLus", {
      pieceId,
      packId,
      jour: JOUR_D_ESSAI,
      grille,
      issue: "aucune",
      champs: champs.map(([champ, valeur, statut]) => ({
        champ,
        rang: null,
        instance: null,
        valeur,
        statut,
        citations: [{ page: 1, ordinal: 0 }],
      })),
    });

  const dansLaListe = async (id: string) => {
    const [lot] = (await rpc(dirigeant, "capture.listAvecLectureDesSocietes", [societe])) as Array<{
      pieces: Array<{
        id: string;
        emetteur: string | null;
        dateDocument: string | null;
        total: string | null;
        typeLu?: string | null;
        alerte?: { code: string; niveau: string } | null;
      }>;
    }>;
    return lot!.pieces.find((x) => x.id === id)!;
  };

  before(async () => {
    dirigeant = (await creerCompte(`dirigeant-${marque}@essai.local`, mdp))!;
    societe = await sousIdentite(dirigeant.id, async (db) => {
      const { rows } = await organisationDEssai(db, `$1, $2, $3, $4, 'TN', 'TND'`, [
        "pme",
        nomDuDossier,
        "mandate",
        mf,
      ]);
      return rows[0]!.id;
    });
    packId = (
      await admin.query<{ id: string }>(
        `select id from ref.jurisdiction_packs where jurisdiction = 'TN'
          order by effective_from desc limit 1`,
      )
    ).rows[0]!.id;
  });

  after(async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[societe].filter(Boolean)],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("une facture dont rien n'est lu reste « non lue » : le sudoku n'a rien inscrit hors facture", async () => {
    const p = await dansLaListe(await pieceVideDeFacture());
    assert.equal(p.typeLu ?? null, null);
    assert.deepEqual(p.alerte, { code: "non_lue", niveau: "bloque" });
  });

  it("un PV d'AGO lu : émetteur, date, type ; aucun total réclamé", async () => {
    const id = await pieceVideDeFacture();
    await inscrire(id, "pv_ago", [
      ["denomination", nomDuDossier, "conforme"],
      ["date_assemblee", "2026-06-23", "conforme"],
    ]);
    const p = await dansLaListe(id);
    assert.equal(p.emetteur, nomDuDossier);
    assert.equal(p.dateDocument, "2026-06-23");
    assert.equal(p.typeLu, "pv_ago");
    assert.equal(p.total, null);
    // Aucun total réclamé ; l'affectation du résultat n'est pas lue, et sa fiche le dit aussi.
    assert.deepEqual(p.alerte, { code: "lue_en_partie", niveau: "confirmer" });
    const complet = await pieceVideDeFacture();
    await inscrire(complet, "pv_ago", [
      ["denomination", nomDuDossier, "conforme"],
      ["date_assemblee", "2026-06-23", "conforme"],
      ["resultat_a_affecter", "49658681", "conforme"],
    ]);
    assert.equal((await dansLaListe(complet)).alerte ?? null, null);
  });

  it("une quittance lue : date, créancier, net reçu à la précision de la devise", async () => {
    const id = await pieceVideDeFacture();
    await inscrire(id, "recu_quittance", [
      ["nom_creancier", nomDuDossier, "prouve"],
      ["date_paiement", "2026-02-02", "conforme"],
      ["montant_recu", "49658681", "prouve"],
    ]);
    const p = await dansLaListe(id);
    assert.equal(p.typeLu, "recu_quittance");
    assert.equal(p.total, "49658.681");
    assert.equal(p.dateDocument, "2026-02-02");
    assert.equal(p.alerte ?? null, null);
  });

  it("une quittance dont le net reçu n'est pas lu reste bloquée : un type qui attend un total le réclame", async () => {
    const id = await pieceVideDeFacture();
    await inscrire(id, "recu_quittance", [["date_paiement", "2026-02-02", "conforme"]]);
    const p = await dansLaListe(id);
    assert.equal(p.total, null);
    assert.deepEqual(p.alerte, { code: "total_absent", niveau: "bloque" });
  });

  describe("une quittance corrigée au crayon : la liste dit ce que dit la fiche", () => {
    const AILLEURS = "CREDIT SELVANE";
    const quittanceLue = async () => {
      const id = await pieceVideDeFacture();
      await inscrire(id, "recu_quittance", [
        ["nom_creancier", nomDuDossier, "prouve"],
        ["date_paiement", "2026-02-02", "conforme"],
        ["montant_recu", "2979013", "prouve"],
      ]);
      return id;
    };
    const corriger = async (id: string, champ: string, valeur: string | null) =>
      assert.deepEqual(
        await rpc(dirigeant, "capture.corrigerLaLecture", id, [{ champ, rang: null, valeur }]),
        { corrigees: 1 },
      );
    /** La valeur de ce rôle dans « Vérifier la lecture ». */
    const surLaFiche = async (id: string, champ: string) => {
      const vue = (await rpc(dirigeant, "capture.vueDeLaLecture", id)) as {
        groupes: Array<{ valeurs: Array<Record<string, unknown>> }>;
      };
      const v = vue.groupes.flatMap((g) => g.valeurs).find((x) => x["role"] === champ);
      return v?.["valeur"] ?? null;
    };
    /** La même pièce par la liste d'une seule société : une seule règle pour les deux portes. */
    const dansSaListe = async (id: string) =>
      (
        (await rpc(dirigeant, "capture.listAvecLecture", societe)) as Array<{
          id: string;
          total: string | null;
        }>
      ).find((x) => x.id === id)!;

    it("le montant corrigé vaut dans la liste", async () => {
      const id = await quittanceLue();
      assert.equal((await dansLaListe(id)).total, "2979.013");
      await corriger(id, "montant_recu", "777,000");
      assert.equal(await surLaFiche(id, "montant_recu"), "777.000");
      assert.equal((await dansLaListe(id)).total, "777.000");
      assert.equal((await dansSaListe(id)).total, "777.000");
      // La dernière parole l'emporte.
      await corriger(id, "montant_recu", "778,500");
      assert.equal((await dansLaListe(id)).total, "778.500");
    });

    it("la date corrigée vaut dans la liste", async () => {
      const id = await quittanceLue();
      await corriger(id, "date_paiement", "2026-03-04");
      assert.equal((await dansLaListe(id)).dateDocument, "2026-03-04");
    });

    it("l'émetteur corrigé vaut dans la liste", async () => {
      const id = await quittanceLue();
      await corriger(id, "nom_creancier", AILLEURS);
      assert.equal((await dansLaListe(id)).emetteur, AILLEURS);
    });

    it("un montant que la lecture n'avait pas, donné au crayon, n'est plus réclamé", async () => {
      const id = await pieceVideDeFacture();
      await inscrire(id, "recu_quittance", [["date_paiement", "2026-02-02", "conforme"]]);
      await corriger(id, "montant_recu", "777,000");
      const p = await dansLaListe(id);
      assert.equal(p.total, "777.000");
      assert.notEqual(p.alerte?.code, "total_absent");
    });

    it("une case vidée se vide dans la liste, et le total redevient réclamé", async () => {
      const id = await quittanceLue();
      await corriger(id, "montant_recu", null);
      const p = await dansLaListe(id);
      assert.equal(p.total, null);
      assert.equal(p.alerte?.code, "total_absent");
    });

    it("une pièce lue au nom d'une autre société, corrigée au nom de la sienne, ne se dit plus « autre société »", async () => {
      const id = await pieceVideDeFacture();
      await inscrire(id, "pv_ago", [
        ["denomination", AILLEURS, "conforme"],
        ["date_assemblee", "2026-06-23", "conforme"],
        ["resultat_a_affecter", "49658681", "conforme"],
      ]);
      assert.equal((await dansLaListe(id)).alerte?.code, "autre_societe");
      await corriger(id, "denomination", nomDuDossier);
      const p = await dansLaListe(id);
      assert.equal(p.emetteur, nomDuDossier);
      assert.equal(p.alerte ?? null, null);
    });

    it("une pièce jamais lue, remplie au crayon, montre son en-tête dans la liste", async () => {
      n += 1;
      const { id } = (await rpc(dirigeant, "capture.enregistrer", {
        tenantId: societe,
        source: "pdf",
        vis: "entite",
        idempotencyKey: `${marque}-${n}`,
        contentType: "application/pdf",
        pageCount: 1,
      })) as { id: string };
      await rpc(dirigeant, "capture.preciser", id, "grille", "recu_quittance");
      await corriger(id, "nom_creancier", AILLEURS);
      await corriger(id, "date_paiement", "2026-03-04");
      await corriger(id, "montant_recu", "777,000");
      const p = await dansLaListe(id);
      assert.deepEqual([p.emetteur, p.dateDocument, p.total], [AILLEURS, "2026-03-04", "777.000"]);
    });
  });

  describe("la même pièce chez la comptabilité : ce que la société a corrigé", () => {
    let cabinet = "";
    before(async () => {
      cabinet = await sousIdentite(dirigeant.id, async (db) => {
        const { rows } = await db.query<{ id: string }>(
          `select public.create_organization('cabinet', $1, 'autonome', null, 'TN', 'TND') as id`,
          [`Comptabilité ${marque}`],
        );
        return rows[0]!.id;
      });
      await rpc(dirigeant, "identite.proposerMandat", cabinet, mf);
      const [mandat] = (await rpc(dirigeant, "identite.mandatsProposes", societe)) as Array<{
        id: string;
      }>;
      await rpc(dirigeant, "identite.repondreAuMandat", mandat!.id, true);
    });
    after(async () => {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = $1`,
        [cabinet],
      );
    });

    const transmettre = (id: string) =>
      sousIdentite(dirigeant.id, (db) =>
        db.query(`select public.capture_piece_set_vis($1, 'partage')`, [id]),
      );
    const dansLaFile = async (id: string) =>
      (
        (await rpc(dirigeant, "supervision.queue", cabinet, societe)) as Array<{
          pieceId: string;
          tiers: string | null;
          montantLu: string | null;
          alerte: { code: string } | null;
        }>
      ).find((x) => x.pieceId === id)!;
    const dansLaBibliotheque = async (id: string, mois: string | null) =>
      (
        (await rpc(dirigeant, "supervision.documents", cabinet, societe, mois)) as Array<{
          id: string;
          tiers: string | null;
          montant: string | null;
          dateDocument: string | null;
          dateDeClassement: string;
        }>
      ).find((x) => x.id === id);
    const corriger = (id: string, champ: string, valeur: string | null) =>
      rpc(dirigeant, "capture.corrigerLaLecture", id, [{ champ, rang: null, valeur }]);
    const quittance = async () => {
      const id = await pieceVideDeFacture();
      await inscrire(id, "recu_quittance", [
        ["nom_creancier", "CREDIT LU", "prouve"],
        ["date_paiement", "2026-02-02", "conforme"],
        ["montant_recu", "2979013", "prouve"],
      ]);
      return id;
    };

    it("une quittance lue montre son créancier, son montant et son mois", async () => {
      const id = await quittance();
      await transmettre(id);
      const f = await dansLaFile(id);
      assert.deepEqual([f.tiers, f.montantLu], ["CREDIT LU", "2979.013"]);
      const d = (await dansLaBibliotheque(id, "2026-02"))!;
      assert.deepEqual(
        [d.tiers, d.montant, d.dateDocument, d.dateDeClassement],
        ["CREDIT LU", "2979.013", "2026-02-02", "2026-02-02"],
      );
    });

    it("corrigée au crayon, la file, la bibliothèque et son sommaire disent la correction", async () => {
      const id = await quittance();
      await corriger(id, "nom_creancier", "CREDIT SELVANE");
      await corriger(id, "date_paiement", "2026-04-04");
      await corriger(id, "montant_recu", "777,000");
      await transmettre(id);
      const f = await dansLaFile(id);
      assert.deepEqual([f.tiers, f.montantLu], ["CREDIT SELVANE", "777.000"]);
      assert.equal(await dansLaBibliotheque(id, "2026-02"), undefined);
      const d = (await dansLaBibliotheque(id, "2026-04"))!;
      assert.deepEqual(
        [d.tiers, d.montant, d.dateDocument],
        ["CREDIT SELVANE", "777.000", "2026-04-04"],
      );
      const { mois } = (await rpc(dirigeant, "supervision.moisDuDossier", cabinet, societe)) as {
        mois: Array<{ mois: string; documents: number }>;
      };
      assert.equal(mois.find((m) => m.mois === "2026-04")?.documents, 1);
      const lies = (await rpc(dirigeant, "supervision.documentsLies", cabinet, societe, [id])) as {
        documents: Array<{ id: string; montant: string | null; dateDocument: string | null }>;
      };
      assert.deepEqual(
        lies.documents.map((x) => [x.id, x.montant, x.dateDocument]),
        [[id, "777.000", "2026-04-04"]],
      );
    });

    it("un montant vidé au crayon ne reparaît pas chez la comptabilité", async () => {
      const id = await quittance();
      await corriger(id, "montant_recu", null);
      await transmettre(id);
      const f = await dansLaFile(id);
      assert.equal(f.montantLu, null);
      assert.equal(f.alerte?.code, "total_absent");
      assert.equal((await dansLaBibliotheque(id, null))!.montant, null);
    });

    it("la date dite sur une facture sans date la range à son mois", async () => {
      const id = await pieceVideDeFacture();
      await rpc(dirigeant, "capture.preciser", id, "document_date", "2026-05-06");
      await transmettre(id);
      assert.equal((await dansLaBibliotheque(id, "2026-05"))?.dateDocument, "2026-05-06");
      // Une date est connue : la pièce n'est plus « non lue », il ne lui manque que son total.
      assert.equal((await dansLaFile(id)).alerte?.code, "total_absent");
    });
  });
});
