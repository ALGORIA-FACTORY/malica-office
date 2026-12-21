/**
 * Ce que la coque dit d'elle : hors de toute coque, un navigateur qui se
 * présente comme tel, avec la version du dépôt.
 */
import { afterEach, describe, expect, it } from "vitest";

import { coque, estNatif, versionClient } from "../coque";

const global = globalThis as { Capacitor?: unknown };

describe("la coque, vue d'un navigateur", () => {
  afterEach(() => {
    delete global.Capacitor;
  });

  it("n'est pas native sans le pont de Capacitor", () => {
    expect(estNatif()).toBe(false);
  });

  it("est native quand la coque pose son pont, et seulement alors", () => {
    global.Capacitor = { isNativePlatform: () => true };
    expect(estNatif()).toBe(true);
    global.Capacitor = { isNativePlatform: () => false };
    expect(estNatif()).toBe(false);
  });

  it("se présente comme un client web, avec une version de la forme attendue par l'API", () => {
    expect(versionClient()).toMatch(/^web\/\d+(\.\d+)*$/);
  });

  it("n'a pas de mise à jour en vol ni d'écran de lancement, et ne s'en plaint pas", async () => {
    await expect(coque().misesAJour.suivreLeCanal("pilote")).resolves.toBeUndefined();
    await expect(coque().demarrage.pret()).resolves.toBeUndefined();
    await expect(coque().misesAJour.proposerLaVersionDuMagasin()).resolves.toBeUndefined();
  });

  it("n'a ni partage entrant ni raccourci d'icône, et ses auditeurs se retirent sans bruit", async () => {
    const sansPartage = coque().entrees.surPartage(() => undefined);
    const sansRaccourci = coque().entrees.surRaccourci(() => undefined);
    expect(() => {
      sansPartage();
      sansRaccourci();
    }).not.toThrow();
    await expect(
      coque().entrees.poserLesRaccourcis({
        photo: { titre: "Photographier", detail: "Photographier une pièce" },
        pdf: { titre: "Déposer un PDF", detail: "Déposer une facture en PDF" },
      }),
    ).resolves.toBeUndefined();
  });
});
