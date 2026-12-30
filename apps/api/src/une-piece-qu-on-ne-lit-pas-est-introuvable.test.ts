/**
 * Une pièce qu'on ne lit pas est introuvable, comme une pièce qui n'existe pas.
 *
 * Les gestes de la comptabilité sur une pièce répondent « introuvable » dans les deux cas, avant
 * toute autre raison. Qui lit la pièce sans la superviser garde la réponse précise : le geste est
 * réservé à la supervision.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-piece-qu-on-ne-lit-pas-est-introuvable.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import { creerCompte } from "./auth.ts";
import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { introuvableLisible, refusLisible } from "./refus.ts";
import { executerRpc } from "./rpc.ts";

describe("une pièce qu'on ne lit pas est introuvable", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `introuvable-${Date.now()}`;
  let s: SocieteDEssai;
  let etranger = "";
  let piece = "";

  /** Ce que l'écran reçoit d'un refus : son code et sa clé. */
  const refusDe = async (qui: string, depot: string, methode: string, args: unknown[]) => {
    let refus: { code: string | undefined; introuvable: unknown; dit: unknown } | null = null;
    await sousIdentiteDuServeur(qui, (db) => executerRpc(db, { depot, methode, args })).catch(
      (e: Error & { code?: string }) => {
        refus = { code: e.code, introuvable: introuvableLisible(e), dit: refusLisible(e) };
      },
    );
    return refus;
  };

  /** Les gestes de la comptabilité sur une pièce, tels que l'écran les appelle. */
  const GESTES: ReadonlyArray<
    readonly [dit: string, depot: string, methode: string, args: (piece: string) => unknown[]]
  > = [
    ["valider", "office", "valider", (id) => [id]],
    ["trancher le sens", "office", "trancherLeSens", (id) => [id, "facture_achat"]],
    [
      "régler un doute de lecture",
      "office",
      "reglerUnDouteDeLecture",
      (id) => [id, "issuer", "Fournisseur Essai"],
    ],
    [
      "retourner",
      "supervision",
      "retourner",
      (id) => [{ pieceId: id, motifId: s.motifs["montant_incoherent"], note: "À reprendre." }],
    ],
  ];

  before(async () => {
    s = await monterUneSociete(marque);
    const intrus = await creerCompte(`${marque}-etranger@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(intrus);
    etranger = intrus.id;
    piece = await s.deposer("sami", "entite");
    await s.lire("sami", piece);
    await s.fait("sami", "collab.envoyer", piece);
    await s.fait("amel", "collab.envoyer", piece);
  });

  after(async () => {
    await s?.fermer();
    await fermerLePool();
  });

  for (const [dit, depot, methode, args] of GESTES) {
    it(`${dit} : une pièce d'un autre dossier et une pièce inconnue ont la même réponse`, async () => {
      const inconnue = await refusDe(etranger, depot, methode, args(randomUUID()));
      assert.equal(
        (inconnue as { introuvable?: string } | null)?.introuvable,
        "refus.introuvable.piece",
      );
      assert.deepEqual(await refusDe(etranger, depot, methode, args(piece)), inconnue);
    });

    it(`${dit} : dans la société, qui lit la pièce sait que le geste est réservé à la supervision`, async () => {
      for (const qui of ["amel", "sami"] as const) {
        const refus = await refusDe(s.gens[qui].id, depot, methode, args(piece));
        assert.equal(
          (refus as { dit?: string } | null)?.dit,
          "refus.supervision.reservee",
          `${qui} lit la pièce`,
        );
      }
      // Sonia est de la société, mais la pièce d'un collègue ne lui est pas ouverte.
      const refus = await refusDe(s.gens.sonia.id, depot, methode, args(piece));
      assert.equal(
        (refus as { introuvable?: string } | null)?.introuvable,
        "refus.introuvable.piece",
      );
    });
  }

  it("dire ce que la comptabilité a corrigé : la même règle", async () => {
    const dire = async (qui: string, id: string) => {
      try {
        await sousIdentite(qui, (db) =>
          db.query("select public.piece_corrections_du_cabinet_dire($1)", [id]),
        );
        return null;
      } catch (e) {
        return `${(e as { code: string }).code} ${(e as Error).message}`;
      }
    };
    assert.equal(await dire(etranger, randomUUID()), "42501 refus.introuvable.piece");
    assert.equal(await dire(etranger, piece), "42501 refus.introuvable.piece");
    assert.equal(await dire(s.gens.amel.id, piece), "42501 refus.piece.cabinet_seulement");
    assert.equal(await dire(s.gens.expert.id, piece), null);
  });

  it("décider d'une question de conseil : une question d'un autre cabinet est inconnue", async () => {
    const { rows } = await s.admin.query<{ id: string }>(
      `insert into agents.arbitrages (tenant_id, cabinet_tenant_id, question, reponse_proposee, certitude)
       values ($1, $2, 'Une question ?', 'Une réponse.', 0.5) returning id`,
      [s.pme, s.cabinet],
    );
    const decider = (id: string) =>
      sousIdentite(etranger, (db) =>
        db.query("select public.arbitrage_decider($1, 'ecartee', null, null, null)", [id]),
      ).then(
        () => null,
        (e: Error & { code?: string }) => `${e.code} ${e.message}`,
      );
    const inconnue = await decider(randomUUID());
    assert.equal(inconnue, "42501 refus.introuvable.arbitrage");
    assert.equal(await decider(rows[0]!.id), inconnue);
  });

  it("la comptabilité du dossier garde ses gestes", async () => {
    await s.fait("expert", "office.reglerUnDouteDeLecture", piece, "issuer", "Fournisseur Essai");
    await s.fait("expert", "office.trancherLeSens", piece, "facture_achat");
    await s.fait("expert", "supervision.retourner", {
      pieceId: piece,
      motifId: s.motifs["montant_incoherent"],
      note: "À reprendre.",
    });
    const { rows } = await s.admin.query<{ status: string }>(
      "select status from capture.pieces where id = $1",
      [piece],
    );
    assert.equal(rows[0]!.status, "retournee");
  });
});
