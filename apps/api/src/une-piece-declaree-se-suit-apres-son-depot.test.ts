/**
 * Une pièce déclarée à la TVA se suit après le dépôt : ce qui ajoute à la taxe due rectifie son mois,
 * ce qui la diminue s'impute sur la déclaration à venir (Code de la TVA, art. 9), une seule fois.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-piece-declaree-se-suit-apres-son-depot.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import type { EcritureAInscrire, EcritureDeLigne } from "@malica/socle/ports/repositories";

import { sousIdentite } from "./db.ts";
import {
  ecrituresSansPiece,
  suivreLesDeclarations,
  type LigneDEssai,
} from "./declarations-d-essai.ts";
import {
  AVANT,
  BASE_CONFIGUREE,
  FACTURE,
  type Montants,
  ouvrirLesDossiersATva,
} from "./dossier-a-tva-d-essai.ts";

const [M1, M2] = [AVANT.du.slice(0, 7), FACTURE.du.slice(0, 7)] as [string, string];
type Sens = "facture_achat" | "facture_vente";
const MILLE: Montants = ["1000.000", "190.000", "1190.000"];

describe("une pièce déclarée se suit après son dépôt", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  let motif: string;
  before(async () => {
    essais = await ouvrirLesDossiersATva("tva-suivie");
  });
  after(() => essais.fermer());

  const monter = async () => {
    const s = await essais.monter();
    const { admin, rpc } = essais;
    const d = await suivreLesDeclarations(essais, s, [M1, M2]);
    motif ??= ((await rpc(s.expert, "supervision.motifs", "fr")) as Array<{ id: string }>)[0]!.id;

    /** Une pièce de 1 000 HT, inscrite et prise dans le premier mois. */
    const prise = async (sens: Sens, o: { titre?: string; corrige?: string } = {}) => {
      const id = await s.lue({
        sens,
        numero: `P-${randomUUID().slice(0, 8)}`,
        montants: MILLE,
        ...o,
      });
      await s.valider(id);
      return id;
    };
    const declaree = async (sens: Sens) => {
      const id = await prise(sens);
      await d.prendre(id, M1);
      await d.sceller(await d.declarer(M1));
      return id;
    };
    const annuler = (pieceId: string) =>
      rpc(s.expert, "supervision.retourner", { pieceId, motifId: motif, note: "Essai" });
    /** La même écriture, `facteur` fois ses montants. */
    const corriger = async (pieceId: string, facteur: number) => {
      const { rows } = await admin.query<{
        journal: string;
        account_code: string;
        debit: string;
        credit: string;
        tax_code: string | null;
      }>(
        `select e.journal, l.account_code, l.debit::text, l.credit::text, l.tax_code
           from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
          where e.piece_id = $1 and app.ecriture_vivante(e.id) order by l.ordinal`,
        [pieceId],
      );
      const fois = (v: string) => (Number(v) * facteur).toFixed(3);
      await rpc(s.expert, "office.forcer", {
        pieceId,
        journal: rows[0]!.journal,
        date: AVANT.le,
        libelle: "Écriture corrigée",
        lignes: rows.map((r) => ({
          account_code: r.account_code,
          libelle: "Ligne corrigée",
          debit: fois(r.debit),
          credit: fois(r.credit),
          tax_code: r.tax_code,
        })),
      });
    };
    /** Ce que le calcul du mois compte : collectée, déductible, pièces hors du calcul. */
    const compte = async (mois: string) => {
      const c = await d.aDeclarer(mois);
      return [c.collectee, c.deductible, c.horsDuCalcul];
    };
    /** Les pièces d'un mois déjà déclaré que le mois nomme. */
    const reprises = async (mois: string) =>
      (await d.aDeclarer(mois)).reprises!.map((r) => [r.pieceId, r.sens, r.montant]);
    const aRevoir = async () => [
      (await d.echeance(M1)).tvaARevoir,
      (await d.echeance(M2)).tvaARevoir,
    ];
    return { ...s, ...d, prise, declaree, annuler, corriger, compte, reprises, aRevoir };
  };

  it("un achat déduit puis annulé rectifie son mois, et la rectificative le règle", async () => {
    const s = await monter();
    const achat = await s.declaree("facture_achat");
    await s.sceller(await s.declarer(M2));
    assert.deepEqual(await s.aRevoir(), [null, null]);

    await s.annuler(achat);
    assert.deepEqual(await s.aRevoir(), ["rectificative", null]);
    assert.deepEqual(await s.compte(M1), ["0.000", "0.000", 0]);
    assert.deepEqual(await s.compte(M2), ["0.000", "0.000", 0]);
    await s.sceller(await s.declarer(M1));
    // Le crédit que le mois suivant avait repris n'existe plus.
    assert.deepEqual(await s.aRevoir(), [null, "credit"]);
    assert.equal((await s.registre()).find((d) => d.periode === M1)!.creditReporte, "0.000");
  });

  it("un achat réduit rectifie son mois ; augmenté, sa taxe de plus se déduit au mois suivant", async () => {
    const s = await monter();
    const [reduit, augmente] = [await s.prise("facture_achat"), await s.prise("facture_achat")];
    await s.prendre(reduit, M1);
    await s.prendre(augmente, M1);
    await s.sceller(await s.declarer(M1));

    await s.corriger(augmente, 2);
    assert.deepEqual(await s.aRevoir(), [null, null]);
    assert.deepEqual(await s.compte(M1), ["0.000", "380.000", 0]);
    assert.deepEqual(await s.compte(M2), ["0.000", "190.000", 0]);
    assert.deepEqual((await s.aDeclarer(M2)).aCocher, [], "elle suit sa déclaration");
    assert.deepEqual(await s.reprises(M2), [[augmente, "deductible", "190.000"]]);
    assert.deepEqual(await s.reprises(M1), []);

    await s.corriger(reduit, 0.5);
    assert.deepEqual(await s.aRevoir(), ["rectificative", null]);
    assert.deepEqual(await s.compte(M1), ["0.000", "285.000", 0]);
    await s.sceller(await s.declarer(M1));
    assert.deepEqual(await s.aRevoir(), [null, null]);
    assert.deepEqual(await s.compte(M2), ["0.000", "190.000", 0]);
  });

  it("une écriture corrigée sans changer de taxe ne demande rien", async () => {
    const s = await monter();
    const achat = await s.declaree("facture_achat");
    await s.corriger(achat, 1);
    assert.deepEqual([await s.reprises(M1), await s.reprises(M2)], [[], []]);
    assert.deepEqual(await s.aRevoir(), [null, null]);
    assert.deepEqual(await s.compte(M1), ["0.000", "190.000", 0]);
    assert.deepEqual(await s.compte(M2), ["0.000", "0.000", 0]);
  });

  it("une vente augmentée rectifie son mois", async () => {
    const s = await monter();
    const vente = await s.declaree("facture_vente");
    await s.corriger(vente, 1.5);
    assert.deepEqual(await s.aRevoir(), ["rectificative", null]);
    assert.deepEqual(await s.compte(M1), ["285.000", "0.000", 0]);
    assert.deepEqual(await s.compte(M2), ["0.000", "0.000", 0]);
  });

  it("une vente annulée s'impute une seule fois sur la déclaration à venir", async () => {
    const s = await monter();
    const vente = await s.declaree("facture_vente");
    await s.annuler(vente);
    assert.deepEqual(await s.aRevoir(), [null, null]);
    assert.deepEqual(
      await s.compte(M1),
      ["190.000", "0.000", 0],
      "le mois déposé garde son montant",
    );
    assert.deepEqual(await s.compte(M2), ["-190.000", "0.000", 0]);
    assert.deepEqual(await s.reprises(M1), []);
    assert.deepEqual(await s.reprises(M2), [[vente, "collectee", "-190.000"]]);
    const [reprise] = (await s.aDeclarer(M2)).reprises!;
    assert.match(reprise!.libelle, /^P-/, "le numéro de la facture");
    // La société lit le même mois que sa comptabilité.
    assert.deepEqual(
      (await s.transmis(FACTURE)).map((x) => x.pieceId),
      [vente],
    );

    await s.sceller(await s.declarer(M2));
    assert.deepEqual(await s.aRevoir(), [null, null]);
    assert.equal((await s.caseDe(vente))!.figee, M2);
    // Une rectificative, pour une autre raison, ne la compte pas une seconde fois.
    assert.deepEqual(await s.compte(M1), ["190.000", "0.000", 0]);
    assert.deepEqual(await s.compte(M2), ["-190.000", "0.000", 0]);
  });

  it("une vente réduite, reprise, puis rétablie : le mois de la reprise se rectifie", async () => {
    const s = await monter();
    const vente = await s.declaree("facture_vente");
    await s.corriger(vente, 0.5);
    assert.deepEqual(await s.compte(M1), ["190.000", "0.000", 0]);
    assert.deepEqual(await s.compte(M2), ["-95.000", "0.000", 0]);
    await s.sceller(await s.declarer(M2));
    await s.corriger(vente, 2);
    assert.deepEqual(await s.aRevoir(), [null, "rectificative"]);
    assert.deepEqual(await s.compte(M1), ["190.000", "0.000", 0]);
    assert.deepEqual(await s.compte(M2), ["0.000", "0.000", 0]);
  });

  it("une reprise déjà déclarée ailleurs ne se dépose pas deux fois", async () => {
    const s = await monter();
    const vente = await s.declaree("facture_vente");
    await s.annuler(vente);
    const abandonne = await s.declarer(M2);
    await s.sceller(await s.declarer(M2));
    await s.sceller(abandonne);
    assert.deepEqual(await s.compte(M2), ["-190.000", "0.000", 0]);
    assert.equal((await s.registre()).filter((d) => d.periode === M2).length, 2);
  });

  it("un avoir de vente s'impute sur un mois à venir ; annulé après son dépôt, il le rectifie", async () => {
    const s = await monter();
    const vente = await s.declaree("facture_vente");
    const avoir = await s.lue({
      sens: "facture_vente",
      numero: "AV-1",
      titre: "AVOIR",
      corrige: vente,
      montants: ["100.000", "19.000", "119.000"],
    });
    await s.valider(avoir);
    assert.equal((await s.caseDe(avoir))!.defaut, M2);
    await assert.rejects(s.prendre(avoir, M1), /refus\.tva\.mois_declare/u);
    await s.prendre(avoir, M2);
    assert.deepEqual(await s.compte(M2), ["-19.000", "0.000", 0]);
    assert.deepEqual(await s.reprises(M2), [], "l'avoir se compte, il ne reprend rien");
    await s.sceller(await s.declarer(M2));
    await s.annuler(avoir);
    assert.deepEqual(await s.aRevoir(), [null, "rectificative"]);
    assert.deepEqual(await s.compte(M2), ["0.000", "0.000", 0]);
  });

  it("un dépôt qui ne nommait pas ses écritures se suit par leurs dates", async () => {
    const s = await monter();
    const [achat, vente] = [await s.prise("facture_achat"), await s.prise("facture_vente")];
    await s.prendre(achat, M1);
    await s.prendre(vente, M1);
    await s.sceller(await s.declarer(M1));
    const db = await essais.admin.connect();
    try {
      await db.query("begin");
      await db.query("set local session_replication_role = replica");
      await db.query(
        `update schedule.declarations_tva_pieces set ecriture_id = null where tenant_id = $1`,
        [s.pme],
      );
      await db.query("commit");
    } finally {
      db.release();
    }
    assert.deepEqual(await s.aRevoir(), [null, null]);
    await s.annuler(vente);
    await s.annuler(achat);
    assert.deepEqual(await s.aRevoir(), ["rectificative", null]);
    assert.deepEqual(await s.compte(M1), ["190.000", "0.000", 0]);
    assert.deepEqual(await s.compte(M2), ["-190.000", "0.000", 0]);
  });

  it("une écriture sans pièce suit la même règle", async () => {
    const s = await monter();
    const inscrire = await ecrituresSansPiece(essais, s);
    const contrePasser = (id: string) =>
      sousIdentite(s.expert.id, (db) =>
        db.query("select public.socle_ecriture_contre_passer($1, $2)", [id, motif]),
      );
    const FRAIS: readonly LigneDEssai[] = [
      ["facture_achat", 100, 0, "TVA19"],
      ["TVA_DEDUCTIBLE", 19, 0, "TVA19"],
      ["BANQUE", 0, 119],
    ];
    const frais = await inscrire("Commission", FRAIS);
    const cession = await inscrire("Cession", [
      ["CLIENT_COLLECTIF", 1190, 0],
      ["facture_vente", 0, 1000],
      ["TVA_COLLECTEE", 0, 190],
    ]);
    const jamaisDeclares = await inscrire("Commission annulée avant le dépôt", FRAIS);
    await contrePasser(jamaisDeclares);
    await s.sceller(await s.declarer(M1));
    assert.deepEqual(await s.compte(M1), ["190.000", "19.000", 0]);

    await contrePasser(cession);
    assert.deepEqual(await s.aRevoir(), [null, null]);
    assert.deepEqual(await s.compte(M1), ["190.000", "19.000", 0]);
    assert.deepEqual(await s.compte(M2), ["-190.000", "0.000", 0]);

    await contrePasser(frais);
    assert.deepEqual(await s.aRevoir(), ["rectificative", null]);
    assert.deepEqual(await s.compte(M1), ["190.000", "0.000", 0]);
    await s.sceller(await s.declarer(M1));
    assert.deepEqual(await s.aRevoir(), [null, null]);
    assert.deepEqual(await s.compte(M1), ["190.000", "0.000", 0]);
  });

  it("un frais du relevé se corrige sans rien rectifier, tant que sa taxe ne change pas", async () => {
    const s = await monter();
    const cabinet = <T>(methode: string, ...args: unknown[]) =>
      essais.rpc(s.expert, `banque.${methode}`, ...args) as Promise<T>;
    const moyens = (await essais.rpc(
      s.expert,
      "referentiel.moyensDePaiement",
      essais.packId,
      "fr",
      AVANT.le,
    )) as Array<{ code: string; tresorerieAccount: string | null }>;
    const compteId = await cabinet<string>("createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque essai",
      devise: "TND",
      accountCode: moyens.find((m) => m.code === "virement")!.tresorerieAccount!,
    });
    await cabinet("importLines", {
      tenantId: s.pme,
      compteId,
      batchId: randomUUID(),
      lines: [
        {
          at: AVANT.le,
          label: "COMMISSION SMS",
          montant: "-119.000",
          reference: null,
          idempotencyKey: randomUUID(),
        },
      ],
    });
    const [ligne] = await cabinet<Array<{ id: string }>>("lines", s.pme, compteId);
    const inscrire = async (geste: string, taxe: string) => {
      const e = await cabinet<EcritureDeLigne>("ecritureDeLigne", ligne!.id, null);
      const nature = e.nature!;
      await cabinet(geste, {
        ligneId: e.ligneId,
        nature: nature.code,
        operation: null,
        lignes: nature.variantes.find((v) => v.code === taxe)!.lignes,
        retenir: false,
      } satisfies EcritureAInscrire);
    };
    await inscrire("inscrireLaLigne", "TVA19");
    await s.sceller(await s.declarer(M1));
    assert.deepEqual(await s.compte(M1), ["0.000", "19.000", 0]);

    await inscrire("corrigerLaLigne", "TVA19");
    assert.deepEqual(await s.aRevoir(), [null, null]);
    assert.deepEqual(await s.compte(M1), ["0.000", "19.000", 0]);
    assert.deepEqual(await s.compte(M2), ["0.000", "0.000", 0]);

    await inscrire("corrigerLaLigne", "SANSTVA");
    assert.deepEqual(await s.aRevoir(), ["rectificative", null]);
    assert.deepEqual(await s.compte(M1), ["0.000", "0.000", 0]);
    assert.deepEqual(await s.compte(M2), ["0.000", "0.000", 0]);
  });

  it("la taxe retenue à un fournisseur étranger rectifie le mois du paiement", async () => {
    const s = await monter();
    const facture = await s.lue({
      numero: "EUR-1",
      devise: "EUR",
      montants: ["1000.00", "190.00", "1190.00"],
    });
    await essais.rpc(s.expert, "office.saisirLeCoursDeLaPiece", facture, "3.4", 1, null, "3.4");
    await s.valider(facture);
    await s.sceller(await s.declarer(M1));
    assert.deepEqual(await s.aRevoir(), [null, null]);

    const paiement = await essais.rpc(s.dirigeant, "capture.enregistrerPaiement", {
      pieceId: facture,
      packId: essais.packId,
      moyenCode: "virement",
      montantMineur: 119_000,
      devise: "EUR",
      payeLe: AVANT.le,
    });
    await essais.rpc(s.expert, "office.saisirLeCoursDuReglement", paiement, "3.4", 1);
    await essais.rpc(s.expert, "office.inscrireLeReglement", paiement, {
      codes: ["rs_tva_non_etabli"],
      codeTva: "TVA19",
      baseReglee: "1190.00",
      justification: "Essai",
    });
    assert.deepEqual(await s.aRevoir(), ["rectificative", null]);
    assert.notEqual((await s.aDeclarer(M1)).tvaRetenue, null);
    await s.sceller(await s.declarer(M1, { tvaRetenue: (await s.aDeclarer(M1)).tvaRetenue }));
    assert.deepEqual(await s.aRevoir(), [null, null]);
  });
});
