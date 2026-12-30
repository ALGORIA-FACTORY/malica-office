// @vitest-environment jsdom
/**
 * Tour › Factures (23 novembre 2026) : le réglage se lit et s'enregistre daté et motivé, et le
 * courriel d'une facture de société se renvoie avec un motif. La base juge ; l'écran transmet
 * et dit son retour. Données d'essai manifestement fictives.
 */
import type {
  FactureDeLaTour,
  ReglageDesFactures,
  SaisieDesFactures,
} from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));

const EN_VIGUEUR: ReglageDesFactures = {
  serie: "MO-TN-I11",
  chiffres: 6,
  adresse: null,
  rne: null,
  site_web: null,
  conditions_paiement: null,
  banque_titulaire: null,
  banque_nom: null,
  banque_agence: null,
  banque_rib: null,
  banque_iban: null,
  banque_bic: null,
  banque_devise: null,
  valide_des: "2026-11-23",
  motif: "Décision du 23 novembre 2026",
  decide_le: "2026-11-23T00:00:00Z",
  livre: true,
};

const FACTURES: FactureDeLaTour[] = [
  {
    facture_id: "f-pme",
    numero: "MO-TN-I11-2026-000001",
    emise_le: "2026-11-23",
    payeur_type: "titulaire",
    destinataire: "Dirigeante d'essai",
    montant_ttc: "120.000",
    devise: "TND",
    etat: "a_echoir",
    avoir_de: null,
    decimales: 3,
    reste_a_crediter: "100.000",
    en_cours_du: null,
    en_cours_au: null,
  },
  {
    facture_id: "f-cab",
    numero: "MO-TN-I11-2026-000002",
    emise_le: "2026-11-23",
    payeur_type: "cabinet",
    destinataire: "Cabinet d'essai",
    montant_ttc: "300.000",
    devise: "TND",
    etat: "a_echoir",
    avoir_de: null,
    decimales: 3,
    reste_a_crediter: "100.000",
    en_cours_du: null,
    en_cours_au: null,
  },
];

const tour = vi.hoisted(() => ({
  reglageFactures: vi.fn(),
  reglerFactures: vi.fn(async () => ({})),
  facturesEmises: vi.fn(),
  soldesCrediteurs: vi.fn(),
  relevesAEncaisser: vi.fn(),
  encaisserVirement: vi.fn(),
  rembourserSolde: vi.fn(),
  emettreAvoir: vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({
    en_attente: false,
    numero: "AV-1",
  })),
  creditALArret: vi.fn(async () => "61.290"),
  remplacementLire: vi.fn(),
  renvoyerFacture: vi.fn(async () => ({
    numero: "MO-TN-I11-2026-000001",
    deja: false,
    poste: true,
  })),
}));

vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ tour, facturation: { factureDetail: vi.fn() } }),
}));

import {
  LesFacturesEmises,
  LesRelevesAEncaisser,
  LesSoldesCrediteurs,
  ReglerLesFactures,
} from "../factures";

function monter(
  Ecran: ComponentType,
  {
    factures = FACTURES,
    reglage = { en_vigueur: EN_VIGUEUR, a_venir: [] },
  }: {
    factures?: typeof FACTURES;
    reglage?: { en_vigueur: ReglageDesFactures | null; a_venir: ReglageDesFactures[] };
  } = {},
) {
  tour.reglageFactures.mockResolvedValue(reglage);
  tour.facturesEmises.mockResolvedValue(factures);
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <Ecran />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Tour › Factures, le réglage", () => {
  it("dit la série en vigueur, défaut livré, et le premier numéro de l'année", async () => {
    monter(ReglerLesFactures);
    expect(await screen.findByText(/tour\.factures\.en_vigueur .*MO-TN-I11/)).toBeTruthy();
    expect(screen.getByText(/tour\.factures\.livre/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/^MO-TN-I11-\d{4}-000001$/)).toBeTruthy());
  });

  it("n'enregistre qu'avec un motif, et transmet toute la saisie", async () => {
    monter(ReglerLesFactures);
    await screen.findByText(/tour\.factures\.en_vigueur/);
    const enregistrer = screen.getByText("tour.enregistrer") as HTMLButtonElement;
    expect(enregistrer.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("tour.factures.banque.rib"), {
      target: { value: "00 000 0000000000000 00" },
    });
    fireEvent.change(screen.getByLabelText("common.motif"), {
      target: { value: "Coordonnées d'essai" },
    });
    fireEvent.click(enregistrer);
    await waitFor(() => expect(tour.reglerFactures).toHaveBeenCalledTimes(1));
    const [saisie, , motif] = tour.reglerFactures.mock.calls[0] as unknown as [
      SaisieDesFactures,
      string,
      string,
    ];
    expect(saisie.serie).toBe("MO-TN-I11");
    expect(saisie.banque_rib).toBe("00 000 0000000000000 00");
    expect(saisie.banque_iban).toBeNull();
    expect(motif).toBe("Coordonnées d'essai");
    expect(await screen.findByText("tour.fait")).toBeTruthy();
  });
});

