/**
 * Un avoir se rembourse depuis le relevé : l'argent d'un fournisseur entre, celui qu'on rend à un
 * client sort. Seul ce que la facture ne devait plus est à rendre.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-avoir-se-rembourse-depuis-le-releve.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import {
  type FactureOuverte,
  reglementsDesLignes,
  repartirSurFactures,
} from "@malica/socle/engines/banque/reglement-de-ligne";
import type {
  BankStatementLine,
  FamilleBancaire,
  LigneInscrite,
  PropositionDeReglement,
} from "@malica/socle/ports/repositories";

import {
  AVANT,
  BASE_CONFIGUREE,
  type Montants,
  ouvrirLesDossiersATva,
} from "./dossier-a-tva-d-essai.ts";

type Sens = "facture_achat" | "facture_vente";

const FACTURE: Montants = ["1000.000", "190.000", "1190.000"];
/** Sous le seuil de la retenue à la source : rien à qualifier. */
const AVOIR: Montants = ["200.000", "38.000", "238.000"];

describe("un avoir se rembourse depuis le relevé", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  before(async () => {
    essais = await ouvrirLesDossiersATva("avoir-au-releve");
  });
  after(() => essais.fermer());

  /** Une facture réglée de `paye` millimes, son avoir inscrit, et le compte de la banque. */
  const corrigee = async (sens: Sens, paye: number) => {
    const s = await essais.monter();
    const fait = <T>(methode: string, ...args: unknown[]) =>
      essais.rpc(s.expert, methode, ...args) as Promise<T>;
    const facture = await s.lue({ sens, numero: "F-1", montants: FACTURE });
    await s.valider(facture);
    if (paye > 0) await s.regler(facture, paye);
    const avoir = await s.lue({
      sens,
      numero: "AV-1",
      titre: "FACTURE D'AVOIR",
      corrige: "F-1",
      montants: AVOIR,
    });
    await s.valider(avoir);
    const moyens = await fait<Array<{ code: string; tresorerieAccount: string | null }>>(
      "referentiel.moyensDePaiement",
      essais.packId,
      "fr",
      AVANT.le,
    );
    const compteId = await fait<string>("banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque essai",
      devise: "TND",
      accountCode: moyens.find((m) => m.code === "virement")!.tresorerieAccount,
    });
    const ouvertes = async () =>
      (await fait<FactureOuverte[]>("banque.facturesOuvertes", s.pme)).map((f) => ({
        ...f,
        piece: f.pieceId === facture ? "facture" : f.pieceId === avoir ? "avoir" : "autre",
      }));
    const ligne = async (montant: string) => {
      await fait("banque.importLines", {
        tenantId: s.pme,
        compteId,
        batchId: `lot${montant}`,
        lines: [{ at: AVANT.le, label: "VIREMENT", montant, reference: null }],
      });
      return (await fait<BankStatementLine[]>("banque.lines", s.pme, compteId)).at(-1)!;
    };
    return { ...s, fait, avoir, compteId, ouvertes, ligne };
  };

  for (const [sens, montant, tiers, nature] of [
    ["facture_achat", "238.000", "401", "remboursement_fournisseur"],
    ["facture_vente", "-238.000", "411", "remboursement_client"],
  ] as const) {
    it(`${sens} : la ligne de ${montant} rembourse l'avoir, et solde le tiers`, async () => {
      const s = await corrigee(sens, 1_190_000);
      const ouvertes = await s.ouvertes();
      assert.deepEqual(
        ouvertes.map((f) => [f.piece, f.avoir, f.reste]),
        [["avoir", true, "238.000"]],
      );
      assert.ok(ouvertes[0]!.compteTiers?.startsWith(tiers), String(ouvertes[0]!.compteTiers));
      const ligne = await s.ligne(montant);
      const [propose] = reglementsDesLignes([ligne], ouvertes);
      assert.equal(propose?.facture.pieceId, s.avoir, "Malica propose l'avoir");
      const enTrop = { ...ligne, montant: montant.startsWith("-") ? "238.000" : "-238.000" };
      assert.deepEqual(reglementsDesLignes([enTrop], ouvertes), [], "jamais dans l'autre sens");

      const geste = {
        ligneId: ligne.id,
        operation: null,
        corrige: false,
        reglements: repartirSurFactures(montant, ouvertes, 3)!.reglements,
      };
      const [apercu] = await s.fait<PropositionDeReglement[]>("banque.apercuDesReglements", geste);
      assert.ok(apercu?.ok, "l'écriture du remboursement se montre");
      await s.fait("banque.reglerLesFactures", geste);
      assert.deepEqual(await s.ouvertes(), []);
      const { rows } = await essais.admin.query<{ solde: string }>(
        `select sum(l.debit - l.credit)::numeric(18, 3)::text as solde
           from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
          where e.piece_id = $1 and l.account_code = $2 and app.ecriture_vivante(e.id)`,
        [s.avoir, ouvertes[0]!.compteTiers],
      );
      assert.equal(rows[0]!.solde, "0.000", "l'avoir et son remboursement se compensent");
      const [inscrite] = await s.fait<LigneInscrite[]>("banque.inscrites", s.compteId);
      assert.equal(inscrite?.nature, nature, "la ligne se range avec les remboursements");
      const choix = (await s.fait<FamilleBancaire[]>("banque.familles", "fr")).flatMap(
        (f) => f.choix,
      );
      assert.equal(choix.find((c) => c.code === nature)?.regleFactures, true);
    });
  }

  it("un avoir déduit d'une facture encore due n'est pas à rembourser", async () => {
    const s = await corrigee("facture_achat", 0);
    assert.deepEqual(
      (await s.ouvertes()).map((f) => [f.piece, f.avoir, f.reste]),
      [["facture", false, "952.000"]],
    );
  });

  it("d'un avoir plus grand que le reste dû, seul l'excédent se rembourse", async () => {
    const s = await corrigee("facture_achat", 1_000_000);
    assert.deepEqual(
      (await s.ouvertes()).map((f) => [f.piece, f.avoir, f.reste]),
      [["avoir", true, "48.000"]],
    );
  });
});
