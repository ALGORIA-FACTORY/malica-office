/**
 * Le mois de TVA d'une pièce suit l'exigibilité (réglage `mois_tva.date`,
 * choix du CEO du 31 octobre 2026, appliqué le 11 novembre 2026).
 *
 * Un service se déclare à sa réalisation (présumée à la date de la facture),
 * ou à l'encaissement s'il est antérieur ; un bien à sa livraison (la date de
 * la facture). Un achat suit la vente du fournisseur. Ce qui ne se prouve
 * pas — la nature, un encaissement partiel — garde la date de la facture et
 * porte une réserve nommée. L'option `date_facture_alerte` garde la date de
 * la facture et alerte.
 *
 * Toutes ces épreuves échouaient avant : une pièce pesait dans le mois de sa
 * facture, sans réserve, quelle que soit l'option.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-mois-de-tva-suit-l-exigibilite.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { creerCompte } from "./auth.ts";
import { sousIdentite } from "./db.ts";
import {
  AVANT,
  BASE_CONFIGUREE,
  FACTURE,
  MOT_DE_PASSE,
  ouvrirLesDossiersATva,
} from "./dossier-a-tva-d-essai.ts";
import { jourDEssai } from "./scan/lecture-d-essai.ts";

describe("le mois de TVA suit l'exigibilité", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  const monter = () => essais.monter();

  const dans = (lus: Array<{ pieceId: string }>, id: string) => lus.some((x) => x.pieceId === id);

  before(async () => {
    essais = await ouvrirLesDossiersATva("mois-tva");
  });
  after(() => essais.fermer());

  it("chaque nature du pack dit son exigibilité ; services et biens ne se confondent pas", async () => {
    const { rows } = await essais.admin.query<{ code: string; exigibilite: string }>(
      `select code, exigibilite from ref.natures_de_vente
        where pack_version_id = $1 and valid_to is null order by rang`,
      [essais.packId],
    );
    assert.ok(rows.length > 0);
    assert.deepEqual(
      new Set(rows.map((r) => r.exigibilite)),
      new Set(["livraison", "encaissement"]),
    );
  });

  it("une prestation encaissée avant le mois de sa facture se déclare au mois de l'encaissement, des deux côtés", async () => {
    const s = await monter();
    const id = await s.piece("facture_vente", "Prestation de maintenance");
    await s.regler(id, null);
    // Encaissée en entier dans un seul mois : aucune réserve.
    assert.deepEqual(await s.reservesDuMois(id), []);
    await s.valider(id);
    const avant = await s.transmis(AVANT);
    assert.deepEqual(
      avant.filter((x) => x.pieceId === id).map((x) => x.imputeeLe),
      [AVANT.le],
    );
    assert.ok(!dans(await s.transmis(FACTURE), id));
    assert.ok(dans(await s.inscrits(AVANT), id));
    assert.ok(!dans(await s.inscrits(FACTURE), id));
  });

  it("une marchandise encaissée d'avance reste au mois de sa facture", async () => {
    const s = await monter();
    const id = await s.piece("facture_vente", "Ramettes de papier");
    await s.regler(id, null);
    assert.deepEqual(await s.reservesDuMois(id), []);
    await s.valider(id);
    assert.ok(dans(await s.transmis(FACTURE), id));
    assert.ok(!dans(await s.transmis(AVANT), id));
    assert.ok(dans(await s.inscrits(FACTURE), id));
  });

  it("un service acheté et payé d'avance : la déduction suit l'exigibilité chez le fournisseur", async () => {
    const s = await monter();
    const id = await s.piece("facture_achat", "Honoraires de conseil");
    await s.regler(id, null);
    await s.valider(id);
    assert.ok(dans(await s.transmis(AVANT), id));
    assert.ok(!dans(await s.transmis(FACTURE), id));
    assert.ok(dans(await s.inscrits(AVANT), id));
  });

  it("un service payé après sa facture reste au mois de la facture (la réalisation), sans réserve", async () => {
    const s = await monter();
    const id = await s.piece("facture_vente", "Prestation de maintenance");
    assert.deepEqual(await s.reservesDuMois(id), []);
    await s.valider(id);
    // le lendemain de la facture : dans son mois, et jamais dans le futur
    await s.regler(id, null, jourDEssai(1));
    assert.ok(dans(await s.transmis(FACTURE), id));
  });

  it("une nature indécidable, un encaissement partiel : la date de la facture, et la réserve qui le dit", async () => {
    const s = await monter();
    const inconnue = await s.piece("facture_achat", "Article XQZ");
    await s.regler(inconnue, null);
    assert.deepEqual(await s.reservesDuMois(inconnue), [["nature_indecidable", ["Article XQZ"]]]);
    // Le compte de la charge se choisit ; la réserve de TVA, elle, reste dite.
    await s.classer(inconnue, "MARCHANDISES");
    await s.valider(inconnue);
    assert.ok(dans(await s.transmis(FACTURE), inconnue));

    const partiel = await s.piece("facture_vente", "Prestation de maintenance");
    await s.regler(partiel, 100_000);
    assert.deepEqual(await s.reservesDuMois(partiel), [["encaissement_partiel", []]]);
    await s.valider(partiel);
    assert.ok(dans(await s.transmis(FACTURE), partiel));
    assert.ok(!dans(await s.transmis(AVANT), partiel));
  });

  it("la nature choisie à la main déplace le mois de TVA d'une vente, des deux côtés", async () => {
    const s = await monter();
    const id = await s.piece("facture_vente", "Article XQZ");
    await s.regler(id, null);
    assert.deepEqual(await s.reservesDuMois(id), [["nature_indecidable", ["Article XQZ"]]]);
    assert.ok(dans(await s.transmis(FACTURE), id));

    // Une prestation, encaissée avant sa facture : le mois de l'encaissement, sans réserve.
    await s.choisir(id, "Article XQZ", "prestations", true);
    assert.deepEqual(await s.reservesDuMois(id), []);
    assert.ok(dans(await s.transmis(AVANT), id));
    assert.ok(!dans(await s.transmis(FACTURE), id));
    // Une marchandise : retour au mois de la facture. La dernière décision fait foi.
    await s.choisir(id, "Article XQZ", "marchandises", true);
    assert.ok(dans(await s.transmis(FACTURE), id));
    // Le choix l'emporte sur ce que le référentiel reconnaît.
    const reconnue = await s.piece("facture_vente", "Prestation de maintenance");
    await s.regler(reconnue, null);
    await s.choisir(reconnue, "Prestation de maintenance", "marchandises");
    assert.ok(dans(await s.transmis(FACTURE), reconnue));
    await s.valider(reconnue);
    assert.ok(dans(await s.inscrits(FACTURE), reconnue));
    assert.ok(!dans(await s.inscrits(AVANT), reconnue));
  });

  it("l'habitude d'un article vaut pour la vente suivante, jamais pour une vente déjà inscrite", async () => {
    const s = await monter();
    const premiere = await s.piece("facture_vente", "Article XQZ");
    await s.choisir(premiere, "Article XQZ", "prestations", true);
    const suivante = await s.piece("facture_vente", "ARTICLE  xqz");
    await s.regler(suivante, null);
    assert.deepEqual(await s.reservesDuMois(suivante), []);
    await s.valider(suivante);
    assert.ok(dans(await s.inscrits(AVANT), suivante));

    // L'habitude change ensuite : la vente inscrite ne quitte pas son mois.
    const autre = await s.piece("facture_vente", "Article XQZ");
    await s.choisir(autre, "Article XQZ", "marchandises", true);
    for (const lire of [s.transmis, s.inscrits]) {
      assert.ok(dans(await lire(AVANT), suivante));
      assert.ok(!dans(await lire(FACTURE), suivante));
    }
    // Un achat du même article ne suit pas l'habitude de nos ventes.
    const achat = await s.piece("facture_achat", "Article XQZ");
    await s.regler(achat, null);
    assert.deepEqual(await s.reservesDuMois(achat), [["nature_indecidable", ["Article XQZ"]]]);
  });

  it("l'option « date de facture » garde le mois de la facture, et alerte quand l'encaissement le précède", async () => {
    const s = await monter();
    await s.arreter("date_facture_alerte");
    // Sans encaissement antérieur, rien à dire.
    const sansAvance = await s.piece("facture_vente", "Prestation de maintenance");
    assert.deepEqual(await s.reservesDuMois(sansAvance), []);
    const id = await s.piece("facture_vente", "Prestation de maintenance");
    await s.regler(id, null);
    assert.deepEqual(await s.reservesDuMois(id), [["exigibilite_anterieure", []]]);
    await s.valider(id);
    assert.ok(dans(await s.transmis(FACTURE), id));
    assert.ok(!dans(await s.transmis(AVANT), id));
  });

  // Revue de #163 (P1) : l'option se lisait à la FIN de la fenêtre demandée.
  // Changée le 1er septembre, entre l'encaissement (août) et la facture
  // (septembre), elle rangeait la pièce dans les deux mois — ou dans aucun.
  for (const [avant, depuis] of [
    ["exigibilite_calculee", "date_facture_alerte"],
    ["date_facture_alerte", "exigibilite_calculee"],
  ] as const)
    it(`l'option changée entre l'encaissement et la facture (${avant} → ${depuis}) : un seul mois, celui de l'option au jour de la facture`, async () => {
      const s = await monter();
      await s.arreter(avant);
      await s.arreter(depuis, FACTURE.du);
      const id = await s.piece("facture_vente", "Prestation de maintenance");
      await s.regler(id, null);
      await s.valider(id);
      const attendu = depuis === "exigibilite_calculee" ? AVANT : FACTURE;
      for (const lire of [s.transmis, s.inscrits])
        assert.deepEqual(
          [dans(await lire(AVANT), id), dans(await lire(FACTURE), id)],
          [attendu === AVANT, attendu === FACTURE],
        );
    });

  it("l'historique du réglage ne se lit pas hors du dossier, pas même ses dates", async () => {
    const s = await monter();
    await s.arreter("date_facture_alerte");
    const etranger = await creerCompte(`etranger-${essais.marque}@essai.local`, MOT_DE_PASSE);
    assert.ok(etranger);
    await assert.rejects(
      sousIdentite(etranger.id, (db) =>
        db.query(`select * from app.historique_du_mois_de_tva($1, 'mois_tva.date')`, [s.pme]),
      ),
      /refus\.reglage_comptable\.droits/,
    );
  });
});
