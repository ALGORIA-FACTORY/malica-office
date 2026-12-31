// @vitest-environment jsdom
/**
 * Dans la coque, l'accès expire pendant que l'application reste ouverte : la lecture du
 * compte répond 401 alors que le jeton long tient encore. C'est lui qui décide.
 */
import { describe, expect, it, vi } from "vitest";

const coque = vi.hoisted(() => ({ long: "long" as string | null, reprises: 0 }));
vi.mock("@/lib/transport", () => ({
  transport: () => ({
    porteUnJeton: () => true,
    jetonLong: async () => coque.long,
    sessionFermee: async () => false,
    fermerLaSession: async () => {},
    retenirLaSession: async () => {},
    reprendreLaSession: async () => {
      coque.reprises += 1;
      return { id: "u1", email: "a@b.tn" };
    },
    appeler: async () => new Response(null, { status: 401 }),
  }),
}));

import { creerAuthHttp } from "../auth";

describe("la coque, quand l'accès a expiré", () => {
  it("reprend la session contre le jeton long au lieu de la dire finie", async () => {
    const auth = creerAuthHttp();
    await auth.deconnexion();
    coque.long = "long";
    expect((await auth.session())?.id).toBe("u1");
    expect(coque.reprises).toBe(1);
  });

  it("sans jeton long, la session est finie", async () => {
    const auth = creerAuthHttp();
    await auth.deconnexion();
    coque.long = null;
    coque.reprises = 0;
    expect(await auth.session()).toBeNull();
    expect(coque.reprises).toBe(0);
  });
});
