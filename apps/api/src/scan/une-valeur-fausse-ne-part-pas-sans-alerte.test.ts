/**
 * Une valeur fausse ne part pas en écriture sans alerte (audit du 1er décembre 2026 : OCR-34,
 * CAB-42, OCR-26).
 *
 * La liste des pièces rendait un total, ou rien, et l'écran « Vérifier » laissait passer les deux ;
 * la file du cabinet rangeait « prête » une pièce dont le jugement n'avait rien pu vérifier. Ici,
 * sur la vraie base et le vrai jugement (aucun modèle), chaque pièce porte l'alerte que la règle
 * du Socle (`alerteDeLecture`) en tire, et la file du cabinet la range « à compléter ».
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/scan/une-valeur-fausse-ne-part-pas-sans-alerte.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../db.ts";
import { identite } from "../depots/identite.ts";
import { matriculeDEssai } from "../matricule-d-essai.ts";
import { organisationDEssai } from "../organisation-d-essai.ts";
import { executerRpc } from "../rpc.ts";
import { JOUR_D_ESSAI, lecture as lectureDEssai } from "./lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

type Alerte = { code: string; niveau: string } | null;

describe("une valeur fausse ne part pas sans alerte", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `alerte-${Date.now()}`;
  const mdp = "MotDePasseTresLong2026!";
  const mf = matriculeDEssai("A", "M");
  let dirigeant: Utilisateur;
  let expert: Utilisateur;
  let societe = "";
  let cabinet = "";
  let packId = "";
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  const rpc = (u: Utilisateur, methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(u.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };
  const serveur = (depot: string, methode: string, ...args: unknown[]) =>
    sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(db, { depot, methode, args }, "serveur"),
    );

  let n = 0;
  /** Une pièce de la société, lue puis jugée, partagée au cabinet. */
  async function pieceLue(
    opts: Parameters<typeof lectureDEssai>[0] = {},
    retoucher: (l: ReturnType<typeof lectureDEssai>) => void = () => {},
  ) {
    n += 1;
    const p = (await rpc(dirigeant, "capture.enregistrer", {
      tenantId: societe,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    const l = lectureDEssai({ clientMf: mf, numero: `F-${n}`, ...opts });
    retoucher(l);
    await serveur("capture", "persisterLecture", {
      pieceId: p.id,
      packId,
      tokens: l.tokens,
      contract: "extract.v1",
      extract: l.extract,
      citations: l.citations,
      flags: [],
      articles: [],
      documentKind: "facture_achat",
      documentDate: JOUR_D_ESSAI,
      mode: "pdf-text",
      confianceParChamp: { "totals.ttc": 0.95, "references.numero": 0.95 },
    });
    await serveur("capture", "analyser", p.id);
    await rpc(dirigeant, "collab.setPieceVis", p.id, "partage");
    return p.id;
  }

  const alerteDeLaListe = async (id: string): Promise<{ alerte: Alerte; total: string | null }> => {
    const [lot] = (await rpc(dirigeant, "capture.listAvecLectureDesSocietes", [societe])) as Array<{
      pieces: Array<{ id: string; alerte?: Alerte; total: string | null }>;
    }>;
    const p = lot!.pieces.find((x) => x.id === id)!;
    return { alerte: p.alerte ?? null, total: p.total };
  };

  const dansLaFile = async (id: string) => {
    const file = (await rpc(expert, "supervision.queue", cabinet)) as Array<{
      pieceId: string;
      alerte?: Alerte;
      verdict: string | null;
    }>;
    return file.find((x) => x.pieceId === id);
  };

  before(async () => {
    dirigeant = (await creerCompte(`dirigeant-${marque}@essai.local`, mdp))!;
    expert = (await creerCompte(`expert-${marque}@essai.local`, mdp))!;
    const creer = (u: Utilisateur, kind: string, nom: string, mode: string, m: string | null) =>
      sousIdentite(u.id, async (db) => {
        const { rows } = await organisationDEssai(db, `$1, $2, $3, $4, 'TN', 'TND'`, [
          kind,
          nom,
          mode,
          m,
        ]);
        return rows[0]!.id;
      });
    cabinet = await creer(expert, "cabinet", `CABINET ${marque}`, "mandate", null);
    societe = await creer(dirigeant, "pme", `PME ${marque}`, "mandate", mf);
    await sousIdentite(expert.id, (db) => identite.proposerMandat(db, cabinet, mf));
    const [propose] = await sousIdentite(dirigeant.id, (db) =>
      identite.mandatsProposes(db, societe),
    );
    await sousIdentite(dirigeant.id, (db) => identite.repondreAuMandat(db, propose!.id, true));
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
        [[cabinet, societe].filter(Boolean)],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("une facture dont le total est prouvé ne porte aucune alerte, et se range prête", async () => {
    const id = await pieceLue();
    assert.equal((await alerteDeLaListe(id)).alerte, null);
    assert.equal((await dansLaFile(id))?.alerte ?? null, null);
  });

  it("un total imprimé que le calcul contredit porte une alerte, et la file le dit à compléter", async () => {
    const id = await pieceLue({ ttc: ["2", "000,000"] });
    assert.deepEqual((await alerteDeLaListe(id)).alerte, {
      code: "total_en_ecart",
      niveau: "confirmer",
    });
    assert.deepEqual((await dansLaFile(id))?.alerte, {
      code: "total_en_ecart",
      niveau: "confirmer",
    });
  });

  it("un total que la lecture n'a pas rendu bloque, au lieu de se taire", async () => {
    const id = await pieceLue({}, ({ extract: lu, citations }) => {
      const extract = lu as Record<string, unknown>;
      (extract["totals"] as Record<string, unknown>)["ttc"] = null;
      extract["lines"] = (extract["lines"] as Array<Record<string, unknown>>).map((l) => ({
        ...l,
        ttc: null,
      }));
      citations.splice(0, citations.length, ...citations.filter((c) => c.field !== "totals.ttc"));
    });
    const vu = await alerteDeLaListe(id);
    assert.equal(vu.total, null);
    assert.deepEqual(vu.alerte, { code: "total_absent", niveau: "bloque" });
    assert.deepEqual((await dansLaFile(id))?.alerte, { code: "total_absent", niveau: "bloque" });
  });

  /*
   * OCR-23 : l'avoir dont la marque n'est pas dans la bande du haut. Le titre relevé est
   * « FACTURE », les montants sont positifs : la pièce se jugeait un achat, et son écriture
   * partait inversée. La marque imprimée plus bas la fait reconnaître comme un avoir.
   */
  it("un avoir marqué hors du titre n'est jamais proposé en achat, et le dit", async () => {
    const id = await pieceLue({}, ({ tokens }) => {
      const marque = (ordinal: number, text: string, x: number) => ({
        page: 1,
        ordinal,
        text,
        x0: x,
        y0: 0.4,
        x1: x + 0.08,
        y1: 0.42,
        confidence: 0.95,
      });
      tokens.push(marque(900, "Avoir", 0.1), marque(901, "n°", 0.2), marque(902, "AV-2026-9", 0.3));
    });
    const analyse = (await serveur("capture", "analyser", id)) as {
      verdict: string;
      controles: Array<{ code: string; statut: string; preuves: Record<string, unknown> }>;
    };
    const nature = analyse.controles.find((c) => c.code === "nature_piece")!;
    assert.notEqual(nature.statut, "conforme", "la nature ne se dit pas « facture »");
    assert.equal(nature.preuves["documentType"], "avoir");
    assert.notEqual(analyse.verdict, "à comptabiliser", "aucune écriture d'achat ne se propose");
    assert.deepEqual((await alerteDeLaListe(id)).alerte, { code: "avoir", niveau: "confirmer" });
    assert.deepEqual((await dansLaFile(id))?.alerte, { code: "avoir", niveau: "confirmer" });
  });
});
