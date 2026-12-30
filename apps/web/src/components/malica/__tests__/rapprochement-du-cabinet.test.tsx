// @vitest-environment jsdom
/**
 * L'écran du rapprochement bancaire, monté en entier sur un serveur simulé : ce qu'il propose quand
 * une lecture manque, ce que devient chaque ligne d'un relevé collé, et le mois qui reste ouvert.
 * Données fictives.
 */
import type {
  BankAccount,
  BankBookLine,
  BankStatementLine,
  EcritureDeLigne,
  FamilleBancaire,
} from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  comptes: vi.fn(),
  factures: vi.fn(),
  lignes: vi.fn(),
  livre: vi.fn(),
  propositions: vi.fn(),
  ecritureDeLigne: vi.fn(),
  etat: vi.fn(),
  inscrire: vi.fn(),
  lettrer: vi.fn(),
  classer: vi.fn(),
  importer: vi.fn(),
  pack: vi.fn(),
  reglages: vi.fn(),
  motifs: vi.fn(),
  ecritures: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => ({}),
  }),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "TN", name: "Cabinet" } }),
  useMalicaPanel: () => undefined,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    banque: {
      listAccounts: api.comptes,
      lines: api.lignes,
      bookLines: api.livre,
      propositions: api.propositions,
      ecritureDeLigne: api.ecritureDeLigne,
      etat: api.etat,
      inscrireLaLigne: api.inscrire,
      lettrer: api.lettrer,
      setLineStatus: api.classer,
      importLines: api.importer,
      familles: async () => FAMILLES,
      facturesOuvertes: api.factures,
      lettrages: async () => [],
      inscrites: async () => [],
      relevesLus: async () => [],
    },
    office: { ecrituresByIds: api.ecritures },
    supervision: {
      listClients: async () => [
        {
          tenantId: "client",
          name: "Société d'essai",
          currency: "TND",
          jurisdiction: "TN",
          engagementStatus: "actif",
        },
      ],
      motifs: api.motifs,
    },
    referential: { activePack: api.pack, socleParams: api.reglages, taxRates: async () => [] },
    parametrage: {
      fuseauDuCabinet: async () => ({ aujourdhui: "2026-12-15" }),
      plan: async () => [],
    },
  }),
}));

import { Route } from "@/routes/_authenticated/cabinet.rapprochement";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;

const FAMILLES = [
  {
    code: "charges",
    axe: "motif",
    libelle: "Achats",
    icone: "receipt",
    mots: null,
    choix: [
      {
        code: "loyer",
        libelle: "Loyer",
        sens: "debit",
        mots: null,
        frequentePour: "debit",
        regleFactures: false,
      },
    ],
  },
] as unknown as FamilleBancaire[];
const COMPTE: BankAccount = {
  id: "c1",
  tenantId: "client",
  label: "Banque d'essai",
  iban: null,
  devise: "TND",
  accountCode: "532",
  active: true,
};
const ligne = (p: Partial<BankStatementLine> = {}) =>
  ({
    id: "l1",
    compteId: "c1",
    at: "2026-12-10",
    label: "PRLV LOYER",
    montant: "-900.000",
    reference: null,
    status: "ouverte",
    ...p,
  }) as BankStatementLine;
const AU_JOURNAL = {
  id: "e1",
  pieceId: null,
  at: "2026-12-10",
  journal: "BQ",
  label: "Loyer de décembre",
  montant: "-900.000",
  reference: null,
  lettree: false,
} as BankBookLine;
const PROPOSITION: EcritureDeLigne = {
  ligneId: "l1",
  sens: "debit",
  mariee: null,
  packVersionId: "p1",
  decimales: 3,
  banque: { compte: "532", libelle: "Banque" },
  compteDeTva: null,
  nature: {
    code: "loyer",
    taxe: null,
    variantes: [],
    lignes: [
      {
        ligneId: "l1",
        account_code: "613",
        libelle: "Loyer",
        tax_code: null,
        debit: "900.000",
        credit: "",
      },
    ],
  },
  operation: null,
  cle: null,
  appris: null,
};
const REGLAGES = {
  moneyDecimals: 3,
  rapprochementToleranceJours: 3,
  rapprochementToleranceMontant: "0.000",
};
const panne = () => Promise.reject(new Error("lecture coupée"));

