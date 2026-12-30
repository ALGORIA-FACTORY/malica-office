/**
 * Recette du 27 novembre 2026 (UX-23) : la montée Premium et la demande de descente arrivaient chez le cabinet sous
 * « Un événement du dossier. », sans dire quoi. Chaque genre d'abonnement que la base pose pour un dossier a sa phrase,
 * dans les trois langues, et aucune n'est la phrase générique.
 */
import { MESSAGES } from "@malica/socle/messages";
import { describe, expect, it } from "vitest";

import { PHRASE_DU_GENRE_DU_CABINET } from "../phrase-du-genre-du-cabinet";

const GENRES_D_ABONNEMENT = [
  "acces.propose",
  "acces.accepte",
  "acces.refuse",
  "acces.repris",
  "acces.monte",
  "acces.arrete",
  "acces.descente_demandee",
  "acces.descente_acceptee",
  "acces.descente_refusee",
  "abonnement.resiliation_programmee.cabinet",
  "abonnement.resiliation_annulee.cabinet",
  "abonnement.resilie.cabinet",
] as const;

/** Ce que la base adresse au cabinet sur ses factures, ses relevés et les tarifs. */
const GENRES_DE_SA_FACTURATION = [
  "facture.emise.cabinet",
  "facture.reglee.cabinet",
  "paiement.recu.cabinet",
  "paiement.rembourse.cabinet",
  "facture.avoir.cabinet",
  "releve.cabinet",
  "releve.bloque",
  "releve.suspension_proche",
  "releve.suspendu",
  "grille.changement",
] as const;

describe.each([
  ["d'abonnement a sa phrase chez le cabinet (UX-23)", GENRES_D_ABONNEMENT],
  ["de sa facturation a sa phrase chez le cabinet", GENRES_DE_SA_FACTURATION],
] as const)("chaque genre %s", (_titre, genres) => {
  it.each(genres)("%s : une phrase propre, en fr, en et ar", (genre) => {
    const cle = PHRASE_DU_GENRE_DU_CABINET[genre];
    expect(cle, `genre ${genre} sans phrase`).toBeDefined();
    expect(cle).not.toBe("cab.notif.kind.autre");
    for (const l of ["fr", "en", "ar"] as const) {
      const dict = MESSAGES[l] as Record<string, string>;
      expect(dict[cle!]?.trim(), `${l} : ${cle}`).toBeTruthy();
    }
    expect((MESSAGES.ar as Record<string, string>)[cle!]).not.toBe(
      (MESSAGES.fr as Record<string, string>)[cle!],
    );
  });
});
