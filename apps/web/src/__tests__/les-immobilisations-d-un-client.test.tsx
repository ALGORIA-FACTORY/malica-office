// @vitest-environment jsdom
/**
 * Les immobilisations d'un client, à l'écran : la saisie à la française passe, une lecture en
 * panne n'écrit rien, une écriture définitive se confirme, un refus se lit là où on a cliqué, et
 * la valeur nette dit ce que le bien vaut encore.
 */
import type { Asset, Cession, Depreciation, Dotation } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Component, type ComponentType, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const immo = vi.hoisted(() => ({
  categories: vi.fn(),
  listAssets: vi.fn(),
  dotations: vi.fn(),
  depreciations: vi.fn(),
  cessions: vi.fn(),
  createAsset: vi.fn(),
  updateAsset: vi.fn(),
  constaterDotation: vi.fn(),
  constaterDepreciation: vi.fn(),
  sortir: vi.fn(),
  comptesDuBien: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options }),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", name: "Comptabilité" } }),
  useMalicaPanel: () => undefined,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    immo,
    office: { ecrituresByIds: async () => [] },
    supervision: {
      listClients: async () => [
        {
          tenantId: "client",
          name: "Client d'essai",
          jurisdiction: "TN",
          currency: "TND",
          engagementStatus: "actif",
        },
      ],
    },
    referential: {
      activePack: async () => ({ id: "pack" }),
      socleParams: async () => ({ moneyDecimals: 3 }),
    },
  }),
}));

import { I18nProvider } from "@/i18n";
import { ErreurApi } from "@/lib/transport/erreurs";

import { Route } from "../routes/_authenticated/cabinet.immobilisations";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;

/** La page d'erreur générale de l'application : ce que la personne voit quand un écran tombe. */
class PageDErreur extends Component<{ children: ReactNode }, { tombe: boolean }> {
  override state = { tombe: false };
  static getDerivedStateFromError() {
    return { tombe: true };
  }
  override render() {
    return this.state.tombe ? <p>page d'erreur générale</p> : this.props.children;
  }
}

/** 12 000 sur 4 ans depuis le 1er janvier 2025 : 9 000 nets fin 2025, 6 000 fin 2026. */
const VEHICULE: Asset = {
  id: "bien",
  tenantId: "client",
  categoryId: "vehicules",
  label: "Fourgon",
  miseEnService: "2025-01-01",
  valeurBrute: "12000.000",
  valeurResiduelle: "0.000",
  method: "lineaire",
  dureeAnnees: 4,
  coefficient: "1.0000",
  devise: "TND",
  status: "en_service",
  pieceId: null,
  createdAt: "2025-01-01T08:00:00Z",
};
const DOTATION_2025: Dotation = {
  id: "dotation",
  assetId: "bien",
  exercice: 2025,
  months: 12,
  dotation: "3000.000",
  cumul: "3000.000",
  vnc: "9000.000",
  ecritureId: null,
  createdAt: "2025-12-31T08:00:00Z",
};
/** Au 31 décembre 2026, 6 000 nets pour 1 000 recouvrables : 5 000 de perte. */
const PERTE: Depreciation = {
  id: "perte",
  assetId: "bien",
  at: "2026-12-31",
  vnc: "6000.000",
  valeurRecouvrable: "1000.000",
  mouvement: "5000.000",
  cumul: "5000.000",
  note: null,
  ecritureId: null,
  createdAt: "2026-12-31T08:00:00Z",
};
const SORTIE: Cession = {
  id: "sortie",
  assetId: "bien",
  at: "2026-03-15",
  prix: "0.000",
  vnc: "8250.000",
  resultat: "-8250.000",
  motif: "rebute",
  ecritureId: null,
  ecriturePrixId: null,
  createdAt: "2026-03-15T08:00:00Z",
};

const lu = (n: Element | null | undefined) => (n?.textContent ?? "").replace(/\s/g, " ").trim();

const ouvrirLeBien = async () => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <PageDErreur>
          <Ecran />
        </PageDErreur>
      </I18nProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /^Fourgon/ }));
  return within(await screen.findByRole("dialog", { name: "Fourgon" }));
};
const deplier = (volet: "Dépréciations" | "Sortie du bilan") =>
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`${volet}$`) }));
const saisir = (champ: string, value: string) =>
  fireEvent.change(screen.getByLabelText(champ), { target: { value } });
