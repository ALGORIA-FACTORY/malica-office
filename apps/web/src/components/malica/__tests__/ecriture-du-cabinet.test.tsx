// @vitest-environment jsdom
/**
 * La pièce côté comptable : rien ne bloque (« Malica sans blocage »).
 *
 * Relevé sur staging le 29 octobre 2026 : « Inscrire l'écriture proposée »
 * éteint quand le Socle ne proposait rien, et « Demander au client de
 * confirmer ». Le comptable saisit désormais l'écriture ; ce qu'il valide
 * tel que proposé est validé, ce qu'il change est forcé.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CompteDuPlan, PropositionDePiece } from "@malica/socle/ports/repositories";

const api = vi.hoisted(() => ({
  valider: vi.fn(),
  forcer: vi.fn(),
  confirmerLeControle: vi.fn(),
  trancherLeSens: vi.fn(),
  saisirLeCoursDeLaPiece: vi.fn(),
  rattacherLaFacture: vi.fn(),
  facturesARattacher: vi.fn(),
  dejaComptabilisee: vi.fn().mockResolvedValue(null),
  journal: vi.fn(),
  classerSansEcriture: vi.fn(),
  peutSuperviser: vi.fn().mockResolvedValue(true),
  reglerUnDouteDeLecture: vi.fn(),
  naturesDeLAchat: vi.fn(),
  naturesDeLaVente: vi.fn(),
  motifsDeTvaNonDeductible: vi.fn(),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/cabinet/journal">{children}</a>,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    office: {
      valider: api.valider,
      dejaComptabilisee: api.dejaComptabilisee,
      forcer: api.forcer,
      confirmerLeControle: api.confirmerLeControle,
      trancherLeSens: api.trancherLeSens,
      saisirLeCoursDeLaPiece: api.saisirLeCoursDeLaPiece,
      rattacherLaFacture: api.rattacherLaFacture,
      facturesARattacher: api.facturesARattacher,
      reglerUnDouteDeLecture: api.reglerUnDouteDeLecture,
      naturesDeLaVente: api.naturesDeLaVente,
      motifsDeTvaNonDeductible: api.motifsDeTvaNonDeductible,
      choisirLaNatureDeVente: vi.fn(),
    },
    referential: {
      journaux: async () => [
        { code: "ACH", libelle: "Journal des achats" },
        { code: "OD", libelle: "Opérations diverses" },
      ],
      // Les deux types qui portent une écriture, et un qui n'en porte pas.
      typesDeDocument: async () => [
        { code: "facture_achat", libelle: "Facture d'achat", porteEcriture: true },
        { code: "facture_vente", libelle: "Facture de vente", porteEcriture: true },
        {
          code: "ticket_caisse",
          libelle: "Ticket de caisse",
          porteEcriture: false,
          proposeALaCapture: true,
        },
      ],
    },
    charges: { naturesDeLAchat: api.naturesDeLAchat, classer: vi.fn() },
    journal: { consigner: api.journal },
    supervision: { classerSansEcriture: api.classerSansEcriture },
    acces: { peutSuperviser: api.peutSuperviser },
  }),
}));

import { jourLocal } from "@/lib/lisible";

import { EcritureDuCabinet } from "../ecriture-du-cabinet";

const PLAN = [
  { code: "601", libelle: "Achats", origine: "officiel", collectif: false },
  { code: "622", libelle: "Honoraires", origine: "officiel", collectif: false },
  { code: "401", libelle: "Fournisseurs", origine: "officiel", collectif: true },
] as unknown as CompteDuPlan[];

const PROPOSITION = {
  ok: true,
  verdict: "à comptabiliser",
  verdictCode: null,
  packVersionId: "pack",
  empreinte: "empreinte-affichee",
  proposition: {
    journal: "ACH",
    libelle: "Achat COMPTOIR DU LAC",
    pivot: { entry_date: "2026-10-27" },
    lignes: [
      { account_code: "601", libelle: "Achats", debit: "1655.135", credit: "0", tax_code: null },
      {
        account_code: "401",
        libelle: "Fournisseurs",
        debit: "0",
        credit: "1655.135",
        tax_code: null,
      },
    ],
  },
} as unknown as PropositionDePiece;

const RIEN = {
  ok: false,
  raison: "Montants lus incohérents.",
} as PropositionDePiece;

/** Rien de proposé, parce que le sens lu se contredit. */
const SENS_A_TRANCHER = {
  ok: false,
  raison: "Le sens est à confirmer.",
  controlesEnDefaut: ["sens_de_la_piece"],
} as PropositionDePiece;

/** Une facture en euros sans cours : rien de proposé, le cours à saisir (31 octobre 2026). */
const COURS_A_SAISIR = {
  ok: false,
  raison: "Aucune écriture ne se propose : taux EUR/TND du 2026-09-10 à saisir.",
  raisonCode: "taux_de_change",
  coursASaisir: { devise: "EUR", versDevise: "TND", jour: "2026-09-10", source: "BCT" },
} as PropositionDePiece;

