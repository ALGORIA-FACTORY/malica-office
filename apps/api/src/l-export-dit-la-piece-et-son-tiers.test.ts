/**
 * Chaque ligne exportée dit la pièce qu'elle porte : son propre numéro, sa date, le tiers avec son
 * nom, le jour où la comptabilité l'a validée, et le montant d'origine d'une facture en devise. Le
 * numéro d'une écriture, lui, ne dépend pas de la période demandée.
 *
 * Un seul dossier, monté une fois : les pièces passent par les vraies portes, sous l'identité de la
 * société et de l'expert, et le fichier est celui que l'expert télécharge.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/l-export-dit-la-piece-et-son-tiers.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type {
  EcritureALExporter,
  LotDEcritures,
  PieceAReevaluer,
  PropositionDePiece,
} from "@malica/socle/ports/repositories";

import { sousIdentiteDuServeur } from "./db.ts";
import { COLONNES_FEC, dateFec } from "./depots/exports.ts";
import { AVANT, BASE_CONFIGUREE, FACTURE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import {
  ARTICLES_D_ESSAI,
  JOUR_D_ESSAI,
  jourDEssai,
  lecture as lectureDEssai,
} from "./scan/lecture-d-essai.ts";

type Sens = "facture_achat" | "facture_vente";
type LigneDuFichier = Record<(typeof COLONNES_FEC)[number], string>;

describe("l'export dit la pièce et son tiers", { skip: !BASE_CONFIGUREE }, () => {
  let d: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  let s: Awaited<ReturnType<typeof d.monter>>;
  /** Le matricule et le nom de la société. */
  let societe: { mf: string; nom: string };
  /** Les comptes du pack, lus et non écrits (R4) : la base et le tiers, par sens. */
  const comptes = {} as Record<Sens, { base: string; tiers: string }>;
  let n = 0;

  /** Une pièce lue, jugée et transmise ; `references` est ce que la lecture a trouvé, rien de plus. */
  const transmettre = async (o: {
    sens: Sens;
    references: Record<string, string>;
    titre?: string;
    date?: string;
    /** Des montants illisibles : la lecture est partielle, l'écriture se saisit à la main. */
    partielle?: boolean;
    /** 1 000 HT et 190 de TVA dans cette devise, sans timbre. */
    devise?: string;
    /** Le nom du client, dit au crayon par la société. */
    client?: string;
  }) => {
    n += 1;
    const date = o.date ?? JOUR_D_ESSAI;
    const l = lectureDEssai({
      numero: o.references["numero"] ?? "",
      clientMf: o.references["matricule_fiscal_client"] ?? "",
      ...(o.titre ? { titre: o.titre } : {}),
      ...(o.devise
        ? {
            ht: ["1", "000,00"] as [string, string],
            tva: "190,00",
            ttc: ["1", "190,00"] as [string, string],
          }
        : {}),
    });
    const imprimes: Record<number, string> = {
      3: o.references["matricule_fiscal"] ?? "",
      5: date.split("-").reverse().join("/"),
    };
    const extract = {
      ...l.extract,
      document_date: date,
      document_kind: o.sens,
      ...(o.sens === "facture_vente" ? { issuer: societe.nom } : {}),
      references: o.references,
      articles: o.devise
        ? [{ ...ARTICLES_D_ESSAI[0]!, total_ht: "1000.00" }]
        : o.sens === "facture_achat"
          ? ARTICLES_D_ESSAI
          : [],
      ...(o.devise
        ? {
            currency: o.devise,
            lines: [
              {
                label: "Achats",
                tax_code: "TVA19",
                base_ht: "1000.00",
                vat_amount: "190.00",
                ttc: "1190.00",
              },
            ],
            other_charges: [],
            totals: { base_ht: "1000.00", vat: "190.00", ttc: "1190.00" },
          }
        : {}),
      ...(o.partielle ? { lines: [], totals: { base_ht: null, vat: null, ttc: null } } : {}),
    };
    const { id } = (await d.rpc(s.dirigeant, "capture.enregistrer", {
      tenantId: s.pme,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${d.marque}-piece-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    await sousIdentiteDuServeur(s.dirigeant.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "persisterLecture",
          args: [
            {
              pieceId: id,
              packId: d.packId,
              tokens: l.tokens.map((t) => ({ ...t, text: imprimes[t.ordinal] ?? t.text })),
              contract: o.partielle ? "extract.v1.partiel" : "extract.v1",
              extract,
              citations: l.citations,
              flags: [],
              articles: extract.articles,
              documentKind: o.sens,
              documentDate: date,
              mode: "pdf-text",
              confianceParChamp: { "totals.ttc": 0.95 },
            },
          ],
        },
        "serveur",
      ),
    );
    if (o.client) await d.rpc(s.dirigeant, "capture.preciser", id, "client", o.client);
    await d.rpc(s.dirigeant, "capture.analyser", id);
    await d.rpc(s.dirigeant, "collab.setPieceVis", id, "partage");
    return id;
  };

  /** L'expert valide ce que Malica propose. */
  const valider = async (piece: string) => {
    const p = (await d.rpc(s.expert, "office.propositionDePiece", piece)) as PropositionDePiece & {
      empreinte?: string;
    };
    assert.ok(p.ok, `rien à valider : ${"raison" in p ? p.raison : ""}`);
    return (await d.rpc(s.expert, "office.valider", piece, p.empreinte)) as string;
  };

  /** L'expert saisit l'écriture lui-même : cent, exonérés, contre le tiers. */
  const saisir = async (piece: string, sens: Sens, date: string) => {
    const { base, tiers } = comptes[sens];
    const [debit, credit] = sens === "facture_vente" ? [tiers, base] : [base, tiers];
    const ligne = (compte: string, cote: "debit" | "credit") => ({
      account_code: compte,
      libelle: compte,
      debit: cote === "debit" ? "100.000" : "0",
      credit: cote === "credit" ? "100.000" : "0",
      tax_code: compte === base ? "EXO" : null,
    });
    return (await d.rpc(s.expert, "office.forcer", {
      pieceId: piece,
      journal: sens === "facture_vente" ? "VEN" : "ACH",
      date,
      libelle: "Écriture saisie",
      lignes: [ligne(debit, "debit"), ligne(credit, "credit")],
    })) as string;
  };

  const aExporter = async (du: string, au: string) =>
    (await d.rpc(
      s.expert,
      "exports.ecrituresALexporter",
      s.cabinet,
      s.pme,
      du,
      au,
    )) as EcritureALExporter[];

  /** Les lignes du fichier à dix-huit colonnes qui portent cette écriture, et elle seule. */
  const lignesDe = async (ecriture: string, du = AVANT.du, au = FACTURE.au) => {
    const lot = (await d.rpc(s.expert, "exports.genererLot", s.cabinet, s.pme, du, au, "fec", [
      ecriture,
    ])) as { contenu: string };
    const [entete, ...corps] = lot.contenu.trimEnd().split("\r\n");
    assert.deepEqual(entete!.split("|"), [...COLONNES_FEC]);
    assert.ok(corps.length >= 2, "les lignes de l'écriture");
    return corps.map((l) => {
      const champs = l.split("|");
      return Object.fromEntries(COLONNES_FEC.map((c, i) => [c, champs[i]!])) as LigneDuFichier;
    });
  };
  const ligneDuTiers = (lignes: LigneDuFichier[], sens: Sens) => {
    const l = lignes.find((x) => x.CompteNum === comptes[sens].tiers);
    assert.ok(l, "la ligne du tiers");
    return l;
  };
  const refs = (lignes: LigneDuFichier[]) => [...new Set(lignes.map((l) => l.PieceRef))];

  before(async () => {
    d = await ouvrirLesDossiersATva("export-piece");
    s = await d.monter();
    societe = (
      await d.admin.query<{ mf: string; nom: string }>(
        `select legal_id as mf, name as nom from identity.organizations where id = $1`,
        [s.pme],
      )
    ).rows[0]!;
    const { rows } = await d.admin.query<{ sens: Sens; base: string; tiers: string }>(
      `select distinct on (document_kind) document_kind as sens, main_account as base,
              counterparty_account as tiers
         from ref.account_mappings
        where pack_version_id = $1 and document_kind in ('facture_achat', 'facture_vente')
        order by document_kind, counterparty_account, main_account`,
      [d.packId],
    );
    for (const r of rows) comptes[r.sens] = r;
    assert.ok(comptes.facture_achat && comptes.facture_vente, "les comptes des deux sens");
  });
  after(() => d?.fermer());

  const achat = (references: Record<string, string>) => ({
    matricule_fiscal: matriculeDEssai("B", "M"),
    matricule_fiscal_client: societe.mf,
    ...references,
  });
  const vente = (numero: string, client = matriculeDEssai("B", "M")) => ({
    numero,
    matricule_fiscal: societe.mf,
    matricule_fiscal_client: client,
  });

  it("une facture lue en entier sort sous son numéro, sa date et le nom de son fournisseur", async () => {
    const references = achat({ numero: "FA-TEMOIN-1" });
    const e = await valider(await transmettre({ sens: "facture_achat", references }));
    const lignes = await lignesDe(e);
    assert.deepEqual(refs(lignes), ["FA-TEMOIN-1"]);
    assert.equal(lignes[0]!.PieceDate, dateFec(JOUR_D_ESSAI));
    const tiers = ligneDuTiers(lignes, "facture_achat");
    assert.deepEqual(
      [tiers.CompAuxNum, tiers.CompAuxLib],
      [references.matricule_fiscal, "FOURNISSEUR SA"],
    );
  });

  describe("une vente dont les montants n'ont pas été lus, saisie à la main", () => {
    let lignes: LigneDuFichier[];
    let references: Record<string, string>;
    before(async () => {
      references = vente("FV-PARTIELLE-1");
      const piece = await transmettre({
        sens: "facture_vente",
        references,
        date: AVANT.le,
        partielle: true,
      });
      lignes = await lignesDe(await saisir(piece, "facture_vente", AVANT.le));
    });

    it("garde le numéro lu", () => assert.deepEqual(refs(lignes), ["FV-PARTIELLE-1"]));

    it("garde la date lue, pas le jour du dépôt", () =>
      assert.deepEqual([...new Set(lignes.map((l) => l.PieceDate))], [dateFec(AVANT.le)]));

    it("garde le matricule de son client", () =>
      assert.equal(
        ligneDuTiers(lignes, "facture_vente").CompAuxNum,
        references["matricule_fiscal_client"],
      ));
  });

  it("un avoir sort sous son propre numéro, pas sous celui de la facture qu'il corrige", async () => {
    const references = achat({ numero: "FA-ORIGINE-1" });
    await valider(await transmettre({ sens: "facture_achat", references }));
    const avoir = await transmettre({
      sens: "facture_achat",
      titre: "AVOIR N° AV-PROPRE-1",
      references: { ...references, numero: "AV-PROPRE-1", facture_d_origine: "FA-ORIGINE-1" },
    });
    assert.deepEqual(refs(await lignesDe(await valider(avoir))), ["AV-PROPRE-1"]);
  });

  it("sans numéro lu, la référence reste vide : un matricule n'est pas un numéro de pièce", async () => {
    const piece = await transmettre({ sens: "facture_achat", references: achat({}) });
    const e = await saisir(piece, "facture_achat", JOUR_D_ESSAI);
    assert.deepEqual(refs(await lignesDe(e)), [""]);
  });

  it("une écriture que la comptabilité a validée porte sa date de validation", async () => {
    const e = await valider(
      await transmettre({ sens: "facture_achat", references: achat({ numero: "FA-VALIDEE-1" }) }),
    );
    const { rows } = await d.admin.query<{ jour: string }>(
      `select prise_le::date::text as jour from socle.prises_en_charge
        where ecriture_id = $1 and tenant_id = $2`,
      [e, s.cabinet],
    );
    assert.equal(rows.length, 1, "l'écriture est prise en charge par la comptabilité");
    assert.deepEqual(
      [...new Set((await lignesDe(e)).map((l) => l.ValidDate))],
      [dateFec(rows[0]!.jour)],
    );
  });

  it("une écriture saisie à la main attend sa revue : sa date de validation reste vide", async () => {
    const piece = await transmettre({
      sens: "facture_achat",
      references: achat({ numero: "FA-SAISIE-1" }),
    });
    const e = await saisir(piece, "facture_achat", JOUR_D_ESSAI);
    assert.deepEqual([...new Set((await lignesDe(e)).map((l) => l.ValidDate))], [""]);
  });

  it("au-delà du seuil du cabinet, la même personne inscrit mais ne revoit pas", async () => {
    const regler = (seuil: string | null) =>
      d.admin.query(
        `insert into collab.reglages_cabinet (tenant_id, double_validation_au_dela, updated_by)
         values ($1, $2, $3) on conflict (tenant_id) do update
         set double_validation_au_dela = excluded.double_validation_au_dela`,
        [s.cabinet, seuil, s.expert.id],
      );
    const { rows } = await d.admin.query<{ mode: string }>(
      `select validation_mode as mode from identity.organizations where id = $1`,
      [s.pme],
    );
    const enMode = (mode: string) =>
      d.admin.query(`update identity.organizations set validation_mode = $2 where id = $1`, [
        s.pme,
        mode,
      ]);
    await enMode("mandate");
    await regler("1");
    try {
      const e = await valider(
        await transmettre({ sens: "facture_achat", references: achat({ numero: "FA-SEUIL-1" }) }),
      );
      assert.deepEqual([...new Set((await lignesDe(e)).map((l) => l.ValidDate))], [""]);
    } finally {
      await regler(null);
      await enMode(rows[0]!.mode);
    }
  });

  it("un client dont la pièce ne dit pas le nom : celui de la fiche, sinon rien", async () => {
    const references = vente("FV-SANS-NOM-1");
    const piece = await transmettre({ sens: "facture_vente", references });
    const e = await saisir(piece, "facture_vente", JOUR_D_ESSAI);
    const nom = async () => {
      const tiers = ligneDuTiers(await lignesDe(e), "facture_vente");
      assert.equal(tiers.CompAuxNum, references.matricule_fiscal_client);
      return tiers.CompAuxLib;
    };
    assert.equal(await nom(), "", "un matricule n'est pas un nom");
    await d.admin.query(
      `insert into tiers.auxiliaires (tenant_id, nature, code, raison_sociale, identifiant_fiscal,
                                      compte_collectif, cree_par)
       values ($1, 'client', 'SANS-NOM', 'CLIENT DE LA FICHE', $2, $3, $4)`,
      // Écrit autrement qu'imprimé : les barres ne font pas un autre client.
      [
        s.pme,
        references.matricule_fiscal_client.replaceAll("/", ""),
        comptes.facture_vente.tiers,
        s.expert.id,
      ],
    );
    assert.equal(await nom(), "CLIENT DE LA FICHE");
  });

  it("le client d'une vente sort sous son nom", async () => {
    const references = vente("FV-CLIENT-1");
    const piece = await transmettre({
      sens: "facture_vente",
      references,
      client: "CLIENT FICTIF SARL",
    });
    const e = await saisir(piece, "facture_vente", JOUR_D_ESSAI);
    const tiers = ligneDuTiers(await lignesDe(e), "facture_vente");
    assert.equal(tiers.CompAuxNum, references.matricule_fiscal_client);
    assert.equal(tiers.CompAuxLib, "CLIENT FICTIF SARL");
  });

  it("une vente dont le matricule s'imprime sans barres nomme le client, pas la société", async () => {
    const references = {
      ...vente("FV-SANS-BARRES-1"),
      matricule_fiscal: societe.mf.replaceAll("/", ""),
    };
    const piece = await transmettre({ sens: "facture_vente", references });
    const e = await saisir(piece, "facture_vente", JOUR_D_ESSAI);
    assert.equal(
      ligneDuTiers(await lignesDe(e), "facture_vente").CompAuxNum,
      references.matricule_fiscal_client,
    );
  });

  describe("le numéro d'une écriture", () => {
    let e: string;
    const inscrire = async (numero: string, date: string) =>
      saisir(
        await transmettre({ sens: "facture_achat", references: achat({ numero }), date }),
        "facture_achat",
        date,
      );
    const numeroSur = async (du: string, au: string) => {
      const numeros = new Set((await lignesDe(e, du, au)).map((l) => l.EcritureNum));
      assert.equal(numeros.size, 1, "un seul numéro pour toutes ses lignes");
      return [...numeros][0]!;
    };
    before(async () => {
      await inscrire("FA-MOIS-AVANT-1", AVANT.le);
      e = await inscrire("FA-MOIS-COURANT-1", jourDEssai(0));
    });

    it("est le même à l'écran et dans le fichier", async () => {
      const vue = (await aExporter(AVANT.du, FACTURE.au)).find((x) => x.id === e);
      assert.equal(String(vue?.numero), await numeroSur(AVANT.du, FACTURE.au));
    });

    it("est le même, quelle que soit la période demandée", async () => {
      const surUnMois = await numeroSur(FACTURE.du, FACTURE.au);
      assert.equal(surUnMois, await numeroSur(AVANT.du, FACTURE.au));
    });

    it("ne change plus une fois exporté, même si une écriture antérieure s'inscrit ensuite", async () => {
      const exporte = await numeroSur(AVANT.du, FACTURE.au);
      await inscrire("FA-MOIS-AVANT-2", AVANT.le);
      assert.equal(await numeroSur(AVANT.du, FACTURE.au), exporte);
    });

    it("un lot se retélécharge à l'identique après l'inscription d'une écriture antérieure", async () => {
      await lignesDe(e);
      const [lot] = (await d.rpc(s.expert, "exports.lots", s.cabinet, s.pme)) as LotDEcritures[];
      const retelecharger = async () =>
        (
          (await d.rpc(s.expert, "exports.retelechargerLot", s.cabinet, lot!.id)) as {
            identique: boolean;
          }
        ).identique;
      assert.equal(await retelecharger(), true, "aussitôt");
      await inscrire("FA-MOIS-AVANT-3", AVANT.le);
      assert.equal(await retelecharger(), true, "après une inscription à une date antérieure");
    });

    it("un lot d'avant les numéros définitifs se reconnaît, pour que l'écran le dise", async () => {
      await lignesDe(e);
      const [lot] = (await d.rpc(s.expert, "exports.lots", s.cabinet, s.pme)) as LotDEcritures[];
      const ancienne = async () =>
        (
          (await d.rpc(s.expert, "exports.retelechargerLot", s.cabinet, lot!.id)) as {
            ancienneNumerotation: boolean;
          }
        ).ancienneNumerotation;
      assert.equal(await ancienne(), false, "un lot d'aujourd'hui");
      const c = await d.admin.connect();
      try {
        await c.query("begin; set local session_replication_role = replica");
        await c.query(
          `update collab.lots_d_ecritures set numeros_definitifs = false where id = $1`,
          [lot!.id],
        );
        await c.query("commit");
      } finally {
        c.release();
      }
      assert.equal(await ancienne(), true, "un lot d'avant");
    });
  });

  describe("une facture en devise", () => {
    let source: string;
    /** Validée au cours saisi, dans les livres du dossier. */
    const enEuros = async (references: Record<string, string>) => {
      const piece = await transmettre({ sens: "facture_achat", references, devise: "EUR" });
      await d.rpc(s.expert, "office.saisirUnCours", {
        orgId: s.cabinet,
        devise: "EUR",
        versDevise: "TND",
        date: JOUR_D_ESSAI,
        taux: "3.3456",
        tauxConfirme: "3.3456",
        unite: 1,
        source,
      });
      return { piece, ecriture: await valider(piece) };
    };
    const referenceAReevaluer = async (piece: string) => {
      const p = (
        (await d.rpc(s.expert, "office.piecesAReevaluer", s.pme)) as PieceAReevaluer[]
      ).find((x) => x.pieceId === piece);
      assert.ok(p, "la facture attend sa réévaluation");
      return p.reference;
    };

    before(async () => {
      // Une source propre à ce passage, et la règle de change du dossier qui la nomme.
      source = `ESSAI_${d.marque.replaceAll(/\D/g, "")}`;
      await d.admin.query(`insert into ref.sources_de_cours (code, nom) values ($1, $2)`, [
        source,
        `Source d'essai ${d.marque}`,
      ]);
      await d.admin.query(
        `insert into ref.sources_de_cours_juridictions (source, jurisdiction) values ($1, 'TN')`,
        [source],
      );
      await d.rpc(s.expert, "parametrage.arreterReglagesComptables", {
        cabinetId: s.cabinet,
        portee: "dossier",
        porteeId: s.pme,
        packId: d.packId,
        depuis: "2026-01-01",
        valeurs: [
          { code: "change.source", valeur: source },
          { code: "change.recul_jours", valeur: "0" },
        ],
        motif: "Épreuve isolée",
      });
    });

    it("dit sa devise et son montant d'origine", async () => {
      const { ecriture } = await enEuros(achat({ numero: "FE-DEVISE-1" }));
      const { rows } = await d.admin.query<{ devise_origine: string; montant_origine: string }>(
        `select devise_origine, montant_origine::text from socle.ecriture_lignes
          where ecriture_id = $1 and account_code = $2`,
        [ecriture, comptes.facture_achat.tiers],
      );
      assert.deepEqual(
        rows.map((r) => [r.devise_origine, Number(r.montant_origine)]),
        [["EUR", 1190]],
        "l'écriture porte son montant d'origine en base",
      );
      const tiers = ligneDuTiers(await lignesDe(ecriture), "facture_achat");
      assert.deepEqual([tiers.Idevise, Number(tiers.Montantdevise)], ["EUR", 1190]);
    });

    it("à réévaluer, se nomme par son propre numéro quand elle en cite une autre", async () => {
      const { piece } = await enEuros(
        achat({ numero: "FE-RECTIFIEE-2", facture_d_origine: "FE-REMPLACEE-1" }),
      );
      assert.equal(await referenceAReevaluer(piece), "FE-RECTIFIEE-2");
    });

    it("à réévaluer sans numéro lu, n'emprunte pas le matricule du fournisseur", async () => {
      const { piece } = await enEuros(achat({}));
      assert.equal(await referenceAReevaluer(piece), null);
    });
  });
});
