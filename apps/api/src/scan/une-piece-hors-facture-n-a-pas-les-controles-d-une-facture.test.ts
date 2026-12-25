/**
 * Une pièce lue par la grille d'un AUTRE type n'a pas les contrôles d'une facture.
 *
 * Un procès-verbal, un relevé, une quittance disaient « Taux de TVA à préciser » et « Mentions
 * obligatoires absentes » : vrai d'une facture, dénué de sens pour eux. Sur la vraie base : la
 * lecture de facture n'a rien lu, le sudoku a inscrit les champs du type sous sa grille.
 *
 * Aucune écriture ne s'ouvre pour autant : la pièce reste signalée, avec la vraie raison.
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

describe(
  "une pièce hors facture n'a pas les contrôles d'une facture",
  { skip: !BASE_CONFIGUREE },
  () => {
    const marque = `horsfac-${Date.now()}`;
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
    async function pieceVideDeFacture(titre: string) {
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
      Object.assign(extract, {
        issuer: null,
        document_date: null,
        document_kind: null,
        lines: [],
        other_charges: [],
        references: {},
        totals: { base_ht: null, vat: null, ttc: null, withholding: null },
      });
      l.citations.length = 0;
      l.tokens[0]!.text = titre;
      await serveur("capture", "persisterLecture", {
        pieceId: p.id,
        packId,
        tokens: l.tokens,
        contract: "extract.v1",
        extract: l.extract,
        citations: l.citations,
        flags: [],
        articles: [],
        documentKind: null,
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

    /** Le premier champ de la grille, lu : assez pour dire sous quel type la pièce est lue. */
    const unChamp = async (grille: string): Promise<[string, string, string]> => {
      const { rows } = await admin.query<{ code: string }>(
        `select c.code from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
        where g.code = $1 and c.type = 'texte' and not c.repetee order by c.code limit 1`,
        [grille],
      );
      return [rows[0]!.code, "LU", "conforme"];
    };
    interface Controle {
      code: string;
      statut: string;
      motif: string;
    }
    const analyser = async (id: string) => {
      const a = (await rpc(dirigeant, "capture.analyser", id)) as {
        verdict: string;
        motifs: Controle[];
        controles: Controle[];
        normalisation: { tauxAChoisir?: string[] };
      };
      return { ...a, de: (code: string) => a.controles.find((c) => c.code === code)! };
    };
    const DE_FACTURE = /TVA à préciser|Taux de TVA|HT|mentions obligatoires abs/iu;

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

    for (const [grille, titre, champs] of [
      ["pv_ago", "PROCES-VERBAL", [["date_assemblee", "2026-06-23", "conforme"]]],
      ["releve_bancaire", "RELEVE", []],
      ["recu_quittance", "QUITTANCE", [["montant_recu", "49658681", "prouve"]]],
      ["bulletin_paie", "BULLETIN", []],
      ["extrait_rne", "EXTRAIT", []],
    ] as Array<[string, string, Array<[string, string, string]>]>)
      it(`${grille} : ni TVA ni mentions de facture, et aucune écriture`, async () => {
        const id = await pieceVideDeFacture(titre);
        await inscrire(id, grille, champs.length > 0 ? champs : [await unChamp(grille)]);
        const a = await analyser(id);
        assert.equal(a.de("coherence_arithmetique").statut, "non_applicable");
        assert.equal(a.de("mentions_obligatoires").statut, "non_applicable");
        for (const c of a.controles) assert.doesNotMatch(c.motif, DE_FACTURE, c.code);
        assert.equal(a.verdict, "anomalie à signaler", "la pièce reste signalée");
        assert.deepEqual(
          a.motifs.map((m) => m.code),
          ["nature_piece"],
        );
        assert.equal(a.normalisation.tauxAChoisir, undefined);
      });

    it("un avoir lu par sa grille : à saisir, sans taux ni mentions de facture réclamés", async () => {
      const id = await pieceVideDeFacture("FACTURE D'AVOIR");
      await inscrire(id, "avoir", [["total_ttc", "119000", "prouve"]]);
      const a = await analyser(id);
      assert.equal(a.de("coherence_arithmetique").statut, "anomalie");
      assert.equal(a.de("mentions_obligatoires").statut, "non_applicable");
      for (const c of a.controles) assert.doesNotMatch(c.motif, DE_FACTURE, c.code);
      assert.equal(a.verdict, "anomalie à signaler");
    });

    it("la personne a dit « facture d'achat » : son type l'emporte, les contrôles restent", async () => {
      const id = await pieceVideDeFacture("QUITTANCE");
      await inscrire(id, "recu_quittance", [["montant_recu", "49658681", "prouve"]]);
      await admin.query(
        `update capture.pieces set document_kind = 'facture_achat', document_kind_statut = 'confirme'
        where id = $1`,
        [id],
      );
      const a = await analyser(id);
      assert.equal(a.de("coherence_arithmetique").statut, "anomalie");
      assert.equal(a.de("mentions_obligatoires").statut, "reserve");
    });

    it("une pièce lue sans grille garde les contrôles d'avant : rien ne dit ce qu'elle est", async () => {
      const a = await analyser(await pieceVideDeFacture("DOCUMENT"));
      assert.equal(a.de("coherence_arithmetique").statut, "anomalie");
      assert.equal(a.de("mentions_obligatoires").statut, "reserve");
    });
  },
);