/** La même, convertie au cours : chaque ligne garde son montant d'origine. */
const CONVERTIE = {
  ...PROPOSITION,
  proposition: {
    journal: "ACH",
    libelle: "Achat en euros",
    pivot: { entry_date: "2026-09-10" },
    conversion: {
      devise_origine: "EUR",
      devise: "TND",
      taux_unitaire: "3.3456",
      cours: { id: "c1", date: "2026-09-10", source: "BCT", taux: "3.3456", unite: 1 },
      regle_d_ecart: "base_la_plus_grande",
      ecart: "0.000",
      ligne_ajustee: null,
    },
    lignes: [
      {
        account_code: "601",
        libelle: "Achats",
        debit: "3345.600",
        credit: "0",
        tax_code: null,
        devise_origine: "EUR",
        montant_origine: "1000.00",
        taux_de_change: "3.3456",
        cours_id: "c1",
      },
      {
        account_code: "401",
        libelle: "Fournisseurs",
        debit: "0",
        credit: "3345.600",
        tax_code: null,
        devise_origine: "EUR",
        montant_origine: "1000.00",
        taux_de_change: "3.3456",
        cours_id: "c1",
      },
    ],
  },
} as unknown as PropositionDePiece;

/** Une vente dont la nature ne se prouve pas : son compte est à choisir (25 décembre 2026). */
const VENTE_SANS_NATURE = {
  ...PROPOSITION,
  proposition: {
    ...(PROPOSITION as { proposition: object }).proposition,
    lignes: (
      PROPOSITION as { proposition: { lignes: Array<Record<string, unknown>> } }
    ).proposition.lignes.map((l, i) => (i === 0 ? { ...l, account_code: "" } : l)),
  },
  reserves: [{ code: "nature_de_vente", raison: "inconnue", articles: ["Médicament vétérinaire"] }],
} as unknown as PropositionDePiece;

/** Un avoir sans facture d'origine rattachée : rien de proposé, le geste nommé. */
const AVOIR_A_RATTACHER = {
  ok: false,
  raison: "Aucune écriture ne se propose : facture d'origine à rattacher ou à comptabiliser.",
  raisonCode: "facture_d_origine",
  avoir: { facture: null, origine: null, lie: false, manque: "introuvable" },
} as PropositionDePiece;

/** La même, sa charge portant le code de son taux. */
const A_19 = {
  ...PROPOSITION,
  proposition: {
    ...(PROPOSITION as unknown as { proposition: Record<string, unknown> }).proposition,
    lignes: [
      { account_code: "601", libelle: "Achats", debit: "1000", credit: "0", tax_code: "TVA19" },
      {
        account_code: "401",
        libelle: "Fournisseurs",
        debit: "0",
        credit: "1000",
        tax_code: null,
      },
    ],
  },
} as unknown as PropositionDePiece;

const TAUX = [
  { code: "TVA07", label: "TVA 7 %" },
  { code: "TVA19", label: "TVA 19 %" },
];

function monter(
  proposition: PropositionDePiece,
  sens: { lu: string | null } | null = null,
  illisible = false,
  articlesLus = 0,
  codesDeTaxe: ComponentProps<typeof EcritureDuCabinet>["codesDeTaxe"] = TAUX,
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ecran = (p: PropositionDePiece) => (
    <QueryClientProvider client={client}>
      <EcritureDuCabinet
        pieceId="p1"
        clientId="c1"
        statut="vue"
        suivi={null}
        vivante={null}
        proposition={p}
        typeAEtablir={false}
        sens={sens}
        dateLue="2026-10-27"
        libellePropose="Achat COMPTOIR DU LAC"
        plan={PLAN}
        decimales={3}
        motifs={[]}
        codesDeTaxe={codesDeTaxe}
        illisible={illisible}
        articlesLus={articlesLus}
        onRetournee={vi.fn()}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(ecran(proposition));
  return { relire: (p: PropositionDePiece) => rerender(ecran(p)) };
}

/**
 * Un compte se tape dans une liste proposée (`datalist`) : un combobox. Les
 * autres champs d'une ligne se nomment par leur rôle ET leur ligne.
 */
const saisir = (libelle: string, valeur: string, rang = 0) =>
  fireEvent.change(
    screen.getByRole(
      libelle === "pme.journal.account" || libelle === "cab.ecriture.ligne.taxe"
        ? "combobox"
        : "textbox",
      { name: nomDuChamp(libelle, rang) },
    ),
    { target: { value: valeur } },
  );
const nomDuChamp = (champ: string, rang: number) =>
  `cab.ecriture.ligne.champ ${JSON.stringify({ champ, n: rang + 1 })}`;

describe("une pièce que le contrôle automatique n'a pas vue", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(cleanup);
  const bouton = () => screen.getByRole("button", { name: "cab.ecriture.valider" });
  const caseControlee = () => screen.queryByRole("checkbox", { name: "cab.ecriture.controlee" });

  it("ne se valide qu'après « J'ai contrôlé cette pièce », consigné avant l'écriture", async () => {
    api.valider.mockResolvedValue("e1");
    monter({ ...PROPOSITION, aControler: true } as PropositionDePiece);
    expect(bouton()).toHaveProperty("disabled", true);
    expect(screen.getByText("refus.ecriture.piece_non_controlee")).toBeTruthy();
    expect(api.confirmerLeControle).not.toHaveBeenCalled();
    fireEvent.click(caseControlee()!);
    fireEvent.click(bouton());
    await waitFor(() => expect(api.valider).toHaveBeenCalledWith("p1", "empreinte-affichee"));
    expect(api.confirmerLeControle).toHaveBeenCalledWith("p1");
    expect(api.confirmerLeControle.mock.invocationCallOrder[0]!).toBeLessThan(
      api.valider.mock.invocationCallOrder[0]!,
    );
  });

  it("une pièce contrôlée n'a pas de case, et rien n'est consigné", async () => {
    api.valider.mockResolvedValue("e1");
    monter(PROPOSITION);
    expect(caseControlee()).toBeNull();
    fireEvent.click(bouton());
    await waitFor(() => expect(api.valider).toHaveBeenCalled());
    expect(api.confirmerLeControle).not.toHaveBeenCalled();
  });
});

