/**
 * L'avoir déclaré se respecte (règle du dirigeant, 13 décembre 2026).
 *
 * Un avoir est une pièce au signe moins : il ne demande pas que sa facture d'origine soit déjà là,
 * et le choix de la personne fait foi. Avant : un avoir DÉCLARÉ dont le titre imprimé ne se
 * reconnaissait pas (« FACTURE ») était jugé « facture d'achat, conforme », et la proposition
 * l'écrivait au signe positif ; sans facture d'origine, un avoir ne se proposait jamais.
 *
 *   - avoir déclaré, titre non reconnu : un avoir quand même, avec un avertissement ;
 *   - sans facture d'origine : l'extourne de ses propres montants, en réserve « solde provisoire » ;
 *   - côté inconnu (ni dit ni lu) : la question « achat ou vente ? », rien n'est deviné.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/scan/l-avoir-declare-se-respecte.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../db.ts";
import { identite } from "../depots/identite.ts";
import { matriculeDEssai } from "../matricule-d-essai.ts";
import { executerRpc } from "../rpc.ts";
import { organisationDEssai } from "../organisation-d-essai.ts";
import { lecture as lectureDEssai } from "./lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("l'avoir déclaré se respecte", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `avoir-dit-${Date.now()}`;
  const mdp = "MotDePasseTresLong2026!";
  const dossiers = {
    mandat: { id: "", mf: matriculeDEssai("A", "M") },
    autonome: { id: "", mf: matriculeDEssai("B", "M") },
  };
  let dirigeant: Utilisateur;
  let expert: Utilisateur;
  let cabinet = "";
  let packId = "";
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  const rpc = (u: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(u.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };

  let n = 0;
  /** Un avoir confirmé comme tel, de la société, partagé au cabinet en mandat. */
  const unAvoir = async (mode: keyof typeof dossiers, lu: string | null = "facture_achat") => {
    n += 1;
    const p = (await rpc(dirigeant, "capture.enregistrer", {
      tenantId: dossiers[mode].id,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    // Lue « achat » : c'est le côté que l'avoir prenait faute de mieux.
    const l = lectureDEssai({ clientMf: dossiers[mode].mf, numero: `AV-${n}` });
    await sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "persisterLecture",
          args: [
            {
              pieceId: p.id,
              packId,
              tokens: l.tokens,
              contract: "extract.v1",
              extract: { ...l.extract, document_kind: lu },
              citations: l.citations,
              flags: [],
              articles: [],
              documentKind: lu,
              documentDate: l.extract.document_date,
              mode: "pdf-text",
              confianceParChamp: { "totals.ttc": 0.95 },
            },
          ],
        },
        "serveur",
      ),
    );
    await rpc(dirigeant, "capture.preciser", p.id, "document_kind", "avoir");
    if (mode === "mandat") await rpc(dirigeant, "collab.setPieceVis", p.id, "partage");
    return p.id;
  };
  const cotes = async (id: string) =>
    (
      await admin.query<{ champ: string; valeur: string }>(
        `select champ, valeur from capture.precisions
          where piece_id = $1 and champ in ('sens', 'sens_propose') order by decided_at`,
        [id],
      )
    ).rows;
  const dansLaListe = async (mode: keyof typeof dossiers, id: string) => {
    const [societe] = (await rpc(dirigeant, "capture.listAvecLectureDesSocietes", [
      dossiers[mode].id,
    ])) as Array<{
      pieces: Array<{ id: string; kind: string | null; sensAConfirmer?: boolean }>;
    }>;
    return societe!.pieces.find((p) => p.id === id)!;
  };

  before(async () => {
    dirigeant = (await creerCompte(`dirigeant-${marque}@essai.local`, mdp))!;
    expert = (await creerCompte(`expert-${marque}@essai.local`, mdp))!;
    const creer = (u: Utilisateur, kind: string, nom: string, mode: string, mf: string | null) =>
      sousIdentite(u.id, async (db) => {
        const { rows } = await organisationDEssai(db, `$1, $2, $3, $4, 'TN', 'TND'`, [
          kind,
          nom,
          mode,
          mf,
        ]);
        return rows[0]!.id;
      });
    cabinet = await creer(expert, "cabinet", `CABINET ${marque}`, "mandate", null);
    for (const mode of ["mandat", "autonome"] as const) {
      const d = dossiers[mode];
      d.id = await creer(
        dirigeant,
        "pme",
        `PME ${mode} ${marque}`,
        mode === "mandat" ? "mandate" : "autonome",
        d.mf,
      );
      if (mode === "mandat") {
        await sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, d.mf));
        const [propose] = await sousIdentite(dirigeant.id, (db) =>
          identite.mandatsProposes(db, d.id),
        );
        await sousIdentite(dirigeant.id, (db) => identite.repondreAuMandat(db, propose!.id, true));
      }
    }
    packId = (
      await admin.query<{ id: string }>(
        `select id from ref.jurisdiction_packs where jurisdiction = 'TN'
          order by effective_from desc limit 1`,
      )
    ).rows[0]!.id;
  });

  after(async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = any($1::uuid[]) and archived_at is null`,
        [[cabinet, dossiers.mandat.id, dossiers.autonome.id].filter(Boolean)],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  type Controle = { code: string; statut: string; preuves: Record<string, unknown> };
  const nature = async (id: string) => {
    const { rows } = await admin.query<{ controles: Controle[] }>(
      `select controles from capture.analyses where piece_id = $1 order by created_at desc limit 1`,
      [id],
    );
    return rows[0]!.controles.find((c) => c.code === "nature_piece")!;
  };
  type Proposition = {
    ok: boolean;
    raisonCode?: string;
    aCompleter?: string[];
    proposition?: {
      lignes: Array<{ account_code: string; debit: string; credit: string }>;
      pivot: { lines: Array<{ debit: string; credit: string }>; totals: { debit: string } };
    };
    reserves?: Array<{ code: string }>;
    avoir?: { facture: string | null; traitement?: string };
  };
  const proposition = (id: string) =>
    rpc(dirigeant, "office.propositionDePiece", id) as Promise<Proposition>;

  it("un avoir déclaré au titre non reconnu reste un avoir, avec un avertissement", async () => {
    const id = await unAvoir("autonome");
    await rpc(dirigeant, "capture.preciser", id, "sens", "facture_achat");
    await rpc(dirigeant, "capture.analyser", id);
    const n = await nature(id);
    assert.equal(n.statut, "reserve");
    assert.equal(n.preuves["avoir"], true);
    assert.equal(n.preuves["avoirDeclare"], true);
    assert.equal(n.preuves["documentKind"], "facture_achat");
  });

  it("sans facture d'origine, il s'écrit au signe moins, en solde provisoire", async () => {
    const id = await unAvoir("autonome");
    await rpc(dirigeant, "capture.preciser", id, "sens", "facture_achat");
    await rpc(dirigeant, "capture.analyser", id);
    const p = await proposition(id);
    assert.equal(p.ok, true, JSON.stringify(p));
    const lignes = p.proposition!.lignes;
    // Le fournisseur au DÉBIT et la charge au CRÉDIT : l'inverse d'une facture d'achat.
    const fournisseur = lignes.find((l) => l.account_code.startsWith("401"))!;
    const charge = lignes.find((l) => l.account_code.startsWith("6") && l.credit !== "0")!;
    assert.equal(fournisseur.credit, "0");
    assert.equal(fournisseur.debit, "1470.126");
    assert.ok(charge, "la charge passe au crédit");
    assert.ok(lignes.every((l) => !(l.account_code.startsWith("6") && l.debit !== "0")));
    // Les totaux sont ceux que la pièce imprime ; l'écriture s'équilibre.
    assert.equal(p.proposition!.pivot.totals.debit, "1470.126");
    assert.deepEqual(
      p.reserves?.map((r) => r.code),
      ["facture_d_origine_non_rattachee"],
    );
    assert.equal(p.avoir?.facture, null, "aucune facture n'est affirmée");
    assert.equal(p.avoir?.traitement, "extourne");
  });

  it("le côté que personne ne dit et que la lecture ne lit pas se demande", async () => {
    const id = await unAvoir("autonome", null);
    await rpc(dirigeant, "capture.analyser", id);
    const n = await nature(id);
    assert.equal(n.preuves["avoir"], true);
    assert.equal(n.preuves["documentKind"], null);
    const p = await proposition(id);
    assert.equal(p.ok, false);
    assert.equal(p.raisonCode, "a_completer");
    assert.deepEqual(p.aCompleter, ["type"]);
  });

  it("une facture déclarée telle reste une facture, au signe positif", async () => {
    const id = await unAvoir("autonome");
    await rpc(dirigeant, "capture.preciser", id, "document_kind", "facture_achat");
    await rpc(dirigeant, "capture.analyser", id);
    assert.equal((await nature(id)).preuves["avoir"], undefined);
    const p = await proposition(id);
    assert.equal(p.ok, true);
    assert.equal(
      p.proposition!.lignes.find((l) => l.account_code.startsWith("401"))!.credit,
      "1470.126",
    );
    assert.equal(p.reserves, undefined);
  });
});
