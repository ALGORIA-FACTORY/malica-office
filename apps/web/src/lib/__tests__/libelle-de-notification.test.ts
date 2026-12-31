/**
 * Les notifications — ce qu'elles disent, et ce qu'elles demandent.
 *
 * Garantit que la cloche compte ce qui attend un geste et non tout le non lu, que la
 * coque mobile ne parle jamais d'abonnement, et qu'un genre de notification inconnu
 * reçoit sa phrase par défaut plutôt qu'une clé brute.
 */
import { describe, expect, it } from "vitest";

import {
  attendUnGeste,
  cleDuGenre,
  gesteDeLaQuestion,
  seMontreIci,
  variablesDuGenre,
} from "../libelle-de-notification";
import { sourceDe } from "../tri-des-notifications";

describe("ce qu'une notification dit, et ce qu'elle demande", () => {
  it("la cloche compte ce qui attend un geste, pas tout le non lu", () => {
    expect(attendUnGeste({ kind: "piece.retournee", readAt: null, payload: {} })).toBe(true);
    expect(attendUnGeste({ kind: "piece.supprimee", readAt: null, payload: {} })).toBe(false);
    expect(
      attendUnGeste({ kind: "piece.retournee", readAt: "2026-11-07T10:00:00Z", payload: {} }),
    ).toBe(false);
  });

  it("une demande ne se compte que chez qui peut y répondre", () => {
    const demande = (payload: unknown) =>
      attendUnGeste({ kind: "piece.demande", readAt: null, payload });
    // Du siège à son propriétaire : il répond.
    expect(demande({ objet: "rappel", chez: "proprietaire" })).toBe(true);
    // De la société à sa comptabilité : elle attend, elle n'a rien à faire.
    expect(demande({ objet: "rappel" })).toBe(false);
    expect(demande(null)).toBe(false);
  });

  it.each(["abonnement.a_payer", "abonnement.fermeture_proche", "abonnement.ferme"])(
    "%s attend un geste, payer : la cloche le compte tant qu'il n'est pas lu",
    (kind) => {
      expect(attendUnGeste({ kind, readAt: null, payload: {} })).toBe(true);
      expect(attendUnGeste({ kind, readAt: "2026-12-20T10:00:00Z", payload: {} })).toBe(false);
    },
  );

  it("dans la coque, rien ne parle d'abonnement", () => {
    expect(seMontreIci("acces.propose", true)).toBe(false);
    expect(seMontreIci("acces.accepte", true)).toBe(false);
    expect(seMontreIci("acces.propose", false)).toBe(true);
    expect(seMontreIci("piece.retournee", true)).toBe(true);
    expect(seMontreIci("facture.emise.pme", true)).toBe(false);
    expect(seMontreIci("facture.emise.pme", false)).toBe(true);
    // R-15 : le rattachement d'une société à la licence parle d'abonnement.
    expect(seMontreIci("licence.rattachee", true)).toBe(false);
    expect(seMontreIci("licence.rattachee", false)).toBe(true);
  });

  it("le rattachement d'une société à la licence a sa phrase et mène à l'abonnement (R-15)", () => {
    expect(cleDuGenre("licence.rattachee")).toBe("notif.kind.licence.rattachee");
    expect(gesteDeLaQuestion("licence.rattachee")).toBe("abonnement");
  });

  it.each([
    "abonnement.place_en_attente",
    "abonnement.societe_en_attente",
    "abonnement.place_rappel",
    "place.en_attente",
    "abonnement.terme",
    "abonnement.terme.rappel",
    "abonnement.terme_au_mois",
    "abonnement.resiliation_programmee",
    "abonnement.resiliation_annulee",
    "abonnement.resilie",
    "abonnement.offert",
    "abonnement.offre_offerte",
    "abonnement.lectures_offertes",
  ])("%s a sa phrase, et la coque mobile ne montre que ce qui ne vend rien", (kind) => {
    expect(cleDuGenre(kind)).not.toBe("cab.notif.kind.autre");
    expect(seMontreIci(kind, false)).toBe(true);
    expect(seMontreIci(kind, true)).toBe(!kind.startsWith("abonnement."));
  });

  it.each([
    ["paiement.rembourse", "paiement.rembourse.cabinet"],
    ["facture.avoir.pme", "facture.avoir.cabinet"],
  ])("%s a sa phrase et mène à l'abonnement", (kind, chezLeCabinet) => {
    expect(cleDuGenre(kind)).not.toBe("cab.notif.kind.autre");
    expect(cleDuGenre(chezLeCabinet)).toBe(cleDuGenre(kind));
    expect(gesteDeLaQuestion(kind)).toBe("abonnement");
    expect(seMontreIci(kind, true)).toBe(false);
  });

  it.each(["facture.remplacee.pme", "facture.a_remplacer.pme"])(
    "%s a sa phrase et mène à l'abonnement",
    (kind) => {
      expect(cleDuGenre(kind)).not.toBe("cab.notif.kind.autre");
      expect(gesteDeLaQuestion(kind)).toBe("abonnement");
      expect(seMontreIci(kind, true)).toBe(false);
    },
  );

  it("un changement de tarif, annoncé aussi aux sociétés, a sa phrase", () => {
    expect(cleDuGenre("grille.changement")).not.toBe("cab.notif.kind.autre");
  });

  it("un genre inconnu a sa phrase par défaut", () => {
    expect(cleDuGenre("genre.inconnu")).toBe("cab.notif.kind.autre");
    expect(cleDuGenre("piece.retournee")).toBe("notif.kind.piece.retournee");
  });

  it("une prise en charge qui a démarré ne se dit plus « proposée »", () => {
    expect(cleDuGenre("acces.propose", { acces_id: "a" })).toBe("notif.kind.acces.propose");
    expect(cleDuGenre("acces.propose", { acces_id: "a", tranchee: "actif" })).toBe(
      "notif.kind.acces.accepte",
    );
  });

  it("une proposition que le cabinet a retirée se dit retirée, pas « proposée » (AFF-12)", () => {
    expect(cleDuGenre("acces.propose", { acces_id: "a", tranchee: "termine" })).toBe(
      "notif.kind.acces.retire",
    );
    // Elle ne promet plus de proposition à répondre : elle mène à l'abonnement.
    expect(gesteDeLaQuestion("acces.propose", { tranchee: "termine" })).toBe("abonnement");
  });

  it("« Voir la proposition » ne s'offre que sur une proposition encore ouverte", () => {
    expect(gesteDeLaQuestion("acces.propose", {})).toBe("proposition");
    expect(gesteDeLaQuestion("acces.descente_demandee", {})).toBe("proposition");
    expect(gesteDeLaQuestion("acces.propose", { tranchee: "actif" })).toBe("abonnement");
    // Une simple information : l'offre a été montée, ou arrêtée.
    expect(gesteDeLaQuestion("acces.monte", {})).toBe("abonnement");
    expect(gesteDeLaQuestion("acces.arrete", {})).toBe("abonnement");
    expect(gesteDeLaQuestion("facture.emise.pme", {})).toBe("abonnement");
    expect(gesteDeLaQuestion("mandat.propose", {})).toBe("mandat");
    expect(gesteDeLaQuestion("mandat.propose", { tranchee: "actif" })).toBeNull();
    expect(gesteDeLaQuestion("piece.retournee", {})).toBeNull();
  });

  it("une proposition lue pour information n'offre ni réponse ni geste à compter", () => {
    const alerte = { kind: "mandat.propose", readAt: null, payload: {} };
    expect(attendUnGeste(alerte)).toBe(true);
    expect(attendUnGeste({ ...alerte, payload: { information: true } })).toBe(false);
    expect(gesteDeLaQuestion("mandat.propose", { information: true })).toBeNull();
  });
});

