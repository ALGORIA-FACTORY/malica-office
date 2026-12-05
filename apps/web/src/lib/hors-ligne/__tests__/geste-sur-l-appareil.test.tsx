// @vitest-environment jsdom
/**
 * Re-test H-26 (4 décembre 2026) : hors ligne, aucune capture n'était rangée sur l'appareil.
 *
 * Les gestes `choisir` et `capture` de l'écran PME étaient des mutations au mode réseau par
 * défaut (« online ») : hors ligne, React Query les mettait en pause AVANT leur fonction, donc
 * avant `vidage().deposer`. Écran plein « Je prépare votre pièce… » toute la coupure, file
 * IndexedDB vide, photo perdue à la fermeture de l'onglet ; et, coupé avant le geste, les trois
 * boutons grisés sans message.
 *
 * Ce qui est éprouvé :
 * - un geste qui porte `SUR_L_APPAREIL` s'exécute hors ligne (sans lui, il reste en pause) ;
 * - `rafraichir` n'attend pas, hors ligne, des relectures que React Query a mises en pause :
 *   le geste se termine, et l'écran montre la file et le bandeau hors ligne ;
 * - en ligne, `rafraichir` attend comme avant ;
 * - les deux gestes de capture de l'écran PME portent `SUR_L_APPAREIL`.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  onlineManager,
  useMutation,
  type UseMutationOptions,
} from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { createElement, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SUR_L_APPAREIL, rafraichir } from "../geste-sur-l-appareil";

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

function lancer(options: Pick<UseMutationOptions<string, Error, void>, "networkMode">) {
  const fonction = vi.fn(async () => "rangée");
  const etat: { pause?: boolean } = {};
  function Geste() {
    const geste = useMutation({ ...options, mutationFn: fonction });
    etat.pause = geste.isPaused;
    useEffect(() => {
      geste.mutate();
      // Un seul geste, au montage.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
  }
  const qc = new QueryClient();
  render(createElement(QueryClientProvider, { client: qc }, createElement(Geste)));
  return { fonction, etat };
}

describe("un geste de capture s'exécute hors ligne (H-26)", () => {
  it("témoin : au mode réseau par défaut, le geste reste en pause hors ligne", async () => {
    onlineManager.setOnline(false);
    const { fonction, etat } = lancer({});
    await waitFor(() => expect(etat.pause).toBe(true));
    expect(fonction).not.toHaveBeenCalled();
  });

  it("avec SUR_L_APPAREIL, la fonction du geste tourne hors ligne", async () => {
    onlineManager.setOnline(false);
    const { fonction, etat } = lancer(SUR_L_APPAREIL);
    await waitFor(() => expect(fonction).toHaveBeenCalledTimes(1));
    expect(etat.pause).toBe(false);
  });
});

describe("rafraichir : attendre le réseau seulement quand il est là (H-26)", () => {
  /** Une requête observée, comme la liste des pièces à l'écran, au réglage de `router.tsx`. */
  function clientAvecUneRequete(lire: () => Promise<number>) {
    const qc = new QueryClient({
      defaultOptions: { queries: { networkMode: "offlineFirst", retry: 1, retryDelay: 1 } },
    });
    const fin = new QueryObserver(qc, { queryKey: ["pieces", "t"], queryFn: lire }).subscribe(
      () => undefined,
    );
    return { qc, fin };
  }

  async function laisserPasser(ms: number) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });
  }

  it("hors ligne, rend la main sans attendre une relecture en pause", async () => {
    onlineManager.setOnline(false);
    const lire = vi.fn(async (): Promise<number> => {
      throw new TypeError("Failed to fetch");
    });
    const { qc, fin } = clientAvecUneRequete(lire);
    let fini = false;
    void rafraichir(qc, ["pieces", "t"]).then(() => {
      fini = true;
    });
    await laisserPasser(50);
    expect(fini).toBe(true);
    fin();
  });

  it("en ligne, attend la relecture comme avant", async () => {
    let rendre: (n: number) => void = () => undefined;
    const lire = vi.fn(() => new Promise<number>((r) => (rendre = r)));
    const { qc, fin } = clientAvecUneRequete(lire);
    let fini = false;
    void rafraichir(qc, ["pieces", "t"]).then(() => {
      fini = true;
    });
    await laisserPasser(20);
    expect(lire).toHaveBeenCalled();
    expect(fini).toBe(false);
    rendre(1);
    await laisserPasser(0);
    expect(fini).toBe(true);
    fin();
  });
});

describe("l'écran PME range ses captures sur l'appareil (H-26)", () => {
  const source = readFileSync(resolve(__dirname, "../../../routes/_authenticated/pme.tsx"), "utf8");

  it.each(["choisir", "capture"])("le geste « %s » porte SUR_L_APPAREIL", (nom) => {
    const debut = source.indexOf(`const ${nom} = useMutation({`);
    expect(debut).toBeGreaterThan(-1);
    const fin = source.indexOf("mutationFn:", debut);
    expect(source.slice(debut, fin)).toContain("...SUR_L_APPAREIL");
  });

  it("après le dépôt, les listes se relisent par `rafraichir`, pas par une attente nue", () => {
    const geste = source.indexOf("const capture = useMutation({");
    const debut = source.indexOf("onSuccess: async (identifiants", geste);
    const fin = source.indexOf("onError:", debut);
    expect(debut).toBeGreaterThan(geste);
    expect(source.slice(debut, fin)).not.toMatch(/await qc\.invalidateQueries/);
  });
});
