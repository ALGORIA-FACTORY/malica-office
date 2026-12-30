/**
 * Ce que l'appareil enverra seul est ce que la page enverrait : mêmes requêtes,
 * dans le même ordre, et rien de ce que la page retiendrait.
 */
import { describe, expect, it, vi } from "vitest";

const envoyees = vi.hoisted(() => [] as { chemin: string; init: RequestInit }[]);
vi.mock("@/lib/transport", () => ({
  transport: () => ({
    appeler: async (chemin: string, init: RequestInit) => {
      envoyees.push({ chemin, init });
      return new Response(JSON.stringify({ travailId: "w", deja: false }));
    },
    json: async (chemin: string, init: RequestInit) => {
      envoyees.push({ chemin, init });
      return { resultat: { id: PIECE } };
    },
  }),
}));

import { creerCaptureHttp } from "@/verticals/malica-office/adapters/http/capture";
import { creerMalicaHttp } from "@/verticals/malica-office/adapters/http/malica";

import { pieceDeLElement, PIECE_A_VENIR, requetesRestantes } from "../envoi";
import { nouvelElement, type ElementDeFile } from "../file";
import { suiviDuPas } from "../vidage";

const PIECE = "11111111-1111-4111-8111-111111111111";
const element: ElementDeFile = nouvelElement(
  {
    cle: "k",
    compteId: "u1",
    tenantId: "t1",
    entityId: "e1",
    source: "photo",
    vis: "entite",
    contentType: "image/jpeg",
    nomFichier: "photo.jpg",
    taille: 3,
    trace: "22222222-2222-4222-8222-222222222222",
  },
  0,
);
const etats = (e: ElementDeFile) => requetesRestantes(e).map((x) => x.etat);

describe("ce qui reste à envoyer", () => {
  it("est mot pour mot ce que la page envoie", async () => {
    const capture = creerCaptureHttp();
    const id = await capture.enregistrer(
      pieceDeLElement(element),
      suiviDuPas(element, "enregistrer"),
    );
    await capture.deposerOctets(
      id,
      new Blob(["abc"]),
      element.contentType,
      suiviDuPas(element, "octets"),
    );
    await creerMalicaHttp().demanderLaLecture(id, suiviDuPas(element, "lecture"));
    const prevues = requetesRestantes(element).map(({ requete }) => ({
      chemin: requete!.chemin.replace(PIECE_A_VENIR, PIECE),
      entetes: requete!.entetes,
      corps: requete!.corps,
    }));
    expect(prevues).toEqual(
      envoyees.map(({ chemin, init }) => ({
        chemin,
        entetes: init.headers,
        corps: typeof init.body === "string" ? init.body : undefined,
      })),
    );
  });

  it("commence au pas où l'élément en est", () => {
    expect(etats(element)).toEqual(["enregistree", "deposee", "lecture_demandee"]);
    expect(etats({ ...element, etat: "enregistree", pieceId: PIECE })).toEqual([
      "deposee",
      "lecture_demandee",
    ]);
    expect(etats({ ...element, etat: "deposee", pieceId: PIECE })).toEqual(["lecture_demandee"]);
  });

  it("une pièce privée, ou un reçu écrit par Malica, part sans demander de lecture", () => {
    for (const e of [
      { ...element, vis: "personnel" as const },
      { ...element, documentKind: "recu_de_paiement" },
    ]) {
      expect(requetesRestantes(e).at(-1)).toEqual({ etat: "lecture_demandee" });
    }
  });

  it.each([
    ["refusé", { etat: "echec_definitif" as const }],
    ["abandonné", { abandonneLe: "2026-12-29T08:00:00.000Z" }],
    ["sans compte", { compteId: null }],
  ])("un élément %s ne part pas seul", (_nom, change) => {
    expect(requetesRestantes({ ...element, ...change })).toEqual([]);
  });
});
