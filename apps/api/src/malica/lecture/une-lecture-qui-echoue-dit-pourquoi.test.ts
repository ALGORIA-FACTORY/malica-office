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
import { deflateSync } from "node:zlib";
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

import { extrairePagesScannees } from "./pdf-image.ts";
import { LectureRefusee, nommerLEchec, readPieceFlow } from "./read-flow.ts";
import { relever, runVisionRead } from "./vision.ts";

/**
 * Un PDF scanné de `pages` pages, chaque page une image en niveaux de gris compressée en Flate
 * — le PNG d'un scanner, que pdf.js 6 ne résout pas avant la fin de la liste d'opérations.
 */
function pdfScanne(pages: number): Uint8Array {
  const largeur = 40;
  const hauteur = 50;
  const pixels = deflateSync(Buffer.alloc(largeur * hauteur, 200));
  const objets: Buffer[] = [];
  const kids: string[] = [];
  // 1 catalogue, 2 arbre ; puis, par page : page, contenu, image.
  for (let p = 0; p < pages; p += 1) {
    const n = 3 + p * 3;
    kids.push(`${n} 0 R`);
    const contenu = Buffer.from(`q 400 0 0 500 0 0 cm /Im0 Do Q`);
    objets[n] = Buffer.from(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] ` +
        `/Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`,
    );
    objets[n + 1] = Buffer.concat([
      Buffer.from(`<< /Length ${contenu.length} >>\nstream\n`),
      contenu,
      Buffer.from("\nendstream"),
    ]);
    objets[n + 2] = Buffer.concat([
      Buffer.from(
        `<< /Type /XObject /Subtype /Image /Width ${largeur} /Height ${hauteur} ` +
          `/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode ` +
          `/Length ${pixels.length} >>\nstream\n`,
      ),
      pixels,
      Buffer.from("\nendstream"),
    ]);
  }
  objets[1] = Buffer.from("<< /Type /Catalog /Pages 2 0 R >>");
  objets[2] = Buffer.from(`<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`);

  const morceaux: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const positions: number[] = [];
  let taille = morceaux[0]!.length;
  for (let i = 1; i < objets.length; i += 1) {
    positions[i] = taille;
    const obj = Buffer.concat([Buffer.from(`${i} 0 obj\n`), objets[i]!, Buffer.from("\nendobj\n")]);
    morceaux.push(obj);
    taille += obj.length;
  }
  const xref = [
    `xref\n0 ${objets.length}\n0000000000 65535 f \n`,
    ...positions.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objets.length} /Root 1 0 R >>\nstartxref\n${taille}\n%%EOF\n`,
  ].join("");
  morceaux.push(Buffer.from(xref));
  return new Uint8Array(Buffer.concat(morceaux));
}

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
    }).catch((e: unknown) => e);
    assert.ok(echec instanceof Error);
    assert.equal(codeDeLecture(echec.message), "lecture.pdf_illisible");
  });

  it("un scan compressé en Flate se lit, borné aux premières pages du référentiel", async () => {
    // Avant : `objs.get` levait sur une image pas encore résolue, et le scan sortait
    // « ni texte ni image nette » (`lecture.illisible`).
    const pages = await extrairePagesScannees(pdfScanne(4), 2);
    assert.deepEqual(
      pages.map((p) => p.page),
      [1, 2],
    );
    assert.equal(REGLES_DE_LECTURE_D_ESSAI.pagesMax, 5, "la borne vient du référentiel");
  });

  it("sans borne de pages, un PDF à relire en image refuse au lieu d'en supposer une (R4)", async () => {
    const echec = await relever({
      envoi: porteDEnvoi("texte_et_image"),
      dataUrl: "data:,",
      mime: "application/pdf",
      bytes: pdfScanne(1),
      cote: REGLES_DE_LECTURE_D_ESSAI.cotes.lecture,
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
});
