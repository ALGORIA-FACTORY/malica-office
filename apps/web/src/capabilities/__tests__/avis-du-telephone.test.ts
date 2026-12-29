// @vitest-environment jsdom
/**
 * Les avis du téléphone, côté application : rien n'est demandé sans un geste,
 * rien n'est promis là où le téléphone ne sait pas recevoir, et un avis touché
 * n'ouvre qu'un écran de Malica.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Ecoute = (e: never) => void;
const tel = vi.hoisted(() => ({
  natif: true,
  greffons: true,
  firebase: true,
  permission: "prompt",
  reponse: "granted",
  demandes: 0,
  ecoutes: new Map<string, (e: never) => void>(),
}));
vi.mock("../coque", () => ({ estNatif: () => tel.natif }));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isPluginAvailable: () => tel.greffons },
  registerPlugin: () => ({
    disponible: async () => ({ disponible: tel.firebase }),
    ouvrirLesReglages: async () => undefined,
  }),
}));
vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: {
    checkPermissions: async () => ({ receive: tel.permission }),
    requestPermissions: async () => {
      tel.demandes += 1;
      tel.permission = tel.reponse;
      return { receive: tel.permission };
    },
    addListener: async (nom: string, f: Ecoute) => {
      tel.ecoutes.set(nom, f);
      return { remove: async () => void tel.ecoutes.delete(nom) };
    },
    register: async () => tel.ecoutes.get("registration")!({ value: "tel-1" } as never),
  },
}));

import { reprendreLesAvis, surAvisTouche, useAvisDuTelephone } from "../avis-du-telephone";

const serveur = { inscrire: vi.fn(async () => undefined), retirer: vi.fn(async () => undefined) };
const ouvrir = () => renderHook(() => useAvisDuTelephone(serveur)).result;

describe("les avis du téléphone", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    tel.ecoutes.clear();
    Object.assign(tel, {
      natif: true,
      greffons: true,
      firebase: true,
      permission: "prompt",
      reponse: "granted",
      demandes: 0,
    });
  });

  it.each(["natif", "greffons", "firebase"] as const)(
    "sans %s, le réglage ne se propose pas",
    async (manque) => {
      tel[manque] = false;
      const avis = ouvrir();
      await act(async () => undefined);
      expect(avis.current.etat).toBe("indisponible");
      await reprendreLesAvis(serveur);
      expect(serveur.inscrire).not.toHaveBeenCalled();
    },
  );

  it("ouvrir l'application ne demande rien ; « Activer » demande, puis inscrit", async () => {
    const avis = ouvrir();
    await waitFor(() => expect(avis.current.etat).toBe("a_activer"));
    await reprendreLesAvis(serveur);
    expect([tel.demandes, serveur.inscrire.mock.calls.length]).toEqual([0, 0]);
    await act(() => avis.current.activer());
    expect(serveur.inscrire).toHaveBeenCalledWith("tel-1");
    expect(avis.current.etat).toBe("actif");
    expect(tel.ecoutes.size).toBe(0);
    // À l'ouverture suivante, l'inscription se refait seule.
    await reprendreLesAvis(serveur);
    expect(serveur.inscrire).toHaveBeenCalledTimes(2);
  });

  it("le serveur refuse l'inscription : le réglage ne dit pas « activé »", async () => {
    const avis = ouvrir();
    await waitFor(() => expect(avis.current.etat).toBe("a_activer"));
    serveur.inscrire.mockRejectedValueOnce(new Error("panne"));
    await expect(act(() => avis.current.activer())).rejects.toThrow("panne");
    expect(avis.current.etat).toBe("a_activer");
  });

  it("refusé au téléphone : coupé, et rien ne part au serveur", async () => {
    tel.reponse = "denied";
    const avis = ouvrir();
    await waitFor(() => expect(avis.current.etat).toBe("a_activer"));
    await act(() => avis.current.activer());
    expect(avis.current.etat).toBe("coupe");
    expect(serveur.inscrire).not.toHaveBeenCalled();
  });

  it("couper retire le téléphone, et la carte ne redemande pas", async () => {
    const avis = ouvrir();
    await waitFor(() => expect(avis.current.etat).toBe("a_activer"));
    await act(() => avis.current.activer());
    await act(() => avis.current.couper());
    expect(serveur.retirer).toHaveBeenCalledWith("tel-1");
    expect([avis.current.etat, avis.current.plusTard]).toEqual(["a_activer", true]);
  });

  it("un avis touché ouvre un écran de Malica, jamais une adresse", async () => {
    const aller = vi.fn();
    const cesser = surAvisTouche(aller);
    await waitFor(() => expect(tel.ecoutes.has("pushNotificationActionPerformed")).toBe(true));
    const toucher = (chemin: unknown) =>
      tel.ecoutes.get("pushNotificationActionPerformed")!({
        notification: { data: { chemin } },
      } as never);
    for (const mauvais of ["https://ailleurs.test", "//ailleurs.test", undefined, 3])
      toucher(mauvais);
    expect(aller).not.toHaveBeenCalled();
    toucher("/pme/notifications");
    expect(aller).toHaveBeenCalledWith("/pme/notifications");
    cesser();
    expect(tel.ecoutes.size).toBe(0);
  });
});
