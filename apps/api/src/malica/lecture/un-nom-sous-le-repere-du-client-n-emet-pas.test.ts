import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { buildExtractFromTokenPlan } from "./read-piece.ts";
import { reperesQuiNommentLeClient } from "./repere-du-client.ts";
import { GRILLE_DE_LA_LECTURE_CITEE, lireLeContexteDuSudoku } from "./sudoku.ts";
import type { PageToken } from "./token-plan.ts";
import type { VisionSelection } from "./vision.ts";
import { devisesDEssai } from "../../scan/devise-d-essai.ts";

/**
 * Le nom du dossier, imprimé après « السيد », est celui du CLIENT — OCR-43.
 *
 * ================================================================= POURQUOI
 *
 * Recette du 27 novembre 2026, ligne OCR-43 : un achat arabe manuscrit (0515,
 * taux 13 %), nature laissée à « Je ne sais pas ». Le fournisseur arabe n'a pas
 * été lu ; le nom de la société, imprimé sur la ligne du client, a été désigné
 * comme ÉMETTEUR, et la pièce est sortie « Facture vente » — « TVA que vous avez
 * collectée » — avec un bouton « Transmettre » normal : le cabinet aurait reçu
 * une vente fictive de 14 669,923 TND.
 *
 * Aucune contradiction interne ne le trahit : émetteur = le dossier, sens =
 * vente, c'est COHÉRENT dans son inversion. Ce qui le trahit est sur la page :
 * le nom suit le repère du client (« السيد », « Client », « Livré à »), sur sa
 * ligne. Ces repères sont ceux de la grille `facture` en base (champs du
 * client), jamais écrits ici.
 *
 * La pièce du pilote n'est pas dans le dépôt : le plan ci-dessous est une
 * fixture SYNTHÉTIQUE (un nom de société fictif, aucun matricule réel), disposée
 * comme le constat la décrit.
 *
 * Quand le nom désigné comme émetteur est sous un repère du client, le sens ne
 * se déduit pas et ne se croit pas : il est demandé, et le nom n'est pas retenu
 * comme émetteur.
 */

const tok = (
  ordinal: number,
  text: string,
  x0: number,
  y0: number,
  largeur = 0.012,
): PageToken => ({
  page: 1,
  ordinal,
  text,
  x0,
  y0,
  x1: x0 + largeur * [...text].length,
  y1: y0 + 0.014,
});

// Une facture arabe : le titre, puis « السيد » à droite de la ligne du client et,
// à sa gauche, le nom du dossier. Le nom du fournisseur (arabe) n'est pas lu.
const NOM_DU_DOSSIER = "NORVALINE SOLUTIONS SARL";
const PLAN: PageToken[] = [
  tok(0, "فاتورة", 0.7, 0.08),
  tok(1, "السيد", 0.72, 0.3),
  tok(2, NOM_DU_DOSSIER, 0.4, 0.3, 0.01),
  tok(3, "1 687,575", 0.5, 0.7),
];

const lireLePlan = (
  plan: readonly PageToken[],
  issuerOrdinal: number,
  reperesDuClient: readonly string[] | undefined,
  sens = "facture_vente",
) =>
  buildExtractFromTokenPlan({
    tokens: plan,
    selection: {
      issuer: { page: 1, ordinal: issuerOrdinal },
      document_date: null,
      currency: "TND",
      document_kind: sens,
      lines: [],
      articles: [],
      other_charges: [],
      totals: { base_ht: null, vat: null, ttc: null },
      references: {},
      overall_confidence: 0.6,
    } as unknown as VisionSelection,
    ...devisesDEssai(3),
    matriculeDossier: "1876543W/A/M/000",
    ...(reperesDuClient ? { reperesDuClient } : {}),
  });

const lire = (reperesDuClient: readonly string[] | undefined, sens = "facture_vente") =>
  lireLePlan(PLAN, 2, reperesDuClient, sens);

const sensAConfirmer = (r: ReturnType<typeof lire>) =>
  r.flags.filter((f) => f.field === "document_kind" && f.code === "SENS_A_CONFIRMER");

