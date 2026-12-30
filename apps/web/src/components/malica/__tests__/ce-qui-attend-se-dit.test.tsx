/**
 * Ce qui attend sur l'appareil ne part que lorsque l'application est ouverte
 * avec du réseau : l'accueil et la liste le disent, tant que la file n'est pas
 * vide. Un refus, lui, attend un geste : la phrase ne le compte pas.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { ElementDeFile, EtatElement } from "@/lib/hors-ligne/file";

const etat = vi.hoisted(() => ({ elements: [] as unknown[], enLigne: false }));

vi.mock("@/hooks/use-reseau", () => ({ useReseau: () => ({ enLigne: etat.enLigne }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: unknown }) => createElement("a", null, children as never),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    file: { elements: etat.elements, reessayer: vi.fn(), abandonner: vi.fn(), recibler: vi.fn() },
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: { count?: number }) =>
      v?.count === undefined ? cle : `${cle}:${v.count}`,
    locale: "fr",
  }),
}));

import { FileLocale, PastilleAEnvoyer } from "@/components/malica/file-locale";

let n = 0;
const element = (e: EtatElement): ElementDeFile => ({
  cle: `k-${++n}`,
  tenantId: "t",
  entityId: null,
  source: "photo",
  vis: "partage",
  contentType: "image/jpeg",
  remplace: null,
  nomFichier: "photo.jpg",
  taille: 1000,
  creeLe: "2026-12-29T08:00:00.000Z",
  etat: e,
  pieceId: null,
  tentatives: 0,
  prochainEssaiLe: null,
  derniereErreur: null,
});
const accueil = () => renderToStaticMarkup(createElement(PastilleAEnvoyer));
const liste = () => renderToStaticMarkup(createElement(FileLocale, {}));

describe("ce qui attend sur l'appareil", () => {
  it("rien n'attend : rien ne s'affiche", () => {
    etat.elements = [];
    expect(accueil()).toBe("");
    expect(liste()).toBe("");
  });

  it("dit combien de pièces attendent et ce qu'il faut faire, à l'accueil et dans la liste", () => {
    etat.elements = [element("a_envoyer"), element("enregistree"), element("echec_definitif")];
    expect(accueil()).toContain("pme.file.attend:2");
    expect(liste()).toContain("pme.file.attend:2");
  });

  it("avec du réseau, dit que l'envoi se fait, et ne demande pas d'ouvrir l'application", () => {
    etat.enLigne = true;
    etat.elements = [element("a_envoyer"), element("enregistree")];
    expect(accueil()).toContain("pme.file.attend.enLigne:2");
    expect(liste()).toContain("pme.file.attend.enLigne:2");
    expect(liste()).not.toContain("pme.file.etat.a_envoyer");
    etat.enLigne = false;
    expect(liste()).toContain("pme.file.etat.a_envoyer");
  });

  it("un refus seul garde sa pastille, sans promettre un départ", () => {
    etat.elements = [element("echec_definitif")];
    expect(accueil()).toContain("pme.file.pastille:1");
    expect(accueil() + liste()).not.toContain("pme.file.attend");
  });
});
