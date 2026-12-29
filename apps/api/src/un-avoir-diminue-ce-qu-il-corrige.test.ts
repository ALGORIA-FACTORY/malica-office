/**
 * Un avoir diminue ce qu'il corrige : les charges du mois baissent de son montant, son
 * remboursement fait entrer l'argent et solde le compte du tiers, et la liste des factures à
 * rattacher dit leur devise.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-avoir-diminue-ce-qu-il-corrige.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import type {
  FactureARattacher,
  PropositionDePiece,
  PropositionDeReglement,
  SoldeDUnePiece,
} from "@malica/socle/ports/repositories";
import { sommeDecimale } from "@malica/socle/somme-decimale";

import { sousIdentiteDuServeur } from "./db.ts";
import { AVANT, BASE_CONFIGUREE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import { lecture as lectureDEssai } from "./scan/lecture-d-essai.ts";

type Sens = "facture_achat" | "facture_vente";
type Montants = readonly [ht: string, tva: string, ttc: string];
type Reglement = Extract<PropositionDeReglement, { ok: true }>;

const TOTAL: Montants = ["1000.000", "190.000", "1190.000"];
const TOTAL_EN_EUROS: Montants = ["1000.00", "190.00", "1190.00"];
const MOIS = AVANT.du.slice(0, 7);
const AVOIR_EN_EUROS: Montants = ["200.00", "38.00", "238.00"];
/** Après la facture, dans le même mois : l'avoir, puis le règlement. */
const JOUR_DE_L_AVOIR = `${MOIS}-22`;
const JOUR_DU_REGLEMENT = `${MOIS}-25`;

