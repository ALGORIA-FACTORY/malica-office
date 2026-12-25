/**
 * Le lot qui voyage dans l'URL — ce qu'on en lit, et ce qu'on en jette.
 *
 * Il existe parce que l'obturateur mène désormais à l'écran de capture : sans
 * les identifiants de la photo qu'on vient de prendre, cet écran demanderait
 * la destination des trente pièces non lues du dossier pour une seule photo.
 *
 * Et parce qu'un paramètre d'URL vient de l'extérieur : ce qui n'a pas la
 * forme d'un identifiant est jeté, pas corrigé.
 */
import { describe, expect, it } from "vitest";

import { nouvelElement, PLAFOND_ELEMENTS, type ElementDeFile } from "@/lib/hors-ligne/file";
import type { PieceLue } from "@malica/socle/ports/repositories";

import {
  aLireHorsDeLaFile,
  ecarterLesRefusees,
  identifiantsDuLot,
  lireLotDeCapture,
  piecesDesRefus,
  piecesDuLot,
  piecesTenuesParLaFile,
  retirerDuLot,
  suiteDuPassage,
  urlDeLaReprise,
} from "@/lib/lot-de-capture";

const UN = "0b6f1d2e-3c4a-4b5c-8d9e-0f1a2b3c4d5e";
const DEUX = "11111111-2222-4333-8444-555555555555";

describe("le lot passé dans l'URL", () => {
  it("garde les identifiants, dans l'ordre reçu", () => {
    expect(identifiantsDuLot(`${UN},${DEUX}`)).toEqual([UN, DEUX]);
  });

  it("jette ce qui n'a pas la forme d'un identifiant", () => {
    expect(identifiantsDuLot(`${UN},../../etc,<script>,42`)).toEqual([UN]);
  });

  it("ne garde qu'une fois le même identifiant", () => {
    expect(identifiantsDuLot(`${UN},${UN}`)).toEqual([UN]);
  });

  it("ne lit jamais plus que le plafond de la file", () => {
    // Une liste bricolée à la main ne doit pas devenir dix mille comparaisons
    // à chaque rendu de l'écran.
    const beaucoup = Array.from(
      { length: PLAFOND_ELEMENTS + 20 },
      (_, i) => `11111111-2222-4333-8444-${String(i).padStart(12, "0")}`,
    ).join(",");
    expect(identifiantsDuLot(beaucoup)).toHaveLength(PLAFOND_ELEMENTS);
  });

  it("un lot absent, vide ou entièrement faux vaut « montre-moi ce qui traîne »", () => {
    expect(lireLotDeCapture({})).toEqual({});
    expect(lireLotDeCapture({ pieces: "" })).toEqual({});
  });

  it("ne part de « Pour qui ? » qu'avec un lot, et seulement sur la valeur admise", () => {
    const id = "11111111-2222-4333-8444-555555555555";
    expect(lireLotDeCapture({ pieces: id, depart: "destination" })).toEqual({
      pieces: id,
      depart: "destination",
    });
    expect(lireLotDeCapture({ depart: "destination" })).toEqual({});
    expect(lireLotDeCapture({ pieces: id, depart: "ailleurs" })).toEqual({ pieces: id });
    expect(lireLotDeCapture({ pieces: "nimporte,quoi" })).toEqual({});
    expect(lireLotDeCapture({ pieces: 42 })).toEqual({});
  });

  it("un lot lisible ressort normalisé, jamais tel qu'il est arrivé", () => {
    expect(lireLotDeCapture({ pieces: `${UN.toUpperCase()} , bruit` })).toEqual({ pieces: UN });
  });

  it("le contexte d'où l'on vient : seulement les valeurs admises", () => {
    expect(lireLotDeCapture({ dossier: "achats" })).toEqual({ dossier: "achats" });
    expect(lireLotDeCapture({ dossier: "../x" })).toEqual({});
    expect(lireLotDeCapture({ dossier: "A".repeat(3) })).toEqual({});
    expect(lireLotDeCapture({ pour: "moi", depuis: "echeance" })).toEqual({
      pour: "moi",
      depuis: "echeance",
    });
    expect(lireLotDeCapture({ pour: "lui", depuis: "ailleurs" })).toEqual({});
    expect(lireLotDeCapture({ pieces: UN, pour: "moi" })).toEqual({ pieces: UN, pour: "moi" });
  });

  it("après un dépôt, le dossier et « pour moi » suivent la photo suivante (revue de #277)", () => {
    expect(suiteDuPassage([UN], { dossier: "banque", depuis: "echeance" })).toEqual({
      pieces: UN,
      dossier: "banque",
    });
    expect(suiteDuPassage([], { pour: "moi" })).toEqual({ pour: "moi" });
    expect(suiteDuPassage([UN, DEUX], null)).toEqual({ pieces: `${UN},${DEUX}` });
  });
});

