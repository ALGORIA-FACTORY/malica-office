/**
 * La TVA non déductible a son code, son motif et sa place dans la déclaration : un ticket de
 * carburant, la réparation d'une voiture de tourisme, un assujetti partiel. Rien ne passe en TVA
 * déductible, et la déclaration demande ces achats hors taxe.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-tva-non-deductible-a-son-code.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type {
  DeclarationTva,
  MotifDeTvaNonDeductible,
  PropositionDePiece,
  TaxRate,
} from "@malica/socle/ports/repositories";
import { tvaDesExtraits } from "@malica/socle/engines/tva/des-extraits";

import { AVANT, BASE_CONFIGUREE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";

const MOIS = AVANT.du.slice(0, 7);
const REPARATION = "Réparation de voiture";

describe("la TVA non déductible a son code", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  let charge = "";
  let fournisseur = "";
  let tva = "";
  /** Le journal d'une écriture sur un ticket : celui que le référentiel lui donne. */
  let journalLibre = "";

  before(async () => {
    essais = await ouvrirLesDossiersATva("tva-nd");
    const { rows } = await essais.admin.query<{ m: string; f: string; v: string }>(
      `select main_account as m, counterparty_account as f, vat_account as v
         from ref.account_mappings
        where pack_version_id = $1 and tax_code = 'TVA19' and document_kind = 'facture_achat'`,
      [essais.packId],
    );
    [charge, fournisseur, tva] = [rows[0]!.m, rows[0]!.f, rows[0]!.v];
    const { rows: types } = await essais.admin.query<{ journal: string }>(
      "select journal_libre as journal from ref.document_types where code = 'ticket_caisse'",
    );
    journalLibre = types[0]!.journal;
  });
  after(() => essais.fermer());

  const monter = async () => {
    const s = await essais.monter();
    const { rpc, packId, admin } = essais;
    type Ligne = [
      compte: string,
      debit: string,
      credit: string,
      code?: string | undefined,
      motif?: string | undefined,
    ];
    const saisir = (pieceId: string, lignes: Ligne[], type: string, journal = "ACH") =>
      rpc(s.expert, "office.forcer", {
        pieceId,
        journal,
        date: AVANT.le,
        libelle: "Saisie de la comptabilité",
        lignes: lignes.map(([account_code, debit, credit, code, motif]) => ({
          account_code,
          libelle: "Saisie",
          debit,
          credit,
          tax_code: code ?? null,
          motif_tva: motif ?? null,
        })),
        typeDeDocument: type,
      }) as Promise<string>;
    const inscrire = async (montants: Ligne[], type = "facture_achat") => {
      const id = await s.justificatif(type);
      await saisir(id, montants, type);
      await rpc(s.expert, "office.prendreDansLaDeclaration", id, MOIS).catch(() => undefined);
      return id;
    };
    /** La déclaration du mois, telle que les écrans la calculent. */
    const declaration = async (vue: "comptabilisee" | "societe" = "comptabilisee") => {
      const [extraits, taux, lignes] = await Promise.all([
        vue === "societe"
          ? rpc(s.dirigeant, "office.extraitsTransmis", s.pme, AVANT.du, AVANT.au)
          : rpc(s.expert, "office.bookedExtracts", s.pme, AVANT.du, AVANT.au),
        rpc(s.expert, "referentiel.taxRates", packId, "TN", "fr", true),
        rpc(s.expert, "referentiel.declarationTva", packId, s.pme, AVANT.du),
      ]);
      const r = tvaDesExtraits({
        period: MOIS,
        currency: { code: "TND", decimals: 3 },
        rows: extraits as Parameters<typeof tvaDesExtraits>[0]["rows"],
        taux: taux as TaxRate[],
        declaration: lignes as DeclarationTva,
      });
      return Object.fromEntries(
        r.declaration.map((l) => [l.code, [l.base, l.vat, l.a_completer ?? 0]]),
      );
    };
    const proposer = async (id: string) => {
      const r = (await rpc(s.expert, "office.propositionDePiece", id)) as PropositionDePiece;
      assert.ok(r.ok, r.ok ? "" : r.raison);
      return r;
    };
    const fiche = (regime: string, prorata: number | null) =>
      admin.query(
        `insert into identity.fiches_fiscales
           (tenant_id, regime_tva, prorata_tva, source, valid_from, created_by)
         values ($1, $2, $3, 'saisie', date '2020-01-01', $4)`,
        [s.pme, regime, prorata, s.dirigeant.id],
      );
    return { ...s, saisir, inscrire, declaration, proposer, fiche };
  };
  const lignesDe = (r: Extract<PropositionDePiece, { ok: true }>) =>
    r.proposition.lignes.map((l) => [
      l.tax_code,
      Number(l.debit) ? l.debit : `-${l.credit}`,
      l.motif_tva ?? null,
    ]);

  it("un ticket de carburant : toute la dépense au coût, rien à déduire, son montant à compléter", async () => {
    const s = await monter();
    const id = await s.justificatif("ticket_caisse");
    const ticket = (code?: string, motif?: string) =>
      s.saisir(
        id,
        [
          [charge, "100.000", "0", code, motif],
          [fournisseur, "0", "100.000"],
        ],
        "ticket_caisse",
        journalLibre,
      );
    await assert.rejects(ticket(), /refus\.ecriture\.taxe_sans_tva/);
    await assert.rejects(ticket("TVAND"), /refus\.ecriture\.taxe_motif/, "le motif se dit");
    await assert.rejects(ticket("TVAND", "INCONNU"), /refus\.ecriture\.taxe_motif/);
    await ticket("TVAND", "PIECE_NON_CONFORME");
    const d = await s.declaration();
    assert.deepEqual(d["ACHATS_SANS_DROIT_A_DEDUCTION"], ["100.000", "0.000", 1]);
    assert.deepEqual(d["TVA_DEDUCTIBLE_BIENS_SERVICES"], ["0.000", "0.000", 0]);
  });

  it("deux lignes, le hors taxe et sa TVA : la déclaration demande le hors taxe", async () => {
    const s = await monter();
    await s.inscrire([
      [charge, "200.000", "0", "TVAND", "VOITURE_TOURISME"],
      [charge, "38.000", "0", "TVAND", "VOITURE_TOURISME"],
      [fournisseur, "0", "238.000"],
    ]);
    await s.inscrire([
      [charge, "80.000", "0", "SANSTVA"],
      [fournisseur, "0", "80.000"],
    ]);
    await s.inscrire([
      [charge, "50.000", "0", "EXO"],
      [fournisseur, "0", "50.000"],
    ]);
    const d = await s.declaration();
    assert.deepEqual(d["ACHATS_SANS_DROIT_A_DEDUCTION"], ["200.000", "0.000", 0]);
    assert.deepEqual(d["ACHATS_AUPRES_DE_NON_ASSUJETTIS"], ["80.000", "0.000", 0]);
    assert.deepEqual(d["ACHATS_EXONERES"], ["50.000", "0.000", 0]);
    assert.deepEqual(d["TVA_DEDUCTIBLE_BIENS_SERVICES"], ["0.000", "0.000", 0]);
  });

  it("ces codes sont ceux d'un achat, jamais d'une vente ni d'une ligne de TVA", async () => {
    const s = await monter();
    const vente = await s.justificatif("facture_vente");
    for (const [code, motif] of [["SANSTVA"], ["TVAND", "HORS_EXPLOITATION"]] as const)
      await assert.rejects(
        s.saisir(
          vente,
          [
            [fournisseur, "10.000", "0"],
            [charge, "0", "10.000", code, motif],
          ],
          "facture_vente",
          "VEN",
        ),
        /refus\.ecriture\.taxe_sens/,
      );
    const achat = await s.justificatif("facture_achat");
    await assert.rejects(
      s.saisir(
        achat,
        [
          [charge, "10.000", "0", "TVA19"],
          [tva, "1.900", "0", "TVAND", "HORS_EXPLOITATION"],
          [fournisseur, "0", "11.900"],
        ],
        "facture_achat",
      ),
      /refus\.ecriture\.taxe_tva/,
    );
  });

  it("un dossier non assujetti ne récupère rien : aucun code ne lui est demandé", async () => {
    const s = await monter();
    await s.fiche("non_assujetti", null);
    const id = await s.justificatif("facture_achat");
    await s.saisir(
      id,
      [
        [charge, "119.000", "0"],
        [fournisseur, "0", "119.000"],
      ],
      "facture_achat",
    );
  });

  it("un véhicule : la TVA reste au coût, la comptabilité dit son usage, et valide", async () => {
    const s = await monter();
    const { rpc } = essais;
    const id = await s.piece("facture_achat", REPARATION, AVANT.le);
    const AU_COUT = [
      ["TVAND", "1234.560", "VOITURE_TOURISME"],
      ["TVAND", "234.566", "VOITURE_TOURISME"],
    ];
    const reserve = (r: Extract<PropositionDePiece, { ok: true }>) =>
      (r.reserves ?? []).some((x) => x.code === "vehicule_a_dire");
    const avant = await s.proposer(id);
    assert.deepEqual(lignesDe(avant).slice(0, 2), AU_COUT, "sans réponse, au coût");
    assert.ok(reserve(avant), "et la question est posée");

    await assert.rejects(
      rpc(s.expert, "office.direLUsageDuVehicule", id, "inconnu"),
      /refus\.vehicule\.saisie/,
    );
    await assert.rejects(
      rpc(s.dirigeant, "office.direLUsageDuVehicule", id, "utilitaire"),
      /refus\.vehicule\.droits/,
    );
    const utilitaire = (await rpc(
      s.expert,
      "office.direLUsageDuVehicule",
      id,
      "utilitaire",
    )) as Extract<PropositionDePiece, { ok: true }>;
    assert.ok(!reserve(utilitaire));
    assert.ok(
      lignesDe(utilitaire).some(([code, m]) => code === "TVA19" && m === "234.566"),
      "un utilitaire déduit",
    );
    assert.ok(!lignesDe(utilitaire).some(([code]) => code === "TVAND"));

    await rpc(s.expert, "office.direLUsageDuVehicule", id, "tourisme");
    const tourisme = await s.proposer(id);
    assert.deepEqual(lignesDe(tourisme).slice(0, 2), AU_COUT);
    assert.ok(!reserve(tourisme), "la réponse est donnée");
    await rpc(s.expert, "office.valider", id, tourisme.empreinte);
    const d = await s.declaration();
    assert.deepEqual(d["ACHATS_SANS_DROIT_A_DEDUCTION"], ["1234.560", "0.000", 0]);
    assert.deepEqual(d["TVA_DEDUCTIBLE_BIENS_SERVICES"], ["0.000", "0.000", 0]);
    await assert.rejects(
      rpc(s.expert, "office.direLUsageDuVehicule", id, "utilitaire"),
      /refus\.vehicule\.ecriture_vivante/,
    );
  });

  it("un assujetti partiel déduit sa part ; le reste rejoint la charge", async () => {
    const s = await monter();
    await s.fiche("partiel", 60);
    const id = await s.piece("facture_achat", "Fournitures de bureau", AVANT.le);
    const r = await s.proposer(id);
    assert.deepEqual(
      lignesDe(r).filter(([code]) => code),
      [
        ["TVA19", "1234.560", null],
        ["TVAND", "93.826", "PRORATA"],
        ["TVA19", "140.740", null],
      ],
    );
    await essais.rpc(s.expert, "office.valider", id, r.empreinte);
    const d = await s.declaration();
    assert.deepEqual(d["TVA_DEDUCTIBLE_BIENS_SERVICES"], ["1234.560", "140.740", 0]);
    assert.deepEqual(d["ACHATS_SANS_DROIT_A_DEDUCTION"], ["0.000", "0.000", 0]);
  });

  it("la TVA du mois de la société déduit d'un achat lu ce que son écriture en déduira", async () => {
    const s = await monter();
    await s.fiche("partiel", 60);
    const fournitures = await s.piece("facture_achat", "Fournitures de bureau", AVANT.le);
    const voiture = await s.piece("facture_achat", REPARATION, AVANT.le);
    const lue = await s.declaration("societe");
    assert.deepEqual(lue["TVA_DEDUCTIBLE_BIENS_SERVICES"], ["1234.560", "140.740", 0]);
    assert.deepEqual(lue["ACHATS_SANS_DROIT_A_DEDUCTION"], ["1234.560", "0.000", 0]);

    for (const id of [fournitures, voiture])
      await essais.rpc(s.expert, "office.valider", id, (await s.proposer(id)).empreinte);
    assert.deepEqual(await s.declaration(), lue, "comptabilisées, le mois ne bouge pas");
    assert.deepEqual(await s.declaration("societe"), lue);
  });

  it("un utilitaire dit par la comptabilité, ou un assujetti entier : la lecture déduit tout", async () => {
    const s = await monter();
    const id = await s.piece("facture_achat", REPARATION, AVANT.le);
    const deduite = async () =>
      (await s.declaration("societe"))["TVA_DEDUCTIBLE_BIENS_SERVICES"]?.[1];
    assert.equal(await deduite(), "0.000", "une voiture : au coût tant que personne ne répond");
    await essais.rpc(s.expert, "office.direLUsageDuVehicule", id, "utilitaire");
    assert.equal(await deduite(), "234.566");
    await s.piece("facture_achat", "Fournitures de bureau", AVANT.le);
    assert.equal(await deduite(), "469.132");
  });

  it("l'avoir d'un achat gardé au coût s'y reprend : la déclaration revient à zéro", async () => {
    const s = await monter();
    const { rpc } = essais;
    const facture = await s.piece("facture_achat", REPARATION, AVANT.le);
    await rpc(s.expert, "office.direLUsageDuVehicule", facture, "tourisme");
    await rpc(s.expert, "office.valider", facture, (await s.proposer(facture)).empreinte);
    const avoir = await s.piece("facture_achat", REPARATION, AVANT.le, "AVOIR");
    await rpc(s.expert, "office.rattacherLaFacture", avoir, facture);
    const r = await s.proposer(avoir);
    assert.deepEqual(
      lignesDe(r).filter(([code]) => code),
      [
        ["TVAND", "-1234.560", "VOITURE_TOURISME"],
        ["TVAND", "-234.566", "VOITURE_TOURISME"],
      ],
    );
    await rpc(s.expert, "office.valider", avoir, r.empreinte);
    const d = await s.declaration();
    assert.deepEqual(d["ACHATS_SANS_DROIT_A_DEDUCTION"], ["0.000", "0.000", 0]);
    assert.deepEqual(d["TVA_DEDUCTIBLE_BIENS_SERVICES"], ["0.000", "0.000", 0]);
  });

  it("une lecture ne choisit jamais ces codes ; la comptabilité lit les motifs et leur conseil", async () => {
    const s = await monter();
    const { rpc, packId } = essais;
    const codes = async (...options: unknown[]) =>
      (
        (await rpc(s.expert, "referentiel.taxRates", packId, "TN", "fr", ...options)) as TaxRate[]
      ).map((t) => t.code);
    assert.ok(!(await codes()).some((c) => c === "TVAND" || c === "SANSTVA"));
    assert.ok((await codes(true)).includes("TVAND"));
    const id = await s.piece("facture_achat", "Fournitures de bureau", AVANT.le);
    const auCrayon = (await rpc(s.expert, "capture.codesDeTva", id, "fr")) as { code: string }[];
    assert.ok(auCrayon.length > 0 && !auCrayon.some((c) => c.code === "TVAND"));
    for (const langue of ["fr", "en", "ar"]) {
      const motifs = (await rpc(
        s.expert,
        "office.motifsDeTvaNonDeductible",
        langue,
      )) as MotifDeTvaNonDeductible[];
      assert.equal(motifs.length, 6);
      assert.deepEqual(
        motifs.filter((m) => m.libelle === m.code),
        [],
        langue,
      );
      assert.ok(motifs.find((m) => m.typesDePiece.includes("ticket_caisse"))?.aide);
      const usages = (await rpc(s.expert, "office.usagesDuVehicule", langue)) as unknown[];
      assert.equal(usages.length, 3);
    }
  });

  it("le modèle d'un achat de services met la TVA non récupérable dans la charge", async () => {
    const { rows } = await essais.admin.query<{ role: string; grandeur: string }>(
      `select role_code as role, grandeur from ref.entry_template_lines
        where template_code = 'ACHAT_TVA_NON_RECUPERABLE_SERVICE' order by ordre`,
    );
    assert.deepEqual(rows, [
      { role: "ACHAT_SERVICES_EXTERIEURS", grandeur: "montant_ht + tva_nd" },
      { role: "FOURNISSEUR_COLLECTIF", grandeur: "ttc" },
    ]);
  });
});
