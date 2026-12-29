/** Une pièce envoyée hors de la file, dont le fichier n'arrive pas, ne reste pas vide. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const reseau = vi.hoisted(() => ({ depot: 201, appels: [] as string[] }));
vi.mock("@/lib/transport", () => ({
  transport: () => ({
    appeler: async () => {
      reseau.appels.push("contenu");
      return Response.json({ erreur: "refus.piece.type_de_contenu" }, { status: reseau.depot });
    },
    json: async (_chemin: string, init: { body: string }) => {
      const { methode } = JSON.parse(init.body) as { methode: string };
      reseau.appels.push(methode);
      return { resultat: methode === "enregistrer" ? { id: "p1", chemin: "c" } : true };
    },
  }),
}));

import { creerCaptureHttp } from "../capture";

const envoyer = () =>
  creerCaptureHttp().register({
    tenantId: "t",
    entityId: null,
    file: new File(["%PDF-"], "a.pdf", { type: "application/pdf" }),
    fileName: "a.pdf",
    source: "pdf",
    vis: "entite",
    idempotencyKey: "c1",
  });

describe("une pièce envoyée hors de la file", () => {
  beforeEach(() => {
    reseau.appels = [];
  });

  it("garde son identifiant quand son fichier arrive", async () => {
    reseau.depot = 201;
    await expect(envoyer()).resolves.toBe("p1");
    expect(reseau.appels).toEqual(["enregistrer", "contenu"]);
  });

  it("s'efface quand son fichier est refusé, et l'échec remonte", async () => {
    reseau.depot = 415;
    await expect(envoyer()).rejects.toThrow("refus.piece.type_de_contenu");
    expect(reseau.appels).toEqual(["enregistrer", "contenu", "supprimer"]);
  });
});
