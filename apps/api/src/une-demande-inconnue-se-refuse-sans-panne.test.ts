/**
 * Une saisie hors forme, un objet inconnu ou une fonction éteinte se refusent par leur clé : ni
 * « erreur interne », ni refus sans explication. Chaque appel passe par la porte d'un navigateur.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { creerCompte } from "./auth.ts";
import { fermerLePool, sousIdentite } from "./db.ts";
import { introuvableLisible, refusLisible } from "./refus.ts";
import { executerRpc } from "./rpc.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);
const NEANT = "00000000-0000-4000-8000-000000000000";
const MAL_FORMEE = "refus.saisie.mal_formee";
const LA_SOCIETE = "la société de l'appelant";

const APPELS: readonly [depot: string, methode: string, args: unknown[], attendu: string][] = [
  ["collab", "markAllRead", [null], MAL_FORMEE],
  ["fabrique", "piecesLuesParRecette", [null], MAL_FORMEE],
  ["fabrique", "qualifierUnExemple", [null], MAL_FORMEE],
  ["fabrique", "promouvoir", [null], MAL_FORMEE],
  ["journal", "consignerHorsDossier", [null], MAL_FORMEE],
  ["signalements", "deposer", [null], MAL_FORMEE],
  ["identite", "mandatsProposesDesSocietes", [["pas un identifiant"]], MAL_FORMEE],
  ["identite", "ecrireCoteDuPlus", ["au milieu"], MAL_FORMEE],
  ["supervision", "indicateurs", [NEANT, 1], MAL_FORMEE],
  ["fabrique", "codesDuReferentiel", [NEANT], "refus.introuvable.dossier"],
  ["fabrique", "evaluerUneVersion", [NEANT, NEANT], "refus.introuvable.recette"],
  ["referentiel", "fiscalCharges", [NEANT, "fr", "2026-06-15"], "refus.introuvable"],
  ["referentiel", "socleParams", [NEANT], "refus.introuvable"],
  ["facturation", "simulerPaiement", [NEANT, "paye"], "refus.paiement.simulateur_ferme"],
  ["capture", "supprimer", [NEANT, true], "refus.geste.non_permis"],
  ["journalDuJour", "lire", [LA_SOCIETE, null, "15/06/2026", "fr"], "refus.moteur.date_illisible"],
];

describe("une demande inconnue se refuse sans panne", { skip: !BASE_CONFIGUREE }, () => {
  let moi = "";
  let societe = "";

  before(async () => {
    const compte = await creerCompte(
      `demande-${Date.now()}@essai.local`,
      "MotDePasseTresLong2026!",
    );
    assert.ok(compte);
    moi = compte.id;
    societe = await sousIdentite(moi, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', null, 'TN', 'TND') as id`,
        [`ESSAI DEMANDE ${Date.now()}`],
      );
      return rows[0]!.id;
    });
  });

  after(async () => {
    await fermerLePool();
  });

  for (const [depot, methode, args, attendu] of APPELS) {
    it(`${depot}.${methode} dit « ${attendu} »`, async () => {
      const vrais = args.map((a) => (a === LA_SOCIETE ? societe : a));
      await assert.rejects(
        sousIdentite(moi, (db) => executerRpc(db, { depot, methode, args: vrais }, "client")),
        (e: unknown) => {
          assert.equal(introuvableLisible(e) ?? refusLisible(e), attendu, String(e));
          return true;
        },
      );
    });
  }
});
