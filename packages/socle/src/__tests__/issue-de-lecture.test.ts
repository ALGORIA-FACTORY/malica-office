/**
 * Les épreuves de l'issue d'une lecture — une seule règle pour tous les écrans.
 *
 * Garantissent que chaque écran (PME, cabinet) dit la même chose d'une pièce : lue,
 * à lire, en cours, en attente de reprise, à reprendre (photo illisible), à relire, ou
 * refusée avec son motif. Un refus l'emporte, sauf s'il est plus ancien qu'une nouvelle
 * lecture ; une attente dont l'heure de reprise est passée devient un échec qu'on peut
 * relire ; et un message technique (réseau, erreur interne) n'est jamais montré :
 * seuls les codes de lecture connus passent (R2).
 */
import { describe, expect, it } from "vitest";

import {
  codeDeLecture,
  demandeUnGeste,
  estUnManqueDuLecteur,
  issueDeLecture,
} from "../issue-de-lecture.ts";

const capturee = { status: "capturee", lectureRefusee: null };

describe("le code d'un échec de lecture", () => {
  it("reconnaît les codes de la chaîne, même entourés d'un libellé", () => {
    expect(codeDeLecture("lecture.illisible")).toBe("lecture.illisible");
    expect(codeDeLecture("relevé page 1 : lecture.trop_dense")).toBe("lecture.trop_dense");
  });

  it("ne laisse jamais passer un message technique", () => {
    expect(codeDeLecture("second lecteur injoignable : ECONNREFUSED")).toBeNull();
    expect(codeDeLecture("lecture.inconnue")).toBeNull();
    expect(codeDeLecture(null)).toBeNull();
  });

  it("ne prend pas une autre panne pour une photo illisible (21 novembre 2026)", () => {
    /*
     * Au pilote, une note d'honoraires parfaitement lisible a été dite « ni texte
     * ni image nette ». Le code se cherchait n'importe où dans le motif : une
     * clé qui le CONTIENT (« reglage.lecture.illisible », un réglage du
     * cabinet absent) devenait une photo à reprendre, et la personne reprenait
     * une photo qui n'y était pour rien.
     */
    expect(codeDeLecture("reglage.lecture.illisible")).toBeNull();
    expect(codeDeLecture("Error: reglage.lecture.illisible")).toBeNull();
    expect(codeDeLecture("x_lecture.vide")).toBeNull();
    expect(codeDeLecture("Error: lecture.illisible")).toBe("lecture.illisible");
    expect(codeDeLecture("erreur_technique : lecture.vide")).toBe("lecture.vide");
  });
});

