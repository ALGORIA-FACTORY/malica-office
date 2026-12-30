/**
 * La fiche d'une pièce côté PME — où elle en est, et ce qu'on peut en faire.
 *
 * Garantit les trois étapes montrées (envoyée, vue, prise en charge), dont une vue
 * antérieure à un renvoi ne compte plus ; la note de suppression, qui ne parle que si
 * la pièce est chez le cabinet ; l'étiquette d'une ligne lue, où le jugement décide et
 * la PME ne confirme rien ; et la date donnée à la main, qui n'écrit ni deux fois la
 * même ni une saisie incomplète.
 */
import { describe, expect, it } from "vitest";
import type { SuiviDEnvoi } from "@malica/socle/statut-d-envoi";

import {
  dateAEnregistrer,
  etatDuChamp,
  type FaitsDeLecture,
  nomLisible,
  lectureGlobalementPeuSure,
  noteDeSuppression,
  ouEnEstLaPiece,
  partageeAvecLeCabinet,
  raisonDeLecture,
  retenueDeduite,
} from "@/lib/fiche-de-la-piece";

const suivi = (s: Partial<SuiviDEnvoi>): SuiviDEnvoi => ({
  envoyeeLe: "2026-10-27T10:42:00.000Z",
  vueLe: null,
  vuePar: null,
  corrigeeLe: null,
  priseLe: null,
  prise: null,
  prisePar: null,
  ...s,
});

/** Maquette « Fiche PME sans écriture » (28 octobre 2026) : trois étapes, aucune écriture. */
describe("où elle en est", () => {
  it("envoyée, vue, prise en charge — chacune son heure, ou à venir", () => {
    expect(ouEnEstLaPiece(suivi({}))).toEqual([
      { cle: "envoyee", le: "2026-10-27T10:42:00.000Z" },
      { cle: "vue", le: null },
      { cle: "prise_en_charge", le: null },
    ]);
    const prise = ouEnEstLaPiece(
      suivi({
        vueLe: "2026-10-28T09:15:00.000Z",
        prise: "forcee",
        priseLe: "2026-10-28T09:20:00.000Z",
      }),
    );
    expect(prise.map((e) => e.le !== null)).toEqual([true, true, true]);
  });

  it("une vue d'avant le renvoi ne compte plus", () => {
    const e = ouEnEstLaPiece(
      suivi({ envoyeeLe: "2026-10-29T08:00:00.000Z", vueLe: "2026-10-28T09:15:00.000Z" }),
    );
    expect(e[1]).toEqual({ cle: "vue", le: null });
  });

  it("retournée : le retour prend sa place entre la vue et la prise en charge", () => {
    expect(ouEnEstLaPiece(suivi({}), "2026-10-28T10:00:00.000Z")).toEqual([
      { cle: "envoyee", le: "2026-10-27T10:42:00.000Z" },
      { cle: "vue", le: null },
      { cle: "retour", le: "2026-10-28T10:00:00.000Z" },
      { cle: "prise_en_charge", le: null },
    ]);
  });

  it("jamais partie : tout est à venir", () => {
    expect(ouEnEstLaPiece(null).every((e) => e.le === null)).toBe(true);
  });
});

describe("la note de suppression", () => {
  it("se tait sur une pièce rappelée au privé, même si une demande reste en attente", () => {
    expect(noteDeSuppression("demandee", "personnel")).toBeNull();
    expect(noteDeSuppression("refusee", "personnel")).toBeNull();
    expect(noteDeSuppression("demandee", "entite")).toBeNull();
  });

  it("parle quand la pièce est chez le cabinet", () => {
    expect(noteDeSuppression("demandee", "partage")).toBe("demandee");
    expect(noteDeSuppression("refusee", "partage")).toBe("refusee");
    expect(noteDeSuppression("demandee", "entite")).toBeNull();
    expect(noteDeSuppression(null, "partage")).toBeNull();
    expect(noteDeSuppression("accordee", "partage")).toBeNull();
  });

  it("suit la même règle que le bouton « demander la suppression »", () => {
    expect(partageeAvecLeCabinet("partage")).toBe(true);
    expect(partageeAvecLeCabinet("entite")).toBe(false);
    expect(partageeAvecLeCabinet("personnel")).toBe(false);
  });
});

