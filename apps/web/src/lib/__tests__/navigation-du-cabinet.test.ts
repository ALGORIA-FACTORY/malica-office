/**
 * La carte de l'espace comptabilité (décision du dirigeant, 13 décembre 2026) : trois entrées,
 * leurs pages en onglets, Réglages en bas, et des pages qui suivent les droits du référentiel.
 */
import type { Droit } from "@malica/socle/ports/repositories";
import { MESSAGES } from "@malica/socle/messages";
import { describe, expect, it } from "vitest";

import {
  SECTIONS_DU_CABINET,
  adresseHorsDuRole,
  pageDeLAdresse,
  sectionsOuvertes,
} from "../navigation-du-cabinet";

const RESPONSABLE: Droit[] = [
  "cabinet.indicateurs",
  "cabinet.parametrer",
  "cabinet.equipe",
  "cabinet.abonnements",
];
const COLLABORATEUR: Droit[] = ["cabinet.indicateurs", "cabinet.parametrer"];
const ASSISTANT: Droit[] = [];

describe("la carte du cabinet", () => {
  it("trois entrées dans le rail, puis Réglages", () => {
    expect(SECTIONS_DU_CABINET.map((s) => s.key)).toEqual([
      "quotidien",
      "dossiers",
      "cabinet",
      "reglages",
    ]);
  });

  it("chaque libellé existe dans les trois langues", () => {
    const cles = SECTIONS_DU_CABINET.flatMap((s) => [s.label, ...s.pages.map((p) => p.label)]);
    for (const langue of ["fr", "en", "ar"] as const) {
      for (const cle of cles) expect(MESSAGES[langue][cle], `${langue} ${cle}`).toBeTruthy();
    }
  });

  it("une adresse appartient à une seule page, sous-adresses comprises", () => {
    expect(pageDeLAdresse("/cabinet")?.page.to).toBe("/cabinet");
    expect(pageDeLAdresse("/cabinet/piece/abc")?.page.to).toBe("/cabinet/pieces");
    expect(pageDeLAdresse("/cabinet/facture/f")?.page.to).toBe("/cabinet/honoraires");
    expect(pageDeLAdresse("/cabinet/dossier/x")?.page.to).toBe("/cabinet/clients");
    expect(pageDeLAdresse("/cabinet/rapprochement")?.page.to).toBe("/cabinet/journal");
    expect(pageDeLAdresse("/cabinet/rapprochement")?.section.key).toBe("dossiers");
    expect(pageDeLAdresse("/cabinet/plan/")?.section.key).toBe("reglages");
    expect(pageDeLAdresse("/cabinet/regles")?.page.to).toBe("/cabinet/regles");
    expect(pageDeLAdresse("/cabinet/inconnue")).toBeNull();
  });

  it("le responsable voit tout ; le collaborateur ni l'équipe ni les abonnements", () => {
    const pages = (d: Droit[]) => sectionsOuvertes(d).flatMap((s) => s.pages.map((p) => p.to));
    expect(pages(RESPONSABLE)).toEqual(
      SECTIONS_DU_CABINET.flatMap((s) => s.pages.map((p) => p.to)),
    );
    expect(pages(COLLABORATEUR)).toContain("/cabinet/plan");
    expect(pages(COLLABORATEUR)).not.toContain("/cabinet/roles");
    expect(adresseHorsDuRole("/cabinet/roles", COLLABORATEUR)).toBe(true);
    expect(adresseHorsDuRole("/cabinet/payer/1", COLLABORATEUR)).toBe(true);
    expect(adresseHorsDuRole("/cabinet/payer/1", RESPONSABLE)).toBe(false);
  });

  it("les honoraires s'ouvrent à qui l'expert délègue la facturation ou l'encaissement", () => {
    expect(adresseHorsDuRole("/cabinet/honoraires", COLLABORATEUR)).toBe(true);
    for (const droit of ["honoraires.facturer", "honoraires.encaisser"] as const) {
      expect(adresseHorsDuRole("/cabinet/honoraires", [...COLLABORATEUR, droit])).toBe(false);
      expect(adresseHorsDuRole("/cabinet/facture/f", [...ASSISTANT, droit])).toBe(false);
      // La facture Malica et les abonnements restent au responsable.
      expect(adresseHorsDuRole("/cabinet/abonnements", [...COLLABORATEUR, droit])).toBe(true);
      expect(adresseHorsDuRole("/cabinet/payer/1", [...COLLABORATEUR, droit])).toBe(true);
    }
  });

  it("l'assistant : Au quotidien, Dossiers, et dans Réglages son seul profil", () => {
    expect(sectionsOuvertes(ASSISTANT).map((s) => s.key)).toEqual([
      "quotidien",
      "dossiers",
      "reglages",
    ]);
    expect(
      sectionsOuvertes(ASSISTANT)
        .find((s) => s.key === "reglages")
        ?.pages.map((p) => p.to),
    ).toEqual(["/cabinet/profil"]);
    expect(adresseHorsDuRole("/cabinet/profil", ASSISTANT)).toBe(false);
    expect(adresseHorsDuRole("/cabinet/pilotage", ASSISTANT)).toBe(true);
    expect(adresseHorsDuRole("/cabinet/reglages", ASSISTANT)).toBe(true);
    expect(adresseHorsDuRole("/cabinet/calendrier", ASSISTANT)).toBe(true);
    expect(adresseHorsDuRole("/cabinet/bibliotheque", ASSISTANT)).toBe(false);
    // Le verrou ne ferme que ce qu'il sait nommer.
    expect(adresseHorsDuRole("/cabinet/inconnue", ASSISTANT)).toBe(false);
  });
});
