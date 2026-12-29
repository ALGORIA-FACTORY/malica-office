/**
 * Classer sans écriture ou retourner au client : le dernier geste du cabinet fait foi, et tous
 * les écrans le disent (29 décembre 2026).
 *
 * Le classement et le retour s'ignoraient. Une pièce classée puis retournée restait « Prise en
 * charge » sur sa fiche et « Retour » dans la liste ; une pièce retournée puis classée gardait
 * son statut de retour, et le cabinet ne pouvait plus la retourner (« déjà chez le client »).
 *
 * Chaque geste passe par la vraie porte, dans sa propre transaction ; la liste, la fiche, la
 * carte du retour et la file du cabinet sont relues après chacun.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import type { PieceDossier, PieceLue } from "@malica/socle/ports/repositories";
import { statutCabinet, statutDuCircuit } from "@malica/socle/statut-d-envoi";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

describe("le dernier geste du cabinet fait foi", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let sansEcriture: string;
  let piece: string;

  before(async () => {
    s = await monterUneSociete(`dernier-geste-${Date.now()}`);
    const { rows } = await s.admin.query<{ code: string }>(
      `select code from ref.document_types
        where not porte_ecriture and (propose_a_la_capture or propose_en_correction)
        order by code limit 1`,
    );
    sansEcriture = rows[0]!.code;
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  beforeEach(async () => {
    piece = await s.deposer("amel", "entite");
    await s.lire("amel", piece);
    await s.fait("amel", "collab.envoyer", piece);
  });

  const classer = () => s.fait("expert", "supervision.classerSansEcriture", piece, sansEcriture);
  const retourner = () =>
    s.fait("expert", "supervision.retourner", {
      pieceId: piece,
      motifId: s.motifs["hors_exercice"],
      note: "La date ?",
    });

  /** Ce que chacun lit de la pièce, écran par écran. */
  const lue = async () => {
    const dossier = (await s.fait("amel", "capture.dossier", piece)) as PieceDossier;
    const [lot] = (await s.fait("amel", "capture.listAvecLectureDesSocietes", [s.pme])) as Array<{
      pieces: PieceLue[];
    }>;
    const ligne = lot!.pieces.find((p) => p.id === piece)!;
    const file = (await s.fait("expert", "supervision.queue", s.cabinet, s.pme)) as Array<{
      pieceId: string;
      statut: string;
    }>;
    return {
      fiche: statutDuCircuit({ ...dossier.piece, suivi: dossier.suivi, circuit: dossier.circuit })
        .statut,
      liste: statutDuCircuit(ligne).statut,
      file: file.find((p) => p.pieceId === piece)?.statut,
      cabinet: statutCabinet({ status: dossier.piece.status, suivi: dossier.suivi }),
      statut: dossier.piece.status,
      carteDuRetour: (await s.fait("amel", "capture.retourDeLaPiece", piece, "fr")) !== null,
    };
  };

  const CLASSEE = {
    fiche: "prise_en_charge",
    liste: "prise_en_charge",
    file: "classee",
    cabinet: "classee",
    statut: "lue",
    carteDuRetour: false,
  };
  const RETOURNEE = {
    fiche: "retour",
    liste: "retour",
    file: "retournee",
    cabinet: "retournee",
    statut: "retournee",
    carteDuRetour: true,
  };

  it("classée : la liste et la fiche disent toutes deux « Prise en charge »", async () => {
    await classer();
    assert.deepEqual(await lue(), CLASSEE);
  });

  it("classée puis retournée : elle est chez le client, qui lit le motif", async () => {
    await classer();
    await retourner();
    assert.deepEqual(await lue(), RETOURNEE);
  });

  it("retournée puis classée : le retour est clos, un fait le dit", async () => {
    await retourner();
    await classer();
    assert.deepEqual(await lue(), CLASSEE);
    const { rows } = await s.admin.query(
      `select 1 from audit.event_log where action = 'piece.retour_clos' and object_id = $1`,
      [piece],
    );
    assert.equal(rows.length, 1, "la clôture du retour est au journal");
  });

  it("retournée, classée, puis retournée de nouveau : la porte ne dit plus « déjà »", async () => {
    await retourner();
    await assert.rejects(retourner(), /refus\.retour\.deja/, "deux retours de suite : refusé");
    await classer();
    await retourner();
    assert.deepEqual(await lue(), RETOURNEE);
  });

  it("classée, retournée, renvoyée : l'ancien classement ne revit pas", async () => {
    await classer();
    await retourner();
    await s.fait("amel", "capture.renvoyer", piece);
    const l = await lue();
    assert.equal(l.carteDuRetour, false);
    assert.equal(l.fiche, l.liste);
    assert.notEqual(l.fiche, "prise_en_charge", "elle attend de nouveau le cabinet");
    assert.notEqual(l.cabinet, "classee");
  });
});
