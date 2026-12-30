// @vitest-environment jsdom
/**
 * Les stocks d'un client, à l'écran : la saisie à la française part en décimal, une lecture en
 * panne n'écrit rien, un refus se lit là où on a cliqué, et « Modifier » ouvre l'article désigné.
 */
import type {
  StockItem,
  StockMouvementRow,
  StockInventaireRow,
  StockDepreciationRow,
} from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stocks = vi.hoisted(() => ({
  categories: vi.fn(),
  listItems: vi.fn(),
  mouvements: vi.fn(),
  inventaires: vi.fn(),
  depreciations: vi.fn(),
  addMouvement: vi.fn(),
  constaterInventaire: vi.fn(),
  constaterDepreciation: vi.fn(),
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
    stocks,
    office: { ecrituresByIds: async () => [] },
    parametrage: { fuseauDuCabinet: async () => ({ aujourdhui: "2026-02-28" }) },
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
      socleParams: async () => ({
        moneyDecimals: 3,
        stockQuantiteDecimals: 3,
        stockMethode: "cump",
      }),
    },
  }),
}));

import { I18nProvider } from "@/i18n";
import { ErreurApi } from "@/lib/transport/erreurs";

import { Route } from "../routes/_authenticated/cabinet.stocks";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;

const article = (id: string, designation: string): StockItem => ({
  id,
  tenantId: "client",
  categoryId: "marchandises",
  reference: `REF-${id}`,
  designation,
  unite: "u",
  methode: "cump",
  accountStock: "37",
  accountVariation: "6037",
  devise: "TND",
  active: true,
});
const entree = (id: string, at: string, quantite: string): StockMouvementRow => ({
  id,
  itemId: "a",
  sens: "entree",
  at,
  quantite,
  coutUnitaire: "100.000",
  reference: null,
  pieceId: null,
});
/** 400 fin janvier, 1 000 fin février. */
const MOUVEMENTS = [entree("m1", "2026-01-10", "4.000"), entree("m2", "2026-02-10", "6.000")];
const JANVIER: StockInventaireRow = {
  id: "janvier",
  itemId: "a",
  period: "2026-01",
  initial: "0.000",
  final: "400.000",
  variation: "400.000",
  ecritureId: null,
  createdAt: "2026-01-31T08:00:00Z",
};
/** 1 000 au coût, 700 de valeur nette : 300 de perte. */
const PERTE: StockDepreciationRow = {
  id: "perte",
  itemId: "a",
  at: "2026-02-20",
  valeurStock: "1000.000",
  valeurNette: "700.000",
  mouvement: "300.000",
  cumul: "300.000",
  note: null,
  ecritureId: null,
  createdAt: "2026-02-20T08:00:00Z",
};

const ouvrirLArticle = async () => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <Ecran />
      </I18nProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /^Vis/ }));
  const fiche = await screen.findByRole("dialog", { name: "Vis" });
  // Les mouvements valorisés sont lus : l'écran a de quoi calculer.
  await within(fiche).findByRole("table", { name: "Mouvements de stock" });
  return within(fiche);
};
const deplier = (volet: string) =>
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`${volet}$`) }));
const saisir = (dans: ReturnType<typeof within>, champ: string, value: string) =>
  fireEvent.change(dans.getByLabelText(champ), { target: { value } });