describe("l'état d'un champ lu, le même dans la Lecture et dans le détail", () => {
  const faits = (sur: Partial<FaitsDeLecture> = {}): FaitsDeLecture => ({
    confianceConnue: true,
    aVerifier: new Set(),
    raisons: {},
    prouves: new Set(),
    corriges: new Map(),
    ...sur,
  });
  const parVous = new Map([
    ["totals.vat", { champ: "totals.vat", par: "Inès Trabelsi", parVous: true, confirme: false }],
  ]);

  it("le jugement décide : à vérifier (avec sa raison), prouvé par le calcul, ou lu", () => {
    expect(
      etatDuChamp(
        faits({ aVerifier: new Set(["issuer"]), raisons: { issuer: "lecture_peu_sure" } }),
        "issuer",
      ),
    ).toEqual({ genre: "aVerifier", raison: "pme.lecture.raison.lecture_peu_sure" });
    expect(
      etatDuChamp(faits({ prouves: new Set(["lines[0].base_ht"]) }), [
        "totals.base_ht",
        "lines[0].base_ht",
      ]),
    ).toEqual({ genre: "prouve" });
    expect(etatDuChamp(faits(), "issuer")).toEqual({ genre: "lu" });
  });

  it("tant que le jugement n'est pas arrivé, rien de faux", () => {
    expect(
      etatDuChamp(faits({ confianceConnue: false, aVerifier: new Set(["issuer"]) }), "issuer"),
    ).toEqual({ genre: "inconnu" });
  });

  it("une TVA corrigée se dit « corrigée par vous », jamais « source » ni « à vérifier »", () => {
    expect(
      etatDuChamp(faits({ corriges: parVous, prouves: new Set(["totals.vat"]) }), "totals.vat"),
    ).toEqual({
      genre: "corrige",
      par: null,
      parVous: true,
      confirme: false,
    });
  });

  it("corrigée mais le moteur ne ferme pas : la valeur de la personne l'emporte", () => {
    expect(
      etatDuChamp(
        faits({
          corriges: parVous,
          aVerifier: new Set(["totals.vat"]),
          raisons: { "totals.vat": "ne_ferme_pas" },
        }),
        "totals.vat",
      ),
    ).toEqual({
      genre: "corrige",
      par: null,
      parVous: true,
      confirme: false,
    });
  });

  it("corrigée par un tiers : son nom lisible, jamais une initiale seule", () => {
    const tiers = (par: string | null) =>
      etatDuChamp(
        faits({
          corriges: new Map([
            ["issuer", { champ: "issuer", par, parVous: false, confirme: false }],
          ]),
        }),
        "issuer",
      );
    expect(tiers("Sami Gharbi")).toMatchObject({ genre: "corrige", par: "Sami Gharbi" });
    expect(tiers("i")).toMatchObject({
      genre: "corrige",
      par: null,
      parVous: false,
      confirme: false,
    });
    expect(tiers(null)).toMatchObject({
      genre: "corrige",
      par: null,
      parVous: false,
      confirme: false,
    });
  });

  it("nomLisible garde un nom, refuse une initiale ou un blanc", () => {
    expect(nomLisible("  Nour  ")).toBe("Nour");
    expect(nomLisible("i")).toBeNull();
    expect(nomLisible("  ")).toBeNull();
    expect(nomLisible(undefined)).toBeNull();
  });
});

/**
 * Pilote, « Facture achat 2026/142 » : l'émetteur, la date et la TVA étaient « à vérifier » alors
 * qu'ils étaient justes. Le jugement ne nomme plus que les champs réellement douteux, avec leur
 * raison ; la confiance seulement globale se dit UNE fois, en tête.
 */