/** Le geste, s'il est offert et actif : un bouton absent ou grisé n'envoie rien. */
const presser = (nom: string) => {
  const bouton = screen.queryByRole("button", { name: nom });
  if (bouton) fireEvent.click(bouton);
};
const laisserPasser = () => new Promise((r) => setTimeout(r, 50));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-31T10:00:00Z") });
  immo.categories.mockResolvedValue([
    {
      id: "vehicules",
      code: "vehicules",
      label: "Véhicules",
      method: "lineaire",
      dureeAnnees: 4,
      coefficient: "1.0000",
    },
  ]);
  immo.listAssets.mockResolvedValue([VEHICULE]);
  immo.dotations.mockResolvedValue([]);
  immo.depreciations.mockResolvedValue([]);
  immo.cessions.mockResolvedValue([]);
  immo.createAsset.mockResolvedValue("nouveau");
  immo.comptesDuBien.mockResolvedValue({
    immo: "2244",
    amort: "28244",
    dotation: "68112",
    deprec: "29244",
    deprecDotation: "68122",
    deprecReprise: "78122",
    charge: "636",
    produit: "736",
    debiteur: "4571",
    tva: "43671",
  });
  immo.constaterDotation.mockResolvedValue({ dotationId: "d", ecritureId: "e" });
  immo.constaterDepreciation.mockResolvedValue({ depreciationId: "d", ecritureId: "e" });
  immo.sortir.mockResolvedValue({ sortieId: "s", ecritureId: "e", ecriturePrixId: null });
  // Un écran qui tombe se lit dans la page d'erreur, pas dans la console de l'épreuve.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe("la saisie d'un montant à la française", () => {
  it.each([
    ["Dépréciations", "Valeur recouvrable", "4000,5"],
    ["Sortie du bilan", "Prix de cession HT", "4000,5"],
    ["Dépréciations", "À la date", ""],
    ["Sortie du bilan", "Date de sortie", ""],
  ] as const)("%s, « %s » = « %s » : la fiche reste ouverte", async (volet, champ, valeur) => {
    await ouvrirLeBien();
    deplier(volet);
    if (valeur === "")
      saisir("Dépréciations" === volet ? "Valeur recouvrable" : "Prix de cession HT", "4000");
    saisir(champ, valeur);
    expect(screen.queryByText("page d'erreur générale")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Fourgon" })).toBeTruthy();
  });

  it("la valeur d'un nouveau bien part en décimal", async () => {
    await ouvrirLeBien();
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    fireEvent.click(screen.getByRole("button", { name: "Nouvelle immobilisation" }));
    saisir("Catégorie du pack", "vehicules");
    saisir("Bien", "Chariot");
    saisir("Valeur brute", "12000,5");
    saisir("Valeur résiduelle", "0,5");
    presser("Enregistrer");
    await waitFor(() => expect(immo.createAsset).toHaveBeenCalled());
    const envoi = immo.createAsset.mock.calls[0]![0] as Asset;
    expect([Number(envoi.valeurBrute), Number(envoi.valeurResiduelle)]).toEqual([12000.5, 0.5]);
  });
});

describe("la valeur nette", () => {
  it("retire la dépréciation constatée, dans la ligne et dans la tuile", async () => {
    immo.depreciations.mockResolvedValue([PERTE]);
    await ouvrirLeBien();
    const table = screen.getByRole("table", { name: "Immobilisations inscrites" });
    const net = within(within(table).getAllByRole("row")[1]!).getAllByRole("cell").at(-1);
    const tuile = screen.getByText("Valeur nette").closest(".cb-livre-tuile")!;
    // 12 000 bruts, 6 000 amortis, 5 000 dépréciés.
    expect([lu(net), lu(tuile.querySelector("strong"))]).toEqual(["1 000,000", "1 000,000"]);
  });

  it("au 31 mars, n'est pas encore celle du 31 décembre", async () => {
    await ouvrirLeBien();
    deplier("Dépréciations");
    const vnc = () =>
      Number(
        lu(screen.getByLabelText("À la date").closest("div")!.querySelector(".bg-muted"))
          .replace(/ /g, "")
          .replace(",", "."),
      );
    saisir("À la date", "2026-12-31");
    const finDAnnee = vnc();
    expect(finDAnnee).toBe(6000);
    saisir("À la date", "2026-03-31");
    expect(vnc()).toBeGreaterThan(finDAnnee);
  });
});

