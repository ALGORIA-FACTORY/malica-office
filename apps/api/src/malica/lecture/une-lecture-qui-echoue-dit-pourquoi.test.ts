/**
 * Une lecture qui échoue dit pourquoi — jamais « la lecture n'a pas abouti » sans cause.
 *
 * ================================================================== POURQUOI
 *
 * Pilote du 8 décembre 2026 (v0.2.140, PaddleOCR actif) : deux pièces, dont un PDF de 22
 * pages, en erreur avec un code nul ; et une pièce privée dont la lecture, relancée, était
 * refusée sans que l'écran le dise. L'écran ne lit que les codes `lecture.*` du dernier
 * travail : sans code, il disait « la lecture n'a pas abouti » et proposait de reprendre la
 * photo, qui n'y était pour rien. Chaque chemin d'échec relevé ici porte désormais son code.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { codeDeLecture, issueDeLecture } from "@malica/socle/issue-de-lecture";
import type { DerniereLecture } from "@malica/socle/issue-de-lecture";

import { porteDEnvoi } from "./envoi-externe.ts";
import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "../../circuit-d-essai.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../../db.ts";
import {
  PanneFournisseur,
  RefusMetier,
  executerUnTravail,
  qualifierEchec,
} from "../../fabrique/travaux-execution.ts";
import { fabrique } from "../../depots/fabrique.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { creerAppelLocal } from "../appel-local.ts";

import { imageGrise, pdfDEssai, pleinePage } from "./pdf-d-essai.ts";
import { lireLePdf } from "./pdf-pages.ts";
import { LectureRefusee, nommerLEchec, readPieceFlow } from "./read-flow.ts";
import { relever, runVisionRead } from "./vision.ts";

/** Un PDF scanné de `pages` pages, chacune une image compressée en Flate (le PNG d'un scanner). */
const pdfScanne = (pages: number) =>
  pdfDEssai(
    Array.from({ length: pages }, () => ({
      contenu: pleinePage("Im0"),
      images: { Im0: imageGrise() },
    })),
  );

describe("un PDF qui ne se lit pas dit pourquoi", () => {
  it("un PDF cassé est un fichier illisible, pas une erreur muette", async () => {
    const casse = new TextEncoder().encode("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n");
    const echec = await relever({
      envoi: porteDEnvoi("texte_et_image"),
      dataUrl: "data:,",
      mime: "application/pdf",
      bytes: casse,
      pagesMax: REGLES_DE_LECTURE_D_ESSAI.pagesMax,
      cote: REGLES_DE_LECTURE_D_ESSAI.cotes.lecture,
      reglagesDuPdf: REGLES_DE_LECTURE_D_ESSAI.pdf,
    }).catch((e: unknown) => e);
    assert.ok(echec instanceof Error);
    assert.equal(codeDeLecture(echec.message), "lecture.pdf_illisible");
  });

  it("un scan compressé en Flate se lit, borné aux premières pages du référentiel", async () => {
    // Avant : `objs.get` levait sur une image pas encore résolue, et le scan sortait
    // « ni texte ni image nette » (`lecture.illisible`).
    const lu = await lireLePdf(pdfScanne(4), {
      reglages: REGLES_DE_LECTURE_D_ESSAI.pdf,
      pagesMax: 2,
    });
    assert.deepEqual(
      lu.images.map((p) => p.page),
      [1, 2],
    );
    assert.equal(lu.pagesNonLues, 2, "les suivantes se comptent");
    assert.equal(REGLES_DE_LECTURE_D_ESSAI.pagesMax, 24, "la borne vient du référentiel");
  });

  it("sans borne de pages, un PDF à relire en image refuse au lieu d'en supposer une (R4)", async () => {
    const echec = await relever({
      envoi: porteDEnvoi("texte_et_image"),
      dataUrl: "data:,",
      mime: "application/pdf",
      bytes: pdfScanne(1),
      cote: REGLES_DE_LECTURE_D_ESSAI.cotes.lecture,
      reglagesDuPdf: REGLES_DE_LECTURE_D_ESSAI.pdf,
    }).catch((e: unknown) => e);
    assert.ok(echec instanceof Error);
    assert.match(echec.message, /lecture\.pages_max/);
  });

  it("sans borne d'image, un relevé refuse au lieu d'en supposer une (R4)", async () => {
    const echec = await runVisionRead({
      envoi: porteDEnvoi("texte_et_image"),
      dataUrl: "data:image/png;base64,AA==",
      mime: "image/png",
      taxCodes: [],
    }).catch((e: unknown) => e);
    assert.ok(echec instanceof Error);
    assert.match(echec.message, /lecture\.cote_de_lecture/);
  });
});