/** Le geste, s'il est offert et actif : un bouton absent ou grisé n'envoie rien. */
const presser = (dans: ReturnType<typeof within>, nom: string) => {
  const bouton = dans.queryByRole("button", { name: nom });
  if (bouton) fireEvent.click(bouton);
};
const laisserPasser = () => new Promise((r) => setTimeout(r, 50));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-02-28T10:00:00Z") });
  stocks.categories.mockResolvedValue([]);
  stocks.listItems.mockResolvedValue([article("a", "Vis"), article("b", "Boulon")]);
  stocks.mouvements.mockImplementation(async (_client: string, id: string) =>
    id === "a" ? MOUVEMENTS : [],
  );
  stocks.inventaires.mockResolvedValue([JANVIER]);
  stocks.depreciations.mockResolvedValue([]);
  stocks.addMouvement.mockResolvedValue("m3");
  stocks.constaterInventaire.mockResolvedValue({ inventaireId: "i", ecritureId: "e" });
  stocks.constaterDepreciation.mockResolvedValue({ depreciationId: "d", ecritureId: "e" });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("constater la période", () => {
  it("repart du stock final du mois précédent quand il est lu", async () => {
    const fiche = await ouvrirLArticle();
    await fiche.findByText("janvier 2026", { selector: "span.ms-1\\.5" });
    presser(fiche, "Constater la période");
    await waitFor(() => expect(stocks.constaterInventaire).toHaveBeenCalled());
    expect(stocks.constaterInventaire.mock.calls[0]![0]).toMatchObject({
      period: "2026-02",
      initial: "400.000",
      final: "1000.000",
      variation: "600.000",
    });
  });

  it("un mois plus ancien que le dernier constaté reste fermé, et l'écran dit pourquoi", async () => {
    const fiche = await ouvrirLArticle();
    await fiche.findByText("janvier 2026", { selector: "span.ms-1\\.5" });
    saisir(fiche, "Période", "2025-12");
    await fiche.findByText(/La période janvier 2026 est déjà constatée/);
    presser(fiche, "Constater la période");
    await laisserPasser();
    expect(stocks.constaterInventaire).not.toHaveBeenCalled();
  });

  it("l'écriture se date du dernier jour du mois constaté", async () => {
    stocks.inventaires.mockResolvedValue([]);
    const fiche = await ouvrirLArticle();
    saisir(fiche, "Période", "2026-01");
    expect(fiche.getByLabelText<HTMLInputElement>("Date d’écriture").value).toBe("2026-01-31");
  });

  it("n'envoie rien quand la lecture des inventaires échoue", async () => {
    stocks.inventaires.mockRejectedValue(new ErreurApi("indisponible", 503));
    const fiche = await ouvrirLArticle();
    await laisserPasser();
    presser(fiche, "Constater la période");
    await laisserPasser();
    expect(stocks.constaterInventaire).not.toHaveBeenCalled();
  });
});

describe("constater une dépréciation", () => {
  const saisirLaPerte = async () => {
    const fiche = await ouvrirLArticle();
    await laisserPasser();
    deplier("Dépréciation du stock");
    if (fiche.queryByLabelText("Valeur nette de réalisation"))
      saisir(fiche, "Valeur nette de réalisation", "700");
    presser(fiche, "Constater");
    await laisserPasser();
  };

  it("une perte déjà constatée n'a rien à constater", async () => {
    stocks.depreciations.mockResolvedValue([PERTE]);
    await saisirLaPerte();
    expect(stocks.constaterDepreciation).not.toHaveBeenCalled();
  });

  it("n'envoie rien quand la lecture des dépréciations échoue", async () => {
    stocks.depreciations.mockRejectedValue(new ErreurApi("indisponible", 503));
    await saisirLaPerte();
    expect(stocks.constaterDepreciation).not.toHaveBeenCalled();
  });
});

describe("un mouvement", () => {
  it("saisi à la française part en décimal", async () => {
    const fiche = await ouvrirLArticle();
    fireEvent.click(fiche.getByRole("button", { name: "Nouveau mouvement" }));
    saisir(fiche, "Quantité", "12,5");
    saisir(fiche, "Coût unitaire", "3,25");
    presser(fiche, "Ajouter le mouvement");
    await waitFor(() => expect(stocks.addMouvement).toHaveBeenCalled());
    const envoi = stocks.addMouvement.mock.calls[0]![0] as StockMouvementRow;
    expect([Number(envoi.quantite), Number(envoi.coutUnitaire)]).toEqual([12.5, 3.25]);
  });

  it("refusé le dit dans la fenêtre où l'on a cliqué", async () => {
    stocks.addMouvement.mockRejectedValue(new ErreurApi("refus.introuvable.article", 403));
    const fiche = await ouvrirLArticle();
    fireEvent.click(fiche.getByRole("button", { name: "Nouveau mouvement" }));
    saisir(fiche, "Quantité", "12");
    saisir(fiche, "Coût unitaire", "3");
    presser(fiche, "Ajouter le mouvement");
    const alerte = await screen.findByRole("alert");
    expect(alerte.closest('[role="dialog"]'), "l'alerte est dans la fenêtre").not.toBeNull();
  });
});

describe("« Modifier »", () => {
  it("sur un autre article que la fiche ouverte ouvre cet article", async () => {
    const fiche = await ouvrirLArticle();
    deplier("Articles");
    const ligne = fiche.getByText("REF-b").closest("tr")!;
    fireEvent.click(within(ligne).getByRole("button", { name: "Modifier" }));
    const champ = await waitFor(() => screen.getByLabelText<HTMLInputElement>("Désignation"));
    expect(champ.value).toBe("Boulon");
  });
});
