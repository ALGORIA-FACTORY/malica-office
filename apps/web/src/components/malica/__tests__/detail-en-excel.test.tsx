// @vitest-environment jsdom
/**
 * « Excel » ne donne pas une somme partielle pour le total de la facture : un seul montant non lu,
 * et le total se dit incomplet (revue du 16 décembre 2026).
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const vu = vi.hoisted(() => ({ lignes: [] as Array<{ cellules: unknown[] }> }));
vi.mock("@/lib/classeur-xlsx", async (importe) => ({
  ...(await importe<typeof import("@/lib/classeur-xlsx")>()),
  classeurXlsx: async (_nom: string, lignes: Array<{ cellules: unknown[] }>) => {
    vu.lignes = lignes;
    return new Blob([]);
  },
}));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({
  enregistrerUnFichier: async () => ({ chemin: null }),
}));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle }) }));

import { DetailEnExcel } from "../detail-en-excel";

afterEach(cleanup);

const article = (total_ht: string | null) => ({
  designation: "Article",
  quantity: "1",
  unit_price_ht: total_ht,
  unit_price_ttc: null,
  total_ht,
});

async function totalExporte(totaux: Array<string | null>): Promise<unknown> {
  const { getByRole } = render(
    <QueryClientProvider client={new QueryClient()}>
      <DetailEnExcel articles={totaux.map(article)} nom="FA-1_detail" entete={[]} />
    </QueryClientProvider>,
  );
  vu.lignes = [];
  fireEvent.click(getByRole("button", { name: "cab.review.excel" }));
  await waitFor(() => expect(vu.lignes.length).toBeGreaterThan(0));
  return vu.lignes.at(-1)!.cellules.at(-1);
}

describe("le détail de la facture en Excel", () => {
  it("additionne les montants, au millième près", async () => {
    expect(await totalExporte(["0.100", "0.200"])).toBe(0.3);
  });

  it("dit le total incomplet dès qu'un montant n'a pas été lu", async () => {
    expect(await totalExporte(["100.000", null])).toBe("cab.review.excel.incomplet");
  });
});