describe("un avoir diminue ce qu'il corrige", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  before(async () => {
    essais = await ouvrirLesDossiersATva("avoir-corrige");
  });
  after(() => essais.fermer());

  const monter = async () => {
    const s = await essais.monter();
    const { admin, packId, rpc } = essais;
    const { rows } = await admin.query<{ mf: string; nom: string }>(
      `select legal_id as mf, name as nom from identity.organizations where id = $1`,
      [s.pme],
    );
    const { mf, nom } = rows[0]!;
    const cabinet = <T>(methode: string, ...args: unknown[]) =>
      rpc(s.expert, methode, ...args) as Promise<T>;
    const societe = <T>(methode: string, ...args: unknown[]) =>
      rpc(s.dirigeant, methode, ...args) as Promise<T>;

    /** Une pièce lue avec un article chiffré, jugée, transmise ; `titre` en fait un avoir. */
    const lue = async (o: {
      sens?: Sens;
      numero: string;
      titre?: string;
      corrige?: string;
      devise?: string;
      montants?: Montants;
      le?: string;
    }) => {
      const sens = o.sens ?? "facture_achat";
      const [ht, tva, ttc] = o.montants ?? TOTAL;
      /** « 1 190,000 » : les milliers et le reste, en deux jetons. */
      const imprime = (m: string): [string, string] => [
        m.slice(0, m.indexOf(".") - 3),
        m.slice(m.indexOf(".") - 3).replace(".", ","),
      ];
      const l = lectureDEssai({
        numero: o.numero,
        ...(o.titre ? { titre: o.titre } : {}),
        ...(sens === "facture_achat" ? { clientMf: mf } : {}),
        ht: imprime(ht),
        tva: tva.replace(".", ","),
        ttc: imprime(ttc),
      });
      const client = matriculeDEssai("B", "M");
      const le = o.le ?? AVANT.le;
      const jour = le.split("-").reverse().join("/");
      const remplaces: Record<number, string> = {
        5: jour,
        ...(sens === "facture_vente" ? { 3: mf, 6: client } : {}),
      };
      const articles = [
        {
          designation: sens === "facture_achat" ? "Matière première" : "Prestation de maintenance",
          quantity: null,
          unit_price_ht: null,
          unit_price_ttc: null,
          total_ht: ht,
          tax_code: "TVA19",
        },
      ];
      const extract = {
        ...l.extract,
        currency: o.devise ?? "TND",
        document_date: le,
        document_kind: sens,
        ...(sens === "facture_vente" ? { issuer: nom } : {}),
        lines: [{ label: "Ligne", tax_code: "TVA19", base_ht: ht, vat_amount: tva, ttc }],
        other_charges: [],
        totals: { base_ht: ht, vat: tva, ttc },
        references: {
          ...l.extract.references,
          ...(sens === "facture_vente"
            ? { matricule_fiscal: mf, matricule_fiscal_client: client }
            : {}),
          ...(o.corrige ? { facture_d_origine: o.corrige } : {}),
        },
        articles,
      };
      const { id } = await societe<{ id: string }>("capture.enregistrer", {
        tenantId: s.pme,
        source: "pdf",
        vis: "entite",
        idempotencyKey: randomUUID(),
        contentType: "application/pdf",
        pageCount: 1,
      });
      await sousIdentiteDuServeur(s.dirigeant.id, (db) =>
        executerRpc(
          db,
          {
            depot: "capture",
            methode: "persisterLecture",
            args: [
              {
                pieceId: id,
                packId,
                tokens: l.tokens.map((t) => ({ ...t, text: remplaces[t.ordinal] ?? t.text })),
                contract: "extract.v1",
                extract,
                citations: l.citations,
                flags: [],
                articles,
                documentKind: sens,
                documentDate: le,
                mode: "pdf-text",
                confianceParChamp: { "totals.ttc": 0.95 },
              },
            ],
          },
          "serveur",
        ),
      );
      await societe("capture.analyser", id);
      await societe("collab.setPieceVis", id, "partage");
      return id;
    };
    const valider = async (id: string) => {
      const p = await cabinet<PropositionDePiece & { empreinte?: string }>(
        "office.propositionDePiece",
        id,
      );
      assert.ok(p.ok && p.empreinte, `rien à valider : ${"raison" in p ? p.raison : ""}`);
      await cabinet("office.valider", id, p.empreinte);
    };
    const regler = (pieceId: string) =>
      societe<string>("capture.enregistrerPaiement", {
        pieceId,
        packId,
        moyenCode: "virement",
        montantMineur: 1_190_000,
        devise: "TND",
        payeLe: AVANT.le,
      });
    const SANS_RETENUE = {
      codes: [],
      baseReglee: TOTAL[2],
      justification: "Essai, sans retenue",
    };
    const inscrireLeReglement = (paiement: string) =>
      cabinet<string>("office.inscrireLeReglement", paiement, SANS_RETENUE);
    const reglementPropose = (paiement: string) =>
      cabinet<PropositionDeReglement>("office.propositionDeReglement", paiement, SANS_RETENUE);
    /** Ce que le journal laisse au compte du tiers de ces pièces, contre-passations comprises. */
    const soldeDuTiers = async (compte: string) =>
      (
        await admin.query<{ solde: string }>(
          `select coalesce(sum(l.debit - l.credit), 0)::numeric(18, 3)::text as solde
             from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
            where e.tenant_id = $1 and e.status = 'booked' and l.account_code like $2 || '%'`,
          [s.pme, compte],
        )
      ).rows[0]!.solde;
    const chargesDuMois = async () =>
      sommeDecimale(
        (
          await societe<Array<{ totalHt: string | null }>>("charges.articles", s.pme, MOIS, MOIS)
        ).flatMap((a) => (a.totalHt === null ? [] : [a.totalHt])),
        3,
      );
    /** Un règlement en euros, inscrit au cours du jour payé. */
    const reglerEnEuros = async (
      pieceId: string,
      centimes: number,
      payeLe: string,
      cours: string,
    ) => {
      const paiement = await societe<string>("capture.enregistrerPaiement", {
        pieceId,
        packId,
        moyenCode: "virement",
        montantMineur: centimes,
        devise: "EUR",
        payeLe,
      });
      await cabinet("office.saisirLeCoursDuReglement", paiement, cours, 1);
      const sansRetenue = {
        codes: [],
        baseReglee: (centimes / 100).toFixed(2),
        justification: "Essai",
      };
      await cabinet("office.inscrireLeReglement", paiement, sansRetenue);
    };
    /** Les lignes de l'écriture vivante d'une pièce : compte, débit, crédit, montant d'origine, taux. */
    const lignesDe = async (nature: "piece" | "reglement", pieceId: string) =>
      (
        await admin.query<{ l: string[] }>(
          `select array[l.account_code, (l.debit::numeric)::numeric(18, 3)::text,
                        (l.credit::numeric)::numeric(18, 3)::text,
                        coalesce(round(l.montant_origine, 2)::text, '-'),
                        coalesce(trim_scale(l.taux_de_change)::text, '-')] as l
             from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
            where e.piece_id = $1 and e.nature = $2 and app.ecriture_vivante(e.id)
            order by l.account_code, l.debit desc`,
          [pieceId, nature],
        )
      ).rows.map((r) => r.l.join(" "));
    return {
      ...s,
      reglerEnEuros,
      lignesDe,
      cabinetFait: cabinet,
      lue,
      valider,
      regler,
      inscrireLeReglement,
      reglementPropose,
      soldeDuTiers,
      chargesDuMois,
    };
  };

  it("les charges du mois : une facture et son avoir total se compensent, avant l'inscription puis après", async () => {
    const s = await monter();
    const facture = await s.lue({ numero: "FA-1" });
    assert.equal(await s.chargesDuMois(), "1000.000", "la facture seule");
    const avoir = await s.lue({ numero: "AV-1", titre: "FACTURE D'AVOIR", corrige: "FA-1" });
    const avantInscription = await s.chargesDuMois();
    await s.valider(facture);
    await s.valider(avoir);
    assert.deepEqual([avantInscription, await s.chargesDuMois()], ["0.000", "0.000"]);
  });

  for (const [sens, tiers, entree] of [
    ["facture_achat", "401", true],
    ["facture_vente", "411", false],
  ] as const) {
    const qui = entree ? "le fournisseur" : "le client";
    /** La facture payée, puis l'avoir total qu'il faut rembourser. */
    const payeePuisCorrigee = async () => {
      const s = await monter();
      const facture = await s.lue({ sens, numero: "F-1" });
      await s.valider(facture);
      await s.inscrireLeReglement(await s.regler(facture));
      assert.equal(await s.soldeDuTiers(tiers), "0.000", "la facture payée est soldée");
      const avoir = await s.lue({ sens, numero: "AV-1", titre: "FACTURE D'AVOIR", corrige: "F-1" });
      return { s, avoir };
    };

    it(`un avoir inscrit et remboursé : ${qui} est soldé (${tiers})`, async () => {
      const { s, avoir } = await payeePuisCorrigee();
      await s.valider(avoir);
      assert.equal(
        await s.soldeDuTiers(tiers),
        entree ? "1190.000" : "-1190.000",
        "l'avoir reste à rembourser",
      );
      const rembourse = await s.regler(avoir);
      const p = await s.reglementPropose(rembourse);
      assert.ok(p.ok, `le remboursement ne s'écrit pas : ${"raison" in p ? p.raison : ""}`);
      await s.inscrireLeReglement(rembourse);
      assert.equal(await s.soldeDuTiers(tiers), "0.000");
    });

    it(`le remboursement d'un avoir pas encore inscrit ne se propose jamais à l'envers (${tiers})`, async () => {
      const { s, avoir } = await payeePuisCorrigee();
      const p = await s.reglementPropose(await s.regler(avoir));
      if (!p.ok) return;
      const banque = (p as Reglement).ecriture.lignes.find(
        (l) => !l.account_code.startsWith(tiers),
      )!;
      assert.deepEqual(
        [banque.debit, banque.credit],
        entree ? ["1190.000", "0.000"] : ["0.000", "1190.000"],
        entree ? "le fournisseur rembourse : l'argent entre" : "on rembourse : l'argent sort",
      );
    });
  }

  it("les factures à rattacher disent leur devise", async () => {
    const s = await monter();
    const euros = await s.lue({ numero: "EU-1", devise: "EUR", montants: TOTAL_EN_EUROS });
    await s.cabinetFait("office.saisirLeCoursDeLaPiece", euros, "3.4000", 1);
    await s.valider(euros);
    const dinars = await s.lue({ numero: "DT-1" });
    await s.valider(dinars);
    const avoir = await s.lue({
      numero: "AV-1",
      titre: "FACTURE D'AVOIR",
      devise: "EUR",
      montants: TOTAL_EN_EUROS,
    });
    const liste = await s.cabinetFait<FactureARattacher[]>("office.facturesARattacher", avoir);
    const dit = (id: string, devise: string) =>
      Object.values(liste.find((f) => f.id === id)!).includes(devise);
    assert.deepEqual([dit(euros, "EUR"), dit(dinars, "TND")], [true, true], JSON.stringify(liste));
  });
});
