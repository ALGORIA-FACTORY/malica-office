/**
 * La lecture des pièces — ce qui est à lire, ce qui a échoué, et l'état de l'accueil.
 *
 * Garantit qu'une pièce est « à lire » seulement si elle n'est ni lue, ni gardée, ni
 * refusée, ni en cours, ni en échec, et jamais un reçu ou un justificatif. Les échecs se
 * voient, avec leur raison courte, et une panne attend sa reprise sans demander de geste.
 * L'accueil et la liste classent par la même règle, et les deux phrases de l'accueil
 * se dérivent d'un seul état : un retour du cabinet n'est jamais « en ordre ».
 */
import { describe, expect, it } from "vitest";
import type { PieceLue } from "@malica/socle/ports/repositories";

import {
  attendLaPersonne,
  avancementDeLaListe,
  estUnePiece,
  piecesCompteesDe,
  etatDeLAccueil,
  lectureEnSuspens,
  derniereRemise,
  piecesAExporter,
  piecesALire,
  piecesEnEchec,
  presentation,
  raisonCourte,
  statutDeLaPieceLue,
} from "@/lib/lecture";
import { issueDeLecture } from "@malica/socle/issue-de-lecture";

const piece = (id: string, autre: Partial<PieceLue> = {}): PieceLue => ({
  id,
  status: "capturee",
  createdAt: "2026-10-24T10:00:00Z",
  auteurId: null,
  vis: "personnel",
  gardeeLe: null,
  emetteur: null,
  dateDocument: null,
  kind: null,
  typeDeDocument: null,
  total: null,
  devise: null,
  lectureRefusee: null,
  lecture: null,
  ...autre,
});

const echec = (code: "lecture.illisible" | null, etat: "epuise" | "en_erreur" = "en_erreur") => ({
  lecture: { demandeLe: "2026-10-24T09:00:00Z", etat, code, reessaieLe: null },
});

describe("les pièces à lire", () => {
  it("retient les prises non lues, ni gardées, ni refusées, la plus récente d'abord", () => {
    const r = piecesALire([
      piece("ancienne", { createdAt: "2026-10-20T10:00:00Z" }),
      piece("lue", { status: "lue" }),
      piece("gardee", { gardeeLe: "2026-10-23" }),
      piece("refusee", { lectureRefusee: { motif: "plafond_atteint", le: "2026-10-23" } }),
      piece("recente", { createdAt: "2026-10-24T12:00:00Z" }),
    ]);
    expect(r.map((p) => p.id)).toEqual(["recente", "ancienne"]);
  });

  it("un reçu ou un justificatif n'est jamais « à lire » : la lecture le refuse", () => {
    const r = piecesALire([piece("facture"), piece("recu", { accompagne: true })]);
    expect(r.map((p) => p.id)).toEqual(["facture"]);
  });

  it("une déclaration déposée par la comptabilité n'est jamais « à lire »", () => {
    const declaration = { periode: "2026-11", mois: "2026-11", grille: null, recue: true };
    const r = piecesALire([piece("facture"), piece("deposee", { declaration })]);
    expect(r.map((p) => p.id)).toEqual(["facture"]);
  });

  it("ne modifie pas la liste reçue", () => {
    const liste = [piece("a", { createdAt: "2026-10-20T10:00:00Z" }), piece("b")];
    piecesALire(liste);
    expect(liste.map((p) => p.id)).toEqual(["a", "b"]);
  });

  it("une lecture qui tourne ou qui a échoué n'est plus « à lire »", () => {
    const r = piecesALire([
      piece("libre"),
      piece("en-cours", {
        lecture: {
          demandeLe: "2026-10-24T09:00:00Z",
          etat: "en_cours",
          code: null,
          reessaieLe: null,
        },
      }),
      piece("ratee", echec("lecture.illisible")),
    ]);
    expect(r.map((p) => p.id)).toEqual(["libre"]);
  });
});

describe("les lectures qui ont échoué se voient", () => {
  it("une photo illisible est à reprendre ; une erreur sans code est à relire", () => {
    expect(issueDeLecture(piece("a", echec("lecture.illisible"))).kind).toBe("a_reprendre");
    expect(issueDeLecture(piece("b", echec(null, "epuise"))).kind).toBe("echec");
  });

  it("une panne attend sa reprise sans demander de geste", () => {
    const p = piece("p", {
      lecture: {
        demandeLe: "2026-10-24T09:00:00Z",
        etat: "en_panne",
        code: null,
        reessaieLe: "2099-01-01T00:00:00Z",
      },
    });
    expect(issueDeLecture(p)).toEqual({ kind: "attente", reessaieLe: "2099-01-01T00:00:00Z" });
    expect(lectureEnSuspens(p)).toBe(true);
    expect(piecesEnEchec([p])).toEqual([]);
  });

  it("piecesEnEchec retient les échecs, pas les pièces gardées pour soi", () => {
    const r = piecesEnEchec([
      piece("ratee", echec("lecture.illisible")),
      piece("gardee", { ...echec(null), gardeeLe: "2026-10-23" }),
      piece("lue", { status: "lue", ...echec(null) }),
    ]);
    expect(r.map((p) => p.id)).toEqual(["ratee"]);
  });

  it("chaque issue non lue a sa raison courte", () => {
    expect(raisonCourte(issueDeLecture(piece("a", echec("lecture.illisible"))))).toBe(
      "pme.lecture.court.illisible",
    );
    expect(raisonCourte(issueDeLecture(piece("b", echec(null))))).toBe("pme.lecture.court.echec");
    expect(raisonCourte({ kind: "lue" })).toBeNull();
  });
});

