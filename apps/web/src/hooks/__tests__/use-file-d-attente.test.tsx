// @vitest-environment jsdom
/**
 * Un envoi qui échoue repart à l'heure que la file lui a donnée (1 s, 2 s, 4 s…), l'application
 * restant ouverte avec du réseau — sans attendre le minuteur d'une minute.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { nouvelElement, transition, type ElementDeFile } from "@/lib/hors-ligne/file";

const faux = vi.hoisted(() => ({
  elements: [] as unknown[],
  abonnes: new Set<(liste: unknown[]) => void>(),
  vider: vi.fn(async () => undefined),
}));
vi.mock("@/lib/hors-ligne", () => ({
  vidage: () => ({
    elements: async () => faux.elements,
    vider: faux.vider,
    surChangement: (cb: (liste: unknown[]) => void) => {
      faux.abonnes.add(cb);
      return () => faux.abonnes.delete(cb);
    },
  }),
}));
vi.mock("@/lib/au-retour", () => ({ auRetour: () => () => undefined }));
vi.mock("@/lib/rafraichir-l-apercu", () => ({ rafraichirLApercu: vi.fn() }));

import { useFileDAttente } from "../use-file-d-attente";

const DEPART = Date.parse("2026-12-29T09:00:00.000Z");

const photo = () =>
  nouvelElement(
    {
      cle: "k",
      tenantId: "t",
      entityId: null,
      source: "photo",
      vis: "partage",
      contentType: "image/jpeg",
      nomFichier: "photo.jpg",
      taille: 1000,
    },
    DEPART,
  );
const echouer = (e: ElementDeFile) =>
  transition(e, { type: "echec", nature: "serveur", message: "500" }, Date.now());

async function publier(...elements: ElementDeFile[]) {
  faux.elements = elements;
  await act(async () => {
    for (const cb of faux.abonnes) cb(elements);
  });
}
const passer = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

async function monter() {
  const client = new QueryClient();
  const enveloppe = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const vue = renderHook(() => useFileDAttente("t"), { wrapper: enveloppe });
  // La première lecture de la file est revenue avant que l'épreuve ne commence.
  await passer(0);
  return vue;
}

beforeEach(() => {
  vi.useFakeTimers({ now: DEPART });
  faux.elements = [];
  faux.abonnes.clear();
  faux.vider.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("le prochain essai d'un envoi", () => {
  it("part une seconde après le premier échec, deux après le second", async () => {
    await monter();
    let e = echouer(photo());
    await publier(e);
    await passer(999);
    expect(faux.vider).not.toHaveBeenCalled();
    await passer(1);
    expect(faux.vider).toHaveBeenCalledTimes(1);

    e = echouer(e);
    await publier(e);
    await passer(1999);
    expect(faux.vider).toHaveBeenCalledTimes(1);
    await passer(1);
    expect(faux.vider).toHaveBeenCalledTimes(2);
  });

  it("n'est pas programmé pour un refus, ni pour une file vide", async () => {
    await monter();
    await publier(
      transition(photo(), { type: "echec", nature: "refus", message: "413" }, Date.now()),
    );
    await passer(30_000);
    await publier();
    await passer(30_000);
    expect(faux.vider).not.toHaveBeenCalled();
  });

  it("s'arrête avec l'écran", async () => {
    const { unmount } = await monter();
    await publier(echouer(photo()));
    unmount();
    await passer(5_000);
    expect(faux.vider).not.toHaveBeenCalled();
  });
});