describe("l'issue d'une lecture, une règle pour tous les écrans", () => {
  it("la comptabilité a le mot final : une pièce prise en charge n'est plus en échec", () => {
    const lecture = {
      etat: "epuise" as const,
      demandeLe: "2026-12-25T09:00:00Z",
      code: "lecture.illisible" as const,
      reessaieLe: null,
    };
    expect(demandeUnGeste(issueDeLecture({ ...capturee, lecture }))).toBe(true);
    expect(issueDeLecture({ ...capturee, lecture, suivi: { prise: "forcee" } }).kind).toBe("lue");
    expect(issueDeLecture({ ...capturee, lecture, suivi: { prise: null } }).kind).toBe(
      "a_reprendre",
    );
  });

  it("lue dès que la pièce a quitté « capturée »", () => {
    expect(issueDeLecture({ status: "lue" }).kind).toBe("lue");
  });

  it("une lecture vide que l'on relit se dit en cours, puis dit son échec", () => {
    const vide = { status: "lue", alerte: { code: "non_lue", niveau: "bloque" } } as const;
    const travail = { demandeLe: "2026-12-25T10:00:00Z", code: null, reessaieLe: null } as const;
    const issue = (etat: "a_faire" | "en_cours" | "termine" | "epuise") =>
      issueDeLecture({ ...vide, lecture: { ...travail, etat } }).kind;
    expect(issue("a_faire")).toBe("en_cours");
    expect(issue("en_cours")).toBe("en_cours");
    expect(issue("epuise")).toBe("echec");
    // La relecture finie, la pièce est « lue » : son alerte dit si elle est restée vide.
    expect(issue("termine")).toBe("lue");
    expect(issueDeLecture(vide).kind).toBe("lue");
  });

  it("une pièce qui porte des valeurs reste lue, quel que soit un travail plus récent", () => {
    const lecture = {
      etat: "en_cours",
      demandeLe: "2026-12-25T10:00:00Z",
      code: null,
      reessaieLe: null,
    } as const;
    expect(issueDeLecture({ status: "lue", alerte: null, lecture }).kind).toBe("lue");
  });

  it("un refus l'emporte, avec son motif", () => {
    expect(
      issueDeLecture({
        ...capturee,
        lectureRefusee: { motif: "plafond_atteint", le: "2026-10-24" },
      }),
    ).toEqual({ kind: "refusee", motif: "plafond_atteint" });
  });

  it("jamais demandée : à lire", () => {
    expect(issueDeLecture({ ...capturee, lecture: null }).kind).toBe("a_lire");
  });

  it("en cours, ou terminée sans que la liste l'ait encore dit : en cours", () => {
    for (const etat of ["a_faire", "en_cours", "termine"] as const) {
      expect(
        issueDeLecture({
          ...capturee,
          lecture: { demandeLe: "2026-10-24T09:00:00Z", etat, code: null, reessaieLe: null },
        }).kind,
      ).toBe("en_cours");
    }
  });

  it("une panne attend sa reprise, sans geste demandé", () => {
    const i = issueDeLecture({
      ...capturee,
      lecture: {
        demandeLe: "2026-10-24T09:00:00Z",
        etat: "en_panne",
        code: null,
        reessaieLe: "2099-01-01T00:00:00Z",
      },
    });
    expect(i).toEqual({ kind: "attente", reessaieLe: "2099-01-01T00:00:00Z" });
    expect(demandeUnGeste(i)).toBe(false);
  });

  it("une photo illisible est à reprendre ; une erreur sans code est à relire", () => {
    const photo = issueDeLecture({
      ...capturee,
      lecture: {
        demandeLe: "2026-10-24T09:00:00Z",
        etat: "en_erreur",
        code: "lecture.illisible",
        reessaieLe: null,
      },
    });
    const autre = issueDeLecture({
      ...capturee,
      lecture: {
        demandeLe: "2026-10-24T09:00:00Z",
        etat: "epuise",
        code: "lecture.trop_longue",
        reessaieLe: null,
      },
    });
    expect(photo).toEqual({ kind: "a_reprendre", code: "lecture.illisible" });
    expect(autre).toEqual({ kind: "echec", code: "lecture.trop_longue" });
    expect(demandeUnGeste(photo) && demandeUnGeste(autre)).toBe(true);
  });

  it("un lecteur absent n'est jamais une photo à reprendre ; un format non lu, si (8 décembre 2026)", () => {
    const echoue = (code: string) =>
      issueDeLecture({
        ...capturee,
        lecture: {
          demandeLe: "2026-12-08T09:00:00Z",
          etat: "en_erreur",
          code: codeDeLecture(`Error: ${code}`),
          reessaieLe: null,
        },
      });
    expect(echoue("lecture.lecteur_indisponible")).toEqual({
      kind: "echec",
      code: "lecture.lecteur_indisponible",
    });
    expect(echoue("lecture.page_muette")).toEqual({ kind: "echec", code: "lecture.page_muette" });
    expect(echoue("lecture.format_illisible")).toEqual({
      kind: "a_reprendre",
      code: "lecture.format_illisible",
    });
    expect(estUnManqueDuLecteur("lecture.page_muette")).toBe(true);
    expect(estUnManqueDuLecteur("lecture.lecteur_indisponible")).toBe(true);
    expect(estUnManqueDuLecteur("lecture.format_illisible")).toBe(false);
    expect(estUnManqueDuLecteur(null)).toBe(false);
  });

  it("une attente dont l'heure de reprise est passée devient un échec qu'on peut relire", () => {
    const l = {
      demandeLe: "2026-10-24T09:00:00Z",
      etat: "en_panne" as const,
      code: null,
      reessaieLe: "2026-10-24T10:00:00Z",
    };
    expect(
      issueDeLecture({ ...capturee, lecture: l }, Date.parse("2026-10-24T09:30:00Z")).kind,
    ).toBe("attente");
    expect(
      issueDeLecture({ ...capturee, lecture: l }, Date.parse("2026-10-24T10:30:00Z")).kind,
    ).toBe("echec");
    expect(
      issueDeLecture({ ...capturee, lecture: { ...l, etat: "abandonne", reessaieLe: null } }).kind,
    ).toBe("echec");
  });

  it("un refus plus ancien qu'une nouvelle lecture ne la cache pas", () => {
    const refus = { motif: "plafond_atteint", le: "2026-10-24T08:00:00Z" };
    const relue = {
      demandeLe: "2026-10-24T09:00:00Z",
      etat: "en_cours" as const,
      code: null,
      reessaieLe: null,
    };
    expect(issueDeLecture({ ...capturee, lectureRefusee: refus, lecture: relue }).kind).toBe(
      "en_cours",
    );
    expect(
      issueDeLecture({
        ...capturee,
        lectureRefusee: { ...refus, le: "2026-10-24T09:30:00Z" },
        lecture: relue,
      }).kind,
    ).toBe("refusee");
  });

  it("une lecture relancée et refusée encore dit son motif, pas un échec (pilote du 8 décembre 2026)", () => {
    /*
     * La base n'inscrit un refus que quand son motif change : la pièce privée refusée hier,
     * relancée aujourd'hui, est refusée APRÈS le refus inscrit. Le refus du travail porte
     * son motif ; « la lecture n'a pas abouti » n'est pas ce qui s'est passé.
     */
    const ancien = { motif: "piece_personnelle", le: "2026-12-07T08:00:00Z" };
    const refusee = {
      demandeLe: "2026-12-08T09:00:00Z",
      etat: "refuse" as const,
      code: null,
      reessaieLe: null,
    };
    expect(
      issueDeLecture({ ...capturee, lecture: { ...refusee, refus: "piece_personnelle" } }),
    ).toEqual({ kind: "refusee", motif: "piece_personnelle" });
    expect(issueDeLecture({ ...capturee, lectureRefusee: ancien, lecture: refusee })).toEqual({
      kind: "refusee",
      motif: "piece_personnelle",
    });
    // Ni motif au travail, ni refus inscrit : on ne l'invente pas.
    expect(issueDeLecture({ ...capturee, lecture: refusee })).toEqual({
      kind: "echec",
      code: null,
    });
  });

  it("une erreur que la chaîne ne sait pas nommer se dit, et ne fait pas reprendre la photo", () => {
    const enErreur = {
      demandeLe: "2026-12-08T09:00:00Z",
      etat: "en_erreur" as const,
      code: codeDeLecture("lecture.inattendue: TypeError: x is undefined"),
      reessaieLe: null,
    };
    expect(enErreur.code).toBe("lecture.inattendue");
    expect(issueDeLecture({ ...capturee, lecture: enErreur })).toEqual({
      kind: "echec",
      code: "lecture.inattendue",
    });
    // Un PDF qui ne s'ouvre pas : le fichier est en cause, un autre envoi y fait.
    expect(
      issueDeLecture({
        ...capturee,
        lecture: { ...enErreur, code: codeDeLecture("lecture.pdf_illisible: PasswordException") },
      }),
    ).toEqual({ kind: "a_reprendre", code: "lecture.pdf_illisible" });
  });
});
