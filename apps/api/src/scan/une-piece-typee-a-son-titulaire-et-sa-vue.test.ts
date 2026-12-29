/**
 * Une pièce typée dit à qui elle est et se laisse relire (OCR-26, OCR-27, OCR-38).
 *
 * Recette du 27 novembre 2026. Ici, sur la vraie base : le sudoku a inscrit les champs d'un PV, d'un
 * relevé, d'une quittance sous leur grille (`capture.champs_lus`) ;
 *
 *  - la liste dit « autre société » quand les parties lues ne sont pas la société du dossier
 *    (`ref.grille_parties` + `auNomDeLaSociete`), et le type lu par son code de type de document
 *    (que `referentiel.typesDeDocument` traduit en fr, en et ar) ;
 *  - `capture.vueDeLaLecture` rend les soldes, les lignes et la fermeture d'un relevé, les
 *    résolutions et les voix d'un PV (`ref.grille_vue`), et rien à qui n'a pas le droit de lire.
 *
 * Noms, matricules et montants fictifs.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/scan/une-piece-typee-a-son-titulaire-et-sa-vue.test.ts
 */
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { ar } from "@malica/socle/messages-ar";
import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";
import pg from "pg";

import { creerCompte, type Utilisateur } from "../auth.ts";
import { lotDuReleveLu, lotEnUuid } from "../depots/banque.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../db.ts";
import { matriculeDEssai } from "../matricule-d-essai.ts";
import { organisationDEssai } from "../organisation-d-essai.ts";
import { executerRpc } from "../rpc.ts";
import { JOUR_D_ESSAI, lecture as lectureDEssai } from "./lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

type Champ = [champ: string, valeur: string, statut: string, rang?: number];

