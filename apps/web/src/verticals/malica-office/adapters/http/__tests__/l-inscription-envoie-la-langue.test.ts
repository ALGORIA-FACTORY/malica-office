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

import { AdresseAReprendre } from "@malica/socle/ports/auth";
import { creerAuthHttp } from "../auth";

const rendre = (status: number, corps: unknown) => new Response(JSON.stringify(corps), { status });

describe("l'inscription envoie la langue", () => {
  it("la langue choisie part avec le compte", async () => {
    await creerAuthHttp().inscription("a@b.tn", "MotDePasseLong2026", "Amel", "ar");
    expect(envoye.corps).toMatchObject({
      email: "a@b.tn",
      nom: "Amel",
      langue: "ar",
    });
  });

  it("un accès neuf entre aussitôt, et le dit ; un accès retrouvé entre sans se dire neuf", async () => {
    expect((await creerAuthHttp().inscription("a@b.tn", "MotDePasseLong2026")).nouveau).toBe(true);
    serveur.reponse = () => rendre(200, { utilisateur: { id: "u1", email: "a@b.tn" }, jeton: "j" });
    expect((await creerAuthHttp().inscription("a@b.tn", "MotDePasseLong2026")).nouveau).toBe(false);
  });

  it("une adresse déjà prise n'ouvre aucune session, et a son motif", async () => {
    retenu.mockClear();
    serveur.reponse = () =>
      rendre(409, { erreur: "refus.inscription.adresse_prise", adresse: "a@b.tn" });
    await expect(creerAuthHttp().inscription("a@b.tn", "MotDePasseLong2026")).rejects.toMatchObject(
      {
        motif: "adresse_prise",
        adresse: "a@b.tn",
      },
    );
    expect(retenu).not.toHaveBeenCalled();
  });

  it("Google : l'adresse tenue par un compte en attente fait choisir la personne", async () => {
    const reprise = { jeton: "r", adresse: "a@b.tn", google: true };
    serveur.reponse = () => rendre(409, { reprise });
    const refus = await creerAuthHttp()
      .connexionGoogle("jeton", "fr")
      .catch((e: unknown) => e);
    expect(refus).toBeInstanceOf(AdresseAReprendre);
    expect((refus as AdresseAReprendre).reprise).toEqual(reprise);
  });

  it("trop de comptes ouverts d'ici se dit pour ce que c'est", async () => {
    serveur.reponse = () => rendre(429, { erreur: "refus.inscription.trop_de_comptes" });
    await expect(creerAuthHttp().inscription("a@b.tn", "MotDePasseLong2026")).rejects.toMatchObject(
      {
        motif: "trop_de_comptes",
      },
    );
  });
});
