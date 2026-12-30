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
  TvaADeclarer,
} from "@malica/socle/ports/repositories";
import { sommeDecimale } from "@malica/socle/somme-decimale";

import {
  AVANT,
  BASE_CONFIGUREE,
  type Montants,
  ouvrirLesDossiersATva,
} from "./dossier-a-tva-d-essai.ts";

type Sens = "facture_achat" | "facture_vente";
type Lue = Parameters<
  Awaited<ReturnType<Awaited<ReturnType<typeof ouvrirLesDossiersATva>>["monter"]>>["lue"]
>[0];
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
    const cabinet = <T>(methode: string, ...args: unknown[]) =>
      rpc(s.expert, methode, ...args) as Promise<T>;
    const societe = <T>(methode: string, ...args: unknown[]) =>
      rpc(s.dirigeant, methode, ...args) as Promise<T>;

    /** Une pièce d'un article, au total d'essai sauf mention contraire. */
    const lue = ({ montants = TOTAL, ...o }: Partial<Lue> & { numero: string }) =>
      s.lue({ montants, ...o });
    const valider = async (id: string) => {
      const p = await cabinet<PropositionDePiece & { empreinte?: string }>(
        "office.propositionDePiece",
        id,
      );
      assert.ok(p.ok && p.empreinte, `rien à valider : ${"raison" in p ? p.raison : ""}`);
      await cabinet("office.valider", id, p.empreinte);
    };
    const regler = (pieceId: string, montantMineur = 1_190_000) =>
      societe<string>("capture.enregistrerPaiement", {
        pieceId,
        packId,
        moyenCode: "virement",
        montantMineur,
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
    /** Le premier cours d'une devise se tape deux fois : la seconde saisie le confirme. */
    const coursDuJour = (piece: string, taux: string) =>
      cabinet("office.saisirLeCoursDeLaPiece", piece, taux, 1, null, taux);
    /** Un règlement en euros, inscrit au cours du jour payé. */
    const reglerEnEuros = async (
      pieceId: string,
      centimes: number,
      payeLe: string,
      cours: string,
      retenue: { codes: string[]; codeTva?: string } = { codes: [] },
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
      const qualification = {
        ...retenue,
        baseReglee: (centimes / 100).toFixed(2),
        justification: "Essai",
      };
      await cabinet("office.inscrireLeReglement", paiement, qualification);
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
      coursDuJour,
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

  /** L'impôt retenu sur des honoraires de 10 %, pour la part réglée. */
  const honoraires = (baseReglee: string) => ({
    codes: ["RAS_HONORAIRES_COMMISSIONS_COURTAGES_LOYERS"],
    baseReglee,
    justification: "Honoraires, certificat remis",
  });

  /*
   * Arrêté du ministre des finances du 10 mai 2024, art. 12 : la correction d'un certificat n'affecte
   * pas la retenue opérée. Le fournisseur l'impute sur son impôt, et rend donc l'avoir en entier.
   */
  it("après le paiement, l'impôt retenu reste acquis au fournisseur : il rend l'avoir taxe comprise", async () => {
    const s = await monter();
    const facture = await s.lue({ numero: "HO-1" });
    await s.valider(facture);
    await s.cabinetFait(
      "office.inscrireLeReglement",
      await s.regler(facture, 1_071_000),
      honoraires("1190.000"),
    );
    assert.equal(await s.soldeDuTiers("401"), "0.000", "1 071,000 versés et 119,000 retenus");
    const avoir = await s.lue({ numero: "AV-1", titre: "FACTURE D'AVOIR", corrige: "HO-1" });
    await s.valider(avoir);
    assert.equal(await s.soldeDuTiers("401"), "1190.000");
    await s.inscrireLeReglement(await s.regler(avoir));
    assert.equal(await s.soldeDuTiers("401"), "0.000");
  });

  it("avant le paiement, l'impôt se retient sur la facture diminuée de l'avoir", async () => {
    const s = await monter();
    const facture = await s.lue({ numero: "HO-1" });
    await s.valider(facture);
    const avoir = await s.lue({
      numero: "AV-1",
      titre: "FACTURE D'AVOIR",
      corrige: "HO-1",
      montants: ["200.000", "38.000", "238.000"],
    });
    await s.valider(avoir);
    // 1 190,000 - 238,000 = 952,000, dont 95,200 retenus.
    await s.cabinetFait(
      "office.inscrireLeReglement",
      await s.regler(facture, 856_800),
      honoraires("952.000"),
    );
    assert.equal(await s.soldeDuTiers("401"), "0.000");
  });

  it("les factures à rattacher disent leur devise", async () => {
    const s = await monter();
    const euros = await s.lue({ numero: "EU-1", devise: "EUR", montants: TOTAL_EN_EUROS });
    await s.coursDuJour(euros, "3.4000");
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

  it("un avoir en euros sans numéro de facture se rattache, et le reste dû de la facture baisse", async () => {
    const s = await monter();
    const facture = await s.lue({ numero: "EU-1", devise: "EUR", montants: TOTAL_EN_EUROS });
    await s.coursDuJour(facture, "3.4000");
    await s.valider(facture);
    const avoir = await s.lue({
      numero: "AV-1",
      titre: "FACTURE D'AVOIR",
      devise: "EUR",
      montants: ["200.00", "38.00", "238.00"],
    });
    const deduits = async () =>
      (await s.cabinetFait<SoldeDUnePiece>("capture.soldeDUnePiece", facture)).avoirs.map((a) => [
        a.pieceId,
        a.montantMineur,
      ]);
    assert.deepEqual(await deduits(), []);
    const p = await s.cabinetFait<PropositionDePiece>("office.propositionDePiece", avoir);
    assert.deepEqual(
      [p.ok, !p.ok && p.raisonCode, p.avoir?.facture ?? null],
      [false, "devise", null],
      "l'écriture se saisit à la main ; la facture d'origine manque",
    );
    await s.cabinetFait("office.rattacherLaFacture", avoir, facture);
    assert.deepEqual(await deduits(), [[avoir, 23_800]]);
  });

  /** Une facture de 1 190,00 € inscrite au cours de 3,4, et un avoir de 238,00 € le jour dit. */
  const factureEnEuros = async (sens: Sens = "facture_achat", le = AVANT.le) => {
    const s = await monter();
    const facture = await s.lue({
      sens,
      le,
      numero: "EU-1",
      devise: "EUR",
      montants: TOTAL_EN_EUROS,
    });
    await s.coursDuJour(facture, "3.4");
    await s.valider(facture);
    const avoir = (montants: Montants = AVOIR_EN_EUROS, le = JOUR_DE_L_AVOIR) =>
      s.lue({
        sens,
        numero: "AV-1",
        titre: "FACTURE D'AVOIR",
        corrige: "EU-1",
        devise: "EUR",
        montants,
        le,
      });
    const proposee = async (id: string) => {
      const p = await s.cabinetFait<PropositionDePiece>("office.propositionDePiece", id);
      assert.ok(p.ok, `rien ne se propose : ${"raison" in p ? p.raison : ""}`);
      return p;
    };
    return { s, facture, avoir, proposee };
  };

  for (const [sens, tiers] of [
    ["facture_achat", "401"],
    ["facture_vente", "411"],
  ] as const) {
    it(`l'avoir d'une facture en euros encore due prend son cours, sans cours à saisir (${tiers})`, async () => {
      const { s, facture, avoir, proposee } = await factureEnEuros(sens);
      const id = await avoir();
      const p = await proposee(id);
      assert.equal(p.avoir?.enDevise?.coursDeLaFacture.taux, "3.4");
      assert.deepEqual(p.avoir?.enDevise?.attendu?.montant, "809.200");
      await s.valider(id);
      const lignes = await s.lignesDe("piece", id);
      assert.ok(
        lignes.some(
          (l) => l.startsWith(tiers) && l.endsWith("238.00 3.4") && l.includes("809.200"),
        ),
        lignes.join(" | "),
      );
      assert.ok(
        !lignes.some((l) => /^(655|756)/.test(l)),
        "rien n'est payé : aucun écart de change",
      );
      assert.equal(
        await s.soldeDuTiers(tiers),
        sens === "facture_achat" ? "-3236.800" : "3236.800",
      );
      await s.reglerEnEuros(facture, 95_200, JOUR_DU_REGLEMENT, "3.5");
      assert.equal(await s.soldeDuTiers(tiers), "0.000");
      const change = (await s.lignesDe("reglement", facture)).filter((l) => /^(655|756)/.test(l));
      assert.deepEqual(change, [
        sens === "facture_achat" ? "655 95.200 0.000 - -" : "756 0.000 95.200 - -",
      ]);
    });
  }

  /** La personne saisit 3,6 sans porter l'écart : 856,800 au tiers au lieu de 809,200. */
  const forcerATroisSix = (
    s: Awaited<ReturnType<typeof monter>>,
    id: string,
    p: Extract<PropositionDePiece, { ok: true }>,
  ) => {
    const aTroisSix: Record<string, string> = {
      "809.200": "856.800",
      "680.000": "720.000",
      "129.200": "136.800",
    };
    return s.cabinetFait("office.forcer", {
      pieceId: id,
      journal: p.proposition.journal,
      date: p.proposition.pivot.entry_date,
      libelle: p.proposition.libelle,
      lignes: p.proposition.lignes.map((l) => ({
        account_code: l.account_code,
        libelle: l.libelle,
        debit: aTroisSix[l.debit] ?? "",
        credit: aTroisSix[l.credit] ?? "",
        tax_code: l.tax_code,
      })),
    });
  };

  it("un avoir saisi à un autre cours : le règlement qui solde éteint le vrai reste du compte", async () => {
    const { s, facture, avoir, proposee } = await factureEnEuros();
    const id = await avoir();
    const p = await proposee(id);
    await forcerATroisSix(s, id, p);
    assert.equal(await s.soldeDuTiers("401"), "-3189.200");
    await s.reglerEnEuros(facture, 95_200, JOUR_DU_REGLEMENT, "3.5");
    assert.equal(await s.soldeDuTiers("401"), "0.000");
  });

  it("une facture soldée en euros mais pas dans les livres : la revue le dit", async () => {
    const { s, facture, avoir, proposee } = await factureEnEuros();
    const id = await avoir();
    const p = await proposee(id);
    assert.equal(p.soldeEnDevise, undefined);
    // Payée du reste d'abord, au prorata ; l'avoir est ensuite saisi à 3,6.
    await s.reglerEnEuros(facture, 95_200, JOUR_DU_REGLEMENT, "3.5");
    await forcerATroisSix(s, id, p);
    for (const piece of [facture, id])
      assert.deepEqual(
        (await s.cabinetFait<PropositionDePiece>("office.propositionDePiece", piece)).soldeEnDevise,
        { compte: "401", montant: "47.600", devise: "EUR", versDevise: "TND" },
      );
  });

  it("l'avoir reçu après le paiement va aux autres avoirs, au cours de son jour, et son remboursement porte l'écart", async () => {
    const { s, facture, avoir, proposee } = await factureEnEuros("facture_achat", AVANT.du);
    await s.reglerEnEuros(facture, 119_000, AVANT.du, "3.4");
    const id = await avoir();
    const sansCours = await s.cabinetFait<PropositionDePiece>("office.propositionDePiece", id);
    assert.deepEqual(
      [sansCours.ok, !sansCours.ok && sansCours.raisonCode, sansCours.avoir?.facture],
      [false, "taux_de_change", facture],
      "le cours du jour de l'avoir manque",
    );
    await s.coursDuJour(id, "3.6");
    await proposee(id);
    await s.valider(id);
    const lignes = await s.lignesDe("piece", id);
    assert.ok(lignes.includes("40971 856.800 0.000 238.00 3.6"), lignes.join(" | "));
    // La TVA annule ce qui a été déduit, au cours de la facture : la différence est du change.
    assert.ok(
      lignes.some((l) => l.endsWith("0.000 129.200 38.00 3.4")),
      lignes.join(" | "),
    );
    assert.ok(lignes.includes("756 0.000 7.600 - -"), lignes.join(" | "));
    assert.equal(await s.soldeDuTiers("401"), "0.000");
    await s.reglerEnEuros(id, 23_800, JOUR_DU_REGLEMENT, "3.7");
    assert.equal(await s.soldeDuTiers("40971"), "0.000");
    const recu = await s.lignesDe("reglement", id);
    assert.ok(recu.includes("756 0.000 23.800 - -"), recu.join(" | "));
    assert.ok(
      recu.some((l) => l.includes(" 880.600 0.000 238.00 3.7")),
      recu.join(" | "),
    );
  });

  it("un avoir plus grand que le reste dû se partage : la dette au cours de la facture, l'excédent à rendre", async () => {
    const { s, facture, avoir, proposee } = await factureEnEuros();
    await s.reglerEnEuros(facture, 107_100, AVANT.le, "3.4");
    const id = await avoir();
    await s.coursDuJour(id, "3.6");
    const p = await proposee(id);
    assert.deepEqual(
      [p.avoir?.enDevise?.partDue, p.avoir?.enDevise?.partRendue],
      ["119.00", "119.00"],
    );
    await s.valider(id);
    assert.equal(await s.soldeDuTiers("4011"), "0.000");
    const lignes = await s.lignesDe("piece", id);
    assert.ok(
      lignes.some((l) => l.startsWith("401") && l.endsWith("404.600 0.000 119.00 3.4")),
      lignes.join(" | "),
    );
    assert.ok(lignes.includes("40971 428.400 0.000 119.00 3.6"), lignes.join(" | "));
    assert.equal(await s.soldeDuTiers("40971"), "428.400");
    // Le remboursement ne dépasse pas ce qui reste à rendre.
    await assert.rejects(
      s.reglerEnEuros(id, 23_800, JOUR_DU_REGLEMENT, "3.7"),
      /refus\.ecriture\.reglement_trop_regle/,
    );
  });

  /** La TVA due pour un fournisseur non établi, retenue au paiement. */
  const NON_ETABLI = { codes: ["rs_tva_non_etabli"], codeTva: "TVA19" };
  /** Ce que la proposition de l'avoir dit à demander en restitution ; nul sans la réserve. */
  const aRestituer = (p: PropositionDePiece) => {
    const r = p.ok ? p.reserves?.find((x) => x.code === "tva_retenue_a_regulariser") : undefined;
    return r?.code === "tva_retenue_a_regulariser" ? r.restitution : null;
  };

  it("l'avoir après paiement : la TVA retenue en trop se demande en restitution, la date limite suit le dépôt", async () => {
    const { s, facture, avoir, proposee } = await factureEnEuros();
    await s.reglerEnEuros(facture, 119_000, AVANT.le, "3.4", NON_ETABLI);
    const id = await avoir();
    await s.coursDuJour(id, "3.6");
    // 19 % de 238,00 € payés de trop, au cours du paiement : 768,740 × 238 / 1 190, au millime.
    const attendu = {
      payeLe: AVANT.le,
      montant: "153.748",
      devise: "TND",
      aRetirer: "153.748",
      annees: 3,
    };
    const avant = await proposee(id);
    assert.deepEqual(aRestituer(avant), [{ ...attendu, deposeeLe: null, limite: null }]);

    // La déclaration du mois se dépose : son jour fait courir les trois ans.
    const { rows } = await essais.admin.query<{ id: string }>(
      `insert into schedule.echeances (tenant_id, kind, label, period, due_date, pack_version_id)
       select $1, o.code, 'TVA', $2,
              (to_date($2 || '-20', 'YYYY-MM-DD') + interval '1 month')::date, $3
         from ref.fiscal_obligations o
        where o.jurisdiction = 'TN' and o.exige_assujettissement_tva
          and o.document_type is not null
        order by o.code limit 1
       returning id`,
      [s.pme, MOIS, essais.packId],
    );
    const calcul = await s.cabinetFait<TvaADeclarer>("office.tvaADeclarer", s.pme, MOIS);
    const deposeeLe = AVANT.au;
    await s.cabinetFait("collab.deposerDocument", {
      clientId: s.pme,
      type: "declaration_impot",
      echeanceId: rows[0]!.id,
      visible: true,
      idempotencyKey: randomUUID(),
      tva: {
        collectee: calcul.collectee,
        deductible: calcul.deductible,
        credit: calcul.credit ?? "0",
        tvaRetenue: calcul.tvaRetenue,
        deposeeLe,
      },
    });
    const apres = await proposee(id);
    const limite = `${Number(deposeeLe.slice(0, 4)) + 3}${deposeeLe.slice(4)}`;
    assert.deepEqual(aRestituer(apres), [{ ...attendu, deposeeLe, limite }]);
    // Rien ne se compense : l'écriture de l'avoir reste la même.
    assert.deepEqual(apres.ok && apres.proposition.lignes, avant.ok && avant.proposition.lignes);
    // L'avoir inscrit, la demande reste à faire : elle se lit toujours.
    await s.valider(id);
    assert.deepEqual(aRestituer(await proposee(id)), [{ ...attendu, deposeeLe, limite }]);
  });

  for (const [regime, prorata, dit, deduite, aRetirer, lignes] of [
    [
      "partiel",
      60,
      "un assujetti partiel déduit la TVA retenue à hauteur de son prorata",
      "461.244",
      "92.249",
      ["307.496 0.000 90.44 3.4", "461.244 0.000 135.66 3.4"],
    ],
    [
      "non_assujetti",
      null,
      "un non-assujetti ne déduit rien de la TVA retenue",
      "0.000",
      "0.000",
      ["768.740 0.000 226.10 3.4"],
    ],
  ] as const) {
    it(`${dit}, et doit toute la taxe`, async () => {
      const { s, facture, avoir, proposee } = await factureEnEuros();
      await essais.admin.query(
        `insert into identity.fiches_fiscales
           (tenant_id, regime_tva, prorata_tva, source, valid_from, created_by)
         values ($1, $2, $3, 'saisie', date '2020-01-01', $4)`,
        [s.pme, regime, prorata, s.dirigeant.id],
      );
      const avant = await s.cabinetFait<TvaADeclarer>("office.tvaADeclarer", s.pme, MOIS);
      await s.reglerEnEuros(facture, 119_000, AVANT.le, "3.4", NON_ETABLI);
      // 19 % de 1 190,00 € : 226,10 €, soit 768,740 dinars, dus à l'État en entier.
      const inscrites = (await s.lignesDe("reglement", facture))
        .filter((l) => / (226\.10|135\.66|90\.44) /.test(l))
        .map((l) => l.split(" ").slice(1).join(" "));
      assert.deepEqual(inscrites.sort(), ["0.000 768.740 226.10 3.4", ...lignes]);
      const apres = await s.cabinetFait<TvaADeclarer>("office.tvaADeclarer", s.pme, MOIS);
      assert.equal(apres.deductible, sommeDecimale([avant.deductible, deduite], 3));
      assert.equal(apres.tvaRetenue, "768.740");
      const id = await avoir();
      await s.coursDuJour(id, "3.6");
      const rendue = aRestituer(await proposee(id))!;
      assert.deepEqual(
        rendue.map((r) => [r.montant, r.aRetirer]),
        [["153.748", aRetirer]],
      );
    });
  }

  it("deux paiements : le dernier est rendu d'abord, le premier pour ce qui dépasse", async () => {
    const { s, facture, avoir, proposee } = await factureEnEuros("facture_achat", AVANT.du);
    await s.reglerEnEuros(facture, 101_150, AVANT.du, "3.4", NON_ETABLI);
    await s.reglerEnEuros(facture, 17_850, AVANT.le, "3.4", NON_ETABLI);
    const id = await avoir();
    await s.coursDuJour(id, "3.6");
    const rendus = aRestituer(await proposee(id))!.map((r) => [r.payeLe, r.montant]);
    // Le second paiement en entier (178,50 € : 33,92 € retenus, 115,328 dinars), puis 59,50 € des
    // 1 011,50 € du premier (192,18 € retenus, 653,412 dinars).
    assert.deepEqual(rendus, [
      [AVANT.du, "38.436"],
      [AVANT.le, "115.328"],
    ]);
  });

  it("sans TVA retenue, ou sur une facture encore due, rien n'est à demander", async () => {
    const payee = await factureEnEuros();
    await payee.s.reglerEnEuros(payee.facture, 119_000, AVANT.le, "3.4");
    const a = await payee.avoir();
    await payee.s.coursDuJour(a, "3.6");
    assert.equal(aRestituer(await payee.proposee(a)), null);
    const due = await factureEnEuros();
    await due.s.reglerEnEuros(due.facture, 50_000, AVANT.le, "3.4", NON_ETABLI);
    assert.equal(aRestituer(await due.proposee(await due.avoir())), null);
  });

  it("les charges du mois suivent les mêmes cours que l'écriture", async () => {
    const { s, avoir } = await factureEnEuros();
    await avoir();
    // 1 000,00 € et 200,00 € au cours de la facture : 3 400,000 moins 680,000.
    assert.equal(await s.chargesDuMois(), "2720.000");
  });
});
