/**
 * Une pièce que le contrôle automatique n'a pas vue se contrôle par une personne, éprouvée sur la
 * vraie base.
 *
 * Le moteur tombe deux fois de suite sur une facture qu'un modèle a désignée : la lecture reste
 * utilisable, mais rien n'y est contrôlé. Elle le porte (`moteur.non_execute`), la tour l'apprend,
 * l'alerte se dit, et son écriture ne s'inscrit par aucune porte avant « J'ai contrôlé cette
 * pièce », dit par qui supervise le dossier.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { AlerteDeLecture } from "@malica/socle/alerte-de-lecture";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  type LigneDEssai,
  type SocieteDEssai,
} from "../../circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "../../db.ts";
import { creerAppelLocal, type AppelApi } from "../appel-local.ts";

import { complete, lecteurs } from "./lectures-d-essai.ts";
import { readPieceFlow } from "./read-flow.ts";

const REFUS = /refus\.ecriture\.piece_non_controlee/;

describe("une pièce non contrôlée se confirme", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;

  before(async () => {
    s = await monterUneSociete(`non-controlee-${Date.now()}`);
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  /** L'API réelle sous l'identité du client ; `enPanne` : les règles du moteur ne se lisent pas. */
  const apiDe = (enPanne: boolean): AppelApi => {
    const reelle = creerAppelLocal((t) => sousIdentiteDuServeur(s.gens.amel.id, t));
    return {
      rpc: async (depot, methode, args) => {
        if (enPanne && methode === "contexteSudoku") throw new TypeError("connexion coupée");
        return reelle.rpc(depot, methode, args);
      },
      contenu: async () => ({ octets: new Uint8Array([1, 2, 3]), type: "image/jpeg" }),
    };
  };
  const lire = (piece: string, enPanne: boolean) =>
    readPieceFlow(apiDe(enPanne), piece, lecteurs([() => complete("PP-OCR")]));
  /** Une facture lue pendant la panne du moteur, puis envoyée à la comptabilité. */
  const lueEnPanne = async () => {
    const piece = await s.deposer("amel", "entite");
    const rendu = await lire(piece, true);
    assert.ok(rendu.flags.some((f) => f.code === "moteur.non_execute"));
    await s.fait("amel", "collab.setPieceVis", piece, "partage");
    return piece;
  };
  const alerte = async (piece: string) =>
    (
      (await s.fait("expert", "supervision.queue", s.cabinet)) as Array<{
        pieceId: string;
        alerte: AlerteDeLecture | null;
      }>
    ).find((r) => r.pieceId === piece)?.alerte?.code ?? null;
  /** Ce que la liste de la société dit de la même pièce. */
  const alerteDeLaSociete = async (piece: string) =>
    (
      (await s.fait("amel", "capture.listAvecLecture", s.pme)) as Array<{
        id: string;
        alerte: AlerteDeLecture | null;
      }>
    ).find((r) => r.id === piece)?.alerte?.code ?? null;
  const aControler = async (piece: string) =>
    (
      (await s.fait("expert", "office.propositionDePiece", piece)) as {
        aControler?: boolean;
      }
    ).aControler === true;
  const aLaTour = async (piece: string) =>
    (
      await s.admin.query<{ ou: string; message: string; acteur: string }>(
        `select ou, message, acteur::text from audit.journal_client
          where tenant_id = $1 and message like '%' || $2 || '%'`,
        [s.pme, piece],
      )
    ).rows;
  /** Une lecture de plus, comme la relecture de nuit l'inscrit : la même, contrôlée ou non. */
  const relue = (piece: string, enPanne: boolean) =>
    s.admin.query(
      `insert into capture.extractions (tenant_id, piece_id, contract, payload, flags)
       select tenant_id, piece_id, contract, payload, $2::jsonb from capture.extractions
        where piece_id = $1 order by created_at desc limit 1`,
      [piece, JSON.stringify(enPanne ? [{ field: "moteur", code: "moteur.non_execute" }] : [])],
    );
  const ecriture = async (piece: string) =>
    (
      await s.admin.query<{ id: string }>(
        `select id from socle.ecritures where piece_id = $1 order by created_at desc limit 1`,
        [piece],
      )
    ).rows[0]!.id;
  const drapeau = async (piece: string) =>
    (
      await s.admin.query<{ oui: boolean }>(
        `select flags @> '[{"code":"moteur.non_execute"}]' as oui from capture.extractions
          where piece_id = $1 order by created_at desc limit 1`,
        [piece],
      )
    ).rows[0]!.oui;

  it("la lecture garde ses valeurs, porte la panne, et la tour l'apprend sans une valeur", async () => {
    const piece = await lueEnPanne();
    assert.equal(await drapeau(piece), true, "écrit avec la lecture");
    assert.equal(await alerte(piece), "non_controlee");
    assert.equal(await aControler(piece), true, "la fiche de la comptabilité le demande");
    const pannes = await aLaTour(piece);
    assert.equal(pannes.length, 1, "une ligne par lecture");
    assert.equal(pannes[0]!.ou, "lecture/moteur");
    assert.equal(pannes[0]!.acteur, s.gens.amel.id);
    assert.doesNotMatch(pannes[0]!.message, /ATLAS|1190|1000/, "aucune valeur lue");
  });

  it("la société voit aussi que sa pièce est à contrôler, jusqu'au contrôle de sa comptabilité", async () => {
    const piece = await lueEnPanne();
    assert.equal(await alerteDeLaSociete(piece), "non_controlee");
    await s.fait("expert", "office.confirmerLeControle", piece);
    assert.equal(await alerteDeLaSociete(piece), null);
  });

  it("aucune porte n'inscrit son écriture avant le contrôle d'une personne, puis elle passe", async () => {
    const piece = await lueEnPanne();
    await assert.rejects(s.priseEnCharge(piece), REFUS);
    // Ni un traitement de la base, sans personne : la garde est à l'inscription elle-même.
    const proposee = await ecriture(piece);
    await assert.rejects(
      s.admin.query(`update socle.ecritures set status = 'booked' where id = $1`, [proposee]),
      REFUS,
    );

    // Le client et son équipe ne le disent pas à la place de leur comptabilité.
    for (const qui of ["amel", "sami"] as const)
      await assert.rejects(
        s.fait(qui, "office.confirmerLeControle", piece),
        /refus\.(geste\.non_permis|introuvable)/,
      );
    await assert.rejects(s.priseEnCharge(piece), REFUS);

    await s.fait("expert", "office.confirmerLeControle", piece);
    assert.equal(await alerte(piece), null, "l'alerte est levée");
    assert.equal(await aControler(piece), false);
    await s.fait("expert", "office.book", await ecriture(piece));
    const faits = await s.admin.query<{ actor: string }>(
      `select actor::text from audit.event_log where object_id = $1 and action = 'piece.controlee'`,
      [piece],
    );
    assert.deepEqual(faits.rows, [{ actor: s.gens.expert.id }], "un fait daté, à son nom");
  });

  it("le contrôle vaut pour la lecture contrôlée : une autre lecture en panne le redemande", async () => {
    const piece = await lueEnPanne();
    await s.fait("expert", "office.confirmerLeControle", piece);
    await relue(piece, true);
    assert.equal(await alerte(piece), "non_controlee");
    await assert.rejects(s.priseEnCharge(piece), REFUS);
  });

  it("une relecture que le moteur contrôle lève l'alerte et le refus", async () => {
    const piece = await lueEnPanne();
    await relue(piece, false);
    assert.notEqual(await alerte(piece), "non_controlee");
    await s.priseEnCharge(piece);
  });

  it("une pièce contrôlée par le moteur s'inscrit comme avant, sans geste de plus", async () => {
    const piece = await s.deposer("amel", "entite");
    await lire(piece, false);
    await s.fait("amel", "collab.setPieceVis", piece, "partage");
    assert.deepEqual(await aLaTour(piece), []);
    await s.priseEnCharge(piece);
  });

  it("une facture non contrôlée ne s'offre pas au rapprochement d'un lot de lignes", async () => {
    const piece = await lueEnPanne();
    const lignes: LigneDEssai[] = [
      { account_code: "601", libelle: "Achat", debit: "100.000", credit: "0", tax_code: "EXO" },
      {
        account_code: "401",
        libelle: "Fournisseur",
        debit: "0",
        credit: "100.000",
        tax_code: null,
      },
    ];
    await assert.rejects(s.priseEnCharge(piece, lignes), REFUS);
    const ouvertes = async () =>
      JSON.stringify(await s.fait("expert", "banque.facturesOuvertes", s.pme)).includes(piece);
    assert.equal(await ouvertes(), false);
    await s.fait("expert", "office.confirmerLeControle", piece);
    await s.priseEnCharge(piece, lignes);
    assert.equal(await ouvertes(), true);
  });
});
