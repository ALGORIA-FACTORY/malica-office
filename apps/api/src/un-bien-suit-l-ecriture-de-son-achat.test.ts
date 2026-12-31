/**
 * Un bien du registre suit l'écriture de son achat.
 *
 * L'achat annulé, la fiche sort du registre ; corrigé, elle prend la nouvelle valeur. Un bien déjà
 * amorti attend que son constat s'annule.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-bien-suit-l-ecriture-de-son-achat.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { Asset, BienDeLAchat } from "@malica/socle/ports/repositories";

import {
  AVANT,
  BASE_CONFIGUREE,
  type Montants,
  ouvrirLesDossiersATva,
} from "./dossier-a-tva-d-essai.ts";

const DE_3000: Montants = ["3000.000", "570.000", "3570.000"];

describe("un bien suit l'écriture de son achat", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  before(async () => {
    essais = await ouvrirLesDossiersATva("bien-suivi");
  });
  after(() => essais.fermer());

  const monter = async () => {
    const s = await essais.monter();
    const cabinet = <T>(methode: string, ...args: unknown[]) =>
      essais.rpc(s.expert, methode, ...args) as Promise<T>;
    let n = 0;
    /** Un achat de fauteuils, inscrit, et ses fiches. */
    const acheter = async (quantite = "1", prix = DE_3000[0]) => {
      const piece = await s.lue({
        numero: `SUIVI-${(n += 1)}`,
        montants: DE_3000,
        articles: [{ designation: "Fauteuil", quantite, prix, total: DE_3000[0] }],
      });
      await cabinet("charges.classer", piece, 1, "IMMO_MOBILIER", {});
      await s.valider(piece);
      await cabinet("charges.immobiliserLAchat", piece, 1, AVANT.le);
      return piece;
    };
    const registre = () => cabinet<Asset[]>("immo.listAssets", s.pme);
    const valeurs = async () => (await registre()).map((b) => Number(b.valeurBrute)).sort();
    const biens = async (piece: string) =>
      (await cabinet<BienDeLAchat[]>("charges.biensDeLAchat", piece, "fr")).map((b) => [
        b.valeur,
        b.fiches,
      ]);
    /** L'écriture corrigée : le compte de l'achat, son montant hors taxe. */
    const corriger = async (piece: string, ht: number, compte = "2282", libelle = "Corrigé") => {
      const p = (
        await essais.admin.query<{ journal: string }>(
          `select journal from socle.ecritures where piece_id = $1 order by created_at limit 1`,
          [piece],
        )
      ).rows[0]!;
      const tva = ht * 0.19;
      const enActif = compte.startsWith("2");
      const ligne = (
        account_code: string,
        debit: number,
        credit: number,
        tax_code: string | null,
      ) => ({
        account_code,
        libelle,
        debit: debit ? debit.toFixed(3) : "0",
        credit: credit ? credit.toFixed(3) : "0",
        tax_code,
      });
      return cabinet("office.forcer", {
        pieceId: piece,
        journal: p.journal,
        date: AVANT.le,
        libelle,
        lignes: [
          ligne(compte, ht, 0, "TVA19"),
          ligne(enActif ? "43662" : "43666", tva, 0, "TVA19"),
          ligne(enActif ? "4041" : "401", 0, ht + tva, null),
        ],
      });
    };
    const retourner = async (piece: string) => {
      const [motif] = await cabinet<Array<{ id: string }>>("supervision.motifs", "fr");
      return cabinet("supervision.retourner", {
        pieceId: piece,
        motifId: motif!.id,
        note: "Facture en double",
      });
    };
    const amortir = async (bien: Asset) =>
      (
        await essais.admin.query<{ id: string }>(
          `insert into immo.dotations (tenant_id, asset_id, exercice, months, dotation, cumul, vnc,
                                       pack_version_id, cloture)
           select a.tenant_id, a.id, extract(year from a.mise_en_service)::smallint, 1, 10, 10,
                  a.valeur_brute - 10, a.pack_version_id,
                  make_date(extract(year from a.mise_en_service)::int, 12, 31)
             from immo.assets a where a.id = $1 returning id`,
          [bien.id],
        )
      ).rows[0]!.id;
    return { ...s, cabinet, acheter, registre, valeurs, biens, corriger, retourner, amortir };
  };

  it("l'achat annulé : ses fiches sortent du registre, celles des autres achats restent", async () => {
    const s = await monter();
    const annule = await s.acheter("3", "1000.000");
    await s.acheter();
    assert.deepEqual(await s.valeurs(), [1000, 1000, 1000, 3000]);
    const [bien] = (await s.registre()).filter((b) => b.pieceId === annule);
    await s.retourner(annule);
    assert.deepEqual(await s.valeurs(), [3000]);
    // Hors du registre, une fiche ne se modifie plus ; elle reste en base, datée.
    await assert.rejects(
      s.cabinet("immo.updateAsset", { ...bien, label: "Autre" }),
      /refus\.introuvable\.immobilisation/,
    );
    const { rows } = await essais.admin.query<{ n: number }>(
      `select count(*)::int as n from immo.assets where piece_id = $1 and retire_le is not null`,
      [annule],
    );
    assert.equal(rows[0]!.n, 3);
    // Rien au registre ne retient plus la pièce : la société la range.
    assert.equal(await essais.rpc(s.dirigeant, "capture.supprimer", annule), true);
  });

  it("l'achat corrigé : la fiche prend la valeur de la nouvelle écriture", async () => {
    const s = await monter();
    const piece = await s.acheter();
    const [avant] = await s.registre();
    await s.corriger(piece, 2000);
    const [apres] = await s.registre();
    assert.equal(apres!.id, avant!.id, "la même fiche");
    assert.equal(Number(apres!.valeurBrute), 2000);
    assert.deepEqual(await s.biens(piece), [["2000.000", 1]]);
  });

  it("plusieurs fiches corrigées : leur somme est l'écriture, au millime", async () => {
    const s = await monter();
    const piece = await s.acheter("3", "1000.000");
    await s.corriger(piece, 1000);
    assert.deepEqual(await s.valeurs(), [333.333, 333.333, 333.334]);
  });

  it("l'achat passé en charge : le bien sort du registre ; remis à l'actif, il se propose", async () => {
    const s = await monter();
    const piece = await s.acheter();
    await s.corriger(piece, 3000, "605");
    assert.deepEqual(await s.valeurs(), []);
    await s.corriger(piece, 3000);
    assert.deepEqual(await s.biens(piece), [["3000.000", 0]]);
    await s.cabinet("charges.immobiliserLAchat", piece, 1, AVANT.le);
    assert.deepEqual(await s.valeurs(), [3000]);
  });

  it("un bien amorti retient l'annulation et la correction de son montant, pas celle d'un libellé", async () => {
    const s = await monter();
    const piece = await s.acheter();
    const dotation = await s.amortir((await s.registre())[0]!);
    const retenu = /refus\.immo\.achat_d_un_bien_constate/;
    await assert.rejects(s.retourner(piece), retenu);
    await assert.rejects(s.corriger(piece, 2000), retenu);
    assert.deepEqual(await s.valeurs(), [3000]);
    await s.corriger(piece, 3000, "2282", "Fauteuil de direction");
    assert.deepEqual(await s.valeurs(), [3000]);
    // Le constat annulé, l'achat s'annule, et l'historique du bien reste.
    await s.cabinet("immo.annulerLeConstat", {
      constatId: dotation,
      motif: "Facture en double",
    });
    await s.retourner(piece);
    assert.deepEqual(await s.valeurs(), []);
    const { rows } = await essais.admin.query<{ n: number }>(
      `select count(*)::int as n from immo.annulations where dotation_id = $1`,
      [dotation],
    );
    assert.equal(rows[0]!.n, 1);
  });

  it("une valeur ajustée à la main reste, tant que le montant de l'achat ne change pas", async () => {
    const s = await monter();
    const piece = await s.acheter();
    const [bien] = await s.registre();
    await s.cabinet("immo.updateAsset", { ...bien, valeurBrute: "3100.000" });
    await s.corriger(piece, 3000, "2282", "Autre libellé");
    assert.deepEqual(await s.valeurs(), [3100]);
  });

  /** Au registre, sans trace de son retrait : la fiche telle qu'une base d'avant la garde. */
  const commeAvant = async (piece: string) => {
    const db = await essais.admin.connect();
    try {
      await db.query("begin");
      await db.query("set local session_replication_role = replica");
      await db.query(`update immo.assets set retire_le = null where piece_id = $1`, [piece]);
      await db.query(
        `delete from audit.event_log where action = 'immo.bien_retire' and payload ->> 'piece_id' = $1`,
        [piece],
      );
      await db.query("commit");
    } finally {
      await db.query("rollback").catch(() => undefined);
      db.release();
    }
  };
  const quiARetire = async (piece: string) =>
    (
      await essais.admin.query<{ actor: string }>(
        `select l.actor from audit.event_log l join immo.assets a on a.id = l.object_id
          where l.action = 'immo.bien_retire' and a.piece_id = $1 and a.retire_le is not null`,
        [piece],
      )
    ).rows.map((l) => l.actor);

  it("une fiche d'un achat annulé avant la règle sort du registre à la mise à jour, au nom de qui a annulé", async () => {
    const s = await monter();
    const piece = await s.acheter();
    await s.acheter();
    await s.retourner(piece);
    await commeAvant(piece);
    assert.deepEqual(await s.valeurs(), [3000, 3000]);
    // L'instruction de la mise à jour, sans personne connectée.
    await essais.admin.query("select app.retirer_les_biens_sans_achat()");
    assert.deepEqual(await quiARetire(piece), [s.expert.id]);
    assert.deepEqual(await s.valeurs(), [3000]);
  });

  it("un bien amorti d'un achat annulé avant la règle sort quand son dernier constat s'annule", async () => {
    const s = await monter();
    const piece = await s.acheter();
    await s.retourner(piece);
    await commeAvant(piece);
    const constatId = await s.amortir((await s.registre())[0]!);
    await essais.admin.query("select app.retirer_les_biens_sans_achat()");
    assert.deepEqual(await s.valeurs(), [3000], "amorti, il attend");
    await s.cabinet("immo.annulerLeConstat", { constatId, motif: "Facture en double" });
    assert.deepEqual(await s.valeurs(), []);
    assert.deepEqual(await quiARetire(piece), [s.expert.id]);
  });
});