const monter = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Ecran />
    </QueryClientProvider>,
  );
/** L'écran a fini de lire. */
const lu = () => waitFor(() => expect(screen.queryByText("common.loading")).toBeNull());
/** Les gestes qui inscrivent, ouverts à la comptabilité. */
const gestesActifs = () =>
  screen
    .queryAllByRole<HTMLButtonElement>("button", {
      name: /^cab\.banque\.(valider|tout_valider)/u,
    })
    .filter((b) => !b.disabled);

beforeEach(() => {
  api.comptes.mockResolvedValue([COMPTE]);
  api.lignes.mockResolvedValue([ligne()]);
  api.livre.mockResolvedValue([AU_JOURNAL]);
  api.factures.mockResolvedValue([]);
  api.propositions.mockResolvedValue([PROPOSITION]);
  api.ecritureDeLigne.mockResolvedValue(PROPOSITION);
  api.etat.mockResolvedValue([]);
  api.inscrire.mockResolvedValue(["e2"]);
  api.lettrer.mockResolvedValue("t1");
  api.classer.mockResolvedValue(undefined);
  api.importer.mockImplementation(async (p: { lines: unknown[] }) => p.lines.length);
  api.pack.mockResolvedValue({ id: "p1" });
  api.reglages.mockResolvedValue(REGLAGES);
  api.motifs.mockResolvedValue([]);
  api.ecritures.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("le rapprochement ne propose que sur des lectures complètes", () => {
  it("tout est lu : l'opération déjà au journal se lettre, elle ne s'inscrit pas", async () => {
    monter();
    await screen.findByText(/^cab\.banque\.deja /u);
    fireEvent.click(gestesActifs().find((b) => b.getAttribute("aria-label"))!);
    await waitFor(() => expect(api.lettrer).toHaveBeenCalled());
    expect(api.inscrire).not.toHaveBeenCalled();
  });

  it.each([
    ["le journal de la banque", () => api.livre.mockImplementation(panne)],
    [
      "les factures ouvertes",
      () => {
        api.livre.mockResolvedValue([]);
        api.factures.mockImplementation(panne);
      },
    ],
    ["les réglages", () => api.reglages.mockImplementation(panne)],
    ["le pack", () => api.pack.mockImplementation(panne)],
    ["le pack, qui n'existe pas", () => api.pack.mockResolvedValue(null)],
  ])("sans %s, il le dit et rien ne s'inscrit", async (_quoi, couper) => {
    couper();
    monter();
    await screen.findAllByText("PRLV LOYER");
    await lu();
    for (const b of gestesActifs()) fireEvent.click(b);
    // « Tout valider » ouvre sa fenêtre : son bouton inscrit aussi.
    for (const d of screen.queryAllByRole("dialog"))
      for (const b of within(d).queryAllByRole("button", { name: "cab.banque.valider" }))
        fireEvent.click(b);
    await lu();
    expect({
      alerte: screen.queryAllByRole("alert").length > 0,
      inscriptions: api.inscrire.mock.calls.length,
    }).toEqual({ alerte: true, inscriptions: 0 });
  });

  it("des comptes bancaires qui ne se chargent pas se disent, sans proposer d'en ouvrir un", async () => {
    api.comptes.mockImplementation(panne);
    monter();
    await lu();
    await screen.findByRole("button", { name: "cab.banque.import" });
    fireEvent.click(screen.getByRole("button", { name: "cab.banque.import" }));
    fireEvent.click(await screen.findByRole("button", { name: "cab.banque.source.fichier" }));
    expect({
      alerte: screen.queryAllByRole("alert").length > 0,
      dossierVide: screen.queryByText("cab.banque.noaccount") !== null,
      ouverture: screen.queryByRole("button", { name: "cab.banque.newaccount.create" }) !== null,
    }).toEqual({ alerte: true, dossierVide: false, ouverture: false });
  });

  it("des lignes qui ne se chargent pas ne font pas un relevé vide", async () => {
    api.lignes.mockImplementation(panne);
    api.livre.mockResolvedValue([]);
    monter();
    expect(await screen.findByRole("alert")).toBeTruthy();
    await lu();
    expect(screen.queryByText("cab.banque.nolines")).toBeNull();
  });
});

describe("l'argent d'un avoir va à l'inverse de sa facture", () => {
  it("la ligne qui entre rembourse l'avoir d'un fournisseur, et le dit", async () => {
    api.livre.mockResolvedValue([]);
    api.propositions.mockResolvedValue([]);
    api.lignes.mockResolvedValue([ligne({ label: "VIR AV-7", montant: "238.000" })]);
    api.factures.mockResolvedValue([
      {
        pieceId: "avoir-7",
        paiementId: null,
        sens: "facture_vente",
        avoir: true,
        reste: "238.000",
        devise: "TND",
        compteTiers: "401",
        reference: "AV-7",
        tiers: "Fournisseur",
        date: "2026-12-05",
        retenueAConfirmer: false,
        comptes: [],
      },
    ]);
    monter();
    expect(await screen.findAllByText(/^cab\.banque\.reglement\.rembourse /u)).not.toEqual([]);
    expect(screen.queryByText(/^cab\.banque\.reglement\.propose/u)).toBeNull();
  });
});

describe("le relevé collé ne perd aucune ligne", () => {
  /** Coller un relevé dans l'import, et rendre les lignes parties au serveur. */
  const coller = async (texte: string) => {
    monter();
    await lu();
    await screen.findAllByText("PRLV LOYER");
    fireEvent.click(screen.getByRole("button", { name: "cab.banque.import" }));
    fireEvent.click(await screen.findByRole("button", { name: "cab.banque.source.fichier" }));
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: texte } });
    fireEvent.click(screen.getByRole("button", { name: "cab.banque.importrun" }));
    await waitFor(() =>
      expect(
        api.importer.mock.calls.length +
          screen.queryAllByText(/^cab\.banque\.imported/u).length +
          screen.queryAllByRole("alert").length,
      ).toBeGreaterThan(0),
    );
    await new Promise((r) => setTimeout(r, 0));
    return api.importer.mock.calls.flatMap(
      ([p]) => (p as { lines: Array<{ at: string; label: string; montant: string }> }).lines,
    );
  };

  it("chaque ligne part juste, ou reste à l'écran", async () => {
    const attendues = [
      ["2026-12-01", "OPERATION UN", "-10.000"],
      ["2026-12-03", "OPERATION DEUX", "-20.000"],
      ["2026-12-04", "OPERATION TROIS", "-1200.000"],
      ["2026-12-05", "OPERATION QUATRE", "40.000"],
    ];
    const parties = await coller(
      [
        "2026-12-01;OPERATION UN;-10,000",
        "03/12/2026;OPERATION DEUX;-20,000",
        "2026-12-04;OPERATION TROIS;-1.200,000",
        "2026-12-05;OPERATION QUATRE;40.000",
        "sans date;OPERATION CINQ;50,000",
      ].join("\n"),
    );
    const vu = [
      document.body.textContent,
      ...screen.queryAllByRole<HTMLTextAreaElement>("textbox").map((x) => x.value),
    ].join("\n");
    const perdues = ["UN", "DEUX", "TROIS", "QUATRE", "CINQ"]
      .map((n) => `OPERATION ${n}`)
      .filter((l) => !parties.some((p) => p.label === l) && !vu.includes(l));
    expect(perdues).toEqual([]);
    // Une ligne partie porte la date et le montant que le relevé dit.
    for (const p of parties)
      expect([p.at, p.label, Number(p.montant).toFixed(3)]).toEqual(
        attendues.find(([, label]) => label === p.label),
      );
  });

  it("deux opérations identiques du même jour partent toutes les deux", async () => {
    const commission = "2026-12-07;COMMISSION VIREMENT;-1,190";
    const parties = await coller([commission, commission, "2026-12-08;AUTRE;5,000"].join("\n"));
    expect(parties.map((p) => p.label)).toEqual([
      "COMMISSION VIREMENT",
      "COMMISSION VIREMENT",
      "AUTRE",
    ]);
    // Une clé, si l'écran en forme une, n'est jamais celle d'une autre ligne.
    const cles = parties.flatMap((p) => ("idempotencyKey" in p ? [p.idempotencyKey] : []));
    expect(new Set(cles).size).toBe(cles.length);
  });
});

