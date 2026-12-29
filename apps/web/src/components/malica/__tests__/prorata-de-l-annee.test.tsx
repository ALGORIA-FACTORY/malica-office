// @vitest-environment jsdom
/**
 * Le prorata d'une année : l'écran montre le calcul de la base, demande ce que les livres ne
 * disent pas, et n'écrit rien avant que la comptabilité confirme ce qu'elle a sous les yeux.
 */
import type { ProrataDeLAnnee, ReponsesDuProrata } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  anneesAuProrata: vi.fn(),
  prorataDeLAnnee: vi.fn(),
  confirmerLeProrata: vi.fn(),
  annulerLeProrata: vi.fn(),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ office: api, parametrage: { plan: async () => [] } }),
}));

import { ProratasDuDossier } from "@/components/malica/prorata-de-l-annee";
import { I18nProvider } from "@/i18n";

const vente = (cle: string, reste: Partial<ProrataDeLAnnee["recettes"][number]>) => ({
  cle,
  code: null,
  compte: null,
  libelle: null,
  ht: "0.000",
  tva: "0.000",
  demandee: false,
  aDire: false,
  recette: null,
  taux: null,
  tvaNonExigee: null,
  numerateur: null,
  denominateur: null,
  ...reste,
});
const achat = (biens: boolean, ecart: string) => ({
  biens,
  provisoire: "50",
  code: "TVA19",
  supportee: "380.000",
  deduite: "190.000",
  due: "228.000",
  ecart,
  regularisable: true,
});
const ACHATS = [achat(true, "38.000"), achat(false, "-19.000")];
const ligne = (compte: string, biens: boolean, debit: string, credit: string) => ({
  compte,
  code: null,
  biens,
  debit,
  credit,
});
const CALCUL: ProrataDeLAnnee = {
  annee: 2025,
  devise: "TND",
  decimales: 3,
  provisoires: ["50"],
  recettes: [
    vente("TVA19", {
      code: "TVA19",
      ht: "1000.000",
      tva: "190.000",
      recette: "TAXEE",
      numerateur: "1190.000",
      denominateur: "1190.000",
    }),
    vente("c:7061", {
      compte: "7061",
      ht: "793.000",
      demandee: true,
      recette: "EXONEREE",
      numerateur: "0.000",
      denominateur: "793.000",
    }),
  ],
  aDire: 0,
  numerateur: "1190.000",
  denominateur: "1983.000",
  prorata: "60",
  seuil: "5",
  achats: ACHATS,
  aPart: [{ raison: "en_entier", ecritures: 2, tva: "12.000" }],
  ventesNonInscrites: 1,
  regularisation: "2026-01-01",
  lignes: [ligne("4362", true, "38.000", "0.000"), ligne("6652", false, "19.000", "0.000")],
  confirme: null,
  ouvert: true,
  classes: [
    { code: "TAXEE", libelle: "Soumise à la TVA", tvaNonExigee: false },
    { code: "EXPORT", libelle: "Exportation", tvaNonExigee: true },
    { code: "EXONEREE", libelle: "Exonérée", tvaNonExigee: false },
  ],
  codes: [
    { code: "TVA19", libelle: "TVA 19 %", positif: true },
    { code: "EXO", libelle: "Exonéré", positif: false },
  ],
};
/** Tant qu'une vente n'est pas classée, la base ne donne aucun pourcentage. */
const sansReponse: ProrataDeLAnnee = {
  ...CALCUL,
  recettes: [
    CALCUL.recettes[0]!,
    vente("c:7061", { compte: "7061", ht: "793.000", demandee: true, aDire: true }),
  ],
  aDire: 1,
  numerateur: null,
  denominateur: null,
  prorata: null,
  achats: ACHATS.map((a) => ({ ...a, due: null, ecart: null, regularisable: null })),
  lignes: [],
};

const ouvrir = async (langue = "fr") => {
  localStorage.setItem("malica.locale", langue);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <ProratasDuDossier clientId="k" annee={2026} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /2025/ }));
  return within(await screen.findByRole("dialog"));
};

