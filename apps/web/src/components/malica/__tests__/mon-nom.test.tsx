// @vitest-environment jsdom
/**
 * Le profil du compte — l'écran « Nom » des Réglages : modifier son nom sans perdre ni
 * écraser sa saisie.
 *
 * Garantit que les champs s'ouvrent remplis du profil, que l'enregistrement part tel que
 * saisi et se confirme, qu'un échec garde le brouillon, et qu'une actualisation du profil
 * ne remplace pas la saisie en cours.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ lire: vi.fn(), ecrire: vi.fn() }));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ identity: { monProfil: api.lire, ecrireMonProfil: api.ecrire } }),
}));

import { MonNom } from "../abonnement-pilote";

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MonNom />
    </QueryClientProvider>,
  );
  return client;
}
const champ = (nom: string) => screen.getByLabelText(nom) as HTMLInputElement;

describe("le profil du compte", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.lire.mockResolvedValue({
      prenom: "Wissem",
      nom: "Barouni",
      display_name: "Wissem Barouni",
    });
    api.ecrire.mockImplementation(async (prenom: string, nom: string) => ({
      prenom: prenom.trim(),
      nom: nom.trim(),
      display_name: `${prenom.trim()} ${nom.trim()}`,
    }));
  });
  afterEach(cleanup);

  it("ouvre les deux champs, remplis du profil, sans rien écrire", async () => {
    monter();
    await waitFor(() => expect(champ("pme.reglages.profil.nom").value).toBe("Barouni"));
    expect(champ("pme.reglages.profil.prenom").value).toBe("Wissem");
    expect(api.ecrire).not.toHaveBeenCalled();
  });

  it("enregistre la saisie, puis reprend ce que l'API a enregistré", async () => {
    monter();
    await waitFor(() => expect(champ("pme.reglages.profil.prenom").value).toBe("Wissem"));
    fireEvent.change(champ("pme.reglages.profil.prenom"), {
      target: { value: " Wissem actualisé " },
    });
    fireEvent.click(screen.getByRole("button", { name: "pme.reglages.profil.enregistrer" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toContain("pme.reglages.profil.enregistre"),
    );
    expect(api.ecrire).toHaveBeenCalledWith(" Wissem actualisé ", "Barouni");
    expect(champ("pme.reglages.profil.prenom").value).toBe("Wissem actualisé");
  });

  it("garde le brouillon si la sauvegarde échoue", async () => {
    api.ecrire.mockRejectedValue(new Error("Échec réseau"));
    monter();
    await waitFor(() => expect(champ("pme.reglages.profil.nom").value).toBe("Barouni"));
    fireEvent.change(champ("pme.reglages.profil.nom"), { target: { value: "Conserver" } });
    fireEvent.click(screen.getByRole("button", { name: "pme.reglages.profil.enregistrer" }));
    await screen.findByRole("alert");
    expect(champ("pme.reglages.profil.nom").value).toBe("Conserver");
  });

  it("ne remplace pas la saisie en cours lors d'une actualisation du profil", async () => {
    const client = monter();
    await waitFor(() => expect(champ("pme.reglages.profil.nom").value).toBe("Barouni"));
    fireEvent.change(champ("pme.reglages.profil.nom"), { target: { value: "En cours" } });
    await act(async () =>
      client.setQueryData(["mon-profil"], {
        prenom: "Autre",
        nom: "Actualisation",
        display_name: "Autre Actualisation",
      }),
    );
    await waitFor(() => expect(champ("pme.reglages.profil.nom").value).toBe("En cours"));
  });
});