describe("une perte déjà constatée", () => {
  it("se lit : la même saisie n'a rien à constater", async () => {
    immo.depreciations.mockResolvedValue([PERTE]);
    await ouvrirLeBien();
    deplier("Dépréciations");
    saisir("Valeur recouvrable", "1000");
    presser("Constater la dépréciation");
    await laisserPasser();
    expect(immo.constaterDepreciation).not.toHaveBeenCalled();
  });

  it("ne se constate pas à nouveau quand la lecture des dépréciations échoue", async () => {
    immo.depreciations.mockRejectedValue(new ErreurApi("indisponible", 503));
    await ouvrirLeBien();
    await waitFor(() => expect(immo.depreciations).toHaveBeenCalled());
    deplier("Dépréciations");
    if (screen.queryByLabelText("Valeur recouvrable")) saisir("Valeur recouvrable", "1000");
    presser("Constater la dépréciation");
    await laisserPasser();
    expect(immo.constaterDepreciation).not.toHaveBeenCalled();
  });
});

describe("un bien sorti du bilan", () => {
  it("ne propose plus de constater une dépréciation", async () => {
    immo.listAssets.mockResolvedValue([{ ...VEHICULE, status: "rebute" }]);
    immo.dotations.mockResolvedValue([DOTATION_2025]);
    immo.cessions.mockResolvedValue([SORTIE]);
    await ouvrirLeBien();
    deplier("Dépréciations");
    expect(screen.queryByLabelText("Valeur recouvrable")).toBeNull();
  });
});

describe("une écriture définitive", () => {
  it.each([
    ["la dotation", "Constater", immo.constaterDotation],
    ["la sortie", "Constater la cession", immo.sortir],
    ["la dépréciation", "Constater la dépréciation", immo.constaterDepreciation],
  ])("%s ne part pas au premier clic", async (_quoi, bouton, envoi) => {
    await ouvrirLeBien();
    deplier("Sortie du bilan");
    deplier("Dépréciations");
    saisir("Prix de cession HT", "5000");
    saisir("Valeur recouvrable", "1000");
    saisir("Note", "Moteur hors d'usage");
    fireEvent.click(screen.getAllByRole("button", { name: bouton })[0]!);
    await laisserPasser();
    expect(envoi).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Comptabiliser" }));
    await waitFor(() => expect(envoi).toHaveBeenCalledTimes(1));
  });

  it("montre ses comptes et ses montants avant de partir", async () => {
    immo.dotations.mockResolvedValue([DOTATION_2025]);
    await ouvrirLeBien();
    deplier("Sortie du bilan");
    saisir("Date de sortie", "2026-06-30");
    saisir("Prix de cession HT", "5000");
    saisir("TVA sur le prix", "950");
    presser("Constater la cession");
    const table = within(await screen.findByRole("region", { name: "Cession" })).getByRole("table");
    await within(table).findByText("2244");
    const lignes = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((l) => [0, 2, 3].map((i) => lu(within(l).getAllByRole("cell")[i])));
    // 1 500 de dotation pour six mois, 4 500 d'amortissements, 7 500 nets.
    expect(lignes).toEqual([
      ["68112", "1 500,000", "—"],
      ["28244", "—", "1 500,000"],
      ["28244", "4 500,000", "—"],
      ["636", "7 500,000", "—"],
      ["2244", "—", "12 000,000"],
      ["4571", "5 950,000", "—"],
      ["736", "—", "5 000,000"],
      ["43671", "—", "950,000"],
    ]);
  });

  it("une dépréciation sans note ne se constate pas", async () => {
    await ouvrirLeBien();
    deplier("Dépréciations");
    saisir("Valeur recouvrable", "1000");
    const bouton = screen.getByRole<HTMLButtonElement>("button", {
      name: "Constater la dépréciation",
    });
    expect(bouton.disabled).toBe(true);
  });
});

describe("un refus", () => {
  it("se lit dans la fenêtre où l'on a cliqué", async () => {
    immo.constaterDotation.mockRejectedValue(new ErreurApi("refus.immo.dotation_deja", 409));
    const fiche = await ouvrirLeBien();
    fireEvent.click(fiche.getAllByRole("button", { name: "Constater" })[0]!);
    // Le bouton s'ouvre avec les comptes de l'écriture.
    await fiche.findByText("68112");
    fireEvent.click(await fiche.findByRole("button", { name: "Comptabiliser" }));
    const alerte = await screen.findByText("La dotation de cet exercice est déjà constatée.");
    expect(alerte.closest('[role="dialog"]'), "l'alerte est dans la fenêtre").not.toBeNull();
  });
});

describe("« Modifier »", () => {
  it("n'ouvre pas la valeur d'un bien déjà déprécié : la base la refusera", async () => {
    immo.depreciations.mockResolvedValue([PERTE]);
    await ouvrirLeBien();
    presser("Modifier");
    const valeur = screen.queryByLabelText<HTMLInputElement>("Valeur brute");
    expect(valeur === null || valeur.disabled || valeur.readOnly).toBe(true);
  });
});