beforeEach(() => {
  api.anneesAuProrata.mockResolvedValue([
    { annee: 2025, prorata: null },
    { annee: 2026, prorata: null },
  ]);
  api.prorataDeLAnnee.mockResolvedValue(CALCUL);
  api.confirmerLeProrata.mockResolvedValue(undefined);
  api.annulerLeProrata.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});

describe("le prorata de l'année", () => {
  it("l'année passée attend sa confirmation, l'année en cours se dit en cours", async () => {
    await ouvrir();
    expect(screen.getByRole("button", { name: /2025.*[Cc]onfirmer/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /2026.*en cours/i })).toBeTruthy();
  });

  it("une vente à classer retient le pourcentage ; la réponse le fait calculer par la base", async () => {
    api.prorataDeLAnnee.mockImplementation(async (_k, _a, r: ReponsesDuProrata) =>
      r["c:7061"]?.recette ? CALCUL : sansReponse,
    );
    const f = await ouvrir();
    const confirmer = await f.findByRole("button", { name: "Confirmer le prorata" });
    expect(confirmer).toHaveProperty("disabled", true);
    fireEvent.change(f.getByRole("combobox"), { target: { value: "EXONEREE" } });
    await waitFor(() => expect(confirmer).toHaveProperty("disabled", false));
    expect(api.prorataDeLAnnee).toHaveBeenLastCalledWith(
      "k",
      2025,
      { "c:7061": { recette: "EXONEREE" } },
      "fr",
    );
  });

  it("ce que la comptabilité écarte sort de l'écriture, et la confirmation porte ce qu'elle a vu", async () => {
    const f = await ouvrir();
    expect(await f.findByText("6652")).toBeTruthy();
    const [, charges, reporter] = f.getAllByRole("checkbox");
    fireEvent.click(charges!);
    fireEvent.click(reporter!);
    expect(f.queryByText("6652")).toBeNull();
    expect(f.getByText("4362")).toBeTruthy();
    expect(api.confirmerLeProrata).not.toHaveBeenCalled();
    fireEvent.click(f.getByRole("button", { name: "Confirmer le prorata" }));
    await waitFor(() =>
      expect(api.confirmerLeProrata).toHaveBeenCalledWith("k", 2025, {
        reponses: {},
        prorata: "60",
        achats: ACHATS,
        biens: true,
        charges: false,
        reporter: false,
      }),
    );
  });

  it("ce que le calcul laisse de côté se dit à part", async () => {
    const f = await ouvrir();
    expect(await f.findByText(/12,000/)).toBeTruthy();
    expect(f.getByText(/1 vente/)).toBeTruthy();
  });

  it("avant janvier, le calcul se lit et rien ne se confirme", async () => {
    api.prorataDeLAnnee.mockResolvedValue({ ...CALCUL, ouvert: false });
    const f = await ouvrir();
    expect(await f.findByRole("button", { name: "Confirmer le prorata" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(f.getByText(/01\/01\/2026/)).toBeTruthy();
  });

  it("confirmé, le calcul retenu se relit sans rien demander, et peut s'annuler", async () => {
    api.prorataDeLAnnee.mockResolvedValue({
      ...CALCUL,
      confirme: { le: "2026-01-15", ecritureId: "e" },
    });
    const f = await ouvrir();
    fireEvent.click(await f.findByRole("button", { name: "Annuler la régularisation" }));
    expect(f.queryByRole("combobox")).toBeNull();
    expect(f.queryByRole("checkbox")).toBeNull();
    await waitFor(() => expect(api.annulerLeProrata).toHaveBeenCalledWith("k", 2025));
    expect(api.confirmerLeProrata).not.toHaveBeenCalled();
  });

  it("une lecture en échec se dit, elle ne passe pas pour une société sans prorata", async () => {
    api.prorataDeLAnnee.mockRejectedValue(new Error("coupure"));
    const f = await ouvrir();
    expect(await f.findByRole("alert")).toBeTruthy();
  });

  it("en arabe, aucun mot ne reste en français", async () => {
    const f = await ouvrir("ar");
    await f.findByText("6652");
    await waitFor(() => expect(document.documentElement.lang).toBe("ar"));
    expect(f.queryAllByText(/[Pp]rorata|[Rr]égularis|cab\./)).toEqual([]);
  });
});