describe("chaque issue a sa présentation", () => {
  it("un refus n'est jamais « en cours », une pièce jamais demandée se lit", () => {
    expect(presentation({ kind: "refusee", motif: "plafond_atteint" })).toMatchObject({
      ton: "ko",
      mot: "pme.refus.titre",
    });
    expect(presentation({ kind: "a_lire" }).geste).toBe("lire");
    expect(presentation({ kind: "echec", code: null }).geste).toBe("relire");
    // La photo n'est le geste principal que si elle est en cause (8 décembre 2026).
    expect(presentation({ kind: "a_reprendre", code: "lecture.illisible" }).geste).toBe(
      "reprendre",
    );
    expect(presentation({ kind: "echec", code: "lecture.lecteur_indisponible" })).toMatchObject({
      geste: "relire",
      raison: "pme.lecture.court.lecteurIndisponible",
    });
    expect(presentation({ kind: "attente", reessaieLe: null }).geste).toBeNull();
  });

  it("chaque code d'échec relevé au pilote a sa raison et son geste (8 décembre 2026)", () => {
    // Une erreur de notre côté : relire, jamais reprendre la photo d'abord.
    expect(presentation({ kind: "echec", code: "lecture.inattendue" })).toMatchObject({
      geste: "relire",
      raison: "pme.lecture.court.inattendue",
    });
    // Un PDF qui ne s'ouvre pas : le fichier est en cause, un autre envoi y fait.
    const pdf = issueDeLecture(
      piece("pdf", {
        lecture: {
          demandeLe: "2026-12-08T09:00:00Z",
          etat: "en_erreur",
          code: "lecture.pdf_illisible",
          reessaieLe: null,
        },
      }),
    );
    expect(presentation(pdf)).toMatchObject({
      geste: "reprendre",
      raison: "pme.lecture.court.pdfIllisible",
    });
  });

  it("une lecture relancée sur une pièce privée et refusée est « non lue », pas un échec", () => {
    const p = piece("privee", {
      lectureRefusee: { motif: "piece_personnelle", le: "2026-12-07T08:00:00Z" },
      lecture: {
        demandeLe: "2026-12-08T09:00:00Z",
        etat: "refuse",
        code: null,
        reessaieLe: null,
        refus: "piece_personnelle",
      },
    });
    expect(issueDeLecture(p)).toEqual({ kind: "refusee", motif: "piece_personnelle" });
    expect(piecesEnEchec([p])).toEqual([]);
    expect(presentation(issueDeLecture(p)).mot).toBe("pme.refus.titre");
  });
});

describe("l'accueil et la liste classent par la même règle", () => {
  const suivi = (prise: "validee" | "forcee" | null) => ({
    envoyeeLe: "2026-10-01T08:00:00.000Z",
    vueLe: null,
    vuePar: null,
    corrigeeLe: null,
    priseLe: prise ? "2026-10-02T08:00:00.000Z" : null,
    prise,
    prisePar: null,
  });
  it("une pièce inscrite avant la migration, prise en charge, est close des deux côtés", () => {
    // Encore « comptabilisee » en base, sa prise en charge faite.
    const ancienne = {
      vis: "partage",
      status: "comptabilisee",
      gardeeLe: null,
      suivi: suivi("validee"),
    };
    const retournee = { vis: "partage", status: "retournee", gardeeLe: null, suivi: suivi(null) };
    const aEnvoyer = { vis: "entite", status: "lue", gardeeLe: null, suivi: null };
    const liste = [ancienne, retournee, aEnvoyer] as Parameters<typeof avancementDeLaListe>[0];
    expect(statutDeLaPieceLue(liste[0]!)).toBe("prise_en_charge");
    expect(avancementDeLaListe(liste)).toMatchObject({
      avancement: 1 / 3,
      enAttente: 1,
      retournees: 1,
    });
  });
});