describe("l'échéance qui approche", () => {
  it("dit son jour et le nombre de déclarations, pas leur composition", () => {
    expect(cleDuGenre("echeance.approche")).toBe("notif.kind.echeance.approche");
    expect(
      variablesDuGenre("echeance.approche", { due_date: "2026-11-28", nombre: 3 }, "fr"),
    ).toEqual({ count: 3, date: "28 novembre" });
  });

  it("un jour illisible ne casse pas la phrase", () => {
    expect(variablesDuGenre("echeance.approche", { nombre: "x" }, "fr")).toEqual({
      count: 1,
      date: "",
    });
  });

  it("les autres genres n'attendent rien de plus", () => {
    expect(variablesDuGenre("piece.retournee", {}, "fr")).toBeUndefined();
  });

  it("c'est Malica qui la dit", () => {
    expect(sourceDe("echeance.approche")).toBe("malica");
  });

  it("ce que le cabinet a corrigé se nomme dans la langue de la personne", () => {
    const kind = "piece.corrigee_par_le_cabinet";
    expect(cleDuGenre(kind)).toBe("notif.kind.piece.corrigee_par_le_cabinet");
    expect(sourceDe(kind)).toBe("comptabilite");
    const t = (cle: string) => (cle === "pme.extract.date" ? "Date" : "TVA");
    expect(
      variablesDuGenre(kind, { champs: ["document_date", "totals.vat"] }, "fr", t as never),
    ).toEqual({ champs: "Date et TVA" });
  });
});
