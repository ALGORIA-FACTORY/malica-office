/**
 * A-02 : le refus pour trop d'essais dit son délai, dans la langue de l'écran. A-08 : la longueur
 * du mot de passe se contrôle pendant la saisie, avec la même règle que le serveur.
 */
import { EchecAuth, LONGUEUR_MIN_DU_MOT_DE_PASSE } from "@malica/socle/ports/auth";
import { ar } from "@malica/socle/messages-ar";
import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";
import { describe, expect, it } from "vitest";

import { caracteresManquants } from "../longueur-du-mot-de-passe";
import { attenteLisible, messageTropDEssais, texteDeLEchecAuth } from "../echec-d-authentification";

const t = (cle: string, vars?: Record<string, string | number>) =>
  `${cle}${vars ? JSON.stringify(vars) : ""}`;

// Intl sépare le nombre de l'unité par une espace insécable : on compare le texte, pas l'espace.
const lisible = (s: number, l: string) => attenteLisible(s, l).replace(/\s/gu, " ");

describe("le délai d'attente", () => {
  it("se dit en minutes arrondies au-dessus, ou en secondes sous la minute", () => {
    expect(lisible(840, "fr")).toBe("14 minutes");
    expect(lisible(841, "fr")).toBe("15 minutes");
    expect(lisible(3600, "en")).toBe("60 minutes");
    expect(lisible(30, "fr")).toBe("30 secondes");
    expect(lisible(0.2, "fr")).toBe("1 seconde");
  });

  it("le message cite le délai quand il est connu, et ne l'invente pas sinon", () => {
    expect(messageTropDEssais(900, t as never, "fr")).toBe(
      'auth.error.tooMany{"delai":"15 minutes"}',
    );
    expect(messageTropDEssais(null, t as never, "fr")).toBe("auth.error.tooMany.sansDelai");
  });

  it("un refus pour trop d'essais n'est jamais dit comme une panne", () => {
    const e = new EchecAuth("trop_d_essais", "trop d'essais", 3540);
    const texte = texteDeLEchecAuth(e, t as never, "fr");
    expect(texte).toContain("auth.error.tooMany");
    expect(texte).not.toContain("unreachable");
  });

  it("un compte ralenti dit son délai et l'autre chemin ; au plafond, le seul chemin", () => {
    const ralenti = new EchecAuth("compte_ralenti", "trop d'essais", 8);
    expect(texteDeLEchecAuth(ralenti, t as never, "fr").replace(/\s/gu, " ")).toBe(
      'refus.connexion.trop_d_essais{"duree":"8 secondes"}',
    );
    const ferme = new EchecAuth("reinitialisation_requise", "réinitialisation requise");
    expect(texteDeLEchecAuth(ferme, t as never, "fr")).toBe("refus.connexion.reinitialiser");
    for (const m of [fr, en, ar] as Array<Record<string, string>>)
      expect(m["refus.connexion.trop_d_essais"]).toContain("{duree}");
  });

  it("existe en français, en anglais et en arabe, sans parler de panne", () => {
    for (const m of [fr, en, ar] as Array<Record<string, string>>) {
      expect(m["auth.error.tooMany"]).toContain("{delai}");
      expect(m["auth.error.tooMany.sansDelai"]).toBeTruthy();
      expect(m["auth.error.passwordTooShort"]).toContain("{n}");
    }
  });
});

describe("la longueur du mot de passe, pendant la saisie", () => {
  it("compte ce qui manque, selon la règle du serveur", () => {
    expect(caracteresManquants("")).toBe(LONGUEUR_MIN_DU_MOT_DE_PASSE);
    expect(caracteresManquants("abc")).toBe(LONGUEUR_MIN_DU_MOT_DE_PASSE - 3);
    expect(caracteresManquants("x".repeat(LONGUEUR_MIN_DU_MOT_DE_PASSE))).toBe(0);
    expect(caracteresManquants("x".repeat(40))).toBe(0);
  });
});

describe("l'adresse déjà prise (A-05)", () => {
  it("renvoie au bouton « Se connecter » sous son vrai nom, dans chaque langue", () => {
    for (const m of [fr, en, ar] as Array<Record<string, string>>) {
      expect(m["auth.error.userExists"]).toContain(m["arrivee.connexion.entrer"]);
    }
  });
});
