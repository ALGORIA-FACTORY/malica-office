// @vitest-environment jsdom
/**
 * Le champ du matricule fiscal : les séparateurs se posent seuls, un caractère qui ne va pas
 * dans sa case est refusé et la case le dit, un matricule enregistré s'affiche tel quel.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChampDuMatricule } from "../champ-du-matricule";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    identity: {
      // Une forme d'essai, comme le pack la rend.
      formatDuMatricule: async () => ({
        noyau: 7,
        groupes: ["lettre", "lettre", 3],
        separateur: "/",
        etiquettes: [],
        controle: null,
      }),
    },
  }),
}));

function Banc({ depart = "" }: { depart?: string | undefined }) {
  const [v, setV] = useState(depart);
  return <ChampDuMatricule aria-label="mf" jurisdiction="TN" value={v} onChange={setV} />;
}

const monter = (depart?: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Banc depart={depart} />
    </QueryClientProvider>,
  );

afterEach(cleanup);

describe("le champ du matricule fiscal", () => {
  it("pose les « / » seuls et montre le gabarit des cases", async () => {
    const { container } = monter();
    const champ = screen.getByLabelText("mf");
    await screen.findByText("________/_/_/___", { exact: false, selector: ".champ-mf-gabarit" });
    fireEvent.change(champ, { target: { value: "1234567aam000" } });
    expect((champ as HTMLInputElement).value).toBe("1234567A/A/M/000");
    expect(champ.getAttribute("dir")).toBe("ltr");
    expect(container.querySelector(".champ-mf-gabarit")?.textContent).toBe("1234567A/A/M/000");
  });

  it("refuse une lettre dans une case de chiffre, et le dit", async () => {
    monter();
    const champ = screen.getByLabelText("mf");
    await screen.findByText("________/_/_/___", { exact: false, selector: ".champ-mf-gabarit" });
    fireEvent.change(champ, { target: { value: "123A" } });
    expect((champ as HTMLInputElement).value).toBe("123");
    expect(screen.getByRole("status").textContent).toBe("mf.masque.chiffre");
    expect(champ.getAttribute("aria-invalid")).toBe("true");
  });

  it("un matricule enregistré d'une autre écriture s'affiche tel quel, sans gabarit", async () => {
    const { container } = monter("1234567 A.A.M.000");
    const champ = screen.getByLabelText("mf");
    expect((champ as HTMLInputElement).value).toBe("1234567 A.A.M.000");
    await new Promise((r) => setTimeout(r, 0));
    expect(container.querySelector(".champ-mf-gabarit")).toBeNull();
  });
});
