/**
 * La langue de l'écran part avec l'inscription (recette du 3 décembre 2026, A-04) : le compte la
 * garde, et ses courriels la suivent.
 */
import { describe, expect, it, vi } from "vitest";

const envoye = vi.hoisted(() => ({ corps: null as unknown }));
vi.mock("@/lib/transport", () => ({
  transport: () => ({
    porteUnJeton: () => true,
    jetonLong: async () => null,
    oublierLaSession: async () => {},
    retenirLaSession: async () => {},
    appeler: async (_chemin: string, init: { body?: string }) => {
      envoye.corps = init.body ? JSON.parse(init.body) : null;
      return new Response(
        JSON.stringify({ utilisateur: { id: "u1", email: "a@b.tn" }, jeton: "j" }),
        { status: 201 },
      );
    },
  }),
}));

import { creerAuthHttp } from "../auth";

describe("l'inscription envoie la langue", () => {
  it("la langue choisie part avec le compte", async () => {
    await creerAuthHttp().inscription("a@b.tn", "MotDePasseLong2026", "Amel", "ar");
    expect(envoye.corps).toMatchObject({ email: "a@b.tn", nom: "Amel", langue: "ar" });
  });
});