/*
 * Staging, 30 octobre 2026 : « AUDICORP attend 3 précisions » au-dessus de
 * « Tout est en ordre. octobre est bouclé. ». Les deux phrases de l'accueil
 * se dérivent d'UN état.
 */
/*
 * Recette du 27 novembre 2026 (UX-18) : « Tout est en ordre : novembre est bouclé » alors que 2 pièces de novembre
 * étaient chez le cabinet. Une pièce envoyée ou vue, que le cabinet n'a pas prise en charge, n'est ni à envoyer ni
 * close : le mois n'est pas bouclé.
 */
describe("une pièce chez le cabinet n'est pas un mois bouclé (UX-18)", () => {
  const suivi = (vueLe: string | null) => ({
    envoyeeLe: "2026-11-20T08:00:00.000Z",
    vueLe,
    vuePar: null,
    corrigeeLe: null,
    priseLe: null,
    prise: null,
    prisePar: null,
  });
  const chez = (vueLe: string | null) => ({
    vis: "partage",
    status: "lue",
    gardeeLe: null,
    suivi: suivi(vueLe),
  });
  it("compte les pièces envoyées ou vues, et pas les autres", () => {
    const liste = [
      chez(null),
      chez("2026-11-21T08:00:00.000Z"),
      { vis: "entite", status: "lue", gardeeLe: null, suivi: null },
    ] as Parameters<typeof avancementDeLaListe>[0];
    expect(avancementDeLaListe(liste)).toMatchObject({ chezLeCabinet: 2, enAttente: 1 });
  });
  it("l'accueil ne dit pas « en ordre » tant que des pièces sont chez le cabinet", () => {
    const base = { avancement: 0.5, enAttente: 0, retournees: 0, enRetard: 0, aExporter: 0 };
    expect(etatDeLAccueil({ ...base, chezLeCabinet: 2 })).toBe("chez_le_cabinet");
    expect(etatDeLAccueil({ ...base, chezLeCabinet: 0 })).toBe("en_ordre");
    // Un retard ou une remise à faire passent avant : ils attendent la personne.
    expect(etatDeLAccueil({ ...base, enRetard: 1, chezLeCabinet: 2 })).toBe("en_retard");
    expect(etatDeLAccueil({ ...base, aExporter: 1, chezLeCabinet: 2 })).toBe("a_exporter");
    expect(etatDeLAccueil({ ...base, enAttente: 1, chezLeCabinet: 2 })).toBe("a_envoyer");
  });
});

describe("l'état de l'accueil", () => {
  it("un retour du cabinet n'est jamais « en ordre », même sans rien à envoyer", () => {
    expect(etatDeLAccueil({ avancement: 0.5, enAttente: 0, retournees: 3 })).toBe("a_regler");
  });
  it("en ordre seulement quand rien n'attend la personne", () => {
    expect(etatDeLAccueil({ avancement: 1, enAttente: 0, retournees: 0 })).toBe("en_ordre");
    expect(etatDeLAccueil({ avancement: 0.5, enAttente: 2, retournees: 0 })).toBe("a_envoyer");
    expect(etatDeLAccueil({ avancement: null, enAttente: 0, retournees: 0 })).toBe("vide");
    // Pilote, 22 novembre 2026 : « novembre est bouclé » au-dessus de 4 échéances en retard.
    expect(etatDeLAccueil({ avancement: 1, enAttente: 0, retournees: 0, enRetard: 4 })).toBe(
      "en_retard",
    );
    expect(etatDeLAccueil({ avancement: 1, enAttente: 0, retournees: 0, aExporter: 4 })).toBe(
      "a_exporter",
    );
    expect(
      etatDeLAccueil({ avancement: 1, enAttente: 0, retournees: 0, enRetard: 0, aExporter: 0 }),
    ).toBe("en_ordre");
  });
  it("jamais « en ordre » tant que des pièces attendent leur lecture", () => {
    // Recette Play, 7 décembre 2026 : « décembre est bouclé » au-dessus de « À lire · 4 ».
    expect(
      etatDeLAccueil({
        avancement: 1,
        enAttente: 0,
        retournees: 0,
        enRetard: 0,
        documentsNonLus: 4,
      }),
    ).toBe("en_lecture");
    expect(
      etatDeLAccueil({
        avancement: 1,
        enAttente: 0,
        retournees: 0,
        enRetard: 2,
        documentsNonLus: 4,
      }),
    ).toBe("en_retard");
    expect(
      etatDeLAccueil({
        avancement: 1,
        enAttente: 0,
        retournees: 0,
        enRetard: 0,
        documentsNonLus: 0,
      }),
    ).toBe("en_ordre");
  });
  it("jamais « en ordre » tant que les échéances ne sont pas lues", () => {
    expect(
      etatDeLAccueil({ avancement: 1, enAttente: 0, retournees: 0, enRetard: null, aExporter: 0 }),
    ).toBe("echeances_a_lire");
    // Ce qui est su se dit quand même : un retour, un envoi, une remise au comptable.
    expect(etatDeLAccueil({ avancement: 1, enAttente: 2, retournees: 0, enRetard: null })).toBe(
      "a_envoyer",
    );
    expect(
      etatDeLAccueil({ avancement: 1, enAttente: 0, retournees: 0, enRetard: null, aExporter: 3 }),
    ).toBe("a_exporter");
  });
});

