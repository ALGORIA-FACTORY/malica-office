// @vitest-environment jsdom
/**
 * La journée de l'expert-comptable — l'écran d'accueil du cabinet, lu pièce par pièce.
 *
 * Garantit que la journée se lit par client et que le filtre retrouve toute la file, que sans
 * mandat l'écran propose le portefeuille au lieu d'une revue factice, qu'une panne n'affiche
 * jamais « Votre file est à jour », et que le rendu serveur reprend les composants de
 * production (il peut être écrit dans MALICA_VISUAL_DIR pour la revue visuelle).
 */
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const donnees = vi.hoisted(() => ({ actifs: false, panne: false }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  retainSearchParams: () => ({}),
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
  useRouterState: () => "/cabinet",
  Link: ({
    to,
    params,
    children,
    ...props
  }: ComponentProps<"a"> & { to: string; params?: Record<string, string> }) =>
    createElement(
      "a",
      {
        ...props,
        href: Object.entries(params ?? {}).reduce((s, [k, v]) => s.replace(`$${k}`, v), to),
      },
      children,
    ),
  Outlet: () => createElement(Journee.options.component!),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: () => ({ isPending: false, mutate: vi.fn() }),
  useQuery: ({ queryKey }: { queryKey: string[] }) => {
    const k = queryKey[0];
    let data: unknown = [];
    if (k === "my-cabinets") data = [{ id: "cabinet", name: "Comptabilité", jurisdiction: "TN" }];
    if (k === "cab-clients")
      data = donnees.actifs
        ? [{ tenantId: "client", name: "Dossier de test", engagementStatus: "actif" }]
        : [];
    if (k === "cab-queue" && donnees.actifs)
      // Le statut d'envoi est dérivé à l'API ; la file l'affiche tel quel.
      data = (
        [
          ["comptabilisee", "recue"],
          ["retournee", "retournee"],
          ["supervisee", "validee"],
        ] as const
      ).map(([status, statut], i) => ({
        pieceId: `piece-${i}`,
        tenantId: "client",
        clientName: "Dossier de test",
        libelle: `Pièce de test ${i}`,
        status,
        statut,
        createdAt: new Date().toISOString(),
        envoyeeLe: new Date().toISOString(),
        tiers: null,
        doublonDe: null,
        demandeEnAttente: null,
        ecritureId: `ecriture-${i}`,
        montant: null,
      }));
    if (k === "mon-acces")
      data = {
        role: "expert",
        plateforme: false,
        droits: [
          "cabinet.indicateurs",
          "cabinet.parametrer",
          "cabinet.equipe",
          "cabinet.abonnements",
        ],
      };
    if (k === "cab-conseil-stats") data = { totaux: { enAttente: 0 } };
    if (k === "cab-honoraires-synthese") data = { nbRetard: 0 };
    if (k === "ref-pack") data = null;
    // La miniature de chaque ligne de la file : rien à montrer, la feuille esquissée.
    if (k === "apercu") data = null;
    return {
      data,
      isPending: false,
      isSuccess: true,
      error: donnees.panne && k === "cab-queue" ? new Error("Service indisponible") : null,
      refetch: vi.fn(),
    };
  },
}));
vi.mock("@/components/malica/dossier-courant", () => ({ useDossierCourant: () => null }));
vi.mock("@/components/malica/se-deconnecter", () => ({ SeDeconnecter: () => null }));

import { I18nProvider } from "@/i18n";
import { Route as Journee } from "@/routes/_authenticated/cabinet.index";
import { Route as Espace } from "@/routes/_authenticated/cabinet";

const interfaceReelle = () =>
  createElement(I18nProvider, null, createElement(Espace.options.component!));

describe("une journée de comptabilité compréhensible et actionnable", () => {
  beforeEach(() => {
    Object.assign(donnees, { actifs: false, panne: false });
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(cleanup);
  it("la journée se lit par client, et le filtre retrouve toute la file", () => {
    donnees.actifs = true;
    render(interfaceReelle());
    expect(screen.getByRole("region", { name: "Dossier de test" })).toBeTruthy();
    expect(screen.getByText("Pièce de test 0")).toBeTruthy();
    // Une pièce prise en charge n'attend plus rien : elle quitte la journée.
    expect(screen.queryByText("Pièce de test 2")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Doublon possible/ }));
    expect(screen.getByText("Aucune pièce ne correspond")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Afficher toute la file" }));
    expect(screen.queryByText("Aucune pièce ne correspond")).toBeNull();
  });
  it("sans mandat, propose le portefeuille et ne propose aucune revue factice", () => {
    render(interfaceReelle());
    expect(
      screen.getByRole("heading", { name: "Votre prochain dossier commence ici" }),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Commencer la revue" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Fermer le fil de Malica" })).toBeNull();
    // Trois entrées et Réglages en bas ; les pages de l'entrée ouverte en onglets.
    for (const entree of ["Au quotidien", "Dossiers", "Pilotage", "Réglages"]) {
      expect(screen.getByRole("link", { name: entree })).toBeTruthy();
    }
    expect(screen.getByRole("link", { name: "Au quotidien" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.getByRole("link", { name: "Aujourd'hui" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.getByRole("link", { name: "Échéances" })).toBeTruthy();
  });
  it("une panne n'affiche pas une file à jour", () => {
    donnees.panne = true;
    render(interfaceReelle());
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText("Votre file est à jour")).toBeNull();
  });
  it("aucune poignée de Malica ne flotte sur le travail : la barre du haut l'ouvre (E-12)", () => {
    const { container } = render(interfaceReelle());
    // Panneau fermé : rien de fixe ne recouvre la dernière action (« Valider »), en aucune langue.
    for (const poignee of screen.getAllByRole("button", { name: "Parler à Malica" })) {
      expect(poignee.className).not.toMatch(/(^|\s)fixed(\s|$)/);
    }
    expect(container.querySelector(".cab-content")!.className).not.toContain("lg:pb-24");
    // Le bouton Malica de la barre du haut ouvre le fil.
    const bouton = screen.getByRole("button", { name: "Malica", pressed: false });
    fireEvent.click(bouton);
    expect(screen.getByRole("button", { name: "Malica", pressed: true })).toBeTruthy();
  });
  it("le rendu serveur reprend les composants de production pour la revue visuelle", async () => {
    const html = renderToStaticMarkup(interfaceReelle());
    expect(html).toContain('data-surface="comptabilite"');
    expect(html).toContain("arrivée aujourd’hui");
    if (process.env["MALICA_VISUAL_DIR"]) {
      const { mkdir, writeFile } = await import("node:fs/promises");
      const dir = process.env["MALICA_VISUAL_DIR"];
      await mkdir(dir, { recursive: true });
      await writeFile(`${dir}/interface.html`, html);
    }
  });
});