const piece = (id: string, autre: Partial<PieceLue> = {}): PieceLue => ({
  id,
  status: "capturee",
  createdAt: "2026-11-13T10:00:00Z",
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

describe("le lot de l'écran de capture (G2 : une pièce « Pour moi » n'y revient pas)", () => {
  it("une pièce gardée pour soi n'est plus à destiner, ni à lire", () => {
    const lot = piecesDuLot([piece(UN), piece(DEUX, { gardeeLe: "2026-11-13" })], []);
    expect(lot.map((p) => p.id)).toEqual([UN]);
  });

  it("ni une pièce déjà lue, ni un document joint, ni un reçu", () => {
    const lot = piecesDuLot(
      [
        piece(UN, { status: "lue" }),
        piece(DEUX, { jointe: true }),
        piece("x", { accompagne: true }),
      ],
      [],
    );
    expect(lot).toEqual([]);
  });

  it("le passage ne retient que les pièces qu'il nomme", () => {
    const lot = piecesDuLot([piece(UN), piece(DEUX)], [DEUX]);
    expect(lot.map((p) => p.id)).toEqual([DEUX]);
  });
});

describe("la progression survit au rechargement (G6b) — dans l'URL", () => {
  it("l'étape se lit avec un lot, et seulement entre « Pour qui ? » et le règlement", () => {
    expect(lireLotDeCapture({ pieces: UN, etape: "3" }).etape).toBe(3);
    expect(lireLotDeCapture({ pieces: UN, etape: 3 }).etape).toBe(3);
    expect(lireLotDeCapture({ pieces: UN, etape: "7" }).etape).toBe(7);
  });

  it("le zéro, l'inconnu et le bricolé sont jetés", () => {
    for (const etape of ["0", "9", "-1", "2.5", "abc", "", "1e1"])
      expect(lireLotDeCapture({ pieces: UN, etape }).etape).toBeUndefined();
  });

  it("le bilan (8) se reprend : on y revient de la fiche d'une pièce", () => {
    expect(lireLotDeCapture({ pieces: UN, etape: "8" }).etape).toBe(8);
    expect(urlDeLaReprise(8, [UN], null)).toEqual({ pieces: UN, etape: 8 });
  });

  it("la pièce regardée ne se reprend qu'à « Vérifier », et seulement si elle est du lot", () => {
    expect(lireLotDeCapture({ pieces: UN, etape: "4", vue: UN }).vue).toBe(UN);
    expect(lireLotDeCapture({ pieces: UN, etape: "3", vue: UN }).vue).toBeUndefined();
    expect(lireLotDeCapture({ pieces: UN, etape: "4", vue: DEUX }).vue).toBeUndefined();
    expect(urlDeLaReprise(4, [UN, DEUX], null, DEUX).vue).toBe(DEUX);
  });

  it("sans lot, l'étape n'a rien à reprendre : elle est jetée", () => {
    expect(lireLotDeCapture({ etape: "3" }).etape).toBeUndefined();
  });

  it("l'URL de la reprise porte l'étape et le lot, et garde le contexte d'où l'on vient", () => {
    expect(urlDeLaReprise(3, [UN, DEUX], { dossier: "achats", pour: "moi" })).toEqual({
      pieces: `${UN},${DEUX}`,
      etape: 3,
      dossier: "achats",
      pour: "moi",
    });
  });

  it("à l'étape 0, ou sans lot, il n'y a rien à reprendre", () => {
    expect(urlDeLaReprise(0, [UN], null)).toEqual({ pieces: UN });
    expect(urlDeLaReprise(3, [], null)).toEqual({});
  });
});

/*
 * Recette H-23 (4 décembre 2026) : après « Abandonner » un envoi refusé, sa
 * pièce vide était effacée du serveur mais restait dans le lot (« 1 pièce »,
 * « Suivant (1) »), et « Lire la pièce » tombait sur « Pièce introuvable ».
 */
describe("un envoi refusé, puis abandonné, sort du lot (H-23)", () => {
  it("une pièce que la file tient refusée n'est pas comptée dans le lot", () => {
    const refus = piecesDesRefus([{ pieceId: DEUX }, { pieceId: null }]);
    expect(refus).toBe(DEUX);
    const lot = ecarterLesRefusees([piece(UN), piece(DEUX)], identifiantsDuLot(refus));
    expect(lot.map((p) => p.id)).toEqual([UN]);
  });

  it("sans refus, le lot est rendu tel quel", () => {
    const pieces = [piece(UN)];
    expect(ecarterLesRefusees(pieces, [])).toBe(pieces);
  });

  it("l'abandon retire la pièce du lot de l'URL, et garde le reste", () => {
    expect(retirerDuLot({ pieces: `${UN},${DEUX}`, dossier: "achats" }, DEUX)).toEqual({
      pieces: UN,
      dossier: "achats",
    });
  });

  it("le dernier identifiant parti, l'écran revient à ce qu'il était avant la photo", () => {
    expect(
      retirerDuLot({ pieces: UN, depart: "destination", etape: 2, dossier: "achats" }, UN),
    ).toEqual({ dossier: "achats" });
  });

  it("un identifiant absent du lot ne change rien", () => {
    const lot = { pieces: UN, dossier: "achats" };
    expect(retirerDuLot(lot, DEUX)).toBe(lot);
  });
});

/*
 * Recette H-24 : l'abandon dont l'effacement est en panne retirait l'élément de
 * la file ; sa pièce vide revenait dans le lot (« Suivant (1) ») et dans
 * « À lire ». Un élément abandonné tient sa pièce comme un refus.
 */
describe("la file tient les pièces refusées et abandonnées (H-24)", () => {
  const element = (cle: string, autre: Partial<ElementDeFile>): ElementDeFile => ({
    ...nouvelElement(
      {
        cle,
        tenantId: "t",
        entityId: null,
        source: "photo",
        vis: "entite",
        contentType: "application/pdf",
        nomFichier: `${cle}.pdf`,
        taille: 1,
      },
      Date.UTC(2026, 11, 4),
    ),
    ...autre,
  });

  it("refusée ou abandonnée, la pièce est tenue ; en route, elle ne l'est pas", () => {
    const elements = [
      element("refus", { etat: "echec_definitif", pieceId: UN }),
      element("abandon", {
        etat: "echec_definitif",
        pieceId: DEUX,
        abandonneLe: "2026-12-04T18:00:00.000Z",
      }),
      element("route", { etat: "enregistree", pieceId: "33333333-2222-4333-8444-555555555555" }),
    ];
    expect(identifiantsDuLot(piecesTenuesParLaFile(elements))).toEqual([UN, DEUX]);
  });

  it("« À lire » ne compte pas la pièce vide d'un abandon en attente d'effacement", () => {
    const abandon = element("abandon", {
      etat: "echec_definitif",
      pieceId: DEUX,
      abandonneLe: "2026-12-04T18:00:00.000Z",
    });
    const aLire = aLireHorsDeLaFile([piece(UN), piece(DEUX)], [abandon]);
    expect(aLire.map((p) => p.id)).toEqual([UN]);
  });
});