describe("une erreur que la chaîne ne sait pas nommer se nomme quand même", () => {
  it("une exception quelconque devient `lecture.inattendue`, et garde son détail", () => {
    const nommee = nommerLEchec(new TypeError("x is undefined"));
    assert.ok(nommee instanceof Error);
    assert.equal(codeDeLecture(nommee.message), "lecture.inattendue");
    assert.match(nommee.message, /TypeError: x is undefined/);
    // Elle reste technique : la file ne la rejoue pas.
    assert.equal(qualifierEchec(nommee), "erreur_technique");
  });

  it("ce qui est déjà qualifié, ou déjà codé, passe tel quel", () => {
    const panne = new PanneFournisseur("lecture.lecteur_indisponible");
    const refus = new RefusMetier("plafond_atteint");
    const lecture = new LectureRefusee("piece_personnelle");
    const codee = new Error("lecture.trop_dense");
    for (const e of [panne, refus, lecture, codee]) assert.equal(nommerLEchec(e), e);
  });
});

describe("la liste dit l'échec avec sa cause", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  const avecBase = <T>(travail: Parameters<typeof sousIdentiteDuServeur<T>>[1]): Promise<T> =>
    sousIdentiteDuServeur(s.gens.amel.id, travail);
  const lectureDe = async (piece: string) => {
    const liste = (await s.fait("amel", "capture.listAvecLecture", s.pme)) as Array<{
      id: string;
      status: string;
      lectureRefusee: { motif: string; le: string } | null;
      lecture: DerniereLecture | null;
    }>;
    const p = liste.find((x) => x.id === piece);
    assert.ok(p, "la pièce est dans la liste");
    return p;
  };
  /** Ce que la file fait d'une demande de lecture : enregistrer, puis prendre et exécuter. */
  const lireParLaFile = async (piece: string, executer: () => Promise<void>) => {
    // La porte que la route appelle (`malica.ts`, `?attendre=0`) : une méthode du serveur.
    await sousIdentite(s.gens.amel.id, (db) => fabrique.enregistrerLecture(db, piece));
    const fait = await executerUnTravail(avecBase, s.pme, ["lecture_piece"], async (t) => {
      assert.equal(t.pieceId, piece);
      await executer().catch((e: unknown) => {
        throw nommerLEchec(e);
      });
    });
    assert.ok(fait, "un travail a été pris");
    return fait;
  };

  before(async () => {
    s = await monterUneSociete(`dit-pourquoi-${Date.now()}`);
  });

  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  it("une pièce privée relancée reste « refusée, privée », jamais « n'a pas abouti »", async () => {
    const piece = await s.deposer("amel", "personnel");
    const api = creerAppelLocal((travail) => sousIdentite(s.gens.amel.id, travail));
    const lire = () => readPieceFlow(api, piece).then(() => undefined);

    const premier = await lireParLaFile(piece, lire);
    assert.equal(premier.issue, "refus_metier");
    // Relancée : la base ne réinscrit pas le même motif, le refus inscrit est plus ancien que
    // la nouvelle demande.
    const second = await lireParLaFile(piece, lire);
    assert.equal(second.issue, "refus_metier");

    const p = await lectureDe(piece);
    assert.equal(p.lecture?.etat, "refuse");
    assert.equal(p.lecture?.refus, "piece_personnelle");
    assert.ok(
      p.lectureRefusee && Date.parse(p.lectureRefusee.le) < Date.parse(p.lecture.demandeLe),
    );
    assert.deepEqual(issueDeLecture(p), { kind: "refusee", motif: "piece_personnelle" });
  });

  it("une erreur technique s'inscrit avec un code, que la liste rend", async () => {
    const piece = await s.deposer("amel", "entite");
    const fait = await lireParLaFile(piece, async () => {
      throw new RangeError("Invalid string length");
    });
    assert.equal(fait.issue, "erreur_technique");

    const p = await lectureDe(piece);
    assert.equal(p.lecture?.etat, "en_erreur");
    assert.equal(p.lecture?.code, "lecture.inattendue");
    // Le motif brut ne voyage pas : ni message, ni refus.
    assert.equal(p.lecture?.refus, null);
    assert.deepEqual(issueDeLecture(p), { kind: "echec", code: "lecture.inattendue" });
  });

  it("une pièce dont le fichier n'est jamais arrivé le dit, jamais « introuvable »", async () => {
    // La ligne s'écrit d'abord, le fichier ensuite : un dépôt interrompu laisse la ligne seule.
    const piece = await s.deposer("amel", "entite");
    const api = creerAppelLocal((travail) => sousIdentite(s.gens.amel.id, travail));
    const fait = await lireParLaFile(piece, () => readPieceFlow(api, piece).then(() => undefined));
    assert.equal(fait.issue, "erreur_technique");
    // La photo se reprend : relire ne peut rien trouver de plus.
    assert.deepEqual(issueDeLecture(await lectureDe(piece)), {
      kind: "a_reprendre",
      code: "lecture.fichier_absent",
    });
  });

  it("la pièce d'une autre société reste « introuvable » : rien ne dit qu'elle existe", async () => {
    const autre = await monterUneSociete(`dit-pourquoi-autre-${Date.now()}`);
    try {
      const piece = await autre.deposer("amel", "entite");
      const api = creerAppelLocal((travail) => sousIdentite(s.gens.amel.id, travail));
      const echec = await readPieceFlow(api, piece).catch((e: unknown) => e);
      assert.ok(echec instanceof Error);
      assert.equal(codeDeLecture(echec.message), null);
    } finally {
      await autre.fermer();
    }
  });
});