describe(
  "une pièce typée dit à qui elle est et se laisse relire",
  { skip: !BASE_CONFIGUREE },
  () => {
    const marque = `vue-${Date.now()}`;
    const mdp = "MotDePasseTresLong2026!";
    const mf = matriculeDEssai("A", "M");
    const nom = `ZELVARIA ${marque.toUpperCase()}`;
    let dirigeant: Utilisateur;
    let etranger: Utilisateur;
    let societe = "";
    let packId = "";
    const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

    const rpc = (u: Utilisateur, methode: string, ...args: unknown[]) => {
      const [depot, nomDeLaMethode] = methode.split(".") as [string, string];
      return sousIdentite(u.id, (db) => executerRpc(db, { depot, methode: nomDeLaMethode, args }));
    };
    const serveur = (depot: string, methode: string, ...args: unknown[]) =>
      sousIdentiteDuServeur(dirigeant.id, (db) =>
        executerRpc(db, { depot, methode, args }, "serveur"),
      );

    let n = 0;
    /** Une pièce dont la lecture de facture n'a rien lu : tout ce qu'elle dit vient de sa grille. */
    async function pieceVideDeFacture(tenantId = societe) {
      n += 1;
      const p = (await rpc(dirigeant, "capture.enregistrer", {
        tenantId,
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

    const inscrire = (pieceId: string, grille: string, champs: Champ[]) =>
      serveur("capture", "inscrireChampsLus", {
        pieceId,
        packId,
        jour: JOUR_D_ESSAI,
        grille,
        issue: "aucune",
        champs: champs.map(([champ, valeur, statut, rang]) => ({
          champ,
          rang: rang ?? null,
          instance: null,
          valeur,
          statut,
          citations: [{ page: 1, ordinal: 0 }],
        })),
      });

    const dansLaListe = async (id: string) => {
      const [lot] = (await rpc(dirigeant, "capture.listAvecLectureDesSocietes", [
        societe,
      ])) as Array<{
        pieces: Array<{
          id: string;
          typeLu?: string | null;
          typeLuDocument?: string | null;
          alerte?: { code: string; niveau: string } | null;
        }>;
      }>;
      return lot!.pieces.find((x) => x.id === id)!;
    };

    before(async () => {
      dirigeant = (await creerCompte(`dirigeant-${marque}@essai.local`, mdp))!;
      etranger = (await creerCompte(`etranger-${marque}@essai.local`, mdp))!;
      societe = await sousIdentite(dirigeant.id, async (db) => {
        const { rows } = await organisationDEssai(db, `$1, $2, $3, $4, 'TN', 'TND'`, [
          "pme",
          nom,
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

    describe("à qui est la pièce (OCR-38)", () => {
      const quittance = (parties: Champ[]): Champ[] => [
        ["date_paiement", "2026-02-02", "conforme"],
        ["montant_recu", "21913000", "prouve"],
        ...parties,
      ];

      it("une quittance dont le créancier et le débiteur sont d'une autre société se dit, total lu", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(
          id,
          "recu_quittance",
          quittance([
            ["nom_creancier", "NORVALINE SOLUTIONS SARL", "prouve"],
            ["nom_debiteur", "SELVANE COMMERCE SARL", "conforme"],
            ["matricule_fiscal_debiteur", "1589037M/P/M/000", "conforme"],
          ]),
        );
        const p = await dansLaListe(id);
        assert.equal(p.typeLu, "recu_quittance");
        assert.deepEqual(p.alerte, { code: "autre_societe", niveau: "confirmer" });
      });

      it("une quittance dont le débiteur est la société ne dit rien", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(
          id,
          "recu_quittance",
          quittance([
            ["nom_creancier", "NORVALINE SOLUTIONS SARL", "prouve"],
            ["nom_debiteur", nom.replace("ZELVARIA", "Zelvaria"), "conforme"],
          ]),
        );
        assert.equal((await dansLaListe(id)).alerte ?? null, null);
      });

      it("le matricule de la société, écrit comme l'œil l'a vu, la place au nom de la société", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(
          id,
          "recu_quittance",
          quittance([
            ["nom_creancier", "NORVALINE SOLUTIONS SARL", "prouve"],
            ["nom_debiteur", "SOCIETE ILLISIBLE", "conforme"],
            ["matricule_fiscal_debiteur", `MF : ${mf}`, "conforme"],
          ]),
        );
        assert.equal((await dansLaListe(id)).alerte ?? null, null);
      });

      it("une quittance émise par la société (une vente) ne dit rien", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(
          id,
          "recu_quittance",
          quittance([
            ["nom_creancier", nom, "prouve"],
            ["nom_debiteur", "SELVANE COMMERCE SARL", "conforme"],
          ]),
        );
        assert.equal((await dansLaListe(id)).alerte ?? null, null);
      });

      it("un procès-verbal d'une autre société se dit ; le sien ne dit rien", async () => {
        const autre = await pieceVideDeFacture();
        await inscrire(autre, "pv_ago", [
          ["denomination", "NORVALINE SOLUTIONS SARL", "conforme"],
          ["date_assemblee", "2026-06-23", "conforme"],
        ]);
        assert.deepEqual((await dansLaListe(autre)).alerte, {
          code: "autre_societe",
          niveau: "confirmer",
        });
        const sien = await pieceVideDeFacture();
        await inscrire(sien, "pv_ago", [
          ["denomination", `${nom} Société à responsabilité limitée`, "conforme"],
          ["date_assemblee", "2026-06-23", "conforme"],
        ]);
        // Rien sur la société. L'affectation du résultat n'est pas lue : sa fiche dit « Lue en partie ».
        assert.equal((await dansLaListe(sien)).alerte?.code, "lue_en_partie");
      });

      it("une carte fiscale dit dans la liste l'état que dit sa fiche (27 décembre 2026)", async () => {
        const etat = async (champs: Champ[]) => {
          const id = await pieceVideDeFacture();
          await inscrire(id, "carte_identification_fiscale", champs);
          return { id, code: (await dansLaListe(id)).alerte?.code ?? null };
        };
        const partielle = await etat([
          ["activite", "COMMERCE DE DETAIL", "conforme"],
          ["adresse", "12 RUE DES ESSAIS", "conforme"],
        ]);
        assert.equal(partielle.code, "lue_en_partie");
        assert.equal(
          (await etat([["matricule_fiscal_complet", mf, "conforme"]])).code,
          null,
          "le matricule est lu : rien à dire",
        );
        assert.equal(
          (await etat([["matricule_fiscal_complet", mf, "signale"]])).code,
          "valeur_a_verifier",
        );
        // Le crayon donne le matricule : la même pièce n'attend plus rien.
        await rpc(dirigeant, "capture.corrigerLaLecture", partielle.id, [
          { champ: "matricule_fiscal_complet", rang: null, valeur: mf },
        ]);
        assert.equal((await dansLaListe(partielle.id)).alerte ?? null, null);
        // La personne vide la case : la dernière parole l'emporte, le matricule manque à nouveau.
        await rpc(dirigeant, "capture.corrigerLaLecture", partielle.id, [
          { champ: "matricule_fiscal_complet", rang: null, valeur: null },
        ]);
        assert.equal((await dansLaListe(partielle.id)).alerte?.code, "lue_en_partie");
      });

      it("sans nom ni matricule de partie lu, la pièce ne dit pas « autre société »", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "recu_quittance", quittance([]));
        assert.equal((await dansLaListe(id)).alerte ?? null, null);
      });
    });

    describe("le type lu se nomme par le type de document (OCR-26)", () => {
      it("rend le code du type de document de la grille lue : traduit par le référentiel", async () => {
        const cas: Array<[string, string, Champ]> = [
          ["pv_ago", "pv_ago", ["denomination", nom, "conforme"]],
          ["releve_bancaire", "releve_bancaire", ["banque_nom", "CREDIT SELVANE", "conforme"]],
          ["recu_quittance", "recu_de_paiement", ["nom_debiteur", nom, "conforme"]],
        ];
        const types = (await rpc(dirigeant, "referentiel.typesDeDocument", "ar")) as Array<{
          code: string;
          libelle: string;
        }>;
        for (const [grille, document, champ] of cas) {
          const id = await pieceVideDeFacture();
          await inscrire(id, grille, [champ]);
          const p = await dansLaListe(id);
          assert.equal(p.typeLuDocument, document, grille);
          assert.ok(
            types.some((t) => t.code === document),
            `${document} est nommé en arabe`,
          );
        }
      });

      it("une facture n'a pas de type lu", async () => {
        const id = await pieceVideDeFacture();
        assert.equal((await dansLaListe(id)).typeLuDocument ?? null, null);
      });
    });

    describe("une pièce juridique, et une pièce lue sans grille (pilote du 8 décembre 2026)", () => {
      it("des statuts lus sous leur grille : leur type, leur en-tête, aucun total réclamé", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "statuts", [
          ["denomination", nom, "conforme"],
          ["date_acte", "2024-03-15", "conforme"],
        ]);
        const p = await dansLaListe(id);
        assert.equal(p.typeLuDocument, "statuts");
        assert.equal(p.alerte ?? null, null);
      });

      const sansGrille = (pieceId: string, champs: unknown[]) =>
        serveur("capture", "inscrireChampsLus", {
          pieceId,
          packId,
          jour: JOUR_D_ESSAI,
          grille: null,
          issue: "aucune",
          champs,
        });
      const TENTATIVE = {
        champ: null,
        rang: null,
        instance: null,
        valeur: null,
        statut: null,
        citations: [],
      };

      it("lue sans grille : aucun type lu, l'écran dit que le type n'est pas reconnu", async () => {
        const id = await pieceVideDeFacture();
        // une lecture précédente sous la grille facture : la plus récente fait foi
        await inscrire(id, "facture", [["date_operation", "1978-12-31", "conforme"]]);
        await sansGrille(id, [TENTATIVE]);
        const p = await dansLaListe(id);
        assert.equal(p.typeLu ?? null, null);
        assert.deepEqual(p.alerte, { code: "type_non_reconnu", niveau: "bloque" });
        const observee = (await rpc(dirigeant, "capture.lectureObservee", id, "fr")) as {
          grille: unknown;
          champs: unknown[];
        };
        assert.equal(observee.grille, null);
        assert.deepEqual(observee.champs, [], "aucune valeur de la grille facture ne survit");
        // L'écran ne retombe pas sur la facture : il dit que le type n'est pas reconnu.
        const vue = (await rpc(dirigeant, "capture.vueDeLaLecture", id)) as {
          grille: string;
          groupes: unknown[];
          ecran: { famille: string; groupeCle: string | null; controle: string } | null;
        };
        assert.equal(vue.grille, "sans_grille");
        assert.deepEqual(vue.groupes, [], "rien n'est affirmé");
        assert.equal(vue.ecran?.famille, "non_reconnu");
        assert.equal(vue.ecran?.controle, "type");
        assert.equal(vue.ecran?.groupeCle, null);
        for (const langue of [fr, en, ar])
          assert.ok(langue["pme.verif.alerte.type_non_reconnu"], "le texte est dit en fr, en, ar");
      });

      it("la porte refuse un champ sans grille", async () => {
        const id = await pieceVideDeFacture();
        await assert.rejects(
          sansGrille(id, [
            {
              champ: "date_operation",
              rang: null,
              instance: null,
              valeur: "2026-01-01",
              statut: "conforme",
              citations: [{ page: 1, ordinal: 0 }],
            },
          ]),
          /refus\.saisie\.mal_formee/u,
        );
      });
    });

    /** Un relevé fictif fermé (ou dont la ligne 2 ne se déduit pas), sous sa grille. */
    const releve = (ecart: boolean): Champ[] => [
      ["solde_initial", "1000000", "prouve"],
      ["solde_initial_sens", "C", "conforme"],
      ["total_credits", "300000", "prouve"],
      ["total_debits", "100000", "prouve"],
      ["solde_final", "1200000", "prouve"],
      ["solde_final_sens", "C", "conforme"],
      ["ligne_date_operation", "2026-04-02", "prouve", 1],
      ["ligne_libelle", "VIR CLIENT", "prouve", 1],
      ["ligne_credit", "300000", "prouve", 1],
      ["ligne_solde_apres", "1300000", "prouve", 1],
      ["ligne_date_operation", "2026-04-09", ecart ? "signale" : "prouve", 2],
      ["ligne_libelle", "REGLEMENT FOURNISSEUR", ecart ? "signale" : "prouve", 2],
      ["ligne_debit", "100000", ecart ? "signale" : "prouve", 2],
      ["ligne_solde_apres", "1200000", ecart ? "signale" : "prouve", 2],
      ["ligne_lien_piece", "0711", ecart ? "signale" : "prouve", 2],
    ];

    describe("la vue d'un relevé et d'un procès-verbal", () => {
      type Vue = {
        grille: string;
        groupes: Array<{
          code: string;
          valeurs: Array<{ role: string; valeur: string | null; sens: string | null }>;
        }>;
        colonnes: string[];
        rangees: Array<{
          rang: number;
          statut: string;
          valeurs: Array<{ role: string; valeur: string | null }>;
        }>;
        fermeture: { statut: string; rang: number | null; motif: string | null } | null;
      };
      const vue = (u: Utilisateur, id: string) =>
        rpc(u, "capture.vueDeLaLecture", id) as Promise<Vue | null>;

      it("un relevé qui se ferme : soldes en décimal de la devise, lignes, numéro de facture", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "releve_bancaire", releve(false));
        const v = (await vue(dirigeant, id))!;
        assert.equal(v.grille, "releve_bancaire");
        const soldes = v.groupes.find((g) => g.code === "soldes")!;
        assert.deepEqual(
          soldes.valeurs.map((x) => [x.role, x.valeur, x.sens]),
          [
            ["solde_initial", "1000.000", "C"],
            ["total_credits", "300.000", null],
            ["total_debits", "100.000", null],
            ["solde_final", "1200.000", "C"],
          ],
        );
        assert.deepEqual(v.colonnes, ["date", "libelle", "debit", "credit", "solde", "facture"]);
        assert.deepEqual(
          v.rangees.map((r) => r.rang),
          [1, 2],
        );
        assert.equal(v.rangees[1]!.valeurs.at(-1)!.valeur, "0711");
        assert.deepEqual(v.fermeture, { statut: "prouvee", rang: null, motif: null });
      });

      it("le sens codé du solveur se dit par son libellé, dans la langue de l'écran", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(
          id,
          "releve_bancaire",
          releve(false).map((c) =>
            c[0] === "solde_initial_sens" || c[0] === "solde_final_sens"
              ? ([c[0], "credit", "prouve"] as Champ)
              : c,
          ),
        );
        type AvecLibelle = {
          groupes: Array<{
            valeurs: Array<{ role: string; sens: string | null; sensLibelle: string | null }>;
          }>;
        };
        for (const [locale, attendu] of [
          ["fr", "Crédit"],
          ["ar", "دائن"],
        ] as const) {
          const v = (await rpc(dirigeant, "capture.vueDeLaLecture", id, locale)) as AvecLibelle;
          const initial = v.groupes
            .flatMap((g) => g.valeurs)
            .find((x) => x.role === "solde_initial")!;
          assert.equal(initial.sens, "credit");
          assert.equal(initial.sensLibelle, attendu);
        }
        const observee = (await rpc(dirigeant, "capture.lectureObservee", id, "en")) as {
          champs: Array<{ code: string; valeur: string | null; valeurLibelle: string | null }>;
        };
        const sens = observee.champs.find((c) => c.code === "solde_initial_sens")!;
        assert.equal(sens.valeurLibelle, "Credit");
        const montant = observee.champs.find((c) => c.code === "solde_initial")!;
        assert.equal(montant.valeurLibelle, null, "une valeur libre n'a pas de libellé");
      });

      it("un relevé dont une ligne ne se déduit pas : écart signalé avec la ligne en cause", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "releve_bancaire", releve(true));
        const v = (await vue(dirigeant, id))!;
        assert.deepEqual(v.fermeture, { statut: "signalee", rang: 2, motif: "ligne" });
        assert.equal(v.rangees[1]!.statut, "signale");
      });

      it("un procès-verbal : résolutions, voix et affectation lues", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "pv_ago", [
          ["titres_presents_representes", "2000", "conforme"],
          ["dividendes_total", "14000000", "conforme"],
          ["resolution_numero", "1", "conforme", 1],
          ["resolution_objet", "approbation des comptes", "conforme", 1],
          ["resultat", "adoptée", "conforme", 1],
          ["votes_pour", "2000", "prouve", 1],
          ["votes_contre", "0", "prouve", 1],
          ["abstentions", "0", "prouve", 1],
        ]);
        const v = (await vue(dirigeant, id))!;
        assert.equal(v.grille, "pv_ago");
        assert.equal(
          v.groupes
            .find((g) => g.code === "affectation")!
            .valeurs.find((x) => x.role === "dividendes")!.valeur,
          "14000.000",
        );
        assert.deepEqual(
          v.rangees[0]!.valeurs.map((x) => x.valeur),
          ["1", "approbation des comptes", "adoptée", "2000", "0", "0", null],
        );
        assert.deepEqual(v.fermeture, { statut: "prouvee", rang: null, motif: null });
      });

      it("une facture n'a pas de vue : rien n'a été lu sous une grille typée", async () => {
        const id = await pieceVideDeFacture();
        assert.equal(await vue(dirigeant, id), null);
      });

      it("qui n'a pas le droit de lire la pièce n'en voit rien", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "releve_bancaire", releve(false));
        assert.equal(await vue(etranger, id), null);
      });
    });

    describe("un relevé lu s'importe à la banque après confirmation (R3)", () => {
      // Un RIB fictif de 20 chiffres, et l'IBAN tunisien qui le porte (ISO 13616, mod 97).
      const enIban = (r: string) =>
        `TN${String(98n - (BigInt(`${r}292300`) % 97n)).padStart(2, "0")}${r}`;
      const rib = "99001000000012345678";
      const iban = enIban(rib);
      const lu = (ecart: boolean): Champ[] => [["compte_rib", rib, "conforme"], ...releve(ecart)];
      let compte = "";
      let autre = "";
      /** Un compte de plus, sans IBAN : le même relevé fictif n'entre qu'une fois par compte. */
      let compteNeuf: () => Promise<string>;
      before(async () => {
        const moyens = (await rpc(
          dirigeant,
          "referentiel.moyensDePaiement",
          packId,
          "fr",
          JOUR_D_ESSAI,
        )) as Array<{ tresorerieAccount: string | null }>;
        // Le compte de la banque sert à plusieurs moyens ; celui de la caisse, aux seules espèces.
        const tresorerie = moyens.find(
          (m) =>
            m.tresorerieAccount &&
            moyens.filter((x) => x.tresorerieAccount === m.tresorerieAccount).length > 1,
        )!.tresorerieAccount!;
        const ouvrir = (label: string, i: string | null) =>
          rpc(dirigeant, "banque.createAccount", {
            tenantId: societe,
            entityId: null,
            label,
            iban: i,
            devise: "TND",
            accountCode: tresorerie,
          }) as Promise<string>;
        compte = await ouvrir(`Banque lue ${marque}`, iban);
        autre = await ouvrir(`Autre banque ${marque}`, null);
        compteNeuf = () => ouvrir(`Banque ${randomUUID()}`, null);
      });

      it("fermé et prouvé : ses lignes se proposent sur le compte que son RIB désigne", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "releve_bancaire", lu(false));
        const r = (await rpc(dirigeant, "banque.releveLu", societe, id)) as {
          importable: boolean;
          compteId: string | null;
          lignes: Array<{ at: string; montant: string }>;
        };
        assert.equal(r.importable, true);
        assert.equal(r.compteId, compte);
        assert.deepEqual(
          r.lignes.map((l) => [l.at, l.montant]),
          [
            ["2026-04-02", "300.000"],
            ["2026-04-09", "-100.000"],
          ],
        );
        const avant = ((await rpc(dirigeant, "banque.lines", societe, compte)) as unknown[]).length;
        const premier = await rpc(dirigeant, "banque.importerLeReleveLu", {
          tenantId: societe,
          pieceId: id,
          compteId: compte,
        });
        assert.deepEqual(premier, { added: 2, skipped: 0 });
        const second = await rpc(dirigeant, "banque.importerLeReleveLu", {
          tenantId: societe,
          pieceId: id,
          compteId: compte,
        });
        assert.deepEqual(second, { added: 0, skipped: 2 }, "réimporter n'ajoute rien");
        const apres = (await rpc(dirigeant, "banque.lines", societe, compte)) as Array<{
          montant: string;
        }>;
        assert.equal(apres.length, avant + 2);
      });

      it("un relevé qui ne se ferme pas se montre mais ne s'importe pas", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "releve_bancaire", lu(true));
        const r = (await rpc(dirigeant, "banque.releveLu", societe, id)) as {
          importable: boolean;
          motif: string;
          rang: number | null;
        };
        assert.deepEqual([r.importable, r.motif, r.rang], [false, "ligne_signalee", 2]);
        await assert.rejects(
          rpc(dirigeant, "banque.importerLeReleveLu", {
            tenantId: societe,
            pieceId: id,
            compteId: compte,
          }),
          /refus\.banque\.releve_non_ferme/u,
        );
      });

      it("le RIB lu ne s'importe pas sur un autre compte ; sans IBAN, la personne choisit", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "releve_bancaire", lu(false));
        const autreIban = (await rpc(dirigeant, "banque.createAccount", {
          tenantId: societe,
          entityId: null,
          label: `Troisième banque ${marque}`,
          iban: enIban("99002000000087654321"),
          devise: "TND",
          accountCode: (
            (await rpc(dirigeant, "banque.listAccounts", societe)) as Array<{
              id: string;
              accountCode: string;
            }>
          ).find((c) => c.id === compte)!.accountCode,
        })) as string;
        await assert.rejects(
          rpc(dirigeant, "banque.importerLeReleveLu", {
            tenantId: societe,
            pieceId: id,
            compteId: autreIban,
          }),
          /refus\.banque\.releve_autre_compte/u,
        );
        /*
         * Un compte sans IBAN ne contredit pas le RIB lu : la personne en répond. Ce relevé (même
         * RIB, mêmes lignes) est déjà importé plus haut : la clé tient au RIB lu, le dossier ne
         * le reçoit pas deux fois, même sur un autre compte.
         */
        const r = await rpc(dirigeant, "banque.importerLeReleveLu", {
          tenantId: societe,
          pieceId: id,
          compteId: autre,
        });
        assert.deepEqual(r, { added: 0, skipped: 2 });
      });

      it("sans RIB lu, la pièce s'importe une seule fois, quel que soit le compte choisi", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "releve_bancaire", releve(false));
        const r = (await rpc(dirigeant, "banque.releveLu", societe, id)) as {
          importable: boolean;
          compteId: string | null;
        };
        assert.deepEqual([r.importable, r.compteId], [true, null]);
        const importer = (compteId: string) =>
          rpc(dirigeant, "banque.importerLeReleveLu", { tenantId: societe, pieceId: id, compteId });
        assert.deepEqual(await importer(autre), { added: 2, skipped: 0 });
        assert.deepEqual(await importer(compte), { added: 0, skipped: 2 });
      });

      it("une facture n'est pas un relevé, et qui ne lit pas la pièce n'en voit rien", async () => {
        const facture = await pieceVideDeFacture();
        assert.equal(await rpc(dirigeant, "banque.releveLu", societe, facture), null);
        const id = await pieceVideDeFacture();
        await inscrire(id, "releve_bancaire", lu(false));
        assert.equal(await rpc(etranger, "banque.releveLu", societe, id), null);
      });

      /*
       * Le crayon du relevé (24 décembre 2026, maquette validée) : une correction est une
       * précision, le relevé corrigé se rejuge par le Socle, et ce qui se ferme s'importe.
       */
      it("les relevés lus du dossier : fermé, ouvert ou déjà à la banque, avec leur en-tête", async () => {
        const ferme = await pieceVideDeFacture();
        await inscrire(ferme, "releve_bancaire", [
          ...lu(false),
          ["banque_nom", "BANQUE FICTIVE", "conforme"],
          ["periode_debut", "2026-04-01", "conforme"],
          ["periode_fin", "2026-04-30", "conforme"],
        ]);
        const ouvert = await pieceVideDeFacture();
        await inscrire(ouvert, "releve_bancaire", lu(true));
        const importe = await pieceVideDeFacture();
        await inscrire(importe, "releve_bancaire", releve(false));
        await rpc(dirigeant, "banque.importerLeReleveLu", {
          tenantId: societe,
          pieceId: importe,
          compteId: await compteNeuf(),
        });
        type Lu = {
          pieceId: string;
          importable: boolean;
          rang?: number | null;
          compteId: string | null;
          importees: unknown[];
          lignes?: unknown[];
          entete: Record<string, string | null>;
        };
        const liste = (await rpc(dirigeant, "banque.relevesLus", societe)) as Lu[];
        const de = (id: string) => liste.find((r) => r.pieceId === id);
        assert.deepEqual(de(ferme)?.entete, {
          banque: "BANQUE FICTIVE",
          debut: "2026-04-01",
          fin: "2026-04-30",
          soldeInitial: "1000.000",
          soldeFinal: "1200.000",
        });
        assert.equal(de(ferme)?.importable, true);
        assert.equal(de(ferme)?.compteId, compte);
        assert.equal(de(ferme)?.lignes?.length, 2);
        assert.equal(de(ouvert)?.importable, false);
        assert.equal(de(ouvert)?.rang, 2);
        assert.equal(de(importe)?.importees.length, 2);
        // Une facture n'est pas un relevé ; un étranger au dossier n'en voit aucun.
        assert.equal(de(await pieceVideDeFacture()), undefined);
        assert.deepEqual(await rpc(etranger, "banque.relevesLus", societe), []);
      });

      describe("un relevé se corrige au crayon", () => {
        type VueCorrigee = {
          groupes: Array<{
            valeurs: Array<{ role: string; valeur: string | null; corrige?: boolean }>;
          }>;
          rangees: Array<{ rang: number; statut: string; soldeCalcule?: string | null }>;
          fermeture: { statut: string; rang: number | null; motif: string | null } | null;
          calcul?: { credits: string; debits: string; solde: string | null; ecart: string | null };
        };
        const corriger = (
          id: string,
          corrections: Array<{ champ: string; rang: number | null; valeur: string | null }>,
        ) => rpc(dirigeant, "capture.corrigerLaLecture", id, corrections);
        const laVue = (id: string) =>
          rpc(dirigeant, "capture.vueDeLaLecture", id) as Promise<VueCorrigee>;

        it("la ligne signalée, redite, se prouve ; le relevé s'importe, puis ne se corrige plus", async () => {
          const id = await pieceVideDeFacture();
          await inscrire(id, "releve_bancaire", releve(true));
          assert.deepEqual(
            await corriger(id, [
              { champ: "ligne_debit", rang: 2, valeur: "100,000" },
              { champ: "ligne_credit", rang: 2, valeur: null },
            ]),
            { corrigees: 2 },
          );
          const v = await laVue(id);
          assert.deepEqual(v.fermeture, { statut: "prouvee", rang: null, motif: null });
          assert.deepEqual(
            v.rangees.map((r) => [r.rang, r.statut, r.soldeCalcule]),
            [
              [1, "prouve", "1300.000"],
              [2, "prouve", "1200.000"],
            ],
          );
          assert.deepEqual(v.calcul, {
            credits: "300.000",
            debits: "100.000",
            solde: "1200.000",
            ecart: "0.000",
          });
          const r = (await rpc(dirigeant, "banque.releveLu", societe, id)) as {
            importable: boolean;
          };
          assert.equal(r.importable, true);
          assert.deepEqual(
            await rpc(dirigeant, "banque.importerLeReleveLu", {
              tenantId: societe,
              pieceId: id,
              compteId: await compteNeuf(),
            }),
            { added: 2, skipped: 0 },
          );
          await assert.rejects(
            corriger(id, [{ champ: "solde_final", rang: null, valeur: "1300,000" }]),
            /refus\.precision\.releve_importe/u,
          );
          // La porte elle-même refuse, appelée sans passer par l'API (R6).
          await assert.rejects(
            sousIdentite(dirigeant.id, (db) =>
              db.query(`select public.capture_lecture_corriger($1, 'releve_bancaire', $2::jsonb)`, [
                id,
                JSON.stringify([{ champ: "solde_final", rang: null, valeur: "130000" }]),
              ]),
            ),
            /refus\.precision\.releve_importe/u,
          );
        });

        it("la base nomme le lot d'un relevé lu comme l'API", async () => {
          const id = await pieceVideDeFacture();
          const { rows } = await sousIdentite(dirigeant.id, (db) =>
            db.query<{ lot: string }>(`select app.lot_du_releve_lu($1)::text as lot`, [id]),
          );
          assert.equal(rows[0]?.lot, lotEnUuid(lotDuReleveLu(id)));
        });

        it("un solde corrigé qui ne ferme plus : l'écart se montre, rien ne s'importe", async () => {
          const id = await pieceVideDeFacture();
          await inscrire(id, "releve_bancaire", releve(false));
          await corriger(id, [{ champ: "solde_final", rang: null, valeur: "1300.000" }]);
          const v = await laVue(id);
          const final = v.groupes.flatMap((g) => g.valeurs).find((x) => x.role === "solde_final")!;
          assert.deepEqual([final.valeur, final.corrige], ["1300.000", true]);
          assert.equal(v.fermeture?.statut, "signalee");
          assert.equal(v.calcul?.ecart, "100.000");
          const r = (await rpc(dirigeant, "banque.releveLu", societe, id)) as {
            importable: boolean;
          };
          assert.equal(r.importable, false);
        });

        it("la saisie est bornée : un champ hors de la grille, un montant trop précis", async () => {
          const id = await pieceVideDeFacture();
          await inscrire(id, "releve_bancaire", releve(false));
          await assert.rejects(
            corriger(id, [{ champ: "ttc", rang: null, valeur: "1" }]),
            /refus\.precision\.champ/u,
          );
          await assert.rejects(
            corriger(id, [{ champ: "solde_final", rang: null, valeur: "1200.0001" }]),
            /refus\.precision\.montant_illisible/u,
          );
          await assert.rejects(
            corriger(id, [{ champ: "ligne_debit", rang: null, valeur: "1" }]),
            /refus\.precision\.champ/u,
          );
        });

        it("rangé dans « Banque », rien lu : la revue voit ses rubriques vides et les remplit", async () => {
          n += 1;
          const { id } = (await rpc(dirigeant, "capture.enregistrer", {
            tenantId: societe,
            source: "pdf",
            vis: "entite",
            idempotencyKey: `${marque}-vide-${n}`,
            contentType: "application/pdf",
            pageCount: 1,
            documentKind: "releve_bancaire",
          })) as { id: string };
          // La société garde l'écran de la pièce non lue ; la revue voit la grille du type.
          assert.equal(await laVue(id), null);
          const enRevue = () =>
            rpc(dirigeant, "capture.vueDeLaLecture", id, "fr", {
              revue: true,
            }) as Promise<VueCorrigee & { grille: string }>;
          const vide = await enRevue();
          assert.equal(vide.grille, "releve_bancaire");
          const valeurs = vide.groupes.flatMap((g) => g.valeurs);
          assert.ok(valeurs.length > 0);
          assert.ok(valeurs.every((x) => x.valeur === null));
          assert.deepEqual(
            await corriger(id, [{ champ: "solde_initial", rang: null, valeur: "1000,000" }]),
            { corrigees: 1 },
          );
          const remplie = (await enRevue()).groupes
            .flatMap((g) => g.valeurs)
            .find((x) => x.valeur !== null);
          assert.equal(remplie?.valeur, "1000.000");
          assert.equal(remplie?.corrige, true);
        });

        it("qui ne voit pas la pièce ne la corrige pas", async () => {
          const id = await pieceVideDeFacture();
          await inscrire(id, "releve_bancaire", releve(false));
          await assert.rejects(
            rpc(etranger, "capture.corrigerLaLecture", id, [
              { champ: "solde_final", rang: null, valeur: "1" },
            ]),
          );
        });
      });
    });

    describe("l'écran d'une carte fiscale et d'une déclaration CNSS suit sa famille", () => {
      type Valeur = {
        role: string;
        valeur: string | null;
        masquee: boolean;
        citation: { page: number; bbox: Record<string, number> } | null;
      };
      type VueDeFamille = {
        grille: string;
        groupes: Array<{ code: string; valeurs: Valeur[] }>;
        rangees: Array<{ valeurs: Valeur[] }>;
        ecran: {
          famille: string;
          groupeCle: string;
          controle: string;
          onglets: string[];
          echeancePosee: boolean;
        } | null;
      };
      const vue = (id: string) =>
        rpc(dirigeant, "capture.vueDeLaLecture", id) as Promise<VueDeFamille>;
      const valeur = (v: VueDeFamille, groupe: string, role: string) =>
        v.groupes.find((g) => g.code === groupe)!.valeurs.find((x) => x.role === role)!;

      it("la carte : son matricule en information clé, comparé à la fiche, et sa citation", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "carte_identification_fiscale", [
          ["raison_sociale", nom, "conforme"],
          ["matricule_fiscal_complet", mf, "conforme"],
          ["date_delivrance", "2026-09-02", "conforme"],
        ]);
        const v = await vue(id);
        assert.deepEqual(v.ecran, {
          famille: "fiscal",
          groupeCle: "matricule",
          controle: "matricule",
          // La pièce s'ouvre par sa vignette, plus par un onglet (11 décembre 2026).
          onglets: ["lecture", "suivi"],
          echeancePosee: false,
        });
        const m = valeur(v, "matricule", "matricule");
        assert.equal(m.valeur, mf);
        assert.equal(m.masquee, false);
        assert.equal(m.citation?.page, 1);
        assert.deepEqual(Object.keys(m.citation?.bbox ?? {}).sort(), ["x0", "x1", "y0", "y1"]);
        // La carte n'imprime pas de forme juridique : non lue, la ligne ne se montre pas.
        assert.equal(
          v.groupes.flatMap((g) => g.valeurs).some((x) => x.role === "forme_juridique"),
          false,
        );
        // Non lu, un champ que la carte imprime reste montré : ni valeur, ni citation.
        assert.equal(valeur(v, "titulaire", "activite").citation, null);
      });

      it("la CNSS : lecture seule, l'échéance posée par le comptable, les données personnelles masquées", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "declaration_cnss_trimestrielle", [
          ["employeur_numero_cnss", "123456306", "conforme"],
          ["masse_salariale_declaree", "12500000", "conforme"],
          ["ligne_nom_prenom", "SALARIE FICTIF", "conforme", 1],
          ["ligne_cin", "01234567", "conforme", 1],
          ["ligne_matricule_cnss", "987654321", "conforme", 1],
        ]);
        const v = await vue(id);
        assert.equal(v.ecran?.famille, "social");
        assert.equal(v.ecran?.echeancePosee, true);
        assert.equal(v.ecran?.groupeCle, "masse");
        const affiliation = valeur(v, "sous_titre", "affiliation");
        assert.deepEqual([affiliation.valeur, affiliation.masquee], ["••• 306", true]);
        assert.equal(valeur(v, "masse", "masse_salariale").valeur, "12500.000");
        const brut = JSON.stringify(v);
        for (const secret of ["01234567", "987654321", "123456306"])
          assert.ok(!brut.includes(secret), `${secret} ne sort pas de la base`);
      });

      it("une carte lue comme telle, même déclarée autrement, ne fige pas le matricule", async () => {
        const fige = async () =>
          (
            await admin.query<{ r: boolean }>(`select app.matricule_fige_par_les_pieces($1) as r`, [
              societe,
            ])
          ).rows[0]!.r;
        // La société a déjà d'autres pièces (les cas plus haut) : figé. On le vérifie sur une
        // société neuve, dont la seule pièce est une carte lue sous un autre type déclaré.
        assert.equal(await fige(), true);
        const neuve = await sousIdentite(dirigeant.id, async (db) => {
          const { rows } = await organisationDEssai(db, `$1, $2, $3, $4, 'TN', 'TND'`, [
            "pme",
            `${nom} BIS`,
            "mandate",
            matriculeDEssai("B", "M"),
          ]);
          return rows[0]!.id;
        });
        try {
          const figee = async () =>
            (
              await admin.query<{ r: boolean }>(
                `select app.matricule_fige_par_les_pieces($1) as r`,
                [neuve],
              )
            ).rows[0]!.r;
          const id = await pieceVideDeFacture(neuve);
          assert.equal(await figee(), true, "déclarée autrement, lue comme une facture : figé");
          await inscrire(id, "carte_identification_fiscale", [["raison_sociale", nom, "conforme"]]);
          assert.equal(await figee(), false, "lue comme une carte : le matricule se corrige");
        } finally {
          await admin.query(
            `update identity.organizations
                set archived_at = now(), archived_reason = 'fixture de test automatisé'
              where id = $1 and archived_at is null`,
            [neuve],
          );
        }
      });
    });

    describe("les rôles de la vue se disent dans les trois langues", () => {
      it("chaque grille, groupe et rôle de ref.grille_vue a son texte en fr, en et ar", async () => {
        const { rows } = await admin.query<{
          grille_code: string;
          groupe: string | null;
          role: string;
          rangees: boolean;
        }>(
          `select distinct grille_code, groupe, role,
                  exists (select 1 from ref.grille_vue r
                           where r.grille_code = v.grille_code and r.section = 'rangee') as rangees
             from ref.grille_vue v`,
        );
        assert.ok(rows.length > 0);
        const manques: string[] = [];
        for (const [langue, dico] of Object.entries({ fr, en, ar }) as Array<
          [string, Record<string, string>]
        >) {
          for (const r of rows) {
            const cles = [
              `pme.vue.role.${r.role}`,
              `pme.vue.note.${r.grille_code}`,
              // Les lignes et leur fermeture ne se disent que pour une grille qui a des rangées.
              ...(r.rangees
                ? [
                    `pme.vue.rangee.${r.grille_code}`,
                    `pme.vue.rangees.${r.grille_code}`,
                    `pme.vue.fermeture.prouvee.${r.grille_code}`,
                    `pme.vue.fermeture.non_prouvee.${r.grille_code}`,
                    `pme.vue.fermeture.signalee.ligne.${r.grille_code}`,
                  ]
                : []),
              ...(r.groupe ? [`pme.vue.groupe.${r.groupe}`] : []),
            ];
            for (const c of cles) if (!dico[c]?.trim()) manques.push(`${langue}:${c}`);
          }
        }
        assert.deepEqual([...new Set(manques)], []);
      });
    });

    /*
     * AUCUNE PIÈCE LUE HORS FACTURE NE RETOMBE SUR L'ÉCRAN DE LA FACTURE (audit des écrans par type de
     * document, 9 décembre 2026). Une grille « hors facture » est une grille que la bibliothèque
     * nomme par son propre en-tête (`ref.grille_en_tete`) : la facture, elle, se nomme par sa lecture.
     * La liste vient de la base, jamais d'ici : une grille qui reçoit un en-tête sans écran fait
     * échouer cette épreuve.
     */
    describe("chaque type porteur d'une grille hors facture a son écran", () => {
      type GrilleHorsFacture = { grille: string; type: string; champ: string; nature: string };
      const grillesHorsFacture = async () =>
        (
          await admin.query<GrilleHorsFacture>(
            `select g.code as grille, g.document_type as type,
                    -- Un écran sobre n'a pas de vue : un champ de sa grille suffit à la lire.
                    coalesce((select v.champ_code from ref.grille_vue v
                               where v.pack_version_id = g.pack_version_id and v.grille_code = g.code
                                 and v.section = 'resume' order by v.ordre limit 1),
                             (select c.code from ref.grille_champs c
                               where c.grille_id = g.id order by c.code limit 1)) as champ,
                    coalesce((select c.type from ref.grille_vue v
                               join ref.grille_champs c on c.grille_id = g.id and c.code = v.champ_code
                              where v.pack_version_id = g.pack_version_id and v.grille_code = g.code
                                and v.section = 'resume' order by v.ordre limit 1),
                             (select c.type from ref.grille_champs c
                               where c.grille_id = g.id order by c.code limit 1), 'texte') as nature
               from ref.grilles g
               join ref.document_types d on d.code = g.document_type
              where g.pack_version_id = $1
                and exists (select 1 from ref.grille_en_tete e
                             where e.pack_version_id = g.pack_version_id and e.grille_code = g.code)
              order by g.code`,
            [packId],
          )
        ).rows;

      it("chaque grille hors facture a son écran, sa vue, son groupe clé et ses textes en fr, en, ar", async () => {
        const grilles = await grillesHorsFacture();
        assert.ok(grilles.length >= 10, "la base porte les grilles hors facture");
        const { rows: ecrans } = await admin.query<{
          grille_code: string;
          famille: string;
          groupe_cle: string | null;
          controle: string;
          onglets: string[];
        }>(
          `select grille_code, famille, groupe_cle, controle, onglets from ref.grille_ecran
             where pack_version_id = $1`,
          [packId],
        );
        const { rows: vue } = await admin.query<{
          grille_code: string;
          groupe: string | null;
          role: string;
        }>(`select grille_code, groupe, role from ref.grille_vue where pack_version_id = $1`, [
          packId,
        ]);
        const sansEcran = grilles.filter((g) => !ecrans.some((e) => e.grille_code === g.grille));
        assert.deepEqual(sansEcran, [], "aucune grille hors facture sans écran");
        const manques: string[] = [];
        for (const e of ecrans) {
          const roles = vue.filter((v) => v.grille_code === e.grille_code);
          if (e.groupe_cle !== null && !roles.some((v) => v.groupe === e.groupe_cle))
            manques.push(`${e.grille_code}: groupe clé ${e.groupe_cle} absent de la vue`);
          // Sans vue, l'écran est sobre : rien à relire, la pièce et son suivi (9 décembre 2026).
          if (roles.length === 0 && e.onglets.some((o) => o !== "piece" && o !== "suivi"))
            manques.push(`${e.grille_code}: aucune vue, mais un onglet à relire`);
          if (e.groupe_cle === null && e.controle !== "type" && e.controle !== "moteur")
            manques.push(`${e.grille_code}: contrôle ${e.controle} sans groupe clé`);
          const cles = [
            `pme.famille.${e.famille}`,
            `pme.famille.titre.${e.grille_code}`,
            ...roles.flatMap((v) =>
              v.groupe === "titre"
                ? [`pme.famille.h1.${v.role}`]
                : v.groupe === "sous_titre"
                  ? [`pme.famille.sous.${v.role}`]
                  : [],
            ),
          ];
          for (const [langue, dico] of Object.entries({ fr, en, ar }) as Array<
            [string, Record<string, string>]
          >)
            for (const c of cles) if (!dico[c]?.trim()) manques.push(`${langue}:${c}`);
        }
        assert.deepEqual([...new Set(manques)], []);
      });

      it("une pièce lue sous chacune de ces grilles prend son écran, jamais celui de la facture", async () => {
        const valeurDEssai = (nature: string) =>
          nature === "montant" ? "1000000" : nature === "date" ? "2026-03-15" : "VALEUR FICTIVE";
        for (const g of await grillesHorsFacture()) {
          assert.ok(g.champ, `${g.type} (${g.grille}) a un champ à inscrire`);
          const id = await pieceVideDeFacture();
          await inscrire(id, g.grille, [[g.champ, valeurDEssai(g.nature), "conforme"]]);
          const v = (await rpc(dirigeant, "capture.vueDeLaLecture", id)) as {
            grille: string;
            ecran: unknown;
          } | null;
          assert.equal(v?.grille, g.grille, `${g.type} (${g.grille}) a sa vue`);
          assert.ok(v?.ecran, `${g.type} (${g.grille}) a son écran`);
        }
      });

      it("une facture de vente nomme son client : le dossier rend le nom lu", async () => {
        const id = await pieceVideDeFacture();
        await inscrire(id, "facture", [
          ["raison_sociale_emetteur", nom, "prouve"],
          ["nom_client", "GROUPE MERIDANE FICTIF SA", "conforme"],
        ]);
        const d = (await rpc(dirigeant, "capture.dossier", id)) as { client: string | null };
        assert.equal(d.client, "GROUPE MERIDANE FICTIF SA");
        const autre = await pieceVideDeFacture();
        await inscrire(autre, "facture", [["raison_sociale_emetteur", nom, "prouve"]]);
        const sansClient = (await rpc(dirigeant, "capture.dossier", autre)) as {
          client: string | null;
        };
        assert.equal(sansClient.client, null, "non lu : rien, jamais l'émetteur");
      });
    });
  },
);