describe("Tour › Factures, sans réglage en base", () => {
  it("le nombre de chiffres ne se devine pas : le champ est vide, et rien ne s'enregistre sans lui", async () => {
    monter(ReglerLesFactures, { reglage: { en_vigueur: null, a_venir: [] } });
    await waitFor(() => expect(tour.reglageFactures).toHaveBeenCalled());
    const chiffres = screen.getByLabelText("tour.factures.chiffres") as HTMLInputElement;
    expect(chiffres.value).toBe("");
    fireEvent.change(screen.getByLabelText("tour.factures.serie"), { target: { value: "ES" } });
    fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: "Série d'essai" } });
    const enregistrer = screen.getByText("tour.enregistrer") as HTMLButtonElement;
    expect(enregistrer.disabled).toBe(true);
    // Un numéro d'exemple ne se montre pas avant d'être connu.
    expect(screen.queryByText(/^ES-\d{4}-/)).toBeNull();

    fireEvent.change(chiffres, { target: { value: "5" } });
    expect(screen.getByText(/^ES-\d{4}-00001$/)).toBeTruthy();
    expect(enregistrer.disabled).toBe(false);
    fireEvent.change(chiffres, { target: { value: "" } });
    expect(chiffres.value).toBe("");
    expect(enregistrer.disabled).toBe(true);
  });
});

describe("Tour › Factures, le double clic (G-12)", () => {
  it("un double clic sur « Enregistrer » n'enregistre qu'une version, et un refus se dit en erreur", async () => {
    let rendre!: (v: Record<string, never>) => void;
    tour.reglerFactures.mockReturnValueOnce(
      new Promise<Record<string, never>>((r) => (rendre = r)),
    );
    monter(ReglerLesFactures);
    await screen.findByText(/tour\.factures\.en_vigueur/);
    fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: "Série d'essai" } });
    const enregistrer = screen.getByText("tour.enregistrer") as HTMLButtonElement;
    fireEvent.click(enregistrer);
    fireEvent.click(enregistrer);
    rendre({});
    const fait = await screen.findByText("tour.fait");
    expect(tour.reglerFactures).toHaveBeenCalledTimes(1);
    expect(fait.className).not.toContain("text-etat-stop");

    tour.reglerFactures.mockRejectedValueOnce(new Error("refus.facturation.reglage_identique"));
    fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: "Encore" } });
    fireEvent.click(screen.getByText("tour.enregistrer"));
    const refus = await screen.findByRole("alert");
    expect(refus.className).toContain("text-etat-stop");
  });
});

describe("Tour › Factures émises", () => {
  it("chaque facture se télécharge ; seule celle d'une société se renvoie", async () => {
    monter(LesFacturesEmises);
    expect(await screen.findByText("MO-TN-I11-2026-000001")).toBeTruthy();
    expect(screen.getAllByText("tour.factures.telecharger")).toHaveLength(2);
    expect(screen.getAllByText("tour.factures.renvoyer")).toHaveLength(1);
  });

  it("le renvoi demande un motif, puis dit ce que la base a fait", async () => {
    monter(LesFacturesEmises);
    fireEvent.click(await screen.findByText("tour.factures.renvoyer"));
    const confirmer = screen.getAllByText("tour.factures.renvoyer").at(-1) as HTMLButtonElement;
    expect(confirmer.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("common.motif"), {
      target: { value: "Courriel manqué" },
    });
    fireEvent.click(confirmer);
    await waitFor(() =>
      expect(tour.renvoyerFacture).toHaveBeenCalledWith("f-pme", "Courriel manqué"),
    );
    expect(await screen.findByText(/tour\.factures\.renvoyee/)).toBeTruthy();
  });
});