describe("une pièce en devise, côté comptable", () => {
  it("devise à confirmer : la carte la demande, et rien ne s'inscrit avant", () => {
    monter({
      ok: false,
      raison: "La devise est à confirmer.",
      raisonCode: "devise_a_confirmer",
      devise: { code: null, origine: null, dossier: "TND", imprimees: [], choix: ["TND", "EUR"] },
    } as PropositionDePiece);
    expect(screen.getByText("cab.devise.aucune")).toBeTruthy();
    expect(screen.queryByText("cab.ecriture.rien")).toBeNull();
    expect(screen.getAllByText("cab.devise.manque").length).toBeGreaterThan(0);
  });

  beforeEach(() => vi.resetAllMocks());
  afterEach(cleanup);

  it("sans cours : « Taux … à saisir », et le cours se saisit en un geste", async () => {
    api.saisirLeCoursDeLaPiece.mockResolvedValue(CONVERTIE);
    monter(COURS_A_SAISIR);
    expect(screen.getByText(/^cab\.cours\.a_saisir/).textContent).toContain(
      `cab.cours.a_saisir ${JSON.stringify({ devise: "EUR", vers: "TND", jour: "10/09/2026" })}`,
    );
    // Le message générique ne s'affiche pas : le geste est nommé.
    expect(screen.queryByText("cab.ecriture.rien")).toBeNull();
    const enregistrer = screen.getByRole("button", { name: "cab.cours.enregistrer" });
    expect(enregistrer).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByRole("textbox", { name: /^cab\.cours\.taux/ }), {
      target: { value: "3,3456" },
    });
    fireEvent.click(enregistrer);
    // Sans motif : une saisie simple, qui cède devant le cours officiel importé.
    await waitFor(() =>
      expect(api.saisirLeCoursDeLaPiece).toHaveBeenCalledWith("p1", "3.3456", 1, null),
    );
  });

  it("convertie : le cours appliqué se lit, et chaque ligne dit son montant d'origine", () => {
    monter(CONVERTIE);
    expect(screen.getByText(/^cab\.cours\.applique/).textContent).toContain('"source":"BCT"');
    // Chaque ligne, et le total converti en tête de l'écriture (25 décembre 2026).
    expect(screen.getAllByText(/EUR ×/)).toHaveLength(3);
    expect(screen.getByText(/TND$/, { selector: "strong" })).toBeTruthy();
    // Corriger le taux ouvre le même formulaire.
    fireEvent.click(screen.getByRole("button", { name: "cab.cours.corriger" }));
    expect(screen.getByRole("button", { name: "cab.cours.enregistrer" })).toBeTruthy();
  });

  it("corriger un cours exige un motif, et dit pour qui la dérogation vaut (revue de #148)", async () => {
    api.saisirLeCoursDeLaPiece.mockResolvedValue(CONVERTIE);
    monter(CONVERTIE);
    fireEvent.click(screen.getByRole("button", { name: "cab.cours.corriger" }));
    const enregistrer = screen.getByRole("button", { name: "cab.cours.enregistrer" });
    fireEvent.change(screen.getByRole("textbox", { name: /^cab\.cours\.taux/ }), {
      target: { value: "3,40" },
    });
    // Un taux seul ne corrige rien : la correction dit pourquoi.
    expect(enregistrer).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByRole("textbox", { name: "cab.cours.motif.exige" }), {
      target: { value: "Cours de la banque du client" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "cab.cours.portee" }), {
      target: { value: "cabinet" },
    });
    fireEvent.click(enregistrer);
    await waitFor(() =>
      expect(api.saisirLeCoursDeLaPiece).toHaveBeenCalledWith("p1", "3.40", 1, {
        motif: "Cours de la banque du client",
        portee: "cabinet",
      }),
    );
  });

  it("le cours corrigé, la saisie repart de la nouvelle proposition : elle se valide, jamais forcée (revue de #148)", async () => {
    api.valider.mockResolvedValue("e1");
    const { relire } = monter(CONVERTIE);
    const RECONVERTIE = {
      ...CONVERTIE,
      empreinte: "empreinte-au-nouveau-cours",
      proposition: {
        ...(CONVERTIE as { proposition: { lignes: Array<Record<string, string>> } }).proposition,
        lignes: (
          CONVERTIE as { proposition: { lignes: Array<Record<string, string>> } }
        ).proposition.lignes.map((l) => ({
          ...l,
          debit: l["debit"] === "0" ? "0" : "3400.000",
          credit: l["credit"] === "0" ? "0" : "3400.000",
          taux_de_change: "3.4",
        })),
      },
    } as unknown as PropositionDePiece;
    relire(RECONVERTIE);
    expect(screen.getAllByDisplayValue(/^3\s?400[,.]000$/).length).toBeGreaterThan(0);
    expect(screen.queryAllByDisplayValue(/^3\s?345[,.]600$/)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "cab.ecriture.valider" }));
    await waitFor(() =>
      expect(api.valider).toHaveBeenCalledWith("p1", "empreinte-au-nouveau-cours"),
    );
    expect(api.forcer).not.toHaveBeenCalled();
  });

  it("une ligne changée n'est plus celle de la pièce en devise : son origine ne s'affiche plus", () => {
    monter(CONVERTIE);
    saisir("pme.journal.account", "622", 0);
    expect(screen.queryAllByText(/EUR ×/)).toHaveLength(0);
  });
});

