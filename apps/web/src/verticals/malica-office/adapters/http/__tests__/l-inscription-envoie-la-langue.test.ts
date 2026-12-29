/**
 * La langue de l'écran part avec l'inscription (recette du 3 décembre 2026, A-04) : le compte la
 * garde, et ses courriels la suivent.
 */
import { describe, expect, it, vi } from "vitest";

const envoye = vi.hoisted(() => ({ corps: null as unknown }));
const retenu = vi.hoisted(() => vi.fn(async () => {}));
const serveur = vi.hoisted(() => ({
  reponse: () =>
    new Response(JSON.stringify({ utilisateur: { id: "u1", email: "a@b.tn" }, jeton: "j" }), {
      status: 201,
    }),
}));
vi.mock("@/lib/transport", () => ({
  transport: () => ({
    porteUnJeton: () => true,
    jetonLong: async () => null,
    oublierLaSession: async () => {},
    retenirLaSession: retenu,
    appeler: async (_chemin: string, init: { body?: string }) => {
      envoye.corps = init.body ? JSON.parse(init.body) : null;
      return serveur.reponse();
    },
  }),
}));

import { creerAuthHttp } from "../auth";

describe("l'inscription envoie la langue", () => {
  it("la langue choisie part avec le compte", async () => {
    await creerAuthHttp().inscription("a@b.tn", "MotDePasseLong2026", "Amel", "ar");
    expect(envoye.corps).toMatchObject({
      email: "a@b.tn",
      nom: "Amel",
      langue: "ar",
      attendLeLien: true,
    });
  });

  it("quand un courriel dit la suite, aucune session ne s'ouvre", async () => {
    retenu.mockClear();
    serveur.reponse = () => new Response(JSON.stringify({ demande: "reçue" }), { status: 202 });
    expect(await creerAuthHttp().inscription("a@b.tn", "MotDePasseLong2026")).toBeNull();
    expect(retenu).not.toHaveBeenCalled();
  });
});
