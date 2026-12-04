// @vitest-environment jsdom
/**
 * Une société archivée se dit sur chaque écran de son dirigeant (recette famille F, F-02) :
 * depuis quand, en lecture seule, et qui la réactive. Une société vivante n'a pas de bandeau.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, string>) => (v?.["date"] ? `${cle}|${v["date"]}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));

import { BandeauSocieteArchivee } from "../bandeau-societe-archivee";

afterEach(cleanup);

describe("le bandeau d'une société archivée", () => {
  it("dit la date de l'archivage et la lecture seule", () => {
    render(<BandeauSocieteArchivee archiveeLe="2026-12-03T10:15:00.000Z" />);
    expect(screen.getByRole("status").textContent).toContain("pme.archivee.titre|3 décembre 2026");
    expect(screen.getByText("pme.archivee.texte")).toBeTruthy();
  });

  it("une société vivante n'en a pas", () => {
    const { container } = render(<BandeauSocieteArchivee archiveeLe={null} />);
    expect(container.textContent).toBe("");
  });
});
