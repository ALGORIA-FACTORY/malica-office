// @vitest-environment jsdom
/**
 * Les doutes de lecture de la revue : « Confirmer » redit la valeur lue, « Corriger » en envoie
 * une autre, et un champ déjà réglé ne se redemande pas.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ reglerUnDouteDeLecture: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ office: { reglerUnDouteDeLecture: api.reglerUnDouteDeLecture } }),
}));

import { DoutesDeLecture } from "../doutes-de-lecture";

const ZONE_TVA = {
  field: "totals.vat",
  page: 1,
  bbox: { x0: 0.6, y0: 0.7, x1: 0.8, y1: 0.72 },
  zone: null,
};
const voir = vi.fn();
const onRegle = vi.fn();
const SITUES = {
  citations: new Map([[ZONE_TVA.field, ZONE_TVA]]),
  reperage: { zone: null, voir },
  onRegle,
};

const PAYLOAD = { document_date: "2026-11-27", totals: { vat: "193.945" } };

function monter(corriges: string[] = []) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DoutesDeLecture
        pieceId="p1"
        payload={PAYLOAD}
        champsAVerifier={["document_date", "totals.vat", "references.numero"]}
        raisons={{ document_date: "lecture_peu_sure", "totals.vat": "ne_ferme_pas" }}
        corriges={new Set(corriges)}
        {...SITUES}
      />
    </QueryClientProvider>,
  );
}

describe("les doutes de lecture", () => {
  beforeEach(() => api.reglerUnDouteDeLecture.mockResolvedValue({ id: "q1" }));
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("une carte par champ réglable ; sa raison est dans le i (maquette du 23 décembre 2026)", () => {
    monter();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    // la raison ne s'imprime plus sous le champ : elle s'ouvre du i
    expect(screen.queryByText("pme.lecture.raison.lecture_peu_sure")).toBeNull();
    const aides = screen.getAllByRole("button", { name: /^common\.aide/ });
    expect(aides).toHaveLength(2);
    fireEvent.click(aides[0]!);
    expect(screen.getByText("pme.lecture.raison.lecture_peu_sure")).toBeTruthy();
  });

  it("« Confirmer » redit la valeur lue", async () => {
    monter();
    fireEvent.click(screen.getAllByRole("button", { name: "cab.doute.confirmer" })[1]!);
    await waitFor(() =>
      expect(api.reglerUnDouteDeLecture).toHaveBeenCalledWith("p1", "totals.vat", "193.945"),
    );
    // la pièce éclaire alors le doute suivant
    await waitFor(() => expect(onRegle).toHaveBeenCalledOnce());
  });

  it("« Corriger » envoie la valeur saisie, au point décimal", async () => {
    monter();
    fireEvent.click(screen.getAllByRole("button", { name: "cab.doute.corriger" })[1]!);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "193,544" } });
    fireEvent.click(screen.getByRole("button", { name: "cab.doute.enregistrer" }));
    await waitFor(() =>
      expect(api.reglerUnDouteDeLecture).toHaveBeenCalledWith("p1", "totals.vat", "193.544"),
    );
  });

  it("un code de taxe se corrige comme une référence, pas comme un montant", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DoutesDeLecture
          pieceId="p1"
          payload={{ articles: [{ tax_code: "TVA7" }] }}
          champsAVerifier={["articles[0].tax_code"]}
          raisons={undefined}
          corriges={new Set()}
          {...SITUES}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "cab.doute.corriger" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "TVA19" } });
    fireEvent.click(screen.getByRole("button", { name: "cab.doute.enregistrer" }));
    await waitFor(() =>
      expect(api.reglerUnDouteDeLecture).toHaveBeenCalledWith(
        "p1",
        "articles[0].tax_code",
        "TVA19",
      ),
    );
  });

  it("un champ déjà réglé ne se redemande pas", () => {
    monter(["document_date", "totals.vat"]);
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("toucher la valeur, ou « Corriger », éclaire l'endroit où elle a été lue", () => {
    monter();
    // la date n'est pas située : sa valeur reste un texte
    const situees = screen.getAllByRole("button", { pressed: false });
    expect(situees).toHaveLength(1);
    fireEvent.click(situees[0]!);
    expect(voir).toHaveBeenLastCalledWith(ZONE_TVA);
    voir.mockClear();
    fireEvent.click(screen.getAllByRole("button", { name: "cab.doute.corriger" })[1]!);
    expect(voir).toHaveBeenLastCalledWith(ZONE_TVA);
  });
});