describe("Tour › Factures émises, une facture annulée et son avoir", () => {
  it("ne se renvoient pas et ne se créditent plus ; elles se téléchargent", async () => {
    monter(LesFacturesEmises, {
      factures: [
        { ...FACTURES[0]!, etat: "annulee", reste_a_crediter: "0.000" },
        {
          ...FACTURES[0]!,
          facture_id: "f-avoir",
          numero: "AV-1",
          etat: null,
          avoir_de: "f-pme",
          reste_a_crediter: null,
        },
      ],
    });
    expect(await screen.findByText("AV-1")).toBeTruthy();
    expect(screen.getAllByText("tour.factures.telecharger")).toHaveLength(2);
    expect(screen.queryByText("tour.factures.renvoyer")).toBeNull();
    expect(screen.queryByText("tour.factures.avoir")).toBeNull();
  });
});

describe("Tour › Factures émises, le montant d'un avoir", () => {
  /** Ouvre l'avoir de la première facture, saisit raison et montant, valide. */
  async function emettreUnAvoir(montant: string) {
    monter(LesFacturesEmises);
    fireEvent.click((await screen.findAllByText("tour.factures.avoir"))[0]!);
    fireEvent.change(screen.getByLabelText("tour.factures.avoir.raison"), {
      target: { value: "Remise accordée après coup" },
    });
    fireEvent.change(screen.getByLabelText("tour.factures.avoir.montant"), {
      target: { value: montant },
    });
    fireEvent.change(screen.getByLabelText("tour.factures.avoir.erreur"), {
      target: { value: "non" },
    });
    fireEvent.click(screen.getAllByText("tour.factures.avoir").at(-1)!);
    // La mutation part au tour d'après : on lui en laisse le temps avant de juger.
    await new Promise((r) => setTimeout(r, 30));
    // Ce que le serveur reçoit, après le transport en JSON (un NaN y devient une case vide).
    return tour.emettreAvoir.mock.calls.map(
      (args) => (JSON.parse(JSON.stringify(args)) as unknown[])[2],
    );
  }

  it("un montant lisible part tel qu'il est saisi", async () => {
    expect((await emettreUnAvoir("12,500")).map(Number)).toEqual([12.5]);
  });

  it.each(["douze", "12 dinars", "1.2.3"])(
    "« %s » n'est pas un montant : aucun avoir ne part",
    async (saisie) => {
      expect(await emettreUnAvoir(saisie)).toEqual([]);
    },
  );

  it.each(["1 500", "1\u00a0500", "1\u202f500"])(
    "« %s » vaut mille cinq cents ou se refuse, jamais toute la facture",
    async (saisie) => {
      const envois = await emettreUnAvoir(saisie);
      expect(envois.filter((v) => v === null || Number(v) !== 1500)).toEqual([]);
    },
  );
});

