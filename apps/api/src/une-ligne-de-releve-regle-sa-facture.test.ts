/**
 * Une ligne de relevé règle sa facture (recette du 11 novembre 2026, point
 * 2.5) : « VIR … −100,000 » ne proposait qu'« Ignorer » ; la facture d'achat
 * ouverte de 100,000 attendait son règlement.
 *
 * Le moteur du Socle désigne la facture et l'écriture de règlement qu'il
 * propose (tiers de la facture, compte de la banque), sous l'identité de
 * l'expert.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-ligne-de-releve-regle-sa-facture.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import {
  lignesDuReglement,
  reglementsDesLignes,
  repartirSurFactures,
  type FactureOuverte,
  type ReglementAInscrire,
} from "@malica/socle/engines/banque/reglement-de-ligne";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

describe("une ligne de relevé règle sa facture", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let facture: string;
  let ligne: string;
  let compte: { id: string; accountCode: string };

  /** Une facture d'achat de 100 que la société envoie et que la comptabilité inscrit. */
  const factureInscrite = async () => {
    const piece = await s.deposer("amel", "entite");
    await s.lire("amel", piece);
    // Ce que l'analyse a tranché : le total, sans TVA.
    await s.admin.query(
      `insert into capture.analyses
         (tenant_id, piece_id, extraction_id, pack_version_id, normalisation, controles, verdict, motifs)
       select x.tenant_id, x.piece_id, x.id, $2,
              '{"etat":"tranche","montants":{"ttc":100000,"tva":null}}'::jsonb,
              '[{"controle":"essai","ok":true}]'::jsonb, 'à comptabiliser', '[{"motif":"essai"}]'::jsonb
         from capture.extractions x where x.piece_id = $1`,
      [piece, s.pack],
    );
    await s.fait("amel", "collab.envoyer", piece);
    await s.priseEnCharge(piece);
    return piece;
  };
  /** Une ligne du relevé, déposée sur un compte. */
  const ligneDuReleve = async (compteId: string, label: string, montant: string) => {
    const cle = `l-${label}-${Date.now()}`;
    await s.fait("expert", "banque.importLines", {
      tenantId: s.pme,
      compteId,
      batchId: cle,
      lines: [{ at: "2026-10-10", label, montant, reference: null, idempotencyKey: cle }],
    });
    const lignes = (await s.fait("expert", "banque.lines", s.pme, compteId)) as Array<{
      id: string;
      label: string;
    }>;
    return lignes.find((l) => l.label === label)!.id;
  };
  const ouvertesDe = async (pieces: string[]) =>
    ((await s.fait("expert", "banque.facturesOuvertes", s.pme)) as FactureOuverte[]).filter((f) =>
      pieces.includes(f.pieceId),
    );
  const regler = (ligneId: string, reglements: ReglementAInscrire[]) =>
    s.fait("expert", "banque.reglerLesFactures", { ligneId, operation: null, reglements });
  /** Les écritures lettrées à une ligne : le tiers, la banque, le montant. */
  const lettreesA = async (ligneId: string) => {
    const { rows } = await s.admin.query<{ dit: string }>(
      `select string_agg(l.account_code || ' ' || l.debit || '/' || l.credit, ' · '
                         order by l.debit desc) as dit
         from banque.lettrage_etat t
         join banque.releve_lignes r on r.id = t.ligne_id and r.status = 'rapprochee'
         join socle.ecriture_lignes l on l.ecriture_id = t.ecriture_id
        where t.ligne_id = $1 and t.active group by t.ecriture_id`,
      [ligneId],
    );
    return rows.map((x) => x.dit);
  };

  before(async () => {
    s = await monterUneSociete(`releve-${Date.now()}`);
    facture = await factureInscrite();

    // Le compte de la banque : celui où les moyens bancaires du pack règlent.
    const moyens = (await s.fait(
      "expert",
      "referentiel.moyensDePaiement",
      s.pack,
      "fr",
      "2026-10-10",
    )) as Array<{
      code: string;
      tresorerieAccount: string | null;
    }>;
    const bancaire = moyens.find(
      (m) =>
        m.tresorerieAccount &&
        moyens.filter((x) => x.tresorerieAccount === m.tresorerieAccount).length > 1,
    )!;
    const id = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque essai",
      devise: "TND",
      accountCode: bancaire.tresorerieAccount,
    })) as string;
    compte = { id, accountCode: bancaire.tresorerieAccount! };
    ligne = await ligneDuReleve(id, "VIR FOURNISSEUR ESSAI", "-100.000");
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  it("la facture inscrite est ouverte, et le moteur la désigne pour la ligne", async () => {
    const ouvertes = (await s.fait("expert", "banque.facturesOuvertes", s.pme)) as FactureOuverte[];
    const f = ouvertes.find((x) => x.pieceId === facture);
    assert.ok(f, "la facture est ouverte");
    assert.equal(Number(f.reste), 100);
    const lignes = (await s.fait("expert", "banque.lines", s.pme, compte.id)) as Array<{
      id: string;
      at: string;
      label: string;
      montant: string;
      reference: string | null;
    }>;
    const proposes = reglementsDesLignes(lignes, ouvertes);
    assert.deepEqual(
      proposes.map((p) => [p.ligneId, p.facture.pieceId]),
      [[ligne, facture]],
    );
  });

  it("la PME ne lit pas les factures ouvertes d'un dossier confié", async () => {
    const ouvertes = (await s.fait("amel", "banque.facturesOuvertes", s.pme)) as FactureOuverte[];
    assert.equal(
      ouvertes.some((x) => x.pieceId === facture),
      false,
    );
  });

  it("l'écriture proposée solde le tiers de la facture contre la banque", async () => {
    const ouvertes = (await s.fait("expert", "banque.facturesOuvertes", s.pme)) as FactureOuverte[];
    const f = ouvertes.find((x) => x.pieceId === facture)!;
    // Le tiers est celui que l'écriture de la facture a crédité.
    assert.equal(f.compteTiers, "401");
    const lignes = (await s.fait("expert", "banque.lines", s.pme, compte.id)) as Array<{
      id: string;
      at: string;
      label: string;
      montant: string;
      reference: string | null;
    }>;
    assert.deepEqual(
      lignesDuReglement(lignes[0]!, f, compte.accountCode).map((l) => [
        l.account_code,
        Number(l.debit),
        Number(l.credit),
      ]),
      [
        ["401", 100, 0],
        [compte.accountCode, 0, 100],
      ],
    );
  });

  it("la ligne règle la facture d'un geste : payée, inscrite, lettrée", async () => {
    const [f] = await ouvertesDe([facture]);
    await regler(ligne, repartirSurFactures("-100.000", [f!], 3)!.reglements);
    assert.deepEqual(await lettreesA(ligne), [
      `401 100.000/0.000 · ${compte.accountCode} 0.000/100.000`,
    ]);
    assert.deepEqual(await ouvertesDe([facture]), []);
  });

  it("un virement solde deux factures ; un montant qui ne tombe pas juste n'écrit rien", async () => {
    const pieces = [await factureInscrite(), await factureInscrite()];
    const ouvertes = await ouvertesDe(pieces);
    assert.equal(ouvertes.length, 2);
    const trop = await ligneDuReleve(compte.id, "VIR GROUPE TROP", "-250.000");
    const repartis = repartirSurFactures("-250.000", ouvertes, 3)!;
    assert.equal(repartis.reste, "50.000");
    await assert.rejects(regler(trop, repartis.reglements), /factures_montant/);
    assert.equal((await ouvertesDe(pieces)).length, 2);

    const juste = await ligneDuReleve(compte.id, "VIR GROUPE", "-200.000");
    await regler(juste, repartirSurFactures("-200.000", ouvertes, 3)!.reglements);
    assert.equal((await lettreesA(juste)).length, 2);
    assert.deepEqual(await ouvertesDe(pieces), []);
  });

  it("un règlement déclaré par la société se reprend, sur le compte de la bonne banque", async () => {
    const piece = await factureInscrite();
    const declare = (await s.fait("amel", "capture.enregistrerPaiement", {
      pieceId: piece,
      packId: s.pack,
      moyenCode: "virement",
      montantMineur: 100000,
      devise: "TND",
      payeLe: "2026-10-09",
      reference: "VIR-77",
    })) as string;
    const ouvertes = await ouvertesDe([piece]);
    assert.deepEqual(
      ouvertes.map((f) => [f.paiementId, Number(f.reste)]),
      [[declare, 100]],
    );
    const { rows } = await s.admin.query<{ code: string }>(
      `select account_code as code from public.plan_comptable_v
        where tenant_id is null and account_code like $1 || '%' and account_code <> $1
        order by account_code limit 1`,
      [compte.accountCode],
    );
    const autre = rows[0]!.code;
    const second = (await s.fait("expert", "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Seconde banque",
      devise: "TND",
      accountCode: autre,
    })) as string;
    const passee = await ligneDuReleve(second, "VIR SECONDE BANQUE", "-100.000");
    await regler(passee, repartirSurFactures("-100.000", ouvertes, 3)!.reglements);
    assert.deepEqual(await lettreesA(passee), [`401 100.000/0.000 · ${autre} 0.000/100.000`]);
    const { rows: vivants } = await s.admin.query<{ n: number; reference: string }>(
      `select count(*)::int as n, min(reference) as reference from public.paiements_v
        where piece_id = $1 and not eteint`,
      [piece],
    );
    assert.deepEqual(vivants, [{ n: 1, reference: "VIR-77" }]);
    assert.deepEqual(await ouvertesDe([piece]), []);
  });

  it("la société d'un dossier confié ne règle rien d'ici", async () => {
    await assert.rejects(
      s.fait("amel", "banque.reglerLesFactures", {
        ligneId: ligne,
        operation: null,
        reglements: [{ pieceId: facture, paiementId: null, montant: "100.000" }],
      }),
      /ecriture_impossible/,
    );
  });

  it("sans relevé, la comptabilité ne déclare toujours pas un règlement de la société", async () => {
    await assert.rejects(
      s.fait("expert", "capture.enregistrerPaiement", {
        pieceId: await factureInscrite(),
        packId: s.pack,
        moyenCode: "especes",
        montantMineur: 100000,
        devise: "TND",
        payeLe: "2026-10-09",
      }),
      /row-level security/,
    );
  });
});