describe("la pièce côté comptable", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(cleanup);

  it("une date hors du référentiel se dit traduite, avec la date, jamais la phrase du serveur", () => {
    // Recette (pièce 042) : une date mal lue rendait une 400 et une phrase française.
    monter({
      ok: false,
      raison: "Aucune écriture ne se propose : aucun pack n'est en vigueur au 2020-10-01.",
      raisonCode: "date_hors_referentiel",
      dateHorsReferentiel: "2020-10-01",
    } as PropositionDePiece);
    expect(screen.getByText("cab.ecriture.date_hors_referentiel")).toBeTruthy();
    expect(screen.queryByText("cab.ecriture.rien")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /cab\.ecriture\.date_hors_referentiel$/ }));
    expect(
      screen.getByText(
        `cab.ecriture.date_hors_referentiel.aide ${JSON.stringify({ date: "01/10/2020" })}`,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/aucun pack n'est en vigueur/)).toBeNull();
  });

  it("le sens déclaré par la PME se dit comme tel, et le cabinet le change d'un geste (recette du 14 novembre)", async () => {
    api.trancherLeSens.mockResolvedValue({ type: "facture_vente" });
    monter({ ...PROPOSITION, sensOrigine: "declare" } as unknown as PropositionDePiece);
    expect(screen.getByText("cab.sens.origine.declare")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Facture de vente" }));
    await waitFor(() => expect(api.trancherLeSens).toHaveBeenCalledWith("p1", "facture_vente"));
  });

  it("des montants donnés par une personne ne se montrent pas en échec, et le i dit qui tranche", () => {
    const refus = (codes: string[]) =>
      ({
        ok: false,
        verdict: "anomalie",
        verdictCode: "anomalie",
        raison: "La facture ne tient pas.",
        controlesEnDefaut: codes,
        champsCorriges: [{ champ: "totals.ttc", par: null, parVous: true, confirme: false }],
      }) as unknown as PropositionDePiece;
    monter(refus(["coherence_arithmetique"]));
    expect(screen.getByText("cab.ecriture.rien").className).not.toContain("signal-stop");
    fireEvent.click(
      screen.getByRole("button", { name: "common.aide — cab.ecriture.rien.pourquoi" }),
    );
    expect(screen.getByText("cab.ecriture.rien.valeurDonnee")).toBeTruthy();
    expect(screen.queryByText("La facture ne tient pas.")).toBeNull();
  });

  it("un doublon, que nulle valeur ne tranche, reste un refus", () => {
    monter({
      ok: false,
      verdict: "anomalie",
      verdictCode: "anomalie",
      raison: "Doublon.",
      controlesEnDefaut: ["coherence_arithmetique", "doublon"],
      champsCorriges: [{ champ: "totals.ttc", par: null, parVous: true, confirme: false }],
    } as unknown as PropositionDePiece);
    expect(screen.getByText("cab.ecriture.rien").className).toContain("signal-stop");
  });

  it("rien de proposé faute de type : une ligne à l'écran, la raison du serveur dans le i (maquette du 23 décembre 2026)", () => {
    const raison = "Aucune écriture ne se propose : à compléter — type.";
    monter({
      ok: false,
      verdict: "à comptabiliser avec réserve",
      verdictCode: "reserve",
      raison,
      raisonCode: "a_completer",
      aCompleter: ["type"],
    } as unknown as PropositionDePiece);
    expect(screen.getByText("cab.ecriture.rien")).toBeTruthy();
    expect(screen.queryByText(raison)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "common.aide — cab.ecriture.rien.pourquoi" }),
    );
    expect(screen.getByText(raison)).toBeTruthy();
  });

  it("deux taux de même valeur : le bandeau offre le choix, et le choix se pose sur chaque article", async () => {
    api.reglerUnDouteDeLecture.mockResolvedValue(undefined);
    monter(
      {
        ok: false,
        verdict: "anomalie à signaler",
        verdictCode: "anomalie",
        raison: "Aucune écriture ne se propose : taux de TVA à préciser : EXO, EXPORT.",
        raisonCode: "montants",
        tauxAChoisir: ["EXO", "EXPORT"],
      } as unknown as PropositionDePiece,
      null,
      false,
      2,
    );
    expect(screen.getByText("cab.ecriture.taux_a_choisir")).toBeTruthy();
    // le bandeau rouge ne double pas le choix
    expect(screen.queryByText("cab.ecriture.rien")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /EXPORT/ }));
    await waitFor(() => {
      expect(api.reglerUnDouteDeLecture).toHaveBeenCalledWith(
        "p1",
        "articles[0].tax_code",
        "EXPORT",
      );
      expect(api.reglerUnDouteDeLecture).toHaveBeenCalledWith(
        "p1",
        "articles[1].tax_code",
        "EXPORT",
      );
    });
  });

  it("aucun article lu : le choix s'offre quand même, et se pose sur la facture entière", async () => {
    api.reglerUnDouteDeLecture.mockReset();
    api.reglerUnDouteDeLecture.mockResolvedValue(undefined);
    monter(
      {
        ok: false,
        verdict: "anomalie à signaler",
        verdictCode: "anomalie",
        raison: "Aucune écriture ne se propose : taux de TVA à préciser : EXO, EXPORT.",
        raisonCode: "montants",
        tauxAChoisir: ["EXO", "EXPORT"],
      } as unknown as PropositionDePiece,
      null,
      false,
      0,
    );
    expect(screen.queryByText("cab.ecriture.rien")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /EXPORT/ }));
    await waitFor(() =>
      expect(api.reglerUnDouteDeLecture.mock.calls).toEqual([["p1", "totals.tax_code", "EXPORT"]]),
    );
  });

  it("rien de proposé : le comptable SAISIT l'écriture, elle part forcée", async () => {
    api.forcer.mockResolvedValue("e1");
    monter(RIEN);
    expect(screen.getByText("cab.ecriture.rien")).toBeTruthy();
    const saisirLEcriture = screen.getByRole("button", { name: "cab.ecriture.saisir" });
    expect(saisirLEcriture).toHaveProperty("disabled", true);

    await screen.findByRole("option", { name: "ACH — Journal des achats" });
    fireEvent.change(screen.getByRole("combobox", { name: /^cab\.ecriture\.journal/ }), {
      target: { value: "ACH" },
    });
    saisir("pme.journal.account", "601", 0);
    saisir("pme.journal.account", "401", 1);
    saisir("pme.journal.debit", "1 969,610", 0);
    saisir("pme.journal.credit", "1969.6", 1);
    // Un millième d'écart : refusé, et la phrase dit pourquoi.
    expect(screen.getByText("refus.ecriture.desequilibre")).toBeTruthy();
    expect(saisirLEcriture).toHaveProperty("disabled", true);

    saisir("pme.journal.credit", "1969,610", 1);
    expect(screen.getByText("cab.ecriture.equilibree")).toBeTruthy();
    fireEvent.click(saisirLEcriture);
    await waitFor(() => expect(api.forcer).toHaveBeenCalledTimes(1));
    expect(api.forcer.mock.calls[0]![0]).toMatchObject({
      pieceId: "p1",
      journal: "ACH",
      date: "2026-10-27",
      libelle: "Achat COMPTOIR DU LAC",
      lignes: [
        { account_code: "601", libelle: "Achats", debit: "1969.610", credit: "" },
        { account_code: "401", libelle: "Fournisseurs", debit: "", credit: "1969.610" },
      ],
    });
    expect(api.valider).not.toHaveBeenCalled();
  });

  it("une date à venir se dit avant l'envoi, et la saisie reste à l'écran", async () => {
    monter(RIEN);
    await screen.findByRole("option", { name: "ACH — Journal des achats" });
    fireEvent.change(screen.getByRole("combobox", { name: /^cab\.ecriture\.journal/ }), {
      target: { value: "ACH" },
    });
    saisir("pme.journal.account", "601", 0);
    saisir("pme.journal.account", "401", 1);
    saisir("pme.journal.debit", "10", 0);
    saisir("pme.journal.credit", "10", 1);
    const bouton = screen.getByRole("button", { name: "cab.ecriture.saisir" });
    expect(bouton).toHaveProperty("disabled", false);
    const date = screen.getByLabelText("cab.ecriture.date") as HTMLInputElement;
    expect(date.max).toBe(jourLocal(new Date()));
    fireEvent.change(date, { target: { value: "2062-12-04" } });
    expect(screen.getByText(/^refus\.ecriture\.date_a_venir .*2062/)).toBeTruthy();
    expect(bouton).toHaveProperty("disabled", true);
    expect(screen.getAllByDisplayValue("601")).toHaveLength(1);
  });

  it("+ Débit, + Crédit préremplis de l'écart, le compteur, et Équilibrer", () => {
    monter(RIEN);
    const valeur = (champ: string, rang: number) =>
      (screen.getByRole("textbox", { name: nomDuChamp(champ, rang) }) as HTMLInputElement).value;
    expect(screen.getByText(/cab.ecriture.lignes {"count":2}/)).toBeTruthy();
    saisir("pme.journal.debit", "100,250", 0);

    // Le côté court est le crédit : « + Crédit » porte l'écart, « + Débit » part vide.
    fireEvent.click(screen.getByRole("button", { name: "pme.journal.credit" }));
    expect(valeur("pme.journal.credit", 2)).toBe("100,250");
    fireEvent.click(screen.getByRole("button", { name: "pme.journal.debit" }));
    expect(valeur("pme.journal.debit", 3)).toBe("");
    expect(screen.getByText(/cab.ecriture.lignes {"count":4}/)).toBeTruthy();

    // Équilibrer porte l'écart sur la dernière ligne sans montant.
    saisir("pme.journal.debit", "10", 3);
    fireEvent.click(screen.getByRole("button", { name: "cab.ecriture.equilibrer" }));
    expect(valeur("pme.journal.credit", 1)).toBe("10,000");
    expect(screen.queryByRole("button", { name: "cab.ecriture.equilibrer" })).toBeNull();
  });

  it("« Pas d'écriture » classe la pièce sous un type sans écriture", async () => {
    api.classerSansEcriture.mockResolvedValue({ id: "c1" });
    monter(RIEN);
    fireEvent.click(await screen.findByRole("button", { name: "cab.ecriture.sans" }));
    const classer = screen.getByRole("button", { name: "cab.ecriture.sans.classer" });
    expect(classer).toHaveProperty("disabled", true);
    // Seuls les types qui ne portent pas d'écriture se proposent.
    expect(screen.queryByRole("option", { name: "Facture d'achat" })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "cab.ecriture.sans.type" }), {
      target: { value: "ticket_caisse" },
    });
    fireEvent.click(classer);
    await waitFor(() =>
      expect(api.classerSansEcriture).toHaveBeenCalledWith("p1", "ticket_caisse"),
    );
    expect(api.forcer).not.toHaveBeenCalled();
  });

  it("proposée et inchangée : VALIDER envoie l'empreinte de ce qui est affiché", async () => {
    api.valider.mockResolvedValue("e1");
    monter(PROPOSITION);
    fireEvent.click(screen.getByRole("button", { name: "cab.ecriture.valider" }));
    await waitFor(() => expect(api.valider).toHaveBeenCalledWith("p1", "empreinte-affichee"));
    expect(api.forcer).not.toHaveBeenCalled();
  });

  it("sans le droit de valider (lu à la base) : le bouton dit à qui le demander, et rien ne part", async () => {
    api.peutSuperviser.mockResolvedValueOnce(false);
    monter(PROPOSITION);
    expect(await screen.findByText("cab.ecriture.valider.aAccorder")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "cab.ecriture.valider" })).toBeNull();
    expect(api.peutSuperviser).toHaveBeenCalledWith("c1");
    expect(api.valider).not.toHaveBeenCalled();
  });

  it("proposée puis modifiée : le bouton dit « Forcer l'écriture », et force", async () => {
    api.forcer.mockResolvedValue("e1");
    monter(PROPOSITION);
    saisir("pme.journal.account", "622", 0);
    expect(screen.queryByRole("button", { name: "cab.ecriture.valider" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "cab.ecriture.forcer" }));
    await waitFor(() => expect(api.forcer).toHaveBeenCalledTimes(1));
    expect(api.forcer.mock.calls[0]![0].lignes[0]).toMatchObject({
      account_code: "622",
      libelle: "Honoraires",
    });
    expect(api.valider).not.toHaveBeenCalled();
  });

  it("un compte inconnu du plan éteint « Forcer l'écriture », et le bouton dit pourquoi", () => {
    monter(PROPOSITION);
    saisir("pme.journal.account", "99999", 0);
    const forcer = screen.getByRole("button", { name: "cab.ecriture.forcer" });
    expect((forcer as HTMLButtonElement).disabled).toBe(true);
    const raison = document.getElementById(forcer.getAttribute("aria-describedby") ?? "");
    expect(raison?.textContent).toContain("refus.ecriture.compte_hors_plan");
    expect(raison?.textContent).toContain("99999");
    saisir("pme.journal.account", "622", 0);
    expect((forcer as HTMLButtonElement).disabled).toBe(false);
    expect(forcer.getAttribute("aria-describedby")).toBeNull();
  });

  /*
   * Staging, 30 octobre 2026 : un lecteur d'écran lisait « Débit » sur chaque
   * ligne, sans dire laquelle. Chaque champ se nomme par son rôle et sa ligne.
   */
  it("libellé, débit, crédit : un nom accessible par champ et par ligne", () => {
    monter(PROPOSITION);
    for (const champ of ["cab.ecriture.ligne.libelle", "pme.journal.debit", "pme.journal.credit"])
      for (const rang of [0, 1])
        expect(screen.getByRole("textbox", { name: nomDuChamp(champ, rang) })).toBeTruthy();
    // Le compte et « Retirer la ligne » aussi (revue de #140) ; le taux, sur la ligne qui en
    // porte un (épreuve suivante).
    for (const rang of [0, 1]) {
      expect(screen.getByRole("combobox", { name: nomDuChamp("pme.journal.account", rang) }));
      expect(screen.getByRole("button", { name: nomDuChamp("cab.ecriture.ligne.retirer", rang) }));
    }
  });

  /*
   * Revue de #140 : une facture à deux taux forcée sans codes sortait de la
   * TVA du mois sans un mot. Le taux d'une ligne se choisit au référentiel,
   * pré-rempli par la proposition ; le changer, c'est forcer.
   */
  it("le taux d'une ligne : pré-rempli par la proposition, choisi au référentiel, il part", async () => {
    api.forcer.mockResolvedValue("e1");
    monter(A_19);
    const taux = screen.getByRole("combobox", { name: nomDuChamp("cab.ecriture.ligne.taxe", 0) });
    expect((taux as HTMLSelectElement).value).toBe("TVA19");
    expect(screen.getAllByRole("option", { name: "TVA 7 %" })).toHaveLength(1);
    saisir("cab.ecriture.ligne.taxe", "TVA07", 0);
    fireEvent.click(screen.getByRole("button", { name: "cab.ecriture.forcer" }));
    await waitFor(() => expect(api.forcer).toHaveBeenCalledTimes(1));
    expect(api.forcer.mock.calls[0]![0].lignes[0]).toMatchObject({ tax_code: "TVA07" });
  });

  it("une TVA non déductible : son motif se choisit sous le code, et l'écriture l'attend", async () => {
    api.forcer.mockResolvedValue("e1");
    api.motifsDeTvaNonDeductible.mockResolvedValue([
      {
        code: "PIECE_NON_CONFORME",
        libelle: "Pièce non conforme",
        aide: "Une facture suffit.",
        typesDePiece: ["ticket_caisse"],
      },
      { code: "VOITURE_TOURISME", libelle: "Voiture de tourisme", aide: null, typesDePiece: [] },
    ]);
    monter(A_19, null, false, 0, [
      ...TAUX,
      { code: "TVAND", label: "TVA non déductible", sens: "achat", motifRequis: true },
      { code: "VENTE", label: "Réservé aux ventes", sens: "vente" },
    ]);
    expect(screen.queryAllByRole("option", { name: "Réservé aux ventes" })).toHaveLength(0);
    const champ = { name: nomDuChamp("cab.ecriture.ligne.motif_tva", 0) };
    expect(screen.queryByRole("combobox", champ)).toBeNull();
    saisir("cab.ecriture.ligne.taxe", "TVAND", 0);
    await screen.findByRole("option", { name: "Voiture de tourisme" });
    const forcer = () => screen.getByRole("button", { name: "cab.ecriture.forcer" });
    fireEvent.click(forcer());
    expect(api.forcer).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("combobox", champ), {
      target: { value: "PIECE_NON_CONFORME" },
    });
    expect(screen.getByText("Une facture suffit.")).toBeTruthy();
    fireEvent.click(forcer());
    await waitFor(() => expect(api.forcer).toHaveBeenCalledTimes(1));
    expect(api.forcer.mock.calls[0]![0].lignes[0]).toMatchObject({
      tax_code: "TVAND",
      motif_tva: "PIECE_NON_CONFORME",
    });
    // Un autre code : le motif ne le suit pas.
    saisir("cab.ecriture.ligne.taxe", "TVA07", 0);
    expect(screen.queryByRole("combobox", champ)).toBeNull();
  });

  it("une écriture prise en charge qui ne se lit pas comme une facture se signale au cabinet", () => {
    monter(PROPOSITION, null, true);
    expect(screen.getByRole("status").textContent).toContain("cab.ecriture.illisible");
  });

  it("deux gestes côte à côte, aucun n'attend le client", () => {
    monter(PROPOSITION);
    const boutons = [
      screen.getByRole("button", { name: "cab.ecriture.valider" }),
      screen.getByRole("button", { name: "cab.ecriture.retourner" }),
    ];
    expect(boutons[0]!.parentElement).toBe(boutons[1]!.parentElement);
    expect(boutons[0]!.parentElement!.className).toContain("cab-actions");
    expect(document.body.textContent).not.toMatch(/confirm/i);
  });

  it("le sens se tranche au cabinet : deux gestes égaux, le sens lu à gauche, plein", async () => {
    api.trancherLeSens.mockResolvedValue({ type: "facture_achat" });
    monter(SENS_A_TRANCHER, { lu: "facture_vente" });
    const vente = await screen.findByRole("button", { name: "Facture de vente" });
    const achat = screen.getByRole("button", { name: "Facture d'achat" });
    expect(screen.queryByRole("button", { name: "Ticket de caisse" })).toBeNull();
    // Même rangée, même largeur ; le principal (plein) à gauche.
    expect(vente.parentElement).toBe(achat.parentElement);
    expect(vente.parentElement!.className).toContain("grid-cols-2");
    expect(vente.compareDocumentPosition(achat) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(vente.className).toContain("bg-foreground");
    expect(achat.className).not.toContain("bg-foreground");
    for (const b of [vente, achat]) expect(b.className).toContain("min-h-[48px]");

    fireEvent.click(achat);
    await waitFor(() => expect(api.trancherLeSens).toHaveBeenCalledWith("p1", "facture_achat"));
  });

  it("le sens ne bloque jamais le forçage : la saisie reste à côté", async () => {
    monter(SENS_A_TRANCHER, { lu: null });
    await screen.findByRole("button", { name: "Facture d'achat" });
    expect(screen.getByRole("button", { name: "cab.ecriture.saisir" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "cab.ecriture.retourner" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/confirm/i);
  });

  it("aucune largeur minimale : les lignes ne défilent pas sur un téléphone", () => {
    monter(PROPOSITION);
    expect(document.body.innerHTML).not.toMatch(/min-w-\[/);
    expect(document.querySelector("table")).toBeNull();
  });
});

describe("une vente et un avoir, côté comptable (1er novembre 2026)", () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(cleanup);

  it("une vente non reconnue : son compte se choisit dans la carte, et valider attend", async () => {
    api.naturesDeLaVente.mockResolvedValue({
      lignes: [
        { designation: "Médicament vétérinaire", nature: null, source: null, pourLArticle: false },
      ],
      natures: [
        { code: "marchandises", libelle: "Marchandises", compte: "707", laPlusUtilisee: true },
      ],
    });
    monter(VENTE_SANS_NATURE);
    expect(await screen.findByRole("button", { name: /Marchandises.*707/ })).toBeTruthy();
    // Dite une fois, dans la carte.
    expect(screen.queryByText("cab.ecriture.reserve.nature_de_vente")).toBeNull();
    expect(screen.getByText("cab.nature.compteAChoisir")).toBeTruthy();
    expect(screen.getByText("refus.ecriture.nature_de_vente_a_choisir")).toBeTruthy();
    const bouton = screen.getByRole("button", { name: "cab.ecriture.valider" });
    expect((bouton as HTMLButtonElement).disabled).toBe(true);
  });

  it("un avoir sans facture : la facture se choisit et se rattache en un geste", async () => {
    api.facturesARattacher.mockResolvedValue([
      { id: "f1", numero: "F-1", date: "2026-10-01", emetteur: "FOURNISSEUR", ttc: "119.000" },
    ]);
    api.rattacherLaFacture.mockResolvedValue(PROPOSITION);
    monter(AVOIR_A_RATTACHER);
    expect(screen.getByText("cab.avoir.titre")).toBeTruthy();
    // Le message générique ne s'affiche pas : le geste est nommé.
    expect(screen.queryByText("cab.ecriture.rien")).toBeNull();
    const rattacher = screen.getByRole("button", { name: "cab.avoir.rattacher" });
    expect(rattacher).toHaveProperty("disabled", true);
    await screen.findByRole("option", { name: /F-1/ });
    fireEvent.change(screen.getByRole("combobox", { name: "cab.avoir.choisir" }), {
      target: { value: "f1" },
    });
    fireEvent.click(rattacher);
    await waitFor(() => expect(api.rattacherLaFacture).toHaveBeenCalledWith("p1", "f1"));
  });

  /*
   * Règle du 13 décembre 2026 : un avoir sans facture d'origine se propose en
   * contre-passation, avec sa réserve ; la facture reste à rattacher.
   */
  it("un avoir proposé sans facture : la réserve se dit et la facture reste à rattacher", async () => {
    api.facturesARattacher.mockResolvedValue([
      { id: "f1", numero: "F-1", date: "2026-10-01", emetteur: "FOURNISSEUR", ttc: "119.000" },
    ]);
    monter({
      ...PROPOSITION,
      reserves: [{ code: "facture_d_origine_non_rattachee" }],
      avoir: {
        facture: null,
        origine: null,
        lie: false,
        manque: "introuvable",
        traitement: "extourne",
      },
    } as unknown as PropositionDePiece);
    expect(
      screen
        .getAllByRole("status")
        .some((s) =>
          s.textContent?.includes("cab.ecriture.reserve.facture_d_origine_non_rattachee"),
        ),
    ).toBe(true);
    expect(screen.getByText("cab.avoir.titre")).toBeTruthy();
    await screen.findByRole("option", { name: /F-1/ });
    // Un avoir déjà lié ne propose plus le rattachement.
    cleanup();
    monter({
      ...PROPOSITION,
      avoir: { facture: { id: "f1" }, origine: null, lie: true, traitement: "extourne" },
    } as unknown as PropositionDePiece);
    expect(screen.queryByText("cab.avoir.titre")).toBeNull();
  });

  /*
   * R12 : le i disait la phrase française du serveur (`raison`). Ce qui manque
   * se lit désormais par son code (`avoir.manque`), traduit.
   */
  it("un avoir sans facture : le i dit ce qui manque par une clé traduite, jamais la phrase du serveur", () => {
    api.facturesARattacher.mockResolvedValue([]);
    for (const manque of ["introuvable", "non_comptabilisee"] as const) {
      monter({
        ...AVOIR_A_RATTACHER,
        avoir: { facture: null, origine: null, lie: false, manque },
      } as PropositionDePiece);
      const titre = manque === "introuvable" ? "cab.avoir.titre" : "cab.avoir.non_comptabilisee";
      fireEvent.click(screen.getByRole("button", { name: `common.aide — ${titre}` }));
      expect(screen.getByText(`cab.avoir.manque.${manque}`)).toBeTruthy();
      expect(screen.queryByText(/Aucune écriture ne se propose/)).toBeNull();
      cleanup();
    }
  });

  /** 24 décembre 2026 : une domiciliation partait au 601, sans endroit pour dire sa nature. */
  it("la nature inconnue : le compte à choisir se voit, valider attend, le compte se tape encore", async () => {
    api.naturesDeLAchat.mockResolvedValue({
      lignes: [
        {
          ordinal: 1,
          designation: "Prestation convenue",
          famille: "NON_CLASSE",
          source: "repli",
          origine: null,
          libre: null,
          pourLeFournisseur: false,
          proposees: [{ famille: "HONORAIRES", raison: "dossier" }],
        },
      ],
      natures: [{ code: "HONORAIRES", libelle: "Honoraires", compte: "622" }],
    });
    const lignes = (PROPOSITION as { proposition: { lignes: Array<Record<string, unknown>> } })
      .proposition.lignes;
    monter({
      ...PROPOSITION,
      reserves: [
        { code: "nature_de_charge", raison: "inconnue", articles: ["Prestation convenue"] },
      ],
      proposition: {
        ...(PROPOSITION as { proposition: object }).proposition,
        lignes: [{ ...lignes[0], account_code: "" }, lignes[1]],
      },
    } as unknown as PropositionDePiece);
    expect(await screen.findByRole("button", { name: "Honoraires 622" })).toBeTruthy();
    expect(screen.queryByText("cab.ecriture.reserve.nature_de_charge")).toBeNull();
    expect(screen.getByText("cab.nature.compteAChoisir")).toBeTruthy();
    expect(screen.getByText("refus.ecriture.nature_a_choisir")).toBeTruthy();
    const bouton = screen.getByRole("button", { name: "cab.ecriture.valider" });
    expect((bouton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getAllByRole("combobox")[0]!, { target: { value: "622" } });
    const forcer = screen.getByRole("button", { name: "cab.ecriture.forcer" });
    expect((forcer as HTMLButtonElement).disabled).toBe(false);
  });
});