describe("Tour › Factures émises, ce que l'avoir dit de l'abonnement", () => {
  const EN_COURS = [{ ...FACTURES[0]!, en_cours_du: "2026-12-05", en_cours_au: "2026-12-22" }];
  const poser = (cle: string, value: string) =>
    fireEvent.change(screen.getByLabelText(`tour.factures.avoir.${cle}`), { target: { value } });
  const emettre = () => screen.getAllByText<HTMLButtonElement>("tour.factures.avoir").at(-1)!;

  it("rien ne part avant les réponses ; arrêté, l'abonnement dit ce que valent les jours non servis", async () => {
    tour.emettreAvoir.mockResolvedValueOnce({
      en_attente: false,
      numero: "AV-1",
      a_crediter_aussi: { numero: "MO-TN-I11-2026-000009", montant_ht: "12.500" },
    });
    monter(LesFacturesEmises, { factures: EN_COURS });
    fireEvent.click(await screen.findByText("tour.factures.avoir"));
    poser("raison", "Contrat rompu d'un accord");
    expect(emettre().disabled).toBe(true);
    poser("erreur", "oui");
    expect(emettre().disabled).toBe(true);
    poser("suite", "arret");
    expect(emettre().disabled).toBe(true);
    poser("arret_le", "2026-12-10");
    expect((await screen.findByText(/jours_non_servis /)).textContent).toMatch(/61[,.]290/);
    expect(tour.creditALArret).toHaveBeenCalledWith("f-pme", "2026-12-10");
    fireEvent.click(emettre());
    await waitFor(() =>
      expect(tour.emettreAvoir).toHaveBeenCalledWith("f-pme", "Contrat rompu d'un accord", null, {
        erreur_de_notre_part: true,
        suite: "arret",
        arret_le: "2026-12-10",
      }),
    );
    expect((await screen.findByRole("status")).textContent).toContain("MO-TN-I11-2026-000009");
  });

  it("un jour refusé par la base se dit, et rien ne part", async () => {
    tour.creditALArret.mockRejectedValueOnce(new Error("refus.avoir.periode_terminee"));
    monter(LesFacturesEmises, { factures: EN_COURS });
    fireEvent.click(await screen.findByText("tour.factures.avoir"));
    poser("raison", "Contrat rompu d'un accord");
    poser("erreur", "non");
    poser("suite", "arret");
    poser("arret_le", "2026-12-10");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(emettre().disabled).toBe(true);
  });

  const NEUVE = {
    offre: "team",
    places: 5,
    societes: 1,
    avant: { nom: "Atelier Esai", matricule: "M-1", adresse: "Tunis", a_l_attention: null },
    apres: { nom: "Atelier Essai", matricule: "M-1", adresse: "Tunis", a_l_attention: null },
    change: true,
    montant_ttc: "120.000",
    reste: "0.000",
    credit: "0.000",
    devise: "TND",
    offres: [
      { code: "solo", libelle: "Solo" },
      { code: "team", libelle: "Team" },
    ],
  };
  const ouvrir = async () => {
    monter(LesFacturesEmises, { factures: EN_COURS });
    fireEvent.click(await screen.findByText("tour.factures.avoir"));
    poser("raison", "Nom du client mal écrit");
    poser("suite", "remplacee");
  };

  it("une facture corrigée se lit avant d'être émise : rien à corriger, rien ne part", async () => {
    tour.remplacementLire.mockResolvedValue({ ...NEUVE, apres: NEUVE.avant, change: false });
    await ouvrir();
    expect(tour.remplacementLire).not.toHaveBeenCalled();
    poser("erreur", "oui");
    expect(await screen.findByText("refus.remplacement.rien_a_corriger")).toBeTruthy();
    expect(screen.queryByLabelText("tour.factures.avoir.montant")).toBeNull();
    expect(emettre().disabled).toBe(true);
  });

  it("l'offre corrigée part avec l'avoir, et l'écran nomme la facture neuve", async () => {
    tour.remplacementLire.mockImplementation(async (_f: string, _e: boolean, c: unknown) =>
      c ? { ...NEUVE, offre: "solo", credit: "40.000" } : NEUVE,
    );
    tour.emettreAvoir.mockResolvedValueOnce({
      en_attente: false,
      numero: "AV-1",
      nouvelle: { facture_id: "f-9", numero: "MO-TN-I11-2026-000009", montant_ttc: "80.000" },
    });
    await ouvrir();
    poser("erreur", "oui");
    expect((await screen.findByText(/avoir\.apres /)).textContent).toContain("Atelier Essai");
    fireEvent.change(await screen.findByLabelText("tour.col.offre"), { target: { value: "solo" } });
    expect((await screen.findByText(/corrige\.credit /)).textContent).toMatch(/40[,.]000/);
    expect(tour.remplacementLire).toHaveBeenLastCalledWith("f-pme", true, { offre: "solo" });
    fireEvent.click(emettre());
    await waitFor(() =>
      expect(tour.emettreAvoir).toHaveBeenCalledWith("f-pme", "Nom du client mal écrit", null, {
        erreur_de_notre_part: true,
        suite: "remplacee",
        arret_le: null,
        correction: { offre: "solo" },
      }),
    );
    expect((await screen.findByRole("status")).textContent).toContain("MO-TN-I11-2026-000009");
  });

  it("s'il reste une somme à régler, l'écran la dit avant et après, sans annoncer d'avoir", async () => {
    tour.remplacementLire.mockResolvedValue({ ...NEUVE, reste: "1.000" });
    tour.emettreAvoir.mockResolvedValueOnce({
      avoir_id: null,
      en_attente: false,
      a_regler: "1.000",
    });
    await ouvrir();
    poser("erreur", "non");
    expect((await screen.findByText(/corrige\.reste /)).textContent).toMatch(/1[,.]000/);
    fireEvent.click(emettre());
    const dit = (await screen.findByRole("status")).textContent;
    expect(dit).toContain("tour.factures.avoir.a_regler");
    expect(dit).not.toContain("tour.factures.avoir.emis");
  });

  it("un refus de la base se dit sur place, et la saisie reste ouverte", async () => {
    tour.remplacementLire.mockImplementation(async (_f: string, _e: boolean, c: unknown) => {
      if (c) throw new Error("refus.remplacement.hors_offre");
      return NEUVE;
    });
    await ouvrir();
    poser("erreur", "oui");
    fireEvent.change(await screen.findByLabelText("tour.factures.avoir.places"), {
      target: { value: "900" },
    });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(emettre().disabled).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("tour.factures.avoir.places").value).toBe("900");
  });

  it("une période finie ne demande pas ce que devient l'abonnement", async () => {
    monter(LesFacturesEmises, { factures: [FACTURES[0]!] });
    fireEvent.click(await screen.findByText("tour.factures.avoir"));
    expect(screen.queryByLabelText("tour.factures.avoir.suite")).toBeNull();
    poser("raison", "Remise accordée après coup");
    poser("erreur", "non");
    expect(emettre().disabled).toBe(false);
  });
});

