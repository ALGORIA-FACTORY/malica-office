/**
 * La TVA d'une écriture sans pièce compte au mois de l'écriture, à son taux et de son côté. La
 * liquidation d'une déclaration, son paiement et un règlement n'y comptent pas une seconde fois.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-ecriture-sans-piece-compte-dans-la-tva.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { Echeance, TvaADeclarer } from "@malica/socle/ports/repositories";

import { ecrituresSansPiece, type LigneDEssai } from "./declarations-d-essai.ts";
import { AVANT, BASE_CONFIGUREE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";

const MOIS = AVANT.du.slice(0, 7);

describe("la TVA des écritures sans pièce", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  before(async () => {
    essais = await ouvrirLesDossiersATva("sans-piece");
  });
  after(() => essais.fermer());

  const monter = async () => {
    const s = await essais.monter();
    const { admin, packId, rpc } = essais;
    const echeance = (
      await admin.query<{ id: string }>(
        `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id)
         select $1, code, 'TVA', $2,
                (to_date($2 || '-20', 'YYYY-MM-DD') + interval '1 month')::date, $3
           from ref.fiscal_obligations
          where jurisdiction = 'TN' and exige_assujettissement_tva and document_type is not null
          order by code limit 1
         returning id`,
        [s.pme, MOIS, packId],
      )
    ).rows[0]!.id;
    const inscrire = await ecrituresSansPiece(essais, s);
    const lire = (qui = s.expert) =>
      rpc(qui, "office.tvaADeclarer", s.pme, MOIS) as Promise<TvaADeclarer>;
    const montants = async () => {
      const c = await lire();
      return [c.collectee, c.deductible, c.horsDuCalcul];
    };
    return { ...s, echeance, inscrire, lire, montants };
  };

  const CESSION: readonly LigneDEssai[] = [
    ["CLIENT_COLLECTIF", 9520, 0],
    ["facture_vente", 0, 8000],
    ["TVA_COLLECTEE", 0, 1520],
  ];

  it("une vente sans taux écrit prend le seul taux qui donne sa TVA, et se nomme", async () => {
    const s = await monter();
    const id = await s.inscrire("Cession d'un véhicule", CESSION);
    const c = await s.lire();
    assert.deepEqual([c.collectee, c.horsDuCalcul], ["1520.000", 0]);
    assert.deepEqual(c.sansPiece, [
      {
        ecritureId: id,
        libelle: "Cession d'un véhicule",
        jour: AVANT.le,
        sens: "collectee",
        montant: "1520.000",
        horsDuCalcul: false,
      },
    ]);
    // La société voit le montant ; le libellé de l'écriture reste à sa comptabilité.
    const vue = await s.lire(s.dirigeant);
    assert.deepEqual([vue.collectee, vue.sansPiece![0]!.libelle], ["1520.000", null]);
  });

  it("des frais avec ou sans base comptent en TVA déductible", async () => {
    const s = await monter();
    await s.inscrire("Commission", [
      ["facture_achat", 100, 0, "TVA19"],
      ["TVA_DEDUCTIBLE", 19, 0, "TVA19"],
      ["BANQUE", 0, 119],
    ]);
    await s.inscrire("TVA sur commission", [
      ["TVA_DEDUCTIBLE_AUTRES_BIENS", 1.9, 0, "TVA19"],
      ["BANQUE", 0, 1.9],
    ]);
    assert.deepEqual(await s.montants(), ["0.000", "20.900", 0]);
  });

  it("une taxe due et déduite par la même écriture compte des deux côtés", async () => {
    const s = await monter();
    await s.inscrire("Achat à taxer soi-même", [
      ["facture_achat", 1000, 0],
      ["TVA_DEDUCTIBLE", 190, 0],
      ["TVA_COLLECTEE", 0, 190],
      ["BANQUE", 0, 1000],
    ]);
    assert.deepEqual(await s.montants(), ["190.000", "190.000", 0]);
  });

  it("la liquidation et le paiement d'une TVA déjà comptée n'y ajoutent rien", async () => {
    const s = await monter();
    await s.inscrire("Cession", CESSION);
    await s.inscrire("Liquidation", [
      ["TVA_COLLECTEE", 1520, 0],
      ["TVA_DEDUCTIBLE", 0, 500],
      ["TVA_A_PAYER", 0, 1020],
    ]);
    await s.inscrire("Compensation", [
      ["TVA_COLLECTEE", 500, 0],
      ["TVA_DEDUCTIBLE", 0, 500],
    ]);
    await s.inscrire("Paiement", [
      ["TVA_COLLECTEE", 1020, 0],
      ["BANQUE", 0, 1020],
    ]);
    await s.inscrire("Crédit repris", [
      ["TVA_CREDIT_A_REPORTER", 300, 0],
      ["TVA_DEDUCTIBLE", 0, 300],
    ]);
    assert.deepEqual(await s.montants(), ["1520.000", "0.000", 0]);
  });

  it("aucun taux ne donne cette TVA : elle est nommée, pas comptée ni devinée", async () => {
    const s = await monter();
    await s.inscrire("Cession mal chiffrée", [
      ["CLIENT_COLLECTIF", 8777, 0],
      ["facture_vente", 0, 8000],
      ["TVA_COLLECTEE", 0, 777],
    ]);
    const c = await s.lire();
    assert.deepEqual([c.collectee, c.horsDuCalcul], ["0.000", 1]);
    assert.deepEqual(
      c.sansPiece!.map((e) => [e.libelle, e.montant, e.horsDuCalcul]),
      [["Cession mal chiffrée", "777.000", true]],
    );
  });

  it("une vente inscrite après le dépôt de son mois appelle une rectificative", async () => {
    const s = await monter();
    const aRevoir = async () =>
      ((await essais.rpc(s.expert, "collab.echeances", [s.pme])) as Echeance[]).find(
        (e) => e.id === s.echeance,
      )!.tvaARevoir;
    await essais.admin.query(
      `update schedule.echeances set status = 'fait', fait_le = current_date - 1, fait_par = $2
        where id = $1`,
      [s.echeance, s.expert.id],
    );
    assert.equal(await aRevoir(), null);
    await s.inscrire("Cession", CESSION);
    assert.equal(await aRevoir(), "rectificative");
  });
});
