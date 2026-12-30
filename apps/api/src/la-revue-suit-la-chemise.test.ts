/**
 * La revue d'une pièce suit sa chemise (24 décembre 2026, maquette approuvée).
 *
 * Un relevé rangé dans « Banque » et que le moteur n'a pas lu : la comptabilité remplit ses
 * rubriques au crayon, il se ferme, ses lignes partent au rapprochement. La file dit où il en est
 * à chaque pas, et la revue ne lui demande ni achat ni vente. Un document sans écriture proposée
 * se dit « à classer ». Montants et noms fictifs.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-revue-suit-la-chemise.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type {
  BankAccount,
  BankStatementLine,
  PropositionDePiece,
  QueueItem,
  ReleveDUnePiece,
} from "@malica/socle/ports/repositories";
import type { VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";
import { JOUR_D_ESSAI } from "./scan/lecture-d-essai.ts";

describe("la revue d'une pièce suit sa chemise", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let n = 0;

  /** Une pièce rangée dans sa chemise à l'import, envoyée au cabinet, que rien n'a lue. */
  const deposer = async (documentKind: string) => {
    n += 1;
    const p = (await s.fait("amel", "capture.enregistrer", {
      tenantId: s.pme,
      source: "pdf",
      vis: "partage",
      idempotencyKey: `chemise-${s.pme}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
      documentKind,
    })) as { id: string };
    return p.id;
  };
  const dansLaFile = async (piece: string) => {
    const file = (await s.fait("expert", "supervision.queue", s.cabinet, s.pme)) as QueueItem[];
    const q = file.find((x) => x.pieceId === piece);
    assert.ok(q, "la pièce est dans la file");
    return q;
  };
  const vue = async (piece: string) =>
    (await s.fait("expert", "capture.vueDeLaLecture", piece, "fr", {
      revue: true,
    })) as VueDeLaLecture;
  const releve = async (piece: string) =>
    (await s.fait("expert", "banque.releveLu", s.pme, piece)) as ReleveDUnePiece;
  const corriger = (
    piece: string,
    corrections: Array<{ champ: string; rang: number | null; valeur: string | null }>,
  ) => s.fait("expert", "capture.corrigerLaLecture", piece, corrections);

  before(async () => {
    s = await monterUneSociete(`chemise-${Date.now()}`);
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  it("un relevé non lu se remplit au crayon, se ferme, et part au rapprochement", async () => {
    const piece = await deposer("releve_bancaire");
    assert.equal((await dansLaFile(piece)).revue, "a_completer");

    // Ni achat ni vente : un relevé n'a pas de sens à trancher.
    const proposition = (await s.fait(
      "expert",
      "office.propositionDePiece",
      piece,
    )) as PropositionDePiece;
    assert.equal(proposition.ok, false);
    assert.equal((proposition as { origineDuSens?: unknown }).origineDuSens ?? null, null);

    // Toutes ses rubriques sont là, vides, et chaque solde dit le champ de son sens.
    const vide = await vue(piece);
    const soldes = vide.groupes.flatMap((g) => g.valeurs).filter((v) => v.sensChamp);
    assert.deepEqual(
      soldes.map((v) => [v.champ, v.valeur, v.sensChamp]),
      [
        ["solde_initial", null, "solde_initial_sens"],
        ["solde_final", null, "solde_final_sens"],
      ],
    );
    assert.equal(vide.rangees.length, 0);
    assert.deepEqual(
      vide.rangeeVide?.map((v) => v.role),
      [...vide.colonnes],
      "une ligne ajoutée porte les colonnes de la vue",
    );

    await corriger(piece, [
      { champ: "solde_initial", rang: null, valeur: "1000,000" },
      { champ: "solde_initial_sens", rang: null, valeur: "credit" },
      { champ: "solde_final", rang: null, valeur: "1200,000" },
      { champ: "solde_final_sens", rang: null, valeur: "credit" },
      { champ: "ligne_date_operation", rang: 1, valeur: "2026-04-02" },
      { champ: "ligne_libelle", rang: 1, valeur: "VERSEMENT" },
      { champ: "ligne_debit", rang: 1, valeur: null },
      { champ: "ligne_credit", rang: 1, valeur: "300,000" },
      { champ: "ligne_date_operation", rang: 2, valeur: "2026-04-09" },
      { champ: "ligne_libelle", rang: 2, valeur: "PRELEVEMENT" },
      { champ: "ligne_debit", rang: 2, valeur: "100,000" },
      { champ: "ligne_credit", rang: 2, valeur: null },
    ]);
    assert.equal((await vue(piece)).fermeture?.statut, "prouvee");
    const ferme = await releve(piece);
    assert.equal(ferme.importable, true);
    assert.deepEqual(ferme.importees, []);
    assert.equal(ferme.compteId, null, "sans RIB lu, la personne choisit le compte");
    assert.equal((await dansLaFile(piece)).revue, "a_rapprocher");

    // Le compte de banque proposé à l'ouverture vient du référentiel.
    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      JOUR_D_ESSAI,
    )) as Array<{ tresorerieAccount: string | null }>;
    assert.ok(ferme.compteAOuvrir);
    assert.ok(moyens.some((m) => m.tresorerieAccount === ferme.compteAOuvrir!.code));

    const compteId = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque de la revue",
      iban: null,
      devise: "TND",
      accountCode: ferme.compteAOuvrir.code,
    })) as string;
    await s.fait("expert", "banque.importerLeReleveLu", {
      tenantId: s.pme,
      pieceId: piece,
      compteId,
    });
    const importe = await releve(piece);
    assert.deepEqual(
      importe.importees.map((l) => [l.at, l.montant]),
      [
        ["2026-04-02", "300.000"],
        ["2026-04-09", "-100.000"],
      ],
    );
    assert.equal((await dansLaFile(piece)).revue, "rapprochement_en_cours");
    await assert.rejects(
      corriger(piece, [{ champ: "solde_final", rang: null, valeur: "1300,000" }]),
      /refus\.precision\.releve_importe/u,
    );
  });

  it("le même relevé, importé ensuite depuis le fichier de la banque, n'ajoute aucune ligne", async () => {
    const compte = ((await s.fait("expert", "banque.listAccounts", s.pme)) as BankAccount[]).find(
      (c) => c.label === "Banque de la revue",
    )!;
    const lignes = async () =>
      (await s.fait("expert", "banque.lines", s.pme, compte.id)) as BankStatementLine[];
    const importees = await lignes();
    assert.equal(importees.length, 2);
    // Ce que l'écran envoie d'un fichier : les mêmes opérations, sous la clé qu'il leur forme.
    const duFichier = (l: Pick<BankStatementLine, "at" | "label" | "montant">) => ({
      at: l.at,
      label: l.label,
      montant: l.montant,
      reference: null,
      idempotencyKey: [compte.id, l.at, l.label, l.montant, ""].join("|"),
    });
    const importer = (lines: ReturnType<typeof duFichier>[]) =>
      s.fait("expert", "banque.importLines", {
        tenantId: s.pme,
        compteId: compte.id,
        batchId: `fichier-${s.pme}`,
        lines,
      });
    const nouvelle = { at: "2026-04-15", label: "AUTRE OPERATION", montant: "-7.000" };
    assert.equal(await importer([...importees, nouvelle].map(duFichier)), 1);
    assert.deepEqual((await lignes()).map((l) => l.label).sort(), [
      "AUTRE OPERATION",
      "PRELEVEMENT",
      "VERSEMENT",
    ]);
  });

  it("un relevé lu après l'import du fichier est déjà au compte", async () => {
    const compte = ((await s.fait("expert", "banque.listAccounts", s.pme)) as BankAccount[]).find(
      (c) => c.label === "Banque de la revue",
    )!;
    const importer = (at: string, label: string, montant: string) =>
      s.fait("expert", "banque.importLines", {
        tenantId: s.pme,
        compteId: compte.id,
        batchId: `fichier-${at}`,
        lines: [{ at, label, montant, reference: null }],
      });
    assert.equal(await importer("2026-06-03", "RETRAIT", "-40.000"), 1);
    const piece = await deposer("releve_bancaire");
    await corriger(piece, [
      { champ: "solde_initial", rang: null, valeur: "500,000" },
      { champ: "solde_initial_sens", rang: null, valeur: "credit" },
      { champ: "solde_final", rang: null, valeur: "460,000" },
      { champ: "solde_final_sens", rang: null, valeur: "credit" },
      { champ: "ligne_date_operation", rang: 1, valeur: "2026-06-03" },
      { champ: "ligne_libelle", rang: 1, valeur: "RETRAIT" },
      { champ: "ligne_debit", rang: 1, valeur: "40,000" },
      { champ: "ligne_credit", rang: 1, valeur: null },
    ]);
    assert.deepEqual(
      (await releve(piece)).importees.map((l) => [l.at, l.montant]),
      [["2026-06-03", "-40.000"]],
    );
    assert.deepEqual(
      await s.fait("expert", "banque.importerLeReleveLu", {
        tenantId: s.pme,
        pieceId: piece,
        compteId: compte.id,
      }),
      { added: 0, skipped: 1 },
    );
  });

  it("une ligne dont la date est impossible ou trop éloignée ne s'importe pas", async () => {
    const compte = ((await s.fait("expert", "banque.listAccounts", s.pme)) as BankAccount[]).find(
      (c) => c.label === "Banque de la revue",
    )!;
    const importer = (at: string) =>
      s.fait("expert", "banque.importLines", {
        tenantId: s.pme,
        compteId: compte.id,
        batchId: `date-${at}`,
        lines: [{ at, label: "OPERATION", montant: "-3.000", reference: null }],
      });
    await assert.rejects(importer("2026-02-30"), { code: "22008" });
    await assert.rejects(importer("2206-04-09"), /refus\.date\.trop_tardive\?date=09%2F04%2F2206/u);
    await assert.rejects(
      importer("1826-04-09"),
      /refus\.date\.trop_ancienne\?date=09%2F04%2F1826/u,
    );
  });

  it("les frais d'un relevé ne comptent pas la TVA payée à la recette des finances", async () => {
    const piece = await deposer("releve_bancaire");
    const operation = (rang: number, libelle: string, debit: string) => [
      { champ: "ligne_date_operation", rang, valeur: "2026-04-09" },
      { champ: "ligne_libelle", rang, valeur: libelle },
      { champ: "ligne_debit", rang, valeur: debit },
      { champ: "ligne_credit", rang, valeur: null },
    ];
    await corriger(piece, [
      ...operation(1, "COMMISSION DE TENUE DE COMPTE", "5,000"),
      ...operation(2, "TVA MARS 2026 RECETTE DES FINANCES", "12450,000"),
    ]);
    const frais = (await vue(piece)).groupes.find((g) => g.code === "frais");
    assert.deepEqual(
      [...new Set(frais?.valeurs.map((v) => Number(v.valeur)))],
      [5],
      "seule la commission est un frais",
    );
  });

  it("une pièce sans écriture proposée se dit à classer ; une facture garde ses règles", async () => {
    assert.equal((await dansLaFile(await deposer("statuts"))).revue, "a_classer");
    assert.equal((await dansLaFile(await deposer("facture_achat"))).revue ?? null, null);
  });
});