describe("Tour › Soldes créditeurs", () => {
  it("dit l'argent reçu et pas encore imputé, licence par licence, et les liens payés deux fois", async () => {
    tour.soldesCrediteurs.mockResolvedValue([
      {
        licence_id: "l-1",
        cabinet_id: null,
        societe: "Atelier d'essai",
        titulaire: "Samia Ben Salah",
        solde: "6.950",
        devise: "TND",
        doubles: 1,
        depuis: "2026-11-25T10:00:00.000Z",
        avoirs: ["AV-9"],
      },
    ]);
    monter(LesSoldesCrediteurs);
    expect(await screen.findByText("Atelier d'essai")).toBeTruthy();
    expect(screen.getByText(/tour\.soldes\.doubles/).textContent).toContain("AV-9");

    // Un solde que rien n'attend se rembourse : la référence et le motif, puis il s'inscrit.
    tour.rembourserSolde.mockResolvedValue({ montant: "6.950", devise: "TND" });
    fireEvent.click(screen.getByText("tour.soldes.rembourser"));
    const inscrire = screen.getByText<HTMLButtonElement>("tour.soldes.inscrire");
    expect(inscrire.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("tour.soldes.reference"), {
      target: { value: "RBT-1" },
    });
    fireEvent.change(screen.getByLabelText("common.motif"), { target: { value: "Double lien" } });
    fireEvent.click(inscrire);
    await waitFor(() =>
      expect(tour.rembourserSolde).toHaveBeenCalledWith("l-1", null, "RBT-1", "Double lien"),
    );
    expect(await screen.findByText(/^tour\.soldes\.fait /)).toBeTruthy();
  });

  it("aucun solde : il le dit", async () => {
    tour.soldesCrediteurs.mockResolvedValue([]);
    monter(LesSoldesCrediteurs);
    expect(await screen.findByText("tour.soldes.aucun")).toBeTruthy();
  });
});

describe("Tour › Relevés à encaisser", () => {
  const RELEVE = {
    releve_id: "r-1",
    cabinet_id: "c-1",
    cabinet: "Comptabilité d'essai",
    periode: "2026-10-01",
    etabli_le: "2026-11-01",
    montant_ttc: "70.810",
    devise: "TND",
    bloque_le: "2000-01-15",
    suspendu_le: "2099-12-01",
  };

  it("dit le relevé, son état, et inscrit le virement au montant saisi (D10)", async () => {
    tour.relevesAEncaisser.mockResolvedValue([RELEVE]);
    tour.encaisserVirement.mockResolvedValue({
      facture_id: "f-9",
      numero: "MO-TN-I11-2026-000009",
    });
    monter(LesRelevesAEncaisser);
    expect(await screen.findByText(/Comptabilité d'essai/)).toBeTruthy();
    expect(screen.getByText(/^tour\.releves\.etat\.bloque /)).toBeTruthy();

    fireEvent.click(screen.getByText("tour.releves.virement"));
    const encaisser = screen.getByText<HTMLButtonElement>("tour.releves.encaisser");
    expect(encaisser.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("tour.releves.montant"), {
      target: { value: "70.810" },
    });
    fireEvent.change(screen.getByLabelText("tour.releves.date"), {
      target: { value: "2026-11-20" },
    });
    fireEvent.change(screen.getByLabelText("tour.releves.reference"), {
      target: { value: " VIR-2026-11 " },
    });
    expect(encaisser.disabled).toBe(false);
    fireEvent.click(encaisser);
    await waitFor(() =>
      expect(tour.encaisserVirement).toHaveBeenCalledWith(
        "r-1",
        "70.810",
        "2026-11-20",
        "VIR-2026-11",
      ),
    );
    expect(await screen.findByText(/^tour\.releves\.fait .*000009/)).toBeTruthy();
  });

  it("aucun relevé en attente : il le dit", async () => {
    tour.relevesAEncaisser.mockResolvedValue([]);
    monter(LesRelevesAEncaisser);
    expect(await screen.findByText("tour.releves.aucun")).toBeTruthy();
  });
});