describe("OCR-43 — le nom désigné comme émetteur suit le repère du client", () => {
  const reperes = ["السيد", "Client", "Livré à"];

  it("le sens n'est pas posé « vente » : il est demandé", () => {
    const r = lire(reperes);
    assert.equal(r.extract["document_kind"], null);
    assert.equal(sensAConfirmer(r).length, 1);
    assert.match(String(sensAConfirmer(r)[0]?.detail), /السيد/);
  });

  it("le nom n'est pas retenu comme émetteur", () => {
    const r = lire(reperes);
    assert.equal(r.extract["issuer"], null);
    assert.ok(!r.citations.some((c) => c.field === "issuer"));
  });

  it("la pièce se dit partielle : l'écran pose la question", () => {
    assert.equal(lire(reperes).valid, false);
  });

  it("même verdict quand le modèle disait « achat » : le nom du client n'est pas un émetteur", () => {
    const r = lire(reperes, "facture_achat");
    assert.equal(r.extract["issuer"], null);
  });
});

describe("ce qui n'est pas sous un repère du client ne change pas", () => {
  it("sans repères fournis, la lecture est celle d'avant, à l'octet près", () => {
    const r = lire(undefined);
    assert.equal(r.extract["issuer"], NOM_DU_DOSSIER);
    assert.equal(sensAConfirmer(r).length, 0);
  });

  it("un nom sur une AUTRE ligne que le repère reste l'émetteur", () => {
    const plan: PageToken[] = [
      tok(0, NOM_DU_DOSSIER, 0.1, 0.08, 0.01),
      tok(1, "السيد", 0.72, 0.3),
      tok(2, "شركة", 0.6, 0.3),
    ];
    const r = lireLePlan(plan, 0, ["السيد", "Client"]);
    assert.equal(r.extract["issuer"], NOM_DU_DOSSIER);
    assert.equal(r.extract["document_kind"], "facture_vente");
  });

  it("un mot qui contient seulement un repère n'est pas un repère", () => {
    const plan: PageToken[] = [
      tok(0, "Clientèle", 0.72, 0.3),
      tok(1, NOM_DU_DOSSIER, 0.3, 0.3, 0.01),
    ];
    const r = lireLePlan(plan, 1, ["Client"]);
    assert.equal(r.extract["issuer"], NOM_DU_DOSSIER);
  });
});

describe("les repères du client viennent de la grille", () => {
  it("ceux du camp du client, moins ceux que le fournisseur emploie aussi", () => {
    const reperes = reperesQuiNommentLeClient([
      { role: "client", reperes_fr: ["Client", "Société", "M."], reperes_ar: ["السيد"] },
      { role: "client", reperes_fr: ["Adresse"], reperes_ar: [] },
      { role: "fournisseur", reperes_fr: ["Société", "adresse"], reperes_ar: [] },
      { role: null, reperes_fr: ["CIN"], reperes_ar: [] },
    ]);
    assert.deepEqual(reperes, ["Client", "M.", "السيد"]);
  });

  it("sans champ du client, aucun repère", () => {
    assert.deepEqual(reperesQuiNommentLeClient([]), []);
  });
});

const BASE = process.env["DATABASE_URL_ADMIN"];

describe("la grille `facture` en base nomme le client par « السيد »", { skip: !BASE }, () => {
  let pool: pg.Pool;
  before(() => {
    pool = new pg.Pool({ connectionString: BASE });
  });
  after(() => pool.end());

  it("« السيد » et « Client » sont des repères du client ; « Société » ne l'est pas", async () => {
    const { rows } = await pool.query<{ id: string }>(
      `select id from ref_packs_v where jurisdiction = 'TN'
        and effective_from <= '2026-09-15'::date order by effective_from desc limit 1`,
    );
    const c = await pool.connect();
    try {
      const ctx = await lireLeContexteDuSudoku(
        c,
        rows[0]!.id,
        GRILLE_DE_LA_LECTURE_CITEE,
        "TND",
        "2026-09-15",
      );
      const reperes = reperesQuiNommentLeClient(ctx.grille.champs);
      assert.ok(reperes.includes("السيد"), reperes.join(" | "));
      assert.ok(reperes.includes("Client"));
      assert.ok(!reperes.includes("Société"), "« Société » s'imprime aussi côté fournisseur");
    } finally {
      c.release();
    }
  });
});