describe("le mois ouvert reste ouvert", () => {
  it("après la dernière validation du mois, le relevé que l'on vient de finir est toujours là", async () => {
    let etat: BankStatementLine["status"] = "ouverte";
    api.lignes.mockImplementation(async () => [ligne({ at: "2026-10-10", status: etat })]);
    api.livre.mockResolvedValue([]);
    api.inscrire.mockImplementation(async () => {
      etat = "rapprochee";
      return ["e2"];
    });
    monter();
    const mois = () =>
      screen.getByRole<HTMLSelectElement>("combobox", { name: /pme\.tva\.period/u });
    await screen.findByText("PRLV LOYER");
    expect(mois().value).toBe("2026-10");
    fireEvent.click(screen.getByRole("button", { name: /^cab\.banque\.valider :/u }));
    await waitFor(() => expect(api.inscrire).toHaveBeenCalled());
    await waitFor(() => expect(api.lignes.mock.calls.length).toBeGreaterThan(1));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /^cab\.banque\.valider :/u })).toBeNull(),
    );
    await lu();
    expect(mois().value).toBe("2026-10");
    expect(screen.queryByText("PRLV LOYER")).toBeTruthy();
  });

  it("rouvert quand tout est traité, il montre le dernier mois du relevé et dit que rien n'attend", async () => {
    api.lignes.mockResolvedValue([
      ligne({ id: "l0", at: "2026-09-10", label: "ANCIEN", status: "rapprochee" }),
      ligne({ at: "2026-10-10", status: "rapprochee" }),
    ]);
    api.livre.mockResolvedValue([]);
    monter();
    await screen.findByText("PRLV LOYER");
    expect(
      screen.getByRole<HTMLSelectElement>("combobox", { name: /pme\.tva\.period/u }).value,
    ).toBe("2026-10");
    expect(screen.queryByText("cab.banque.toutTraite")).toBeTruthy();
    expect(screen.queryByText("cab.banque.nolines")).toBeNull();
  });

  it("tant qu'une ligne attend, il ne dit pas que tout est traité", async () => {
    api.lignes.mockResolvedValue([ligne({ at: "2026-10-10" })]);
    api.livre.mockResolvedValue([]);
    monter();
    await screen.findByText("PRLV LOYER");
    expect(screen.queryByText("cab.banque.toutTraite")).toBeNull();
  });
});

