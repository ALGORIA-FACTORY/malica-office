/**
 * Un refus pour trop d'essais n'est pas une panne (recette du 3 décembre 2026, A-02).
 *
 * Le 429 devenait le motif `reseau` : l'écran disait « le service ne répond pas, vos identifiants
 * ne sont pas en cause » — faux sur les deux points. Il devient `trop_d_essais`, avec le délai lu
 * dans `Retry-After` quand le serveur le donne.
 */
import { describe, expect, it, vi } from "vitest";

const reponse = vi.hoisted(() => ({
  statut: 429,
  entetes: {} as Record<string, string>,
  erreur: "trop d'essais",
}));
vi.mock("@/lib/transport", () => ({
  transport: () => ({
    porteUnJeton: () => true,
    jetonLong: async () => null,
    sessionFermee: async () => false,
    fermerLaSession: async () => {},
    retenirLaSession: async () => {},
    appeler: async () =>
      new Response(JSON.stringify({ erreur: reponse.erreur }), {
        status: reponse.statut,
        headers: reponse.entetes,
      }),
  }),
}));

import { EchecAuth } from "@malica/socle/ports/auth";
import { creerAuthHttp } from "../auth";

async function echec(geste: Promise<unknown>): Promise<EchecAuth> {
  try {
    await geste;
  } catch (e) {
    if (e instanceof EchecAuth) return e;
    throw e;
  }
  throw new Error("aucun échec");
}

describe("trop d'essais", () => {
  const auth = creerAuthHttp();
  const gestes: Array<[string, () => Promise<unknown>]> = [
    ["inscription", () => auth.inscription("a@b.tn", "MotDePasseLong2026")],
    ["connexion", () => auth.connexion("a@b.tn", "MotDePasseLong2026")],
    ["mot de passe oublié", () => auth.motDePasseOublie("a@b.tn")],
    ["nouveau mot de passe", () => auth.reinitialiser("s".repeat(20), "MotDePasseLong2026")],
    ["confirmer l'adresse", () => auth.confirmerAdresse("s".repeat(20))],
    ["renvoyer le lien", () => auth.renvoyerConfirmation()],
  ];

  it.each(gestes)("%s : motif trop_d_essais, avec le délai du serveur", async (_nom, geste) => {
    reponse.entetes = { "Retry-After": "840" };
    const e = await echec(geste());
    expect(e.motif).toBe("trop_d_essais");
    expect(e.attenteSecondes).toBe(840);
  });

  it("sans délai lisible, le motif reste juste, et le délai inconnu", async () => {
    reponse.entetes = {};
    const e = await echec(auth.connexion("a@b.tn", "MotDePasseLong2026"));
    expect(e.motif).toBe("trop_d_essais");
    expect(e.attenteSecondes).toBeNull();
  });

  it("un compte visé par trop de mots de passe faux dit d'attendre, ou de réinitialiser", async () => {
    try {
      reponse.erreur = "refus.connexion.trop_d_essais";
      reponse.entetes = { "Retry-After": "8" };
      const attendre = await echec(auth.connexion("a@b.tn", "MotDePasseLong2026"));
      expect([attendre.motif, attendre.attenteSecondes]).toEqual(["compte_ralenti", 8]);
      reponse.erreur = "refus.connexion.reinitialiser";
      reponse.entetes = {};
      const fini = await echec(auth.connexion("a@b.tn", "MotDePasseLong2026"));
      expect(fini.motif).toBe("reinitialisation_requise");
    } finally {
      reponse.erreur = "trop d'essais";
    }
  });
});
