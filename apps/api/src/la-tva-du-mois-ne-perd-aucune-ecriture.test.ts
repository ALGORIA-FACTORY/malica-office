/**
 * La TVA du mois ne perd aucune écriture : ce que la comptabilité inscrit sur un compte de TVA se
 * compte dans la déclaration du mois, ou s'y nomme comme manquant. Rien ne disparaît sans un mot.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-tva-du-mois-ne-perd-aucune-ecriture.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import { computeAmortissement, sortieDuPlan } from "@malica/socle";
import type { EcritureDeLigne, PvReunion, TvaADeclarer } from "@malica/socle/ports/repositories";

import { sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { AVANT, BASE_CONFIGUREE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";
import { lireLaPieceDEssai } from "./lecture-d-essai.ts";
import { creerAppelLocal } from "./malica/appel-local.ts";
import { redigerLePv } from "./malica/pv/rediger.ts";

const MOIS = AVANT.du.slice(0, 7);

describe("la TVA du mois ne perd aucune écriture", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  /** Les comptes du pack : ceux d'un achat, d'une vente, et le rôle « TVA collectée ». */
  const compte: Record<string, string> = {};

  before(async () => {
    essais = await ouvrirLesDossiersATva("tva-entiere");
    const { rows } = await essais.admin.query<Record<string, string>>(
      `select document_kind, main_account, vat_account, counterparty_account
         from ref.account_mappings where pack_version_id = $1 and tax_code = 'TVA19'`,
      [essais.packId],
    );
    for (const r of rows) {
      compte[`${r["document_kind"]}.base`] = r["main_account"]!;
      compte[`${r["document_kind"]}.tva`] = r["vat_account"]!;
      compte[`${r["document_kind"]}.tiers`] = r["counterparty_account"]!;
    }
  });
  after(() => essais.fermer());

  /** Un dossier dont le mois de TVA est au calendrier. */
  const monter = async () => {
    const s = await essais.monter();
    const { admin, packId, rpc } = essais;
    await admin.query(
      `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id)
       select $1, code, 'TVA', $2,
              (to_date($2 || '-20', 'YYYY-MM-DD') + interval '1 month')::date, $3
         from ref.fiscal_obligations
        where jurisdiction = 'TN' and exige_assujettissement_tva and document_type is not null
        order by code limit 1`,
      [s.pme, MOIS, packId],
    );
    const aDeclarer = () =>
      rpc(s.expert, "office.tvaADeclarer", s.pme, MOIS) as Promise<TvaADeclarer>;
    const prendre = (id: string) =>
      rpc(s.expert, "office.prendreDansLaDeclaration", id, MOIS) as Promise<void>;
    /** Un justificatif que la comptabilité dépose pour en saisir l'écriture : Malica ne le lit pas. */
    const justificatif = async (type: string) =>
      (
        (await rpc(s.expert, "collab.deposerDocument", {
          clientId: s.pme,
          type,
          visible: true,
          idempotencyKey: randomUUID(),
          echeanceId: null,
          aSaisir: true,
        })) as { pieceId: string }
      ).pieceId;
    /** Une vente dont la lecture n'a trouvé ni montant, ni date, ni client. */
    const malLue = async () => {
      const { id } = (await rpc(s.dirigeant, "capture.enregistrer", {
        tenantId: s.pme,
        source: "photo",
        vis: "entite",
        idempotencyKey: randomUUID(),
        contentType: "image/jpeg",
        pageCount: 1,
      })) as { id: string };
      await sousIdentiteDuServeur(s.dirigeant.id, (db) =>
        lireLaPieceDEssai(db, id, { document_kind: "facture_vente" }),
      );
      await rpc(s.dirigeant, "collab.setPieceVis", id, "partage");
      return id;
    };
    /** L'écriture saisie : HT, TVA, TTC, du côté dit ; `avoir` l'inscrit à rebours. */
    const saisir = (
      pieceId: string,
      cote: "facture_achat" | "facture_vente",
      [ht, tva, ttc]: readonly [string, string, string],
      avoir = false,
    ) => {
      const ligne = (role: string, montant: string, auDebit: boolean, taxe: string | null) => ({
        account_code: compte[`${cote}.${role}`]!,
        libelle: "Saisie de la comptabilité",
        debit: auDebit ? montant : "0",
        credit: auDebit ? "0" : montant,
        tax_code: taxe,
      });
      const tiersAuDebit = (cote === "facture_vente") !== avoir;
      return rpc(s.expert, "office.forcer", {
        pieceId,
        journal: cote === "facture_vente" ? "VEN" : "ACH",
        date: AVANT.le,
        libelle: "Saisie de la comptabilité",
        lignes: [
          ligne("tiers", ttc, tiersAuDebit, null),
          ligne("tva", tva, !tiersAuDebit, "TVA19"),
          ligne("base", ht, !tiersAuDebit, "TVA19"),
        ],
        typeDeDocument: avoir ? "avoir" : cote,
      }) as Promise<string>;
    };
    /** Ce que le journal porte au crédit des comptes de TVA collectée, ce mois-là. */
    const collecteeAuJournal = async () =>
      (
        await admin.query<{ t: string }>(
          `select coalesce(sum(l.credit - l.debit), 0)::numeric(18, 3)::text as t
             from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
            where e.tenant_id = $1 and e.status = 'booked' and l.account_code = $2
              and to_char(e.date_ecriture, 'YYYY-MM') = $3`,
          [s.pme, compte["facture_vente.tva"], MOIS],
        )
      ).rows[0]!.t;
    return { ...s, aDeclarer, prendre, justificatif, malLue, saisir, collecteeAuJournal };
  };

  const VENTE = ["1000.000", "190.000", "1190.000"] as const;

  for (const [cas, piece] of [
    ["sans lecture", "justificatif"],
    ["à la lecture vide", "malLue"],
  ] as const) {
    it(`une vente ${cas}, saisie puis cochée, compte de la TVA de son écriture`, async () => {
      const s = await monter();
      const id = await s[piece]("facture_vente");
      await s.saisir(id, "facture_vente", VENTE);
      await s.prendre(id);
      assert.equal(await s.collecteeAuJournal(), "190.000");
      const c = await s.aDeclarer();
      assert.deepEqual([c.collectee, c.horsDuCalcul], ["190.000", 0]);
    });

    it(`une vente ${cas}, cochée, ne sort pas de la déclaration sans un mot`, async () => {
      const s = await monter();
      const vide = await s.aDeclarer();
      const id = await s[piece]("facture_vente");
      await s.saisir(id, "facture_vente", VENTE);
      assert.deepEqual(
        (await s.aDeclarer()).aCocher.map((p) => p.pieceId),
        [id],
        "avant la case, elle est à cocher",
      );
      await s.prendre(id);
      assert.notDeepEqual(
        await s.aDeclarer(),
        vide,
        "cochée, elle est comptée ou nommée : la déclaration n'est plus celle d'un mois vide",
      );
    });
  }

  it("la TVA d'une immobilisation vendue est comptée au mois de la vente, ou nommée", async () => {
    const s = await monter();
    const { admin, packId, rpc } = essais;
    const exercice = Number(MOIS.slice(0, 4));
    // En service au 1er janvier de l'exercice de la vente : aucune dotation antérieure à constater.
    const bien = {
      miseEnService: `${exercice}-01-01`,
      valeurBrute: "12000.000",
      valeurResiduelle: "0.000",
      method: "lineaire" as const,
      dureeAnnees: 4,
      coefficient: "1",
    };
    await admin.query(
      `insert into identity.fiches_fiscales (tenant_id, cloture_exercice, source, valid_from, created_by)
       values ($1, '12-31', 'saisie', date '2020-01-01', $2)`,
      [s.pme, s.dirigeant.id],
    );
    const { rows } = await admin.query<{ id: string }>(
      `select id from ref.immo_categories
        where pack_version_id = $1 and valid_to is null order by code limit 1`,
      [packId],
    );
    const assetId = (await rpc(s.dirigeant, "immo.createAsset", {
      tenantId: s.pme,
      entityId: null,
      vis: "partage",
      categoryId: rows[0]!.id,
      label: "Véhicule d'essai",
      devise: "TND",
      packVersionId: packId,
      ...bien,
    })) as string;
    const vide = await s.aDeclarer();
    const sortie = sortieDuPlan(
      computeAmortissement({ currency: "TND", decimals: 3, ...bien }),
      AVANT.le,
      3,
    );
    await rpc(s.expert, "immo.sortir", {
      assetId,
      motif: "cede",
      at: AVANT.le,
      ...sortie,
      prixHt: "8000.000",
      tva: "1520.000",
      packVersionId: packId,
    });
    assert.equal(await s.collecteeAuJournal(), "1520.000");
    assert.notDeepEqual(
      await s.aDeclarer(),
      vide,
      "1 520,000 de TVA collectée au journal, et la déclaration est celle d'un mois vide",
    );
  });

  it("la TVA d'une commission inscrite depuis le relevé est comptée, ou nommée", async () => {
    const s = await monter();
    const { packId, rpc } = essais;
    const vide = await s.aDeclarer();
    const moyens = (await rpc(
      s.expert,
      "referentiel.moyensDePaiement",
      packId,
      "fr",
      AVANT.le,
    )) as Array<{ code: string; tresorerieAccount: string | null }>;
    const compteId = (await rpc(s.expert, "banque.createAccount", {
      tenantId: s.pme,
      entityId: null,
      label: "Banque d'essai",
      devise: "TND",
      accountCode: moyens.find((m) => m.code === "virement")!.tresorerieAccount!,
    })) as string;
    await rpc(s.expert, "banque.importLines", {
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
    const [ligne] = (await rpc(s.expert, "banque.lines", s.pme, compteId)) as Array<{ id: string }>;
    const e = (await rpc(s.expert, "banque.ecritureDeLigne", ligne!.id, null)) as EcritureDeLigne;
    const taxee = e.nature!.variantes.find((v) => v.code === "TVA19")!;
    assert.ok(
      taxee.lignes.some((l) => l.account_code === e.compteDeTva && l.debit === "19.000"),
      "l'écriture proposée porte 19,000 de TVA déductible",
    );
    await rpc(s.expert, "banque.inscrireLaLigne", {
      ligneId: e.ligneId,
      nature: e.nature!.code,
      operation: null,
      lignes: taxee.lignes,
      retenir: false,
    });
    assert.notDeepEqual(
      await s.aDeclarer(),
      vide,
      "19,000 de TVA déductible au journal, et la déclaration est celle d'un mois vide",
    );
  });

  it("cochée, puis son écriture annulée : la pièce est nommée, et sa TVA ne compte plus", async () => {
    const s = await monter();
    const id = await s.justificatif("facture_vente");
    const ecriture = await s.saisir(id, "facture_vente", VENTE);
    await s.prendre(id);
    assert.deepEqual((await s.aDeclarer()).manquantes, []);
    await sousIdentite(s.expert.id, (db) =>
      db.query(
        `select public.socle_ecriture_contre_passer(
                  $1, (select m.id from ref_rejet_motifs_v m where m.code = 'ecriture_forcee'))`,
        [ecriture],
      ),
    );
    const c = await s.aDeclarer();
    assert.deepEqual(
      [c.collectee, c.pieces, c.horsDuCalcul, c.manquantes!.map((m) => [m.pieceId, m.montant])],
      ["0.000", [], 1, [[id, null]]],
    );
    assert.ok(c.manquantes![0]!.libelle);
  });

  it("un ticket saisi avec sa TVA a sa case, et compte une fois coché", async () => {
    const s = await monter();
    const id = await s.justificatif("ticket_caisse");
    await s.saisir(id, "facture_achat", ["100.000", "19.000", "119.000"]);
    assert.deepEqual(
      (await s.aDeclarer()).aCocher.map((p) => p.pieceId),
      [id],
    );
    await s.prendre(id);
    const c = await s.aDeclarer();
    assert.deepEqual([c.deductible, c.pieces, c.horsDuCalcul], ["19.000", [id], 0]);
  });

  for (const [sens, champ] of [
    ["facture_achat", "deductible"],
    ["facture_vente", "collectee"],
  ] as const) {
    it(`un avoir saisi par la comptabilité retranche de la TVA du mois : ${champ}`, async () => {
      const s = await monter();
      const facture = await s.piece(sens, "Ramettes de papier", AVANT.le);
      const id = await s.piece(sens, "Ramettes de papier", AVANT.le);
      const montants = ["1234.560", "234.566", "1469.126"] as const;
      await s.saisir(facture, sens, montants);
      await s.saisir(id, sens, montants, true);
      await s.prendre(facture);
      assert.equal((await s.aDeclarer())[champ], "234.566", "la facture seule");
      await s.prendre(id);
      const c = await s.aDeclarer();
      assert.deepEqual([c[champ], c.horsDuCalcul], ["0.000", 0], "la facture et son avoir total");
    });
  }

  it("le procès-verbal annonce la TVA de la déclaration : les seules pièces cochées", async () => {
    const s = await monter();
    const { rpc } = essais;
    const pris = await s.piece("facture_achat", "Ramettes de papier", AVANT.le);
    await s.valider(pris);
    await s.valider(await s.piece("facture_achat", "Ramettes de papier", AVANT.le));
    await s.prendre(pris);
    const ecran = await s.aDeclarer();
    assert.deepEqual([ecran.deductible, ecran.aCocher.length], ["234.566", 1]);

    const pvId = (await rpc(s.expert, "collab.addPv", {
      cabinetTenantId: s.cabinet,
      clientTenantId: s.pme,
      at: AVANT.au,
      titre: "Réunion d'essai",
    })) as string;
    // Sans modèle, le procès-verbal garde ses chiffres : ce sont eux que l'on compare.
    const cle = process.env["DEEPSEEK_API_KEY"];
    delete process.env["DEEPSEEK_API_KEY"];
    let pv: PvReunion | null;
    try {
      ({ pv } = await redigerLePv(
        creerAppelLocal((geste) => sousIdentite(s.expert.id, geste)),
        { pvId, locale: "fr" },
      ));
    } finally {
      if (cle !== undefined) process.env["DEEPSEEK_API_KEY"] = cle;
    }
    const chiffre = (label: string) => pv!.chiffres.find((c) => c.label === label)?.valeur;
    assert.deepEqual(
      [chiffre("tvaCollectee"), chiffre("tvaDeductible")],
      [ecran.collectee, ecran.deductible],
    );
  });
});
