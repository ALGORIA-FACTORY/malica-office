/**
 * Un dossier d'essai à TVA : une société, la comptabilité qui le tient, des pièces lues,
 * transmises, réglées et inscrites par les vraies portes, sous l'identité de chacun.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { identite } from "./depots/identite.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { sceller } from "./notes-d-honoraires-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import { lecture as lectureDEssai, moisDEssai } from "./scan/lecture-d-essai.ts";

export const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

/** La facture d'essai est du jour d'essai ; l'encaissement d'avance, du mois précédent. */
export const FACTURE = moisDEssai(0);
export const AVANT = { ...moisDEssai(-1), le: `${moisDEssai(-1).du.slice(0, 8)}20` };

type Sens = "facture_achat" | "facture_vente";
/** Les montants d'une pièce chiffrée, en écriture décimale. */
export type Montants = readonly [ht: string, tva: string, ttc: string];
type Transmis = Array<{ pieceId: string; imputeeLe: string }>;
type Inscrits = Array<{ pieceId: string }>;

export const MOT_DE_PASSE = "MotDePasseTresLong2026!";

/** De quoi monter des dossiers ; `fermer` archive tout ce qui a été créé. */
export async function ouvrirLesDossiersATva(sujet: string) {
  const marque = `${sujet}-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  const archiver: string[] = [];
  const packId = (
    await admin.query<{ id: string }>(
      `select id from ref.jurisdiction_packs where jurisdiction = 'TN'
        order by effective_from desc limit 1`,
    )
  ).rows[0]!.id;
  let n = 0;

  const rpc = (u: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(u.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };

  /** Un cabinet, un dossier qu'il tient, son dirigeant. */
  const monter = async () => {
    n += 1;
    const m = `${marque}-${n}`;
    const mf = matriculeDEssai("A", "M");
    const [dirigeant, expert] = await Promise.all([
      creerCompte(`dirigeant-${m}@essai.local`, MOT_DE_PASSE),
      creerCompte(`expert-${m}@essai.local`, MOT_DE_PASSE),
    ]);
    assert.ok(dirigeant && expert);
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
    archiver.push(pme, cabinet);
    await sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, mf));
    const [propose] = await sousIdentite(dirigeant.id, (db) => identite.mandatsProposes(db, pme));
    await sousIdentite(dirigeant.id, (db) => identite.repondreAuMandat(db, propose!.id, true));

    /** Un document que la comptabilité dépose pour en saisir l'écriture, avec son fichier. */
    const justificatif = async (type: string) => {
      const { pieceId } = (await rpc(expert, "collab.deposerDocument", {
        clientId: pme,
        type,
        visible: true,
        idempotencyKey: randomUUID(),
        echeanceId: null,
        aSaisir: true,
      })) as { pieceId: string };
      await sousIdentite(expert.id, (db) => sceller(db, pieceId));
      return pieceId;
    };

    type Lecture = ReturnType<typeof lectureDEssai>;
    /** La lecture posée sous l'identité du dirigeant, jugée, puis partagée avec la comptabilité. */
    const deposer = async (
      sens: Sens,
      citations: Lecture["citations"],
      tokens: Lecture["tokens"],
      extract: Record<string, unknown> & { document_date: string | null; articles: unknown[] },
    ) => {
      const { id } = (await rpc(dirigeant, "capture.enregistrer", {
        tenantId: pme,
        source: "pdf",
        vis: "entite",
        idempotencyKey: randomUUID(),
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
                citations,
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
    /** Une pièce lue (TTC 1 470,126), jugée, transmise au cabinet. */
    const piece = async (
      sens: Sens,
      designation: string,
      jour?: string,
      /** Le titre imprimé, quand la pièce n'est pas une facture (« AVOIR »). */
      titre?: string,
    ) => {
      const l = lectureDEssai({
        numero: `F-${m}-${designation.length}-${Math.random().toString(36).slice(2, 8)}`,
        ...(sens === "facture_achat" ? { clientMf: mf } : {}),
        ...(titre ? { titre } : {}),
      });
      const client = matriculeDEssai("B", "M");
      const tokens =
        sens === "facture_vente"
          ? l.tokens.map((t) =>
              t.ordinal === 3 ? { ...t, text: mf } : t.ordinal === 6 ? { ...t, text: client } : t,
            )
          : l.tokens;
      // Une facture d'un autre jour l'imprime aussi.
      const imprime = jour?.split("-").reverse().join("/");
      const jetons = imprime
        ? tokens.map((t) => (t.ordinal === 5 ? { ...t, text: imprime } : t))
        : tokens;
      const extract = {
        ...l.extract,
        ...(jour ? { document_date: jour } : {}),
        ...(sens === "facture_vente" ? { issuer: nomDuDossier } : {}),
        document_kind: sens,
        references: {
          ...l.extract.references,
          ...(sens === "facture_vente"
            ? { matricule_fiscal: mf, matricule_fiscal_client: client }
            : {}),
        },
        articles: [
          {
            designation,
            quantity: null,
            unit_price_ht: null,
            unit_price_ttc: null,
            total_ht: null,
            tax_code: null,
          },
        ],
      };
      return deposer(sens, l.citations, jetons, extract);
    };
    /**
     * Une pièce chiffrée, imprimée comme elle est lue : un taux, un article par ligne (le total de
     * la pièce à défaut). `titre` en fait un avoir.
     */
    const lue = async (o: {
      sens?: Sens;
      numero: string;
      titre?: string;
      corrige?: string;
      devise?: string;
      montants: Montants;
      le?: string;
      articles?: Array<{ designation: string; quantite?: string; prix?: string; total: string }>;
    }) => {
      const sens = o.sens ?? "facture_achat";
      const [ht, tva, ttc] = o.montants;
      /** « 1 190,000 » : les milliers et le reste, en deux jetons. */
      const imprime = (montant: string): [string, string] => [
        montant.slice(0, montant.indexOf(".") - 3),
        montant.slice(montant.indexOf(".") - 3).replace(".", ","),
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
      const remplaces: Record<number, string> = {
        5: le.split("-").reverse().join("/"),
        ...(sens === "facture_vente" ? { 3: mf, 6: client } : {}),
      };
      const articles = o.articles ?? [
        {
          designation: sens === "facture_achat" ? "Matière première" : "Prestation de maintenance",
          total: ht,
        },
      ];
      return deposer(
        sens,
        l.citations,
        l.tokens.map((t) => ({ ...t, text: remplaces[t.ordinal] ?? t.text })),
        {
          ...l.extract,
          currency: o.devise ?? l.extract.currency,
          document_date: le,
          document_kind: sens,
          ...(sens === "facture_vente" ? { issuer: nomDuDossier } : {}),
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
          articles: articles.map((a) => ({
            designation: a.designation,
            quantity: a.quantite ?? null,
            unit_price_ht: a.prix ?? null,
            unit_price_ttc: null,
            total_ht: a.total,
            tax_code: "TVA19",
          })),
        },
      );
    };
    /** Un règlement, daté ; sans montant, ce qui reste dû. */
    const regler = (pieceId: string, montantMineur: number | null, payeLe = AVANT.le) =>
      rpc(dirigeant, "capture.enregistrerPaiement", {
        pieceId,
        packId,
        moyenCode: "especes",
        montantMineur,
        devise: "TND",
        payeLe,
      });
    const transmis = async (f: { du: string; au: string }) =>
      (await rpc(dirigeant, "office.extraitsTransmis", pme, f.du, f.au)) as Transmis;
    const inscrits = async (f: { du: string; au: string }) =>
      (await rpc(expert, "office.bookedExtracts", pme, f.du, f.au)) as Inscrits;
    const proposition = (id: string) =>
      rpc(expert, "office.propositionDePiece", id) as Promise<
        PropositionDePiece & { empreinte?: string }
      >;
    /** Les réserves du mois de TVA d'une proposition : [raison, articles]. */
    const reservesDuMois = async (id: string) => {
      const p = await proposition(id);
      assert.ok(p.ok, `aucune écriture : ${"raison" in p ? p.raison : ""}`);
      return (p.reserves ?? [])
        .filter((r) => r.code === "mois_de_tva")
        .map((r) => [r.raison, r.articles]);
    };
    const choisir = (id: string, designation: string, nature: string, garder = false) =>
      rpc(expert, "office.choisirLaNatureDeVente", id, designation, nature, garder);
    const classer = (id: string, famille: string) => rpc(expert, "charges.classer", id, 0, famille);
    const valider = async (id: string) => {
      const p = await proposition(id);
      assert.ok(p.ok && p.empreinte, `rien à valider : ${"raison" in p ? p.raison : ""}`);
      await rpc(expert, "office.valider", id, p.empreinte);
    };
    const arreter = (valeur: string, depuis = "2026-01-01") =>
      rpc(expert, "parametrage.arreterReglagesComptables", {
        cabinetId: cabinet,
        portee: "dossier",
        porteeId: pme,
        packId,
        depuis,
        valeurs: [{ code: "mois_tva.date", valeur }],
      });
    return {
      pme,
      cabinet,
      dirigeant,
      expert,
      piece,
      justificatif,
      lue,
      proposition,
      regler,
      transmis,
      inscrits,
      reservesDuMois,
      choisir,
      classer,
      valider,
      arreter,
    };
  };

  const fermer = async () => {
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
  };
  return { admin, marque, packId, rpc, monter, fermer };
}
