// @vitest-environment jsdom
/**
 * La note d'honoraires en PDF (recette du 3 décembre 2026, E-02).
 *
 * Émise, la note ne s'imprimait pas : le cabinet devait la refaire ailleurs. Elle passe
 * désormais par la mise en page de la facture de Malica (`rendreFactureEnPdf`), préparée par
 * `noteDHonorairesImprimable` depuis ce que la base a figé. L'émetteur est la comptabilité :
 * ni marque ni RIB d'ALGORIA. Un brouillon ne s'imprime pas. Données manifestement fictives.
 */
import type { FactureHonorairesDossier } from "@malica/socle/ports/repositories";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const scanner = vi.hoisted(() => ({ buildImagesPdf: vi.fn() }));
vi.mock("../scanner", () => ({ buildImagesPdf: scanner.buildImagesPdf }));
/** Le dictionnaire rend sa clé, suivie de ses valeurs. */
const t = (cle: string, v?: Record<string, string | number>) =>
  v ? `${cle} ${Object.values(v).join(" ")}` : cle;

const NOTE: FactureHonorairesDossier = {
  id: "f1",
  tenantId: "cabinet",
  clientTenantId: "pme-1",
  clientName: "Cliente d'essai",
  mandatId: null,
  numero: "H-2026-0003",
  periodeDu: "2026-11-01",
  periodeAu: "2026-11-30",
  statut: "emise",
  tauxTvaCode: "TVA_ESSAI",
  tauxTva: "0.190000",
  totalHt: "713.000",
  totalTva: "135.470",
  droitsFixes: "1.000",
  droitsLibelle: "Droit d'essai",
  totalTtc: "849.470",
  encaisse: "0.000",
  retenu: "0.000",
  reste: "849.470",
  aRendre: "0.000",
  certificatAttendu: false,
  devise: "TND",
  emiseLe: "2026-12-03",
  echeanceLe: "2027-01-02",
  payeeLe: null,
  annuleeLe: null,
  avoirDe: null,
  createdAt: "2026-12-03T00:00:00.000Z",
  cabinet: {
    name: "Cabinet d'essai",
    legalId: "0000000/X/A/M/000",
    adresse: "1 rue de l'Essai\n1000 Ville",
  },
  client: {
    name: "Cliente d'essai",
    legalId: "1111111/Y/A/M/000",
    adresse: "2 avenue Fictive",
    statut: "professionnel",
  },
  origine: null,
  manques: [],
  mandat: null,
  lignes: [
    {
      id: "l1",
      ordre: 1,
      libelle: "Forfait d'essai",
      quantite: "1",
      prixUnitaire: "600.000",
      montantHt: "600.000",
    },
  ],
  encaissements: [],
  remboursements: [],
  mentions: [],
};

import { noteDHonorairesImprimable } from "@/lib/facture-imprimable";

import { rendreFactureEnPdf } from "../facture-pdf";

let ecrits: string[] = [];

/** Un canevas qui enregistre au lieu de dessiner. */
function faux(): HTMLCanvasElement {
  const ctx = new Proxy(
    {
      measureText: (x: string) => ({ width: x.length * 14 }),
      fillText: (x: string) => void ecrits.push(x),
    } as Record<string, unknown>,
    { get: (cible, nom: string) => (nom in cible ? cible[nom] : () => undefined), set: () => true },
  );
  return {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toBlob: (cb: BlobCallback) => cb(new Blob([new Uint8Array([1])])),
  } as unknown as HTMLCanvasElement;
}

beforeEach(() => {
  ecrits = [];
  scanner.buildImagesPdf.mockReset();
  scanner.buildImagesPdf.mockReturnValue(new Blob(["%PDF"], { type: "application/pdf" }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("la note d'honoraires prête à dessiner", () => {
  it("la comptabilité en est l'émetteur : son nom en tête, ni RIB ni marque d'ALGORIA", () => {
    const n = noteDHonorairesImprimable(NOTE, t as never, "fr", "2026-12-03");
    expect(n.marque).toBe("Cabinet d'essai");
    expect(n.titre).toBe("facture.pdf.note.titre");
    expect(n.de.nom).toBe("Cabinet d'essai");
    expect(n.a.nom).toBe("Cliente d'essai");
    expect(n.banque).toBeNull();
    expect(n.arretee).toBeNull();
    expect(n.fichier).toBe("H-2026-0003.pdf");
    expect(n.signal).toBe("alerte");
  });

  it("porte les montants que la base a figés, le droit fixe sous son nom", () => {
    const n = noteDHonorairesImprimable(NOTE, t as never, "fr", "2026-12-03");
    const valeurs = n.totaux.map((x) => `${x.libelle}=${x.valeur}`).join(" | ");
    expect(valeurs).toContain("713,000");
    expect(valeurs).toContain("135,470");
    expect(valeurs).toContain("848,470");
    expect(valeurs).toContain("Droit d'essai=1,000");
    expect(n.net.montant).toBe(n.totaux.at(-1)!.valeur);
  });

  it("un avoir se dit avoir ; un brouillon ne s'imprime pas", () => {
    const avoir = noteDHonorairesImprimable(
      { ...NOTE, avoirDe: "f0", totalTtc: "-849.470" },
      t as never,
      "fr",
      "2026-12-03",
    );
    expect(avoir.titre).toBe("facture.pdf.note.avoir.titre");
    expect(avoir.signal).toBe("neutre");
    expect(() =>
      noteDHonorairesImprimable(
        { ...NOTE, statut: "brouillon", numero: null, emiseLe: null },
        t as never,
        "fr",
        "2026-12-03",
      ),
    ).toThrow("facture.pdf.note.non_emise");
  });

  it("porte l'adresse et le matricule des deux parties", () => {
    const n = noteDHonorairesImprimable(NOTE, t as never, "fr", "2026-12-03");
    expect(n.de.lignes.slice(0, 2)).toEqual(["1 rue de l'Essai", "1000 Ville"]);
    expect(n.de.lignes[2]).toContain("0000000/X/A/M/000");
    expect(n.a.lignes[0]).toBe("2 avenue Fictive");
    expect(n.a.lignes[1]).toContain("1111111/Y/A/M/000");
  });

  it("dit « services à l'exportation » au client étranger facturé sans TVA, à lui seul", () => {
    const objet = (statut: string, totalTva: string) =>
      noteDHonorairesImprimable(
        { ...NOTE, totalTva, client: { ...NOTE.client, statut } },
        t as never,
        "fr",
        "2026-12-03",
      ).objet.texte;
    expect(objet("non_etabli", "0.000")).toContain("cab.hono.exportation");
    expect(objet("non_etabli", "135.470")).not.toContain("cab.hono.exportation");
    expect(objet("professionnel", "0.000")).not.toContain("cab.hono.exportation");
  });

  it("se dessine par la mise en page de la facture, au nom de son numéro", async () => {
    vi.spyOn(document, "createElement").mockImplementation(() => faux() as never);
    const rendu = await rendreFactureEnPdf(
      noteDHonorairesImprimable(NOTE, t as never, "fr", "2026-12-03"),
      "ltr",
    );
    expect(rendu.name).toBe("H-2026-0003.pdf");
    for (const attendu of ["Cabinet d'essai", "facture.pdf.note.titre", "H-2026-0003"]) {
      expect(ecrits).toContain(attendu);
    }
    expect(ecrits.some((x) => x.includes("ALGORIA"))).toBe(false);
  });
});
