/**
 * Une demande de suppression dit pourquoi (recette v29, LEC-15).
 *
 * Le cabinet conserve ce qu'il reçoit : la demande l'engage à répondre. Il doit
 * donc lire POURQUOI le client veut retirer sa pièce, et ce motif est conservé
 * avec la demande — un fait, jamais réécrit (R7).
 *
 *   - pour une SUPPRESSION le motif est exigé, nettoyé et borné par la valeur de
 *     la base (`app.motif_longueur_max()`), jamais par un nombre copié ici ;
 *   - il est contrôlé APRÈS les accès : qui n'a pas le droit de demander apprend
 *     qu'il ne l'a pas, rien sur la forme attendue ;
 *   - un RAPPEL garde son appel à deux arguments : le motif y est facultatif ;
 *   - le motif ne se lit que là où la demande se lit : le cabinet mandaté et la
 *     société, jamais un tiers.
 *
 * Les sociétés d'essai s'archivent à la fin, elles ne se suppriment pas (R7).
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { executerRpc } from "./rpc.ts";

import { lireLaPieceDEssai } from "./lecture-d-essai.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("une demande de suppression dit pourquoi", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `motif-demande-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"], max: 1 });
  let client: Utilisateur;
  let expert: Utilisateur;
  let tiers: Utilisateur;
  let org = "";
  let cabinet = "";
  let autre = "";
  let limite = 0;

  const rpcDe =
    (u: Utilisateur) =>
    (depot: string, methode: string, ...args: unknown[]) =>
      sousIdentite(u.id, (db) => executerRpc(db, { depot, methode, args }));
  const rpc = (depot: string, methode: string, ...args: unknown[]) =>
    rpcDe(client)(depot, methode, ...args);
  const rpcCab = (depot: string, methode: string, ...args: unknown[]) =>
    rpcDe(expert)(depot, methode, ...args);
  const rpcTiers = (depot: string, methode: string, ...args: unknown[]) =>
    rpcDe(tiers)(depot, methode, ...args);

  async function transmise(cle: string) {
    const p = (await rpc("capture", "enregistrer", {
      tenantId: org,
      source: "photo",
      vis: "personnel",
      idempotencyKey: `${marque}-${cle}`,
      contentType: "image/jpeg",
      pageCount: 1,
    })) as { id: string };
    await sousIdentiteDuServeur(client.id, (db) => lireLaPieceDEssai(db, p.id));
    await rpc("collab", "setPieceVis", p.id, "partage");
    return p.id;
  }

  const faits = async (id: string) =>
    (
      await admin.query<{ objet: string; fait: string; note: string | null }>(
        "select objet, fait, note from collab.demandes_sur_piece where piece_id = $1 order by created_at, id",
        [id],
      )
    ).rows;

  async function compteEtOrg(
    nom: string,
    type: "pme" | "cabinet",
    lettres: [string, string],
  ): Promise<[Utilisateur, string]> {
    const c = await creerCompte(`${marque}-${nom}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(c);
    const id = await sousIdentite(c.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('${type}', '${nom.toUpperCase()} SARL', 'autonome',
                                           '${matriculeDEssai(lettres[0], lettres[1])}', 'TN', 'TND') as id`,
      );
      return rows[0]!.id;
    });
    return [c, id];
  }

  before(async () => {
    [client, org] = await compteEtOrg("client", "pme", ["A", "M"]);
    [expert, cabinet] = await compteEtOrg("cabinet", "cabinet", ["B", "C"]);
    [tiers, autre] = await compteEtOrg("tiers", "pme", ["A", "M"]);
    await admin.query(
      `insert into identity.engagements (cabinet_org_id, pme_org_id, status, starts_on)
       values ($1, $2, 'actif', current_date - 1)`,
      [cabinet, org],
    );
    limite = (await rpc("collab", "limiteDuMotif")) as number;
  });

  after(async () => {
    await admin.query(
      `update identity.organizations set archived_at = now(),
              archived_reason = 'fixture de test automatisé' where id = any($1)`,
      [[org, cabinet, autre]],
    );
    await admin.end();
    await fermerLePool();
  });

  it("une suppression sans motif est refusée, et rien n'est écrit", async () => {
    const id = await transmise("sans");
    for (const motif of [undefined, null, "", "   \n\t "]) {
      await assert.rejects(
        rpc("collab", "demanderSurPiece", id, "suppression", motif),
        (e: { code?: string; message?: string }) =>
          e.code === "23514" && e.message === "refus.demande.motif_requis",
        `motif ${JSON.stringify(motif)}`,
      );
    }
    assert.deepEqual(await faits(id), [], "aucune demande n'a été inscrite");
  });

  it("le motif est nettoyé, conservé avec la demande, et le cabinet le lit", async () => {
    const id = await transmise("motif");
    assert.deepEqual(
      await rpc("collab", "demanderSurPiece", id, "suppression", "  Photo prise deux fois.  "),
      { dejaDemandee: false },
    );
    assert.deepEqual(await faits(id), [
      { objet: "suppression", fait: "demandee", note: "Photo prise deux fois." },
    ]);

    const etat = (await rpcCab("collab", "etatDesDemandes", id)) as {
      objet: string;
      etape: string;
      fait: string;
      note: string | null;
    }[];
    const demande = etat.find((e) => e.objet === "suppression" && e.etape === "cabinet");
    assert.equal(demande?.fait, "demandee");
    assert.equal(demande?.note, "Photo prise deux fois.");

    const histoire = (await rpcCab("collab", "demandesDUnePiece", id)) as { note: string | null }[];
    assert.equal(histoire[0]?.note, "Photo prise deux fois.");
  });

  it("le motif se borne par la valeur de la base : la limite passe, un caractère de plus non", async () => {
    assert.ok(limite > 0);
    const pile = await transmise("pile");
    await rpc("collab", "demanderSurPiece", pile, "suppression", "x".repeat(limite));
    assert.equal((await faits(pile))[0]?.note?.length, limite);

    const trop = await transmise("trop");
    await assert.rejects(
      rpc("collab", "demanderSurPiece", trop, "suppression", "x".repeat(limite + 1)),
      (e: { code?: string; message?: string }) =>
        e.code === "23514" && e.message === "refus.piece.motif_trop_long",
    );
    assert.deepEqual(await faits(trop), []);
  });

  it("des espaces autour ne comptent pas dans la borne", async () => {
    const id = await transmise("espaces");
    await rpc("collab", "demanderSurPiece", id, "suppression", `  ${"y".repeat(limite)}  `);
    assert.equal((await faits(id))[0]?.note, "y".repeat(limite));
  });

  it("redemander ne réécrit rien : la première demande garde son motif", async () => {
    const id = await transmise("deja");
    await rpc("collab", "demanderSurPiece", id, "suppression", "Premier motif.");
    assert.deepEqual(await rpc("collab", "demanderSurPiece", id, "suppression", "Second motif."), {
      dejaDemandee: true,
    });
    assert.deepEqual(await faits(id), [
      { objet: "suppression", fait: "demandee", note: "Premier motif." },
    ]);
  });

  it("un rappel garde son appel à deux arguments : le motif y est facultatif", async () => {
    const sans = await transmise("rappel-sans");
    assert.deepEqual(await rpc("collab", "demanderSurPiece", sans, "rappel"), {
      dejaDemandee: false,
    });
    assert.deepEqual(await faits(sans), [{ objet: "rappel", fait: "demandee", note: null }]);

    const avec = await transmise("rappel-avec");
    await rpc("collab", "demanderSurPiece", avec, "rappel", " Je dois la corriger. ");
    assert.deepEqual(await faits(avec), [
      { objet: "rappel", fait: "demandee", note: "Je dois la corriger." },
    ]);

    const trop = await transmise("rappel-trop");
    await assert.rejects(
      rpc("collab", "demanderSurPiece", trop, "rappel", "z".repeat(limite + 1)),
      (e: { message?: string }) => e.message === "refus.piece.motif_trop_long",
    );
  });

  it("les accès passent avant la forme : un tiers n'apprend rien sur le motif", async () => {
    const id = await transmise("tiers");
    await assert.rejects(
      rpcTiers("collab", "demanderSurPiece", id, "suppression"),
      (e: { code?: string; message?: string }) =>
        e.code === "42501" && e.message === "refus.introuvable.piece",
    );
    // Le cabinet ne demande pas la suppression d'une pièce de son client.
    await assert.rejects(
      rpcCab("collab", "demanderSurPiece", id, "suppression", "Motif du cabinet."),
      (e: { code?: string }) => e.code === "42501",
    );
    assert.deepEqual(await faits(id), []);
  });

  it("un tiers ne lit pas le motif d'une demande qui n'est pas la sienne", async () => {
    const id = await transmise("secret");
    await rpc("collab", "demanderSurPiece", id, "suppression", "Motif confidentiel.");
    const lu = (await rpcTiers("collab", "etatDesDemandes", id)) as unknown[];
    assert.deepEqual(lu, []);
    const histoire = (await rpcTiers("collab", "demandesDUnePiece", id)) as unknown[];
    assert.deepEqual(histoire, []);
  });

  it("la file du cabinet porte le motif de la demande qui l'attend, et lui seul", async () => {
    const avec = await transmise("file-avec");
    const sans = await transmise("file-sans");
    const rappel = await transmise("file-rappel");
    await rpc("collab", "demanderSurPiece", avec, "suppression", "Doublon de la facture 12.");
    await rpc("collab", "demanderSurPiece", rappel, "rappel");
    const file = (await rpcCab("supervision", "queue", cabinet)) as {
      pieceId: string;
      demandeEnAttente: string | null;
      demandeMotif?: string | null;
    }[];
    const de = (id: string) => file.find((r) => r.pieceId === id);
    assert.equal(de(avec)?.demandeEnAttente, "suppression");
    assert.equal(de(avec)?.demandeMotif, "Doublon de la facture 12.");
    assert.equal(de(rappel)?.demandeEnAttente, "rappel");
    assert.equal(de(rappel)?.demandeMotif, null, "un rappel sans motif n'en invente pas");
    assert.equal(de(sans)?.demandeEnAttente, null);
    assert.equal(de(sans)?.demandeMotif, null, "rien à trancher, rien à dire");

    // Tranchée, la demande n'attend plus : son motif ne reste pas affiché dans la file.
    await rpcCab("collab", "repondreSurPiece", avec, "suppression", false, "Déjà déclarée.");
    const apres = (await rpcCab("supervision", "queue", cabinet)) as {
      pieceId: string;
      demandeEnAttente: string | null;
      demandeMotif?: string | null;
    }[];
    const tranchee = apres.find((r) => r.pieceId === avec);
    assert.equal(tranchee?.demandeEnAttente, null);
    assert.equal(tranchee?.demandeMotif, null);
  });

  it("la réponse du cabinet n'efface pas le motif de la demande : l'histoire garde les deux", async () => {
    const id = await transmise("histoire");
    await rpc("collab", "demanderSurPiece", id, "suppression", "Doublon.");
    await rpcCab("collab", "repondreSurPiece", id, "suppression", false, "Déjà déclarée.");
    const histoire = (await rpcCab("collab", "demandesDUnePiece", id)) as {
      fait: string;
      note: string | null;
    }[];
    assert.deepEqual(
      histoire.map((h) => [h.fait, h.note]),
      [
        ["refusee", "Déjà déclarée."],
        ["demandee", "Doublon."],
      ],
    );
  });
});