describe("un document joint n'est pas une pièce (recette du 13 novembre 2026, G8)", () => {
  it("ni un reçu ou un justificatif qui accompagne, ni un document joint", () => {
    expect(estUnePiece(piece("facture"))).toBe(true);
    expect(estUnePiece(piece("recu", { accompagne: true }))).toBe(false);
    expect(estUnePiece(piece("bon", { jointe: true }))).toBe(false);
  });

  it("une facture et son bon de livraison : une pièce, pas deux", () => {
    const liste = [
      piece("facture"),
      piece("bon", { jointe: true }),
      piece("recu", { accompagne: true }),
    ];
    expect(piecesCompteesDe(liste).map((p) => p.id)).toEqual(["facture"]);
  });
});

describe("sans comptabilité, l'accueil n'attend aucune réponse (recette du 13 novembre 2026, G5)", () => {
  const rangee = piece("a", { status: "lue", vis: "entite", comptabilite: false });

  it("la pièce est « rangée », et rien n'attend la personne", () => {
    expect(statutDeLaPieceLue(rangee)).toBe("rangee");
    expect(avancementDeLaListe([rangee]).enAttente).toBe(0);
    expect(attendLaPersonne(rangee)).toBe(false);
  });

  it("avec une comptabilité, la même pièce reste « à envoyer » et attend une réponse", () => {
    const aEnvoyer = piece("b", { status: "lue", vis: "entite", comptabilite: true });
    expect(statutDeLaPieceLue(aEnvoyer)).toBe("a_envoyer");
    expect(avancementDeLaListe([aEnvoyer]).enAttente).toBe(1);
  });
});

describe("à exporter (G5)", () => {
  const base = { accompagne: false, jointe: false, vis: "entite" as const, remiseLe: null };

  it("compte les pièces que aucun export n'a remises", () => {
    const liste = [
      { id: "a", ...base },
      { id: "b", ...base, remiseLe: "2026-11-14T09:00:00.000Z" },
      { id: "c", ...base },
    ];
    expect(piecesAExporter(liste).map((p) => p.id)).toEqual(["a", "c"]);
  });

  it("ne compte ni l'espace privé, ni un document joint ou accompagnant", () => {
    const liste = [
      { id: "privee", ...base, vis: "personnel" as const },
      { id: "jointe", ...base, jointe: true },
      { id: "recu", ...base, accompagne: true },
      { id: "piece", ...base },
    ];
    expect(piecesAExporter(liste).map((p) => p.id)).toEqual(["piece"]);
  });

  it("dit le jour du dernier export, ou rien", () => {
    expect(derniereRemise([{ remiseLe: null }, {}])).toBeNull();
    expect(
      derniereRemise([
        { remiseLe: "2026-11-14T09:00:00.000Z" },
        { remiseLe: "2026-11-20T09:00:00.000Z" },
        { remiseLe: null },
      ]),
    ).toBe("2026-11-20T09:00:00.000Z");
  });
});

describe("une pièce où rien n'a été lu ne se dit pas « lue » (OCR-26)", () => {
  it("le mot est « pas lue », en rouge, avec sa raison et le geste de relire", () => {
    expect(presentation({ kind: "lue" }, { code: "non_lue", niveau: "bloque" })).toEqual({
      ton: "ko",
      mot: "pme.lecture.pasLue",
      raison: "pme.verif.alerte.non_lue",
      geste: "relire",
    });
  });

  it("une pièce lue dont une valeur est à vérifier dit pourquoi, en ambre, sans changer de mot", () => {
    for (const code of ["total_absent", "total_en_ecart", "total_non_verifie", "avoir"] as const) {
      const v = presentation(
        { kind: "lue" },
        { code, niveau: code === "total_absent" ? "bloque" : "confirmer" },
      );
      expect(v.mot).toBe("pme.capture.lire.lue");
      expect(v.ton).toBe("att");
      expect(v.raison).toBe(`pme.verif.alerte.${code}`);
      expect(v.geste).toBeNull();
    }
  });

  it("sans alerte, « lue » reste « lue »", () => {
    expect(presentation({ kind: "lue" }, null)).toEqual({
      ton: "ok",
      mot: "pme.capture.lire.lue",
      raison: null,
      geste: null,
    });
    expect(presentation({ kind: "lue" })).toMatchObject({ ton: "ok" });
  });
});
