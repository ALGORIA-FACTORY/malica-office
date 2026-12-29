// @vitest-environment jsdom
/** Les fiches d'un achat inscrit à l'actif : leur nombre se dit, leur date se demande. */
import type { BienDeLAchat } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { api } = vi.hoisted(() => ({
  api: { biensDeLAchat: vi.fn(), immobiliserLAchat: vi.fn() },
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: object) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ charges: api }) }));

import { FichesDesBiensAchetes } from "../fiches-des-biens-achetes";

const CHAISES: BienDeLAchat = {
  ordinal: 1,
  designation: "Chaise visiteur",
  categorie: "Mobilier",
  nombre: 20,
  valeur: "3600.000",
  devise: "TND",
  enLot: false,
  fiches: 0,
};
const monter = (...biens: BienDeLAchat[]) => {
  api.biensDeLAchat.mockResolvedValue(biens);
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <FichesDesBiensAchetes pieceId="p1" />
    </QueryClientProvider>,
  );
};
const creer = (count: number) =>
  screen.getByRole("button", { name: `cab.nature.fiches.creer {"count":${count}}` });

beforeEach(() => {
  vi.clearAllMocks();
  api.immobiliserLAchat.mockResolvedValue(20);
});
afterEach(cleanup);

describe("les fiches des biens achetés", () => {
  it("une fiche par bien : la date se demande, elle ne se devine pas", async () => {
    monter(CHAISES);
    const champ = (await screen.findByLabelText(
      "cab.nature.fiches.miseEnService",
    )) as HTMLInputElement;
    expect(champ.value).toBe("");
    expect(creer(20)).toHaveProperty("disabled", true);
    fireEvent.change(champ, { target: { value: "2026-03-02" } });
    fireEvent.click(creer(20));
    await waitFor(() => expect(api.immobiliserLAchat).toHaveBeenCalledWith("p1", 1, "2026-03-02"));
    await waitFor(() => expect(api.biensDeLAchat).toHaveBeenCalledTimes(2));
  });

  it("un lot : une seule fiche à créer", async () => {
    monter({ ...CHAISES, enLot: true });
    await screen.findByText("Chaise visiteur");
    expect(creer(1)).toBeTruthy();
  });

  it("déjà créées, ou sans valeur : plus rien à créer, et l'écran dit pourquoi", async () => {
    monter({ ...CHAISES, fiches: 20 }, { ...CHAISES, ordinal: 2, valeur: null });
    expect(await screen.findByText('cab.nature.fiches.creees {"count":20}')).toBeTruthy();
    expect(screen.getByText("cab.nature.fiches.sansValeur")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("aucun bien : rien ne s'affiche", async () => {
    const { container } = monter();
    await waitFor(() => expect(api.biensDeLAchat).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
