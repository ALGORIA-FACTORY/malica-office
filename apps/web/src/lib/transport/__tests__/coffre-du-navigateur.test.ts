// @vitest-environment jsdom
/** Le coffre du navigateur : aucun jeton dans le stockage de la page, une marque de déconnexion oui. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { coffreDuNavigateur } from "../jetons";

describe("le coffre du navigateur", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("ne confie aucun jeton au stockage de la page", async () => {
    const coffre = coffreDuNavigateur();
    await coffre.ecrire("jeton-long");
    await coffre.ecrireProchain("jeton-prochain");
    expect(JSON.stringify({ ...window.localStorage })).not.toContain("jeton");
  });

  it("retient au rechargement qu'une session attend d'être fermée, puis l'oublie", async () => {
    await coffreDuNavigateur().ecrireFermetures(["cookie"]);
    expect(await coffreDuNavigateur().lireFermetures()).toEqual(["cookie"]);
    await coffreDuNavigateur().ecrireFermetures([]);
    expect(window.localStorage).toHaveLength(0);
  });

  it("stockage plein ou refusé : la marque tient le temps de la page", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("plein", "QuotaExceededError");
    });
    await coffreDuNavigateur().ecrireFermetures(["cookie"]);
    expect(await coffreDuNavigateur().lireFermetures()).toEqual(["cookie"]);
    await coffreDuNavigateur().ecrireFermetures([]);
    expect(await coffreDuNavigateur().lireFermetures()).toEqual([]);
  });

  it("une marque illisible ne bloque personne", async () => {
    window.localStorage.setItem("malica.sessions-a-fermer", "{coupé");
    expect(await coffreDuNavigateur().lireFermetures()).toEqual([]);
  });
});
