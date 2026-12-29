// @vitest-environment jsdom
/**
 * « Importer un relevé » > « Relevés lus par Malica » (maquette du 23 décembre 2026) : l'état de
 * chaque relevé vient du serveur ; seul un relevé qui se ferme s'importe, sur le compte que son
 * RIB désigne ou qu'on choisit, jamais sur un compte d'un autre RIB.
 */
import type { ReleveDuDossier } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ lus: vi.fn(), importer: vi.fn(), ouvrir: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    banque: { relevesLus: api.lus, importerLeReleveLu: api.importer, createAccount: api.ouvrir },
  }),
}));

import { RelevesLusDuDossier } from "../releves-lus-du-dossier";

const RIB = "99001000000012345678";
const entete = {
  banque: "BANQUE FICTIVE",
  debut: "2026-04-01",
  fin: "2026-04-30",
  soldeInitial: "1000.000",
  soldeFinal: "1200.000",
};
const commun = {
  recueLe: "2026-05-02",
  source: "pdf",
  pages: 1,
  compteAOuvrir: null,
  entete,
};
const ferme = {
  ...commun,
  pieceId: "p-ferme",
  importable: true,
  rib: RIB,
  compteId: "c-lu",
  importees: [],
  lignes: [
    { rang: 1, at: "2026-04-02", label: "VIR CLIENT", montant: "300.000", reference: null },
    { rang: 2, at: "2026-04-09", label: "FRAIS", montant: "-100.000", reference: null },
  ],
} as ReleveDuDossier;
const ouvert = {
  ...commun,
  pieceId: "p-ouvert",
  importable: false,
  motif: "ligne_signalee",
  rang: 2,
  rib: null,
  compteId: null,
  importees: [],
} as ReleveDuDossier;
const comptes = [
  { id: "c-lu", label: "Banque lue", iban: `TN59${RIB}` },
  { id: "c-autre", label: "Autre banque", iban: "TN5911112222333344445555" },
];

const onImporte = vi.fn();
const onFichier = vi.fn();
const montrer = (lesComptes = comptes) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RelevesLusDuDossier
        tenantId="t1"
        devise="TND"
        comptes={lesComptes}
        onImporte={onImporte}
        onFichier={onFichier}
      />
    </QueryClientProvider>,
  );

beforeEach(() => {
  api.lus.mockReset().mockResolvedValue([ferme, ouvert]);
  api.importer.mockReset().mockResolvedValue({ added: 2, skipped: 0 });
  api.ouvrir.mockReset().mockResolvedValue("c-neuf");
  onImporte.mockClear();
  onFichier.mockClear();
});
afterEach(cleanup);

describe("les relevés lus du dossier", () => {
  it("chaque relevé dit son état ; celui qui se ferme s'importe sur le compte de son RIB", async () => {
    montrer();
    await screen.findByText(/cab\.banque\.lus\.etat\.ferme/u);
    expect(screen.getByText(/cab\.banque\.lus\.etat\.ouvertA/u).textContent).toContain('"rang":2');
    fireEvent.click(screen.getAllByRole("button", { pressed: false })[0]!);
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("c-lu");
    expect(screen.getByText("cab.banque.lus.compte.designe")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /cab\.banque\.lus\.importer/u }));
    await waitFor(() =>
      expect(api.importer).toHaveBeenCalledWith({
        tenantId: "t1",
        pieceId: "p-ferme",
        compteId: "c-lu",
      }),
    );
    await waitFor(() => expect(onImporte).toHaveBeenCalled());
  });

  it("un compte d'un autre RIB ne reçoit rien", async () => {
    montrer();
    fireEvent.click((await screen.findAllByRole("button", { pressed: false }))[0]!);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "c-autre" } });
    expect(screen.getByText("cab.banque.lus.compte.autre")).toBeTruthy();
    const bouton = screen.getByRole("button", { name: /cab\.banque\.lus\.importer/u });
    expect((bouton as HTMLButtonElement).disabled).toBe(true);
  });

  it("un relevé sans compte ouvert nomme le compte bancaire à ouvrir", async () => {
    api.lus.mockResolvedValue([
      {
        ...ferme,
        rib: "99002000000098765432",
        compteId: null,
        compteAOuvrir: { code: "5321", libelle: "Comptes en dinars" },
      },
    ]);
    montrer();
    fireEvent.click((await screen.findAllByRole("button", { pressed: false }))[0]!);
    expect(await screen.findByRole("combobox")).toBeTruthy();
    const dit = [
      document.body.textContent,
      ...screen.queryAllByRole<HTMLInputElement>("textbox").map((x) => x.value),
    ].join(" ");
    expect(dit).toContain("5321");
  });

  it("sans aucun compte, importer ouvre le compte de la banque puis y dépose les lignes", async () => {
    api.lus.mockResolvedValue([
      {
        ...ferme,
        compteId: null,
        compteAOuvrir: { code: "5321", libelle: "Comptes en dinars" },
      },
    ]);
    montrer([]);
    fireEvent.click((await screen.findAllByRole("button", { pressed: false }))[0]!);
    fireEvent.click(await screen.findByRole("button", { name: /cab\.banque\.lus\.importer/u }));
    await waitFor(() => expect(onImporte).toHaveBeenCalled());
    expect(api.ouvrir.mock.calls).toEqual([
      [
        {
          tenantId: "t1",
          entityId: null,
          label: `BANQUE FICTIVE ${RIB}`,
          iban: RIB,
          devise: "TND",
          accountCode: "5321",
        },
      ],
    ]);
    expect(api.importer).toHaveBeenCalledWith({
      tenantId: "t1",
      pieceId: "p-ferme",
      compteId: "c-neuf",
    });
  });

  it("un relevé qui ne se ferme pas mène à sa lecture ou au fichier de la banque", async () => {
    montrer();
    fireEvent.click((await screen.findAllByRole("button", { pressed: false }))[1]!);
    expect(screen.getByText(/cab\.banque\.lus\.motif\.ligne/u)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /cab\.banque\.lus\.importer/u })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "cab.banque.lus.fichier" }));
    expect(onFichier).toHaveBeenCalled();
  });
});