const ouvrirLaLigne = async () => {
  monter();
  await screen.findAllByText("PRLV LOYER");
  // La première cellule porte le bouton qui ouvre la ligne.
  fireEvent.click(document.querySelector(".cb-livre-ouvrir")!);
  return screen.findByRole("dialog");
};

describe("la fenêtre d'une ligne distingue une panne d'une absence", () => {
  const REFUS = "refus.banque.ecriture_impossible";
  const rapprochee = () => {
    api.lignes.mockResolvedValue([ligne({ status: "rapprochee" })]);
    api.etat.mockResolvedValue([{ ligneId: "l1", ecritureId: "e1", active: true }]);
    api.ecritureDeLigne.mockResolvedValue(null);
  };

  it("l'écriture d'une famille qui ne se charge pas n'est pas un refus", async () => {
    api.livre.mockResolvedValue([]);
    api.propositions.mockResolvedValue([{ ...PROPOSITION, nature: null }]);
    api.ecritureDeLigne.mockImplementation(panne);
    const fenetre = await ouvrirLaLigne();
    fireEvent.click(await within(fenetre).findByRole("button", { name: /Loyer/u }));
    await waitFor(() => expect(api.ecritureDeLigne).toHaveBeenCalled());
    await waitFor(() => expect(within(fenetre).queryByText("common.loading")).toBeNull());
    expect({
      alerte: within(fenetre).queryAllByRole("alert").length > 0,
      refus: within(fenetre).queryByText(REFUS) !== null,
    }).toEqual({ alerte: true, refus: false });
  });

  it("les écritures rattachées qui ne se chargent pas se disent", async () => {
    rapprochee();
    api.ecritures.mockImplementation(panne);
    const fenetre = await ouvrirLaLigne();
    await waitFor(() => expect(api.ecritures).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(within(fenetre).queryAllByRole("alert").length).toBeGreaterThan(0);
  });

  it("sans les motifs, délettrer dit pourquoi il attend", async () => {
    rapprochee();
    api.motifs.mockImplementation(panne);
    const fenetre = await ouvrirLaLigne();
    fireEvent.click(await within(fenetre).findByRole("button", { name: "cab.banque.unmatch" }));
    expect(within(fenetre).getByRole("combobox").querySelectorAll("option").length).toBe(1);
    expect(screen.queryAllByRole("alert").length).toBeGreaterThan(0);
  });
});

describe("une ligne et son écriture du journal", () => {
  const TOLERANCE = { ...REGLAGES, rapprochementToleranceMontant: "1.000" };
  const valider = (fenetre: HTMLElement) =>
    within(fenetre).getByRole<HTMLButtonElement>("button", { name: "cab.banque.valider" });

  it("un écart ne se valide pas d'un geste : il s'explique dans la fenêtre", async () => {
    api.reglages.mockResolvedValue(TOLERANCE);
    api.lignes.mockResolvedValue([ligne({ montant: "-900.900" })]);
    const fenetre = await ouvrirLaLigne();
    expect(screen.queryByRole("button", { name: "cab.banque.tout_valider" })).toBeNull();
    expect(valider(fenetre).disabled).toBe(true);
    fireEvent.change(within(fenetre).getByRole("textbox", { name: /ecart\.expliquer/u }), {
      target: { value: "Frais retenus par la banque" },
    });
    fireEvent.click(valider(fenetre));
    await waitFor(() =>
      expect(api.lettrer).toHaveBeenCalledWith({
        ligneId: "l1",
        ecritureId: "e1",
        note: "Frais retenus par la banque",
      }),
    );
  });

  it("une écriture d'une autre date se choisit à la main, sans s'inscrire une seconde fois", async () => {
    api.livre.mockResolvedValue([{ ...AU_JOURNAL, at: "2026-11-02" }]);
    const fenetre = await ouvrirLaLigne();
    fireEvent.click(within(fenetre).getByRole("checkbox", { name: /Loyer de décembre/u }));
    fireEvent.click(valider(fenetre));
    await waitFor(() =>
      expect(api.lettrer).toHaveBeenCalledWith({ ligneId: "l1", ecritureId: "e1" }),
    );
    expect(api.inscrire).not.toHaveBeenCalled();
  });

  it("deux écritures aussi probables : la ligne est une question et montre les deux", async () => {
    api.livre.mockResolvedValue([AU_JOURNAL, { ...AU_JOURNAL, id: "e3", label: "Autre loyer" }]);
    const fenetre = await ouvrirLaLigne();
    expect(within(fenetre).getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.getByText("cab.banque.pourquoi.ambigue")).toBeTruthy();
  });

  it("ignorer une ligne demande pourquoi, et la garde à part", async () => {
    api.livre.mockResolvedValue([]);
    api.motifs.mockImplementation(async (_l: string, usage: string) =>
      usage === "ligne_ignoree"
        ? [
            { id: "m1", code: "a", label: "Déjà sur une autre ligne", requiresNote: false },
            { id: "m2", code: "b", label: "Autre", requiresNote: true },
          ]
        : [],
    );
    const fenetre = await ouvrirLaLigne();
    const ignorer = () =>
      within(fenetre).getByRole<HTMLButtonElement>("button", { name: "cab.banque.ignore" });
    fireEvent.click(ignorer());
    expect(api.classer).not.toHaveBeenCalled();
    expect(ignorer().disabled).toBe(true);
    fireEvent.change(within(fenetre).getByRole("combobox"), { target: { value: "m2" } });
    expect(ignorer().disabled).toBe(true);
    fireEvent.change(within(fenetre).getByRole("combobox"), { target: { value: "m1" } });
    api.lignes.mockResolvedValue([ligne({ status: "ignoree", motifId: "m1" })]);
    fireEvent.click(ignorer());
    await waitFor(() =>
      expect(api.classer).toHaveBeenCalledWith("l1", "ignoree", { motifId: "m1", note: null }),
    );
    expect(await screen.findByText("cab.banque.groupe.ignorees")).toBeTruthy();
    expect(screen.queryByText("cab.banque.groupe.terminees")).toBeNull();
  });
});