describe("la lecture globalement peu sûre se dit une fois", () => {
  it("se dit quand le jugement l'a posée et qu'il est arrivé", () => {
    expect(lectureGlobalementPeuSure({ confianceConnue: true, confianceGlobale: 0.5 })).toBe(true);
  });

  it("ne se dit pas quand aucune confiance globale ne limite la lecture", () => {
    expect(lectureGlobalementPeuSure({ confianceConnue: true, confianceGlobale: null })).toBe(
      false,
    );
    expect(lectureGlobalementPeuSure({ confianceConnue: true, confianceGlobale: undefined })).toBe(
      false,
    );
  });

  it("tant que le jugement n'est pas arrivé, rien de faux", () => {
    expect(lectureGlobalementPeuSure({ confianceConnue: false, confianceGlobale: 0.5 })).toBe(
      false,
    );
  });
});

describe("la raison d'un champ à vérifier, en mots simples", () => {
  it("rend la clé du message de la raison que le jugement a posée", () => {
    expect(raisonDeLecture({ issuer: "lecture_peu_sure" }, "issuer")).toBe(
      "pme.lecture.raison.lecture_peu_sure",
    );
    expect(raisonDeLecture({ document_date: "date_hors_periode" }, "document_date")).toBe(
      "pme.lecture.raison.date_hors_periode",
    );
    expect(raisonDeLecture({ "totals.vat": "ne_ferme_pas" }, "totals.vat")).toBe(
      "pme.lecture.raison.ne_ferme_pas",
    );
  });

  it("ne dit rien d'un champ dont le jugement ne donne pas de raison", () => {
    expect(raisonDeLecture({}, "issuer")).toBeNull();
    expect(raisonDeLecture(undefined, "issuer")).toBeNull();
  });
});

describe("la date donnée à la main (audit du 25 octobre 2026)", () => {
  it("garder le jour proposé s'enregistre, même sans l'avoir changé", () => {
    expect(dateAEnregistrer("2026-10-20", null, null)).toBe("2026-10-20");
  });

  it("n'écrit pas deux fois la même date, ni ce qui est en train de s'écrire", () => {
    expect(dateAEnregistrer("2026-10-20", "2026-10-20", null)).toBeNull();
    expect(dateAEnregistrer("2026-10-20", null, "2026-10-20")).toBeNull();
    expect(dateAEnregistrer("2026-10-21", "2026-10-20", null)).toBe("2026-10-21");
  });

  it("une saisie incomplète n'écrit rien", () => {
    expect(dateAEnregistrer("", null, null)).toBeNull();
    expect(dateAEnregistrer("2026-10", null, null)).toBeNull();
  });
});

describe("la retenue à la source se montre comme un montant déduit", () => {
  // Une facture imprime sa retenue sans signe ou en négatif (« -14,280 ») : la lecture garde le signe
  // imprimé (il est cité sur son jeton), mais la fiche dit « Retenue à la source » — un montant retranché.
  it("imprimée en négatif, elle se montre sans signe", () => {
    expect(retenueDeduite("-14.280")).toBe("14.280");
    expect(retenueDeduite("-766,108")).toBe("766,108");
    expect(retenueDeduite("\u221214.280")).toBe("14.280");
    expect(retenueDeduite("\u201314.280")).toBe("14.280");
    expect(retenueDeduite("- 14.280")).toBe("14.280");
  });

  it("imprimée sans signe, elle ne change pas", () => {
    expect(retenueDeduite("14.280")).toBe("14.280");
    expect(retenueDeduite("+14.280")).toBe("+14.280");
  });

  it("« aucune retenue » (un montant nul) n'est pas une retenue : rien à montrer", () => {
    expect(retenueDeduite("0.000")).toBeNull();
    expect(retenueDeduite("0,000")).toBeNull();
    expect(retenueDeduite("0")).toBeNull();
    expect(retenueDeduite("-0.000")).toBeNull();
    expect(retenueDeduite("0.001")).toBe("0.001");
  });

  it("sans valeur, rien à montrer", () => {
    expect(retenueDeduite(null)).toBeNull();
    expect(retenueDeduite(undefined)).toBeNull();
    expect(retenueDeduite("")).toBeNull();
    expect(retenueDeduite("-")).toBeNull();
  });
});
