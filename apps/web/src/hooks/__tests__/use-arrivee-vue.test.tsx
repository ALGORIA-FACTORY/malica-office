// @vitest-environment jsdom
/**
 * L'arrivée vue suit le COMPTE (UX-06 / ONB-30).
 *
 * Le serveur est la seule mémoire : rien dans le stockage de l'appareil, donc
 * rien à rejouer à la reconnexion ni sur un autre appareil. Tant que le
 * serveur n'a pas répondu, on ne présente rien — on ne devine pas.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ lire: vi.fn(), marquer: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ identity: { monProfil: api.lire, marquerMonArriveeVue: api.marquer } }),
}));

import { arriveeAPresenter, useArriveeVue } from "../use-arrivee-vue";

const profil = (arrivee_vue: boolean) => ({
  prenom: "Amel",
  nom: null,
  display_name: "Amel",
  cote_du_plus: "droite",
  arrivee_vue,
});

beforeEach(() => {
  window.localStorage.clear();
  api.lire.mockReset();
  api.marquer.mockReset();
});

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const enveloppe = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, ...renderHook(() => useArriveeVue(), { wrapper: enveloppe }) };
}

describe("l'état de l'arrivée, lu sur le compte", () => {
  it("rien n'est dit tant que le serveur n'a pas répondu", () => {
    api.lire.mockReturnValue(new Promise(() => {}));
    const { result } = monter();
    expect(result.current).toMatchObject({ chargee: false, vue: false });
  });

  it("un compte sans profil n'a pas vu l'arrivée", async () => {
    api.lire.mockResolvedValue(null);
    const { result } = monter();
    await waitFor(() => expect(result.current.chargee).toBe(true));
    expect(result.current.vue).toBe(false);
  });

  it("un compte qui l'a vue ne la revoit pas, sur n'importe quel appareil", async () => {
    api.lire.mockResolvedValue(profil(true));
    const { result } = monter();
    await waitFor(() => expect(result.current.chargee).toBe(true));
    expect(result.current.vue).toBe(true);
  });

  it("une copie remise par l'appareil ne décide pas : on attend le serveur (A-01)", async () => {
    // Rechargement 1 s après « C'est exact » : l'appareil garde encore
    // « non vue », le serveur dit « vue ».
    let repondre: (p: unknown) => void = () => {};
    api.lire.mockReturnValue(new Promise((r) => (repondre = r)));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["mon-profil"], profil(false));
    await client.invalidateQueries({ queryKey: ["mon-profil"], refetchType: "none" });
    const enveloppe = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useArriveeVue(), { wrapper: enveloppe });
    expect(result.current.chargee).toBe(false);
    await act(async () => repondre(profil(true)));
    await waitFor(() => expect(result.current.chargee).toBe(true));
    expect(result.current.vue).toBe(true);
  });

  it("une lecture en échec ne présente rien et n'invente rien", async () => {
    api.lire.mockRejectedValue(new Error("réseau"));
    const { result } = monter();
    await waitFor(() => expect(api.lire).toHaveBeenCalled());
    expect(result.current).toMatchObject({ chargee: false, vue: false });
  });

  it("le stockage de l'appareil n'est plus ni lu ni écrit", async () => {
    window.localStorage.setItem("malica.bienvenue.vue", "1");
    api.lire.mockResolvedValue(profil(false));
    api.marquer.mockResolvedValue(true);
    const { result } = monter();
    await waitFor(() => expect(result.current.chargee).toBe(true));
    expect(result.current.vue).toBe(false);
    act(() => result.current.marquerVue());
    await waitFor(() => expect(api.marquer).toHaveBeenCalledTimes(1));
    expect(window.localStorage.getItem("malica.bienvenue.vue")).toBe("1");
    expect(window.localStorage.length).toBe(1);
  });
});

describe("marquer l'arrivée vue", () => {
  it("s'écrit sur le serveur, et se voit aussitôt, y compris sans profil", async () => {
    api.lire.mockResolvedValue(null);
    api.marquer.mockImplementation(async () => {
      api.lire.mockResolvedValue(profil(true));
      return true;
    });
    const { result } = monter();
    await waitFor(() => expect(result.current.chargee).toBe(true));
    act(() => result.current.marquerVue());
    await waitFor(() => expect(result.current.vue).toBe(true));
    expect(api.marquer).toHaveBeenCalledTimes(1);
  });

  it("un compte qui l'a déjà vue n'écrit pas une seconde fois", async () => {
    api.lire.mockResolvedValue(profil(true));
    const { result } = monter();
    await waitFor(() => expect(result.current.vue).toBe(true));
    act(() => result.current.marquerVue());
    expect(api.marquer).not.toHaveBeenCalled();
  });

  it("un échec d'écriture ne rejoue pas l'écran dans la session", async () => {
    api.lire.mockResolvedValue(profil(false));
    api.marquer.mockRejectedValue(new Error("réseau"));
    const { result } = monter();
    await waitFor(() => expect(result.current.chargee).toBe(true));
    act(() => result.current.marquerVue());
    await waitFor(() => expect(api.marquer).toHaveBeenCalled());
    expect(result.current.vue).toBe(true);
  });
});

describe("quand présenter l'arrivée", () => {
  const etat = (o: Partial<Parameters<typeof arriveeAPresenter>[0]> = {}) => ({
    dossierNeuf: true,
    titulaire: true,
    archivee: false,
    arrivee: { chargee: true, vue: false },
    ...o,
  });
  it("dossier neuf, titulaire, jamais vue, serveur lu", () => {
    expect(arriveeAPresenter(etat())).toBe(true);
  });
  it("jamais avant la réponse du serveur", () => {
    expect(arriveeAPresenter(etat({ arrivee: { chargee: false, vue: false } }))).toBe(false);
  });
  it("jamais si le compte l'a vue", () => {
    expect(arriveeAPresenter(etat({ arrivee: { chargee: true, vue: true } }))).toBe(false);
  });
  it("jamais pour un dossier qui a déjà des pièces, ni pour un non-titulaire", () => {
    expect(arriveeAPresenter(etat({ dossierNeuf: false }))).toBe(false);
    expect(arriveeAPresenter(etat({ titulaire: false }))).toBe(false);
  });
  it("jamais pour une société archivée (re-test F-21)", () => {
    expect(arriveeAPresenter(etat({ archivee: true }))).toBe(false);
  });
});
