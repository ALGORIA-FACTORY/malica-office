// @vitest-environment jsdom
/**
 * La barre du haut de l'espace société (6 décembre 2026) :
 * - la pastille de la personne EST l'icône des Réglages — sa photo ou son initiale, et
 *   l'engrenage en badge ; elle garde son nom « Réglages » pour le lecteur d'écran ;
 * - « Vos espaces » y paraît, sur tous les écrans, pour qui a une société ET une
 *   comptabilité (ou la tour), et pas pour qui n'a que sa société.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  orgs: [] as Array<{ id: string; kind: string; name: string }>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...p }: { to: string; children: ReactNode }) => (
    <a href={to} {...p}>
      {children}
    </a>
  ),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    identity: { listMyOrganizations: async () => api.orgs },
    tour: { suisJePlateforme: async () => false },
  }),
}));

import { EntetePme } from "../entete-pme";

function monter(photo: string | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EntetePme
        initiale="W"
        photo={photo}
        cloche={{ nonLues: 0, derniere: null }}
        ariane="Accueil"
      />
    </QueryClientProvider>,
  );
  return client;
}

afterEach(cleanup);

describe("la barre du haut de l'espace société", () => {
  beforeEach(() => {
    api.orgs = [{ id: "s", kind: "pme", name: "Société" }];
  });

  it("l'initiale mène aux Réglages, avec l'engrenage en badge", () => {
    monter();
    const reglages = screen.getByRole("link", { name: "pme.reglages.titre" });
    expect(reglages.getAttribute("href")).toBe("/pme/reglages");
    expect(reglages.textContent).toBe("W");
    expect(reglages.querySelector("[data-engrenage]")).not.toBeNull();
  });

  it("la photo remplace l'initiale, le badge reste", () => {
    monter("data:image/png;base64,AAAA");
    const reglages = screen.getByRole("link", { name: "pme.reglages.titre" });
    expect(reglages.querySelector("img")).not.toBeNull();
    expect(reglages.querySelector("[data-engrenage]")).not.toBeNull();
  });

  it("« Vos espaces » paraît avec une société et une comptabilité", async () => {
    api.orgs = [...api.orgs, { id: "c", kind: "cabinet", name: "Cabinet" }];
    monter();
    const lien = await screen.findByRole("link", { name: "espaces.vos" });
    expect(lien.getAttribute("href")).toBe("/office");
  });

  it("« Vos espaces » ne paraît pas avec la seule société", async () => {
    const client = monter();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByRole("link", { name: "espaces.vos" })).toBeNull();
  });
});
