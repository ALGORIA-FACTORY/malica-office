// @vitest-environment jsdom
/**
 * Le timbre imprimé sur un avoir (décision du dirigeant, 13 décembre 2026, CDET art. 117 et 119) :
 * jamais extourné d'office. L'écran ne montre les boutons que sous la réserve « timbre à
 * qualifier », les libellés viennent de la base, et un clic pose la qualification puis relit.
 */
import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "ar" }),
}));
vi.mock("@/components/malica/aide", () => ({ Aide: () => null }));
const api = vi.hoisted(() => ({
  qualifierLeTimbre: vi.fn(async () => ({ ok: true })),
  qualificationsDuTimbre: vi.fn(async () => [
    { code: "commercial", libelle: "Avoir commercial" },
    { code: "remboursement", libelle: "Timbre remboursé" },
    { code: "extourne_technique", libelle: "Extourne technique" },
  ]),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ office: api }),
}));

import { TimbreAQualifier } from "../timbre-a-qualifier";

const proposition = (reserves: Array<{ code: string }> | undefined) =>
  ({ ok: true, proposition: { lignes: [] }, reserves }) as unknown as PropositionDePiece;

const monter = (p: PropositionDePiece, onQualifie = vi.fn(async () => undefined)) => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TimbreAQualifier pieceId="avoir-1" proposition={p} onQualifie={onQualifie} />
    </QueryClientProvider>,
  );
  return onQualifie;
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("le timbre d'un avoir, à qualifier", () => {
  it("sans la réserve, rien ne s'affiche et rien ne se lit", () => {
    monter(proposition([{ code: "facture_d_origine_non_rattachee" }]));
    expect(screen.queryByText("cab.timbre.titre")).toBeNull();
    expect(api.qualificationsDuTimbre).not.toHaveBeenCalled();
  });

  it("sous la réserve : les choix de la base, dans la langue ; un clic qualifie puis relit", async () => {
    const onQualifie = monter(proposition([{ code: "timbre_a_qualifier" }]));
    expect(screen.getByText("cab.timbre.titre")).toBeTruthy();
    const bouton = await screen.findByRole("button", { name: "Timbre remboursé" });
    expect(api.qualificationsDuTimbre).toHaveBeenCalledWith("ar");
    expect(screen.getAllByRole("button")).toHaveLength(3);
    fireEvent.click(bouton);
    await waitFor(() => expect(onQualifie).toHaveBeenCalled());
    expect(api.qualifierLeTimbre).toHaveBeenCalledWith("avoir-1", "remboursement");
  });

  it("une qualification discordante : le doute se dit, et les boutons restent", async () => {
    monter(proposition([{ code: "timbre_discordant" }]));
    expect(screen.getByRole("status").textContent).toBe("cab.ecriture.reserve.timbre_discordant");
    expect(await screen.findAllByRole("button")).toHaveLength(3);
  });
});
