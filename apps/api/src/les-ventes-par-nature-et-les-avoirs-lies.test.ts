/**
 * Deux réglages du CEO (31 octobre 2026) qui n'étaient qu'enregistrés, et
 * qui s'appliquent (1er novembre 2026) :
 *
 *   ventes.compte      = par_nature_article : une prestation en 705, une
 *                        marchandise en 707, une facture mêlée ventilée par
 *                        nature, une nature inconnue au repli avec sa réserve ;
 *                        `unique_cabinet` : un seul compte, celui du cabinet.
 *   avoirs.traitement  = lie_facture : un avoir se lie à sa facture par le
 *                        numéro qu'il imprime, ou par le geste du cabinet, et
 *                        se propose en contre-passation de son écriture ; sans
 *                        facture comptabilisée, rien ne se propose.
 *
 * Toutes ces épreuves échouaient avant : la vente partait au 701, l'avoir était
 * refusé (« à saisir par le cabinet »).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-ventes-par-nature-et-les-avoirs-lies.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { TvaV1 } from "@malica/socle/contracts/tva.v1";
import { tvaDesExtraits } from "@malica/socle/engines/tva/des-extraits";
import type {
  DeclarationTva,
  NaturesDeLaVente,
  PropositionDePiece,
  QueueItem,
  TaxRate,
} from "@malica/socle/ports/repositories";
import pg from "pg";

import { ClientEnFile } from "./client-en-file.ts";
import { propositionDePiece } from "./scan/proposition.ts";
import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { identite } from "./depots/identite.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import {
  ARTICLES_D_ESSAI,
  JOUR_D_ESSAI,
  lecture as lectureDEssai,
} from "./scan/lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

type Ligne = [string, string, string, string | null];

describe("les ventes par nature, les avoirs liés", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `ventes-avoirs-${Date.now()}`;
  const mdp = "MotDePasseTresLong2026!";
  const admin = new pg.Pool({
    Client: ClientEnFile,
    connectionString: process.env["DATABASE_URL_ADMIN"],
  });
  const archiver: string[] = [];
  let packId = "";
  let n = 0;
  /** Le compte d'un rôle au pack : les épreuves ne recopient aucun compte. */
  const compte: Record<string, string> = {};

  const rpc = (u: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(u.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };

  /** Un cabinet, un dossier qu'il tient, son dirigeant, et un cabinet étranger. */
  const monter = async () => {
    n += 1;
    const m = `${marque}-${n}`;
    const mf = matriculeDEssai("A", "M");
    const [dirigeant, expert, etranger] = await Promise.all([
      creerCompte(`dirigeant-${m}@essai.local`, mdp),
      creerCompte(`expert-${m}@essai.local`, mdp),
      creerCompte(`etranger-${m}@essai.local`, mdp),
    ]);
    assert.ok(dirigeant && expert && etranger);
    const creer = (u: Utilisateur, kind: string, nom: string, mfOrg: string | null) =>
      sousIdentite(u.id, async (db) => {
        const { rows } = await db.query<{ id: string }>(
          `select public.create_organization($1, $2, 'mandate', $3, 'TN', 'TND') as id`,
          [kind, nom, mfOrg],
        );
        return rows[0]!.id;
      });
    const nomDuDossier = `PME D'ESSAI ${m}`;
    const pme = await creer(dirigeant, "pme", nomDuDossier, mf);
    const cabinet = await creer(expert, "cabinet", `CABINET D'ESSAI ${m}`, null);
    const autre = await creer(etranger, "cabinet", `AUTRE CABINET D'ESSAI ${m}`, null);
    archiver.push(pme, cabinet, autre);
    await sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, mf));
    const [propose] = await sousIdentite(dirigeant.id, (db) => identite.mandatsProposes(db, pme));
    await sousIdentite(dirigeant.id, (db) => identite.repondreAuMandat(db, propose!.id, true));

    /** Une pièce lue, jugée, et partagée avec le cabinet. */
    const piece = async (
      sens: "facture_achat" | "facture_vente",
      opts: Parameters<typeof lectureDEssai>[0] & {
        articles?: Array<{ designation: string; total_ht?: string; tax_code?: string }>;
        factureDOrigine?: string;
      },
    ) => {
      const l = lectureDEssai({ ...opts, ...(sens === "facture_achat" ? { clientMf: mf } : {}) });
      // Une vente : le dossier émet, un client fictif reçoit.
      const client = matriculeDEssai("B", "M");
      const tokens =
        sens === "facture_vente"
          ? l.tokens.map((t) =>
              t.ordinal === 3 ? { ...t, text: mf } : t.ordinal === 6 ? { ...t, text: client } : t,
            )
          : l.tokens;
      // Les montants imprimés autrement que ceux de la lecture d'essai : l'extrait
      // les porte aussi, comme le ferait la lecture (un avoir partiel).
      const imprime = (parts: readonly string[]) => parts.join("").replace(",", ".");
      const montants =
        opts.ht && opts.tva && opts.ttc
          ? {
              lines: [
                {
                  ...l.extract.lines[0]!,
                  base_ht: imprime(opts.ht),
                  vat_amount: imprime([opts.tva]),
                  ttc: (Number(imprime(opts.ht)) + Number(imprime([opts.tva]))).toFixed(3),
                },
              ],
              totals: {
                base_ht: imprime(opts.ht),
                vat: imprime([opts.tva]),
                ttc: imprime(opts.ttc),
              },
            }
          : {};
      const extract = {
        ...l.extract,
        ...montants,
        ...(sens === "facture_vente" ? { issuer: nomDuDossier } : {}),
        document_kind: sens,
        references: {
          ...l.extract.references,
          ...(sens === "facture_vente"
            ? { matricule_fiscal: mf, matricule_fiscal_client: client }
            : {}),
          ...(opts.factureDOrigine ? { facture_d_origine: opts.factureDOrigine } : {}),
        },
        articles: (opts.articles ?? (sens === "facture_achat" ? ARTICLES_D_ESSAI : [])).map(
          (a) => ({
            designation: a.designation,
            quantity: null,
            unit_price_ht: null,
            unit_price_ttc: null,
            total_ht: a.total_ht ?? null,
            tax_code: a.tax_code ?? null,
          }),
        ),
      };
      const { id } = (await rpc(dirigeant, "capture.enregistrer", {
        tenantId: pme,
        source: "pdf",
        vis: "entite",
        idempotencyKey: `${m}-${extract.references.numero}`,
        contentType: "application/pdf",
        pageCount: 1,
      })) as { id: string };
      await sousIdentiteDuServeur(dirigeant.id, (db) =>
        executerRpc(
          db,
          {
            depot: "capture",
            methode: "persisterLecture",
            args: [
              {
                pieceId: id,
                packId,
                tokens,
                contract: "extract.v1",
                extract,
                citations: l.citations,
                flags: [],
                articles: extract.articles,
                documentKind: sens,
                documentDate: extract.document_date,
                mode: "pdf-text",
                confianceParChamp: { "totals.ttc": 0.95 },
              },
            ],
          },
          "serveur",
        ),
      );
      await rpc(dirigeant, "capture.analyser", id);
      await rpc(dirigeant, "collab.setPieceVis", id, "partage");
      return id;
    };
    const proposition = (id: string) =>
      rpc(expert, "office.propositionDePiece", id) as Promise<
        PropositionDePiece & { empreinte?: string }
      >;
    const lignes = (p: PropositionDePiece): Ligne[] => {
      assert.ok(p.ok, `aucune écriture : ${"raison" in p ? p.raison : ""}`);
      return p.proposition.lignes
        .map((l): Ligne => [l.account_code, l.debit, l.credit, l.tax_code])
        .sort((a, b) => a.join("|").localeCompare(b.join("|")));
    };
    const valider = async (id: string) => {
      const p = await proposition(id);
      assert.ok(p.ok && p.empreinte, `rien à valider : ${"raison" in p ? p.raison : ""}`);
      return (await rpc(expert, "office.valider", id, p.empreinte)) as string;
    };
    /** Le cabinet qualifie, au bouton, le timbre que l'avoir a imprimé. */
    const qualifier = (id: string, qualification: string) =>
      rpc(expert, "office.qualifierLeTimbre", id, qualification) as Promise<PropositionDePiece>;
    const natures = (id: string) =>
      rpc(expert, "office.naturesDeLaVente", id, "fr") as Promise<NaturesDeLaVente>;
    const choisir = (id: string, designation: string | null, nature: string, garder: boolean) =>
      rpc(expert, "office.choisirLaNatureDeVente", id, designation, nature, garder);
    /** Ce que la file du cabinet dit de la pièce : sa nature est-elle à choisir ? */
    const aChoisirDansLaFile = async (id: string) =>
      ((await rpc(expert, "supervision.queue", cabinet, pme)) as QueueItem[]).find(
        (q) => q.pieceId === id,
      )?.natureAChoisir;
    const arreter = (code: string, valeur: string) =>
      rpc(expert, "parametrage.arreterReglagesComptables", {
        cabinetId: cabinet,
        portee: "dossier",
        porteeId: pme,
        packId,
        depuis: "2026-01-01",
        valeurs: [{ code, valeur }],
      });
    /**
     * Les totaux de la TVA du dossier par le SEUL calcul de l'application
     * (`tvaDesExtraits`), sur ce que lit le cabinet (`bookedExtracts`) ou la
     * PME (`extraitsTransmis`) : la synthèse, la carte TVA et `tva_du_mois`.
     */
    const tva = async (cote: "cabinet" | "pme"): Promise<TvaV1["totals"]> => {
      const u = cote === "cabinet" ? expert : dirigeant;
      const depot = cote === "cabinet" ? "bookedExtracts" : "extraitsTransmis";
      const rows = (await rpc(u, `office.${depot}`, pme, "2000-01-01", "2100-12-31")) as Array<{
        pieceId: string;
        extract: unknown;
      }>;
      const taux = (await rpc(u, "referentiel.taxRates", packId, "TN")) as TaxRate[];
      const declaration = (await rpc(
        u,
        "referentiel.declarationTva",
        packId,
        pme,
        JOUR_D_ESSAI,
        "fr",
      )) as DeclarationTva;
      const calcul = tvaDesExtraits({
        period: JOUR_D_ESSAI.slice(0, 7),
        currency: { code: "TND", decimals: 3 },
        taux,
        declaration,
        rows,
      });
      assert.deepEqual(calcul.refused, [], `pièces écartées du calcul (${cote})`);
      return calcul.totals;
    };
    return {
      tva,
      dirigeant,
      expert,
      etranger,
      pme,
      cabinet,
      autre,
      piece,
      proposition,
      lignes,
      valider,
      qualifier,
      arreter,
      natures,
      choisir,
      aChoisirDansLaFile,
      m,
    };
  };

  /** Une ligne attendue, triée comme `lignes`. */
  const trier = (xs: Ligne[]) => [...xs].sort((a, b) => a.join("|").localeCompare(b.join("|")));

  before(async () => {
    packId = (
      await admin.query<{ id: string }>(
        `select id from ref.jurisdiction_packs where jurisdiction = 'TN'
          order by effective_from desc limit 1`,
      )
    ).rows[0]!.id;
    const { rows } = await admin.query<{ role_code: string; account_code: string }>(
      `select role_code, account_code from ref.role_bindings where pack_version_id = $1`,
      [packId],
    );
    for (const r of rows) compte[r.role_code] = r.account_code;
    const { rows: m } = await admin.query<{
      document_kind: string;
      main_account: string;
      vat_account: string;
      counterparty_account: string;
    }>(
      `select document_kind, main_account, vat_account, counterparty_account
         from ref.account_mappings where pack_version_id = $1 and tax_code = 'TVA19'`,
      [packId],
    );
    for (const x of m) {
      compte[`${x.document_kind}.base`] = x.main_account;
      compte[`${x.document_kind}.tva`] = x.vat_account;
      compte[`${x.document_kind}.tiers`] = x.counterparty_account;
    }
    // La TVA d'un achat proposé va au sous-compte que son rôle désigne.
    const { rows: role } = await admin.query<{ account_code: string }>(
      `select account_code from ref.role_bindings
        where pack_version_id = $1 and role_code = 'TVA_DEDUCTIBLE_AUTRES_BIENS'`,
      [packId],
    );
    compte["facture_achat.tva"] = role[0]!.account_code;
    const { rows: t } = await admin.query<{ document_kind: string; account_code: string }>(
      `select document_kind, account_code from ref.fiscal_charges
        where pack_version_id = $1 and code = 'DROIT_TIMBRE' and valid_to is null`,
      [packId],
    );
    for (const x of t) compte[`${x.document_kind}.timbre`] = x.account_code;
  });

  after(async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [archiver],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  /* ------------------------------------------------------------------ les ventes */

  /** L'écriture d'une vente de la lecture d'essai, la base au compte dit. */
  const vente = (bases: Array<[string, string]>): Ligne[] =>
    trier([
      [compte["facture_vente.tiers"]!, "1470.126", "0", null],
      [compte["facture_vente.tva"]!, "0", "234.566", "TVA19"],
      [compte["facture_vente.timbre"]!, "0", "1.000", null],
      ...bases.map(([c, m]): Ligne => [c, "0", m, "TVA19"]),
    ]);

  it("chaque motif nomme une nature du même pack, et une seule nature est le repli", async () => {
    const { rows } = await admin.query<{ orphelins: number; replis: number }>(
      `select (select count(*)::int from ref.motifs_de_nature_de_vente m
                where not exists (select 1 from ref.natures_de_vente n
                                   where n.pack_version_id = m.pack_version_id
                                     and n.code = m.nature)) as orphelins,
              (select count(*)::int from ref.natures_de_vente
                where pack_version_id = $1 and repli and valid_to is null) as replis`,
      [packId],
    );
    assert.deepEqual(rows[0], { orphelins: 0, replis: 1 });
  });

  it("une prestation de services va en 705, une marchandise en 707", async () => {
    const s = await monter();
    const service = await s.piece("facture_vente", {
      numero: `V-${s.m}-1`,
      articles: [{ designation: "Prestation de maintenance" }],
    });
    assert.deepEqual(
      s.lignes(await s.proposition(service)),
      vente([[compte["VENTE_ETUDES_PRESTATIONS"]!, "1234.560"]]),
    );
    const marchandise = await s.piece("facture_vente", {
      numero: `V-${s.m}-2`,
      articles: [{ designation: "Farine de blé, sac 50 kg" }],
    });
    const p = await s.proposition(marchandise);
    assert.deepEqual(s.lignes(p), vente([[compte["VENTE_MARCHANDISES"]!, "1234.560"]]));
    assert.equal(p.ok && p.reserves, undefined);
  });

  it("une facture mêlée : une ligne de base par nature, chacune avec son code de taxe", async () => {
    const s = await monter();
    const id = await s.piece("facture_vente", {
      numero: `V-${s.m}-3`,
      articles: [
        { designation: "Prestation de maintenance", total_ht: "1000.000" },
        { designation: "Cartouche d'encre noire", total_ht: "234.560" },
      ],
    });
    assert.deepEqual(
      s.lignes(await s.proposition(id)),
      vente([
        [compte["VENTE_ETUDES_PRESTATIONS"]!, "1000.000"],
        [compte["VENTE_MARCHANDISES"]!, "234.560"],
      ]),
    );
  });

  it("une nature inconnue : le compte à choisir, et la réserve « nature de la vente à préciser »", async () => {
    const s = await monter();
    const id = await s.piece("facture_vente", {
      numero: `V-${s.m}-4`,
      articles: [{ designation: "Médicament vétérinaire" }],
    });
    const p = await s.proposition(id);
    assert.deepEqual(s.lignes(p), vente([["", "1234.560"]]));
    assert.deepEqual(p.ok && p.reserves, [
      { code: "nature_de_vente", raison: "inconnue", articles: ["Médicament vétérinaire"] },
    ]);
    // Une facture mêlée que les articles ne ventilent pas : aucun compte, et la raison.
    const melee = await s.piece("facture_vente", {
      numero: `V-${s.m}-5`,
      articles: [
        { designation: "Prestation de maintenance", total_ht: "1000.000" },
        { designation: "Cartouche d'encre noire" },
      ],
    });
    const q = await s.proposition(melee);
    assert.deepEqual(s.lignes(q), vente([["", "1234.560"]]));
    const reserve = q.ok ? q.reserves?.[0] : undefined;
    assert.equal(reserve?.code === "nature_de_vente" && reserve.raison, "non_ventilable");
  });

  /** 25 décembre 2026 : le 701 ne convient qu'à un bien que la société a fabriqué. */
  it("la comptabilité choisit la nature : ni validation avant, ni question la fois suivante", async () => {
    const s = await monter();
    const kit = [{ designation: "Kit Zéphyr 12" }];
    const id = await s.piece("facture_vente", { numero: `V-${s.m}-20`, articles: kit });
    const p = await s.proposition(id);
    assert.ok(p.ok);
    await assert.rejects(
      rpc(s.expert, "office.valider", id, p.empreinte),
      /refus\.ecriture\.nature_de_vente_a_choisir/,
    );
    assert.equal(await s.aChoisirDansLaFile(id), true);

    const avant = await s.natures(id);
    assert.deepEqual(avant.lignes, [
      { designation: "Kit Zéphyr 12", nature: null, source: null, pourLArticle: false },
    ]);
    // Aucune vente au dossier : aucune nature n'est dite la plus utilisée. Les travaux sont offerts.
    assert.ok(avant.natures.every((x) => !x.laPlusUtilisee));
    assert.equal(avant.natures.find((x) => x.code === "travaux")?.compte, compte["VENTE_TRAVAUX"]);

    await s.choisir(id, "Kit Zéphyr 12", "marchandises", true);
    assert.deepEqual(
      s.lignes(await s.proposition(id)),
      vente([[compte["VENTE_MARCHANDISES"]!, "1234.560"]]),
    );
    assert.equal(await s.aChoisirDansLaFile(id), false);
    await s.valider(id);
    // Comptabilisée : la nature ne se change plus.
    await assert.rejects(
      s.choisir(id, "Kit Zéphyr 12", "travaux", false),
      /refus\.charge\.deja_comptabilisee/,
    );

    // Le même article, écrit autrement : « comme la dernière fois ».
    const suivante = await s.piece("facture_vente", {
      numero: `V-${s.m}-21`,
      articles: [{ designation: "KIT  zéphyr 12" }],
    });
    const q = await s.proposition(suivante);
    assert.deepEqual(s.lignes(q), vente([[compte["VENTE_MARCHANDISES"]!, "1234.560"]]));
    assert.equal(q.ok && q.reserves, undefined);
    const apres = await s.natures(suivante);
    assert.equal(apres.lignes[0]!.source, "habitude");
    // Une vente comptabilisée au 707 : c'est la plus utilisée, et la première.
    assert.deepEqual(
      [apres.natures[0]!.code, apres.natures[0]!.laPlusUtilisee],
      ["marchandises", true],
    );
    // Changée pour cette facture seule : l'habitude reste.
    await s.choisir(suivante, "KIT  zéphyr 12", "produits_finis", false);
    assert.deepEqual(
      s.lignes(await s.proposition(suivante)),
      vente([[compte["VENTE_PRODUITS_FINIS"]!, "1234.560"]]),
    );
    const troisieme = await s.piece("facture_vente", { numero: `V-${s.m}-22`, articles: kit });
    assert.equal((await s.natures(troisieme)).lignes[0]!.nature, "marchandises");
    // Retenue, puis décochée sur la même facture : ce choix-là ne se propose plus.
    await s.choisir(troisieme, "Kit Zéphyr 12", "travaux", true);
    assert.equal((await s.natures(suivante)).lignes[0]!.source, "personne");
    const quatrieme = await s.piece("facture_vente", { numero: `V-${s.m}-27`, articles: kit });
    assert.equal((await s.natures(quatrieme)).lignes[0]!.nature, "travaux");
    await s.choisir(troisieme, "Kit Zéphyr 12", "travaux", false);
    assert.equal((await s.natures(quatrieme)).lignes[0]!.nature, "marchandises");
  });

  it("deux articles, un seul reconnu : l'autre garde sa part, sans compte", async () => {
    const s = await monter();
    const id = await s.piece("facture_vente", {
      numero: `V-${s.m}-23`,
      articles: [
        { designation: "Prestation de maintenance", total_ht: "1000.000" },
        { designation: "Kit Zéphyr 12", total_ht: "234.560" },
      ],
    });
    const p = await s.proposition(id);
    assert.deepEqual(
      s.lignes(p),
      vente([
        ["", "234.560"],
        [compte["VENTE_ETUDES_PRESTATIONS"]!, "1000.000"],
      ]),
    );
    assert.deepEqual(p.ok && p.reserves, [
      { code: "nature_de_vente", raison: "inconnue", articles: ["Kit Zéphyr 12"] },
    ]);
    // Le 701 choisi à la main reste possible : il n'est plus le défaut, il est un choix.
    await s.choisir(id, "Kit Zéphyr 12", "produits_finis", false);
    assert.deepEqual(
      s.lignes(await s.proposition(id)),
      vente([
        [compte["VENTE_PRODUITS_FINIS"]!, "234.560"],
        [compte["VENTE_ETUDES_PRESTATIONS"]!, "1000.000"],
      ]),
    );
  });

  it("sans article, ou sans répartition prouvée : une nature vaut pour toute la pièce", async () => {
    const s = await monter();
    const nue = await s.piece("facture_vente", { numero: `V-${s.m}-24`, articles: [] });
    const p = await s.proposition(nue);
    assert.deepEqual(s.lignes(p), vente([["", "1234.560"]]));
    assert.equal(await s.aChoisirDansLaFile(nue), true);
    await s.choisir(nue, null, "travaux", true);
    assert.deepEqual(
      s.lignes(await s.proposition(nue)),
      vente([[compte["VENTE_TRAVAUX"]!, "1234.560"]]),
    );
    const melee = await s.piece("facture_vente", {
      numero: `V-${s.m}-25`,
      articles: [
        { designation: "Prestation de maintenance", total_ht: "1000.000" },
        { designation: "Cartouche d'encre noire" },
      ],
    });
    await s.choisir(melee, null, "prestations", false);
    assert.deepEqual(
      s.lignes(await s.proposition(melee)),
      vente([[compte["VENTE_ETUDES_PRESTATIONS"]!, "1234.560"]]),
    );
  });

  it("la porte refuse : un autre cabinet, un article absent, une nature inconnue, la société", async () => {
    const s = await monter();
    const id = await s.piece("facture_vente", {
      numero: `V-${s.m}-26`,
      articles: [{ designation: "Kit Zéphyr 12" }],
    });
    const de = (u: Utilisateur, designation: string, nature: string) =>
      rpc(u, "office.choisirLaNatureDeVente", id, designation, nature, false);
    await assert.rejects(de(s.etranger, "Kit Zéphyr 12", "travaux"), /refus\.introuvable\.piece/);
    await assert.rejects(de(s.dirigeant, "Kit Zéphyr 12", "travaux"), /refus\.introuvable\.piece/);
    await assert.rejects(de(s.expert, "Autre chose", "travaux"), /refus\.vente\.article_inconnu/);
    await assert.rejects(de(s.expert, "Kit Zéphyr 12", "loyer"), /refus\.vente\.nature_inconnue/);
    await assert.rejects(
      rpc(s.etranger, "office.naturesDeLaVente", id, "fr"),
      /refus\.introuvable\.piece/,
    );
  });

  it("l'option « un compte unique » : toute vente au compte du cabinet, sans réserve", async () => {
    const s = await monter();
    await s.arreter("ventes.compte", "unique_cabinet");
    const id = await s.piece("facture_vente", {
      numero: `V-${s.m}-6`,
      articles: [
        { designation: "Prestation de maintenance", total_ht: "1000.000" },
        { designation: "Cartouche d'encre noire", total_ht: "234.560" },
      ],
    });
    const p = await s.proposition(id);
    assert.deepEqual(s.lignes(p), vente([[compte["VENTE_PRODUITS_FINIS"]!, "1234.560"]]));
    assert.equal(p.ok && p.reserves, undefined);
  });

  /* ------------------------------------------------------------------ les avoirs */

  /** La facture d'achat d'essai, VALIDÉE par le cabinet : son écriture est prise en charge. */
  const factureValidee = async (s: Awaited<ReturnType<typeof monter>>, numero: string) => {
    const id = await s.piece("facture_achat", { numero });
    await s.valider(id);
    return id;
  };
  const avoir = (
    s: Awaited<ReturnType<typeof monter>>,
    numero: string,
    opts: Parameters<Awaited<ReturnType<typeof monter>>["piece"]>[1] = {},
  ) => s.piece("facture_achat", { titre: `AVOIR N° ${numero}`, numero, ...opts });

  it("un avoir total, lié par le numéro qu'il imprime : l'extourne de la facture, au millime", async () => {
    const s = await monter();
    const facture = await factureValidee(s, `F-${s.m}-1`);
    const id = await avoir(s, `AV-${s.m}-1`, { factureDOrigine: `F-${s.m}-1` });
    // Règle du dirigeant (13 décembre 2026, CDET art. 117 et 119) : le timbre
    // n'est jamais extourné d'office. L'avoir s'écrit hors timbre, le 401 au
    // net crédité (1 469,126), et le cabinet qualifie le timbre avant VALIDER.
    const p = await s.proposition(id);
    assert.deepEqual(
      s.lignes(p),
      trier([
        [compte["facture_achat.tiers"]!, "1469.126", "0", null],
        [compte["facture_achat.tva"]!, "0", "234.566", "TVA19"],
        [compte["facture_achat.base"]!, "0", "1234.560", "TVA19"],
      ]),
    );
    assert.deepEqual(p.ok && p.avoir, {
      facture,
      origine: "numero",
      lie: false,
      traitement: "extourne",
    });
    // Un avertissement, jamais un blocage (décision du dirigeant, 13 décembre 2026, 15 h 15).
    assert.deepEqual(p.ok && p.reserves?.map((r) => r.code), ["timbre_a_qualifier"]);
    // Le fournisseur rembourse le timbre : le 6654 au crédit, le 401 à 1 470,126.
    const q = await s.qualifier(id, "remboursement");
    assert.deepEqual(
      s.lignes(q),
      trier([
        [compte["facture_achat.tiers"]!, "1470.126", "0", null],
        [compte["facture_achat.tva"]!, "0", "234.566", "TVA19"],
        [compte["facture_achat.base"]!, "0", "1234.560", "TVA19"],
        [compte["facture_achat.timbre"]!, "0", "1.000", null],
      ]),
    );
    assert.equal(q.ok && q.reserves, undefined);
    // VALIDER inscrit l'écriture, et le lien devient un fait.
    await s.valider(id);
    const { rows } = await admin.query<{ facture_piece_id: string; origine: string }>(
      `select facture_piece_id, origine from capture.avoirs_rattaches where piece_id = $1`,
      [id],
    );
    assert.deepEqual(rows, [{ facture_piece_id: facture, origine: "numero" }]);
    // Un fait ne se réécrit pas (R7).
    await assert.rejects(
      admin.query(`update capture.avoirs_rattaches set origine = 'cabinet' where piece_id = $1`, [
        id,
      ]),
      /refus\.avoir\.lien_immuable/,
    );
  });

  it("un avoir partiel : au compte des RRR obtenus, la TVA réduite de ce qu'il imprime", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-2`);
    const id = await avoir(s, `AV-${s.m}-2`, {
      factureDOrigine: `F-${s.m}-2`,
      ht: ["1", "000,000"],
      tva: "190,000",
      ttc: ["1", "191,000"],
    });
    const p = await s.proposition(id);
    assert.deepEqual(
      s.lignes(p),
      trier([
        [compte["facture_achat.tiers"]!, "1190.000", "0", null],
        [compte["facture_achat.tva"]!, "0", "190.000", "TVA19"],
        [compte["RRR_OBTENUS"]!, "0", "1000.000", "TVA19"],
      ]),
    );
    assert.equal(p.ok && p.avoir?.traitement, "rabais");
    // Le cabinet choisit l'extourne : la base revient à son compte d'origine.
    await s.arreter("avoirs.ecriture", "extourne");
    assert.deepEqual(
      s.lignes(await s.proposition(id)),
      trier([
        [compte["facture_achat.tiers"]!, "1190.000", "0", null],
        [compte["facture_achat.tva"]!, "0", "190.000", "TVA19"],
        [compte["facture_achat.base"]!, "0", "1000.000", "TVA19"],
      ]),
    );
    // Le timbre remboursé : sur sa ligne, le 401 au montant imprimé.
    assert.deepEqual(
      s.lignes(await s.qualifier(id, "remboursement")),
      trier([
        [compte["facture_achat.tiers"]!, "1191.000", "0", null],
        [compte["facture_achat.tva"]!, "0", "190.000", "TVA19"],
        [compte["facture_achat.base"]!, "0", "1000.000", "TVA19"],
        [compte["facture_achat.timbre"]!, "0", "1.000", null],
      ]),
    );
  });

  /*
   * Revue de #161 : le FODEC d'un achat porté au coût (le réglage par défaut,
   * `par_article_au_cout`) prend le compte de la charge ; l'avoir qui le
   * reprend était refusé (`avoir_hors_facture`), même en extourne exacte.
   * 1 234,560 HT, FODEC 1 % = 12,346, TVA 19 % sur 1 246,906 = 236,912,
   * timbre 1,000 : TTC 1 484,818.
   */
  it("le FODEC porté au coût : l'avoir total extourne la facture, le droit sur sa ligne", async () => {
    const s = await monter();
    const montants = { fodec: "12,346", tva: "236,912", ttc: ["1", "484,818"] as [string, string] };
    const facture = await s.piece("facture_achat", { numero: `F-${s.m}-7`, ...montants });
    const f = await s.proposition(facture);
    const charge = compte["facture_achat.base"]!;
    // La facture : le FODEC au compte de la charge, une ligne à part.
    assert.deepEqual(
      s.lignes(f).filter((l) => l[0] === charge),
      [
        [charge, "12.346", "0", null],
        [charge, "1234.560", "0", null],
      ],
    );
    await s.valider(facture);
    const id = await avoir(s, `AV-${s.m}-7`, { factureDOrigine: `F-${s.m}-7`, ...montants });
    const p = await s.proposition(id);
    assert.deepEqual(
      s.lignes(p),
      trier([
        [compte["facture_achat.tiers"]!, "1483.818", "0", null],
        [compte["facture_achat.tva"]!, "0", "236.912", "TVA19"],
        [charge, "0", "1234.560", "TVA19"],
        [charge, "0", "12.346", null],
      ]),
    );
    assert.equal(p.ok && p.avoir?.traitement, "extourne");
    // Le FODEC suit la base ; seul le droit par pièce attend le cabinet.
    assert.deepEqual(p.ok && p.reserves?.map((r) => r.code), ["timbre_a_qualifier"]);
  });

  /* `ref.entry_controls` REVENU_NON_ANNULABLE (NC 03 § 25) : le contrôle signale, il ne bloque pas. */
  it("un avoir de vente pour impayé se signale ; un avoir pour retour ne dit rien", async () => {
    const s = await monter();
    const reserves = async (rang: number, designation: string) => {
      const facture = `F-${s.m}-R${rang}`;
      const articles = [{ designation: "Farine de blé, sac 50 kg" }];
      await s.valider(await s.piece("facture_vente", { numero: facture, articles }));
      const p = await s.proposition(
        await s.piece("facture_vente", {
          titre: `AVOIR N° AV-${s.m}-R${rang}`,
          numero: `AV-${s.m}-R${rang}`,
          factureDOrigine: facture,
          articles: [{ designation }],
        }),
      );
      assert.ok(p.ok, "raison" in p ? p.raison : "");
      return (p.reserves ?? []).map((r) => r.code);
    };
    assert.ok(
      (await reserves(1, "Annulation pour créance irrécouvrable")).includes("revenu_non_annulable"),
    );
    assert.ok(
      !(await reserves(2, "Retour de marchandise défectueuse")).includes("revenu_non_annulable"),
    );
  });

  /* `ref.entry_controls` LIAISON_OBLIGATOIRE : la proposition nomme le rôle, elle ne tombe plus. */
  it("un rôle de vente sans compte se nomme, avec le texte de la base", async () => {
    const s = await monter();
    const id = await s.piece("facture_vente", {
      numero: `F-${s.m}-L`,
      articles: [{ designation: "Prestation de conseil" }],
    });
    const db = await admin.connect();
    try {
      await db.query("begin");
      const { rows } = await db.query<{ libelle: string }>(
        `with retire as (
           delete from ref.role_bindings b using ref.natures_de_vente n
            where b.pack_version_id = $1 and n.pack_version_id = $1 and b.role_code = n.role_code
           returning b.role_code)
         select r.libelle from ref.account_roles r join retire on retire.role_code = r.code`,
        [packId],
      );
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [s.expert.id]);
      const p = await propositionDePiece(db, id);
      assert.equal(!p.ok && p.raisonCode, "compte_manquant");
      const raison = "raison" in p ? p.raison : "";
      assert.ok(
        rows.some((r) => raison.includes(`« ${r.libelle} »`)),
        raison,
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });

  it("un avoir qui excède sa facture ne se propose jamais", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-3`);
    const id = await avoir(s, `AV-${s.m}-3`, {
      factureDOrigine: `F-${s.m}-3`,
      ht: ["2", "000,000"],
      tva: "380,000",
      ttc: ["2", "381,000"],
    });
    const p = await s.proposition(id);
    assert.equal(p.ok, false);
    assert.equal(!p.ok && p.raisonCode, "avoir_excede_la_facture");
  });

  /*
   * MAL-05 (audit du 9 décembre 2026) : la borne ne déduisait pas les avoirs
   * déjà comptabilisés sur la facture. Deux avoirs totaux de numéros distincts
   * se proposaient et se VALIDAIENT tous deux : la charge et la TVA déductible
   * extournées deux fois (journal faux de 1 470,126).
   */
  it("un second avoir total sur une facture déjà reprise ne se propose pas", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-8`);
    const premier = await avoir(s, `AV-${s.m}-8A`, { factureDOrigine: `F-${s.m}-8` });
    await s.qualifier(premier, "remboursement");
    await s.valider(premier);
    const second = await avoir(s, `AV-${s.m}-8B`, { factureDOrigine: `F-${s.m}-8` });
    const p = await s.proposition(second);
    assert.equal(p.ok, false);
    assert.equal(!p.ok && p.raisonCode, "avoir_excede_la_facture");
  });

  it("après un rabais partiel, un second avoir se borne à ce qui reste de la facture", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-9`);
    // 1 000 / 190 + timbre repris : il reste 234,560 / 44,566, et plus de timbre.
    const premier = await avoir(s, `AV-${s.m}-9A`, {
      factureDOrigine: `F-${s.m}-9`,
      ht: ["1", "000,000"],
      tva: "190,000",
      ttc: ["1", "191,000"],
    });
    await s.qualifier(premier, "remboursement");
    await s.valider(premier);
    // Le même avoir partiel une seconde fois excède ce qui reste.
    const second = await avoir(s, `AV-${s.m}-9B`, {
      factureDOrigine: `F-${s.m}-9`,
      ht: ["1", "000,000"],
      tva: "190,000",
      ttc: ["1", "191,000"],
    });
    const p = await s.proposition(second);
    assert.equal(!p.ok && p.raisonCode, "avoir_excede_la_facture");
  });

  it("un avoir contre-passé ne compte plus : la facture redevient disponible", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-10`);
    const premier = await avoir(s, `AV-${s.m}-10A`, { factureDOrigine: `F-${s.m}-10` });
    await s.qualifier(premier, "remboursement");
    const ecriture = await s.valider(premier);
    const { rows: motif } = await admin.query<{ id: string }>(
      `select id from ref.rejet_motifs where code = 'montant_incoherent'`,
    );
    await sousIdentite(s.expert.id, (db) =>
      db.query(`select public.socle_ecriture_contre_passer($1, $2)`, [ecriture, motif[0]!.id]),
    );
    const second = await avoir(s, `AV-${s.m}-10B`, { factureDOrigine: `F-${s.m}-10` });
    const p = await s.proposition(second);
    assert.ok(p.ok, `l'avoir ne se propose pas : ${"raison" in p ? p.raison : ""}`);
  });

  /*
   * Règle du dirigeant (13 décembre 2026) : sans facture d'origine, l'avoir ne bloque plus. Il
   * s'écrit à ses propres montants, à l'inverse d'une facture de son côté, en réserve « facture
   * d'origine non rattachée » ; le geste du cabinet reste offert et fait passer au lien.
   */
  it("sans facture : en solde provisoire, à rattacher ; le geste du cabinet, et l'avoir se lie", async () => {
    const s = await monter();
    const facture = await factureValidee(s, `F-${s.m}-4`);
    const id = await avoir(s, `AV-${s.m}-4`);
    const p = await s.proposition(id);
    assert.ok(p.ok, `l'avoir sans facture ne se propose pas : ${"raison" in p ? p.raison : ""}`);
    assert.deepEqual(p.avoir, {
      facture: null,
      origine: null,
      lie: false,
      manque: "introuvable",
      traitement: "extourne",
    });
    assert.deepEqual(
      p.reserves?.map((r) => r.code),
      ["facture_d_origine_non_rattachee", "timbre_a_qualifier"],
    );
    // Sans facture, le timbre ne s'extourne pas non plus d'office.
    assert.deepEqual(
      s.lignes(p),
      trier([
        [compte["facture_achat.tiers"]!, "1469.126", "0", null],
        [compte["facture_achat.tva"]!, "0", "234.566", "TVA19"],
        [compte["facture_achat.base"]!, "0", "1234.560", null],
      ]),
    );
    // La liste du geste : la facture comptabilisée du dossier, et elle seule.
    const liste = (await rpc(s.expert, "office.facturesARattacher", id)) as Array<{ id: string }>;
    assert.deepEqual(
      liste.map((f) => f.id),
      [facture],
    );
    // Ni le dirigeant, ni un cabinet étranger ne rattachent.
    await assert.rejects(
      rpc(s.dirigeant, "office.rattacherLaFacture", id, facture),
      /refus\.avoir\.droits/,
    );
    await assert.rejects(
      rpc(s.etranger, "office.rattacherLaFacture", id, facture),
      /refus\.avoir\.droits/,
    );
    // Ni directement dans la table : seule la porte écrit.
    await assert.rejects(
      sousIdentite(s.expert.id, (db) =>
        db.query(
          `insert into capture.avoirs_rattaches (tenant_id, piece_id, facture_piece_id, origine,
                                                 cabinet_id)
           values ($1, $2, $3, 'cabinet', $4)`,
          [s.pme, id, facture, s.cabinet],
        ),
      ),
    );
    const q = (await rpc(s.expert, "office.rattacherLaFacture", id, facture)) as PropositionDePiece;
    assert.ok(q.ok, `l'avoir rattaché ne se propose pas : ${"raison" in q ? q.raison : ""}`);
    assert.deepEqual(q.avoir, { facture, origine: "cabinet", lie: true, traitement: "extourne" });
  });

  it("une facture d'origine pas encore comptabilisée : solde provisoire, et la raison le dit", async () => {
    const s = await monter();
    await s.piece("facture_achat", { numero: `F-${s.m}-5` });
    const id = await avoir(s, `AV-${s.m}-5`, { factureDOrigine: `F-${s.m}-5` });
    const p = await s.proposition(id);
    assert.deepEqual(p.ok && [p.avoir?.manque, p.reserves?.map((r) => r.code)], [
      "non_comptabilisee",
      ["facture_d_origine_non_rattachee", "timbre_a_qualifier"],
    ]);
  });

  it("un avoir d'achat sans facture, validé : la TVA déductible du mois baisse de ce qu'il imprime", async () => {
    const s = await monter();
    const id = await avoir(s, `AV-${s.m}-L1`);
    await s.qualifier(id, "remboursement");
    await s.valider(id);
    for (const cote of ["cabinet", "pme"] as const)
      assert.deepEqual(
        await s.tva(cote),
        { collectee: "0.000", deductible: "-234.566", solde: "234.566" },
        cote,
      );
  });

  it("le cabinet qui refuse les avoirs : l'avoir reste à saisir, comme avant", async () => {
    const s = await monter();
    await s.arreter("avoirs.traitement", "refus_saisie_cabinet");
    await factureValidee(s, `F-${s.m}-6`);
    const id = await avoir(s, `AV-${s.m}-6`, { factureDOrigine: `F-${s.m}-6` });
    const p = await s.proposition(id);
    assert.equal(p.ok, false);
    assert.deepEqual(!p.ok && p.controlesEnDefaut, ["nature_piece"]);
  });

  /* ------------------------------------------------------------------ le timbre d'un avoir */

  /*
   * Règle du dirigeant (13 décembre 2026, CDET art. 117 et 119) : le droit de timbre est
   * exigible à l'émission ; l'avoir ne le reprend jamais d'office. Quatre qualifications, au
   * bouton du cabinet : avoir commercial (le timbre reste), remboursement (le fournisseur le
   * rend), extourne technique (la facture entière, timbre compris, même sous le rabais), nouveau
   * timbre (à la charge de l'acheteur, 14 h 37).
   */
  it("l'extourne technique reprend la facture entière, même sous le réglage du rabais", async () => {
    const s = await monter();
    await s.arreter("avoirs.ecriture", "rabais");
    await factureValidee(s, `F-${s.m}-Q1`);
    const id = await avoir(s, `AV-${s.m}-Q1`, { factureDOrigine: `F-${s.m}-Q1` });
    const p = await s.proposition(id);
    assert.equal(p.ok && p.avoir?.traitement, "rabais");
    const q = await s.qualifier(id, "extourne_technique");
    assert.equal(q.ok && q.avoir?.traitement, "extourne");
    assert.deepEqual(
      s.lignes(q),
      trier([
        [compte["facture_achat.tiers"]!, "1470.126", "0", null],
        [compte["facture_achat.tva"]!, "0", "234.566", "TVA19"],
        [compte["facture_achat.base"]!, "0", "1234.560", "TVA19"],
        [compte["facture_achat.timbre"]!, "0", "1.000", null],
      ]),
    );
  });

  /*
   * La concordance (décision du dirigeant, 13 décembre 2026, 14 h 37) : l'avoir d'essai imprime
   * le timbre DANS son net (1 470,126). « Commercial » le laisserait hors de l'écriture, le 401 à
   * 1 469,126 contre 1 470,126 imprimés : l'avertissement « timbre discordant » se dit. Il ne
   * bloque rien (décision du dirigeant, 15 h 15) : le cabinet valide, l'écriture équilibrée, sans
   * montant ajusté.
   */
  it("une qualification qui ne concorde pas avec le net imprimé : averti, jamais bloqué, rien ne s'ajuste", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-Q2`);
    const id = await avoir(s, `AV-${s.m}-Q2`, { factureDOrigine: `F-${s.m}-Q2` });
    const q = await s.qualifier(id, "commercial");
    assert.deepEqual(q.ok && q.reserves?.map((r) => r.code), ["timbre_discordant"]);
    assert.deepEqual(
      s.lignes(q),
      trier([
        [compte["facture_achat.tiers"]!, "1469.126", "0", null],
        [compte["facture_achat.tva"]!, "0", "234.566", "TVA19"],
        [compte["facture_achat.base"]!, "0", "1234.560", "TVA19"],
      ]),
    );
    // Le cabinet change d'avis, puis valide : la dernière qualification fait foi.
    const r = await s.qualifier(id, "remboursement");
    assert.equal(r.ok && r.reserves, undefined);
    const c = await s.qualifier(id, "commercial");
    assert.deepEqual(c.ok && c.reserves?.map((x) => x.code), ["timbre_discordant"]);
    await s.valider(id);
    // VALIDER inscrit la proposition dont l'empreinte est celle-ci : le 401 au net hors timbre.
    assert.deepEqual(s.lignes(c), s.lignes(q));
    // Chaque décision et sa justification sont à la piste d'audit.
    const { rows } = await admin.query<{ qualification: string; justification: string }>(
      `select payload->>'qualification' as qualification,
              payload->>'justification' as justification
         from audit.event_log where action = 'avoir.timbre_qualifie' and tenant_id = $1
        order by at`,
      [s.pme],
    );
    assert.deepEqual(
      rows.map((x) => x.qualification),
      ["commercial", "remboursement", "commercial"],
    );
    assert.ok(
      rows.every((x) => x.justification),
      "la justification est conservée",
    );
    // Un fait ne se réécrit pas (R7), et l'écriture vivante ferme la porte.
    await assert.rejects(
      admin.query(
        `update capture.timbres_d_avoir_qualifies set qualification = 'commercial'
          where piece_id = $1`,
        [id],
      ),
      /refus\.timbre\.qualification_immuable/,
    );
    await assert.rejects(s.qualifier(id, "commercial"), /refus\.timbre\.ecriture_vivante/);
  });

  /*
   * Le nouveau timbre, à la charge de l'acheteur (décision du dirigeant, 13 décembre 2026,
   * 14 h 37) : l'avoir imprime « -1,000 », son net est 1 468,126. Le 6654 au débit, le 401 réduit
   * d'autant ; le timbre de la facture d'origine reste. Le remboursement ne concorde pas.
   */
  const avoirAuNouveauTimbre = (
    s: Awaited<ReturnType<typeof monter>>,
    numero: string,
    factureDOrigine?: string,
  ) =>
    avoir(s, numero, {
      ...(factureDOrigine ? { factureDOrigine } : {}),
      ht: ["1", "234,560"],
      tva: "234,566",
      timbre: "-1,000",
      ttc: ["1", "468,126"],
    });

  it("le nouveau timbre : le 6654 au débit, le 401 réduit d'autant, au net imprimé", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-Q5`);
    const id = await avoirAuNouveauTimbre(s, `AV-${s.m}-Q5`, `F-${s.m}-Q5`);
    const p = await s.proposition(id);
    assert.deepEqual(p.ok && p.reserves?.map((r) => r.code), ["timbre_a_qualifier"]);
    // Le remboursement suppose le timbre DANS le net : discordant.
    const r = await s.qualifier(id, "remboursement");
    assert.deepEqual(r.ok && r.reserves?.map((x) => x.code), ["timbre_discordant"]);
    const q = await s.qualifier(id, "nouveau_timbre");
    assert.equal(q.ok && q.reserves, undefined);
    assert.deepEqual(
      s.lignes(q),
      trier([
        [compte["facture_achat.tiers"]!, "1468.126", "0", null],
        [compte["facture_achat.timbre"]!, "1.000", "0", null],
        [compte["facture_achat.tva"]!, "0", "234.566", "TVA19"],
        [compte["facture_achat.base"]!, "0", "1234.560", "TVA19"],
      ]),
    );
    assert.deepEqual(q.ok && q.proposition.pivot.totals, { debit: "1469.126", credit: "1469.126" });
    await s.valider(id);
  });

  it("le nouveau timbre sur un avoir sans facture : la même écriture, en solde provisoire", async () => {
    const s = await monter();
    const id = await avoirAuNouveauTimbre(s, `AV-${s.m}-Q6`);
    const q = await s.qualifier(id, "nouveau_timbre");
    assert.deepEqual(q.ok && q.reserves?.map((r) => r.code), ["facture_d_origine_non_rattachee"]);
    assert.deepEqual(
      s.lignes(q),
      trier([
        [compte["facture_achat.tiers"]!, "1468.126", "0", null],
        [compte["facture_achat.timbre"]!, "1.000", "0", null],
        [compte["facture_achat.tva"]!, "0", "234.566", "TVA19"],
        [compte["facture_achat.base"]!, "0", "1234.560", null],
      ]),
    );
    await s.valider(id);
  });

  it("qualifier le timbre : le cabinet du dossier seul, une qualification connue seule", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-Q3`);
    const id = await avoir(s, `AV-${s.m}-Q3`, { factureDOrigine: `F-${s.m}-Q3` });
    await assert.rejects(
      rpc(s.dirigeant, "office.qualifierLeTimbre", id, "commercial"),
      /refus\.timbre\.droits/,
    );
    await assert.rejects(
      rpc(s.etranger, "office.qualifierLeTimbre", id, "commercial"),
      /refus\.timbre\.droits/,
    );
    await assert.rejects(s.qualifier(id, "timbre_inconnu"), /refus\.timbre\.saisie/);
    // Ni directement dans la table : seule la porte écrit.
    await assert.rejects(
      sousIdentite(s.expert.id, (db) =>
        db.query(
          `insert into capture.timbres_d_avoir_qualifies (tenant_id, piece_id, qualification,
                                                         cabinet_id)
           values ($1, $2, 'commercial', $3)`,
          [s.pme, id, s.cabinet],
        ),
      ),
    );
    const p = await s.proposition(id);
    assert.deepEqual(p.ok && p.reserves?.map((r) => r.code), ["timbre_a_qualifier"]);
    // Les libellés des boutons viennent de la base, dans la langue demandée.
    const choix = (await rpc(s.expert, "office.qualificationsDuTimbre", "ar")) as Array<{
      code: string;
      libelle: string;
    }>;
    assert.deepEqual(
      choix.map((c) => c.code),
      ["commercial", "remboursement", "extourne_technique", "nouveau_timbre"],
    );
    assert.ok(choix.every((c) => c.libelle && c.libelle !== c.code));
  });

  it("un avoir de vente : le timbre collecté reste, sauf remboursement qualifié", async () => {
    const s = await monter();
    const facture = await s.piece("facture_vente", {
      numero: `V-${s.m}-Q4`,
      articles: [{ designation: "Prestation de maintenance" }],
    });
    await s.valider(facture);
    const id = await s.piece("facture_vente", {
      titre: `AVOIR N° AV-${s.m}-Q4`,
      numero: `AV-${s.m}-Q4`,
      factureDOrigine: `V-${s.m}-Q4`,
      articles: [{ designation: "Prestation de maintenance" }],
    });
    const p = await s.proposition(id);
    const base = compte["VENTE_ETUDES_PRESTATIONS"]!;
    assert.deepEqual(
      s.lignes(p),
      trier([
        [compte["facture_vente.tiers"]!, "0", "1469.126", null],
        [compte["facture_vente.tva"]!, "234.566", "0", "TVA19"],
        [base, "1234.560", "0", "TVA19"],
      ]),
    );
    assert.deepEqual(p.ok && p.reserves?.map((r) => r.code), ["timbre_a_qualifier"]);
    assert.deepEqual(
      s.lignes(await s.qualifier(id, "remboursement")),
      trier([
        [compte["facture_vente.tiers"]!, "0", "1470.126", null],
        [compte["facture_vente.tva"]!, "234.566", "0", "TVA19"],
        [base, "1234.560", "0", "TVA19"],
        [compte["facture_vente.timbre"]!, "1.000", "0", null],
      ]),
    );
  });

  /* ------------------------------------------------------------------ la TVA du mois */

  /*
   * MAL-01 (audit du 9 décembre 2026) : un avoir lié, validé par le cabinet,
   * s'inscrit en extourne de sa facture — le journal est juste. Mais la TVA du
   * mois le comptait comme une facture DE PLUS : `app.montants_pris_en_charge`
   * tenait son écriture à rebours pour illisible, `app.extraits_de_la_tva`
   * retombait sur la lecture (montants positifs) et le calcul additionnait.
   * Facture 234,566 de TVA + son avoir total : 469,132 au lieu de 0,000, sur la
   * synthèse du cabinet, la carte TVA de la PME et l'outil `tva_du_mois`.
   * La TVA du mois doit recouper le journal : l'avoir retranche.
   */
  it("un avoir total d'achat, validé : la TVA déductible du mois revient à zéro", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-T1`);
    assert.equal((await s.tva("cabinet")).deductible, "234.566");
    const id = await avoir(s, `AV-${s.m}-T1`, { factureDOrigine: `F-${s.m}-T1` });
    await s.qualifier(id, "remboursement");
    await s.valider(id);
    for (const cote of ["cabinet", "pme"] as const)
      assert.deepEqual(
        await s.tva(cote),
        { collectee: "0.000", deductible: "0.000", solde: "0.000" },
        cote,
      );
  });

  it("un avoir partiel d'achat (rabais), validé : la TVA déductible baisse de ce qu'il imprime", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-T2`);
    const id = await avoir(s, `AV-${s.m}-T2`, {
      factureDOrigine: `F-${s.m}-T2`,
      ht: ["1", "000,000"],
      tva: "190,000",
      ttc: ["1", "191,000"],
    });
    await s.qualifier(id, "remboursement");
    await s.valider(id);
    // 234,566 − 190,000
    for (const cote of ["cabinet", "pme"] as const)
      assert.deepEqual(
        await s.tva(cote),
        { collectee: "0.000", deductible: "44.566", solde: "-44.566" },
        cote,
      );
  });

  it("un avoir partiel d'achat en extourne, validé : la même TVA, la base à son compte", async () => {
    const s = await monter();
    await s.arreter("avoirs.ecriture", "extourne");
    await factureValidee(s, `F-${s.m}-T3`);
    const id = await avoir(s, `AV-${s.m}-T3`, {
      factureDOrigine: `F-${s.m}-T3`,
      ht: ["1", "000,000"],
      tva: "190,000",
      ttc: ["1", "191,000"],
    });
    await s.qualifier(id, "remboursement");
    await s.valider(id);
    for (const cote of ["cabinet", "pme"] as const)
      assert.deepEqual(
        await s.tva(cote),
        { collectee: "0.000", deductible: "44.566", solde: "-44.566" },
        cote,
      );
  });

  it("un avoir total de vente, validé : la TVA collectée du mois revient à zéro", async () => {
    const s = await monter();
    const facture = await s.piece("facture_vente", {
      numero: `V-${s.m}-T4`,
      articles: [{ designation: "Prestation de maintenance" }],
    });
    await s.valider(facture);
    assert.equal((await s.tva("cabinet")).collectee, "234.566");
    const id = await s.piece("facture_vente", {
      titre: `AVOIR N° AV-${s.m}-T4`,
      numero: `AV-${s.m}-T4`,
      factureDOrigine: `V-${s.m}-T4`,
      articles: [{ designation: "Prestation de maintenance" }],
    });
    await s.qualifier(id, "remboursement");
    await s.valider(id);
    for (const cote of ["cabinet", "pme"] as const)
      assert.deepEqual(
        await s.tva(cote),
        { collectee: "0.000", deductible: "0.000", solde: "0.000" },
        cote,
      );
  });

  it("un avoir FORCÉ par le cabinet, à rebours : la TVA du mois suit son écriture", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-T5`);
    const id = await avoir(s, `AV-${s.m}-T5`, { factureDOrigine: `F-${s.m}-T5` });
    // Le cabinet saisit lui-même une extourne de la moitié, autre que la lecture :
    // seule son écriture la dit. 617,280 HT, 117,283 de TVA.
    const ligne = (role: string, debit: string, credit: string, tax: string | null) => ({
      account_code: compte[role]!,
      libelle: "Avoir saisi par le cabinet",
      debit,
      credit,
      tax_code: tax,
    });
    await rpc(s.expert, "office.forcer", {
      pieceId: id,
      journal: "ACH",
      date: JOUR_D_ESSAI,
      libelle: "Avoir saisi par le cabinet",
      lignes: [
        ligne("facture_achat.tiers", "734.563", "0", null),
        ligne("facture_achat.tva", "0", "117.283", "TVA19"),
        ligne("facture_achat.base", "0", "617.280", "TVA19"),
      ],
    });
    // 234,566 − 117,283
    for (const cote of ["cabinet", "pme"] as const)
      assert.deepEqual(
        await s.tva(cote),
        { collectee: "0.000", deductible: "117.283", solde: "-117.283" },
        cote,
      );
  });
  /*
   * Revue de #523 : une pièce forcée ne change plus de type. Décision du dirigeant (14 décembre
   * 2026) : l'avoir est un type PROPOSÉ (`ref.document_types.issue`) ; un avoir dont le type est
   * confirmé se saisit donc comme sa contre-passation, et la base l'inscrit.
   */
  it("un avoir de type confirmé s'inscrit, une pièce forcée ne devient pas un avoir", async () => {
    const s = await monter();
    await factureValidee(s, `F-${s.m}-T7`);
    const lignes = (id: string) => ({
      pieceId: id,
      journal: "ACH",
      date: JOUR_D_ESSAI,
      libelle: "Avoir saisi par le cabinet",
      lignes: [
        {
          account_code: compte["facture_achat.tiers"]!,
          libelle: "x",
          debit: "734.563",
          credit: "0",
          tax_code: null,
        },
        {
          account_code: compte["facture_achat.tva"]!,
          libelle: "x",
          debit: "0",
          credit: "117.283",
          tax_code: "TVA19",
        },
        {
          account_code: compte["facture_achat.base"]!,
          libelle: "x",
          debit: "0",
          credit: "617.280",
          tax_code: "TVA19",
        },
      ],
    });
    const type = await avoir(s, `AV-${s.m}-T7A`, { factureDOrigine: `F-${s.m}-T7` });
    await rpc(s.dirigeant, "capture.preciser", type, "document_kind", "avoir");
    await rpc(s.expert, "office.trancherLeSens", type, "facture_achat");
    await rpc(s.expert, "office.forcer", lignes(type));
    const force = await avoir(s, `AV-${s.m}-T7B`, { factureDOrigine: `F-${s.m}-T7` });
    await rpc(s.expert, "office.forcer", lignes(force));
    await assert.rejects(rpc(s.dirigeant, "capture.preciser", force, "document_kind", "avoir"));
  });
});
