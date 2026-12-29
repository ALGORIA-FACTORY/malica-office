// @vitest-environment jsdom
/**
 * Une lecture en échec se dit à la place de ce qu'elle devait montrer, avec un bouton pour la
 * relancer : les qualifications du timbre, le sens de l'écriture, le journal, le logiciel du plan
 * et ses codes, les factures à réévaluer à la clôture. Chaque liste revient une fois relue.
 */
import type { PropositionDePiece } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  qualificationsDuTimbre: vi.fn(),
  typesDeDocument: vi.fn(),
  journaux: vi.fn(),
  logicielsComptables: vi.fn(),
  planDuLogiciel: vi.fn(),
  piecesAReevaluer: vi.fn(),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#lien">{children}</a>,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    office: {
      qualificationsDuTimbre: api.qualificationsDuTimbre,
      piecesAReevaluer: api.piecesAReevaluer,
      dejaComptabilisee: async () => null,
      tvaDeLaPiece: async () => null,
    },
    referential: { typesDeDocument: api.typesDeDocument, journaux: api.journaux },
    exports: {
      logicielsComptables: api.logicielsComptables,
      planDuLogiciel: api.planDuLogiciel,
      exercices: async () => [],
      naturesDeJournal: async () => [],
    },
    acces: { peutSuperviser: async () => true, monAcces: async () => ({ droits: [] }) },
  }),
}));

import { EcritureDuCabinet } from "../ecriture-du-cabinet";
import { CodesDuPlan, PlanEtCodes } from "../plan-du-logiciel";
import { PiecesAReevaluer } from "../reevaluation-a-la-cloture";
import { TimbreAQualifier } from "../timbre-a-qualifier";

const TYPES = [
  { code: "facture_achat", libelle: "Facture d'achat", porteEcriture: true },
  { code: "facture_vente", libelle: "Facture de vente", porteEcriture: true },
];
const JOURNAUX = [{ code: "ACH", libelle: "Journal des achats" }];
const PLAN = {
  mode: "un",
  logicielDuPlan: "odoo",
  logiciel: "odoo",
  portee: null,
  choix: [],
  referentiel: {
    id: "r1",
    version: 1,
    logiciel: "odoo",
    comptes: 1,
    journaux: 1,
    nomDeFichier: "plan.xlsx",
    parNom: "Kamel",
    creeLe: "2026-12-14T10:00:00.000Z",
  },
  codes: [
    {
      nature: "compte",
      code: "401",
      libelle: "Fournisseurs du plan",
      natureDeJournal: null,
      traduit: "401100",
      libelleTraduit: "Fournisseurs",
      origine: "choisi",
      candidats: [],
    },
  ],
};
const A_REEVALUER = [
  {
    pieceId: "p",
    cloture: "2026-12-31",
    devise: "EUR",
    montant: "1190.00",
    tiers: "FOURNISSEUR SA",
    reference: null,
  },
];

beforeEach(() => {
  api.qualificationsDuTimbre.mockResolvedValue([{ code: "commercial", libelle: "Commercial" }]);
  api.typesDeDocument.mockResolvedValue(TYPES);
  api.journaux.mockResolvedValue(JOURNAUX);
  api.logicielsComptables.mockResolvedValue([{ code: "odoo", libelle: "Odoo", contacts: true }]);
  api.planDuLogiciel.mockResolvedValue(PLAN);
  api.piecesAReevaluer.mockResolvedValue(A_REEVALUER);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const SENS_A_TRANCHER = {
  ok: false,
  raison: "Le sens est à confirmer.",
  controlesEnDefaut: ["sens_de_la_piece"],
} as unknown as PropositionDePiece;
const RIEN = { ok: false, raison: "Montants lus incohérents." } as unknown as PropositionDePiece;

const ecriture = (proposition: PropositionDePiece, sens: { lu: string | null } | null) => (
  <EcritureDuCabinet
    pieceId="p1"
    clientId="c1"
    statut="vue"
    suivi={null}
    vivante={null}
    proposition={proposition}
    typeAEtablir={false}
    sens={sens}
    dateLue="2026-10-27"
    libellePropose="Achat COMPTOIR DU LAC"
    plan={[]}
    decimales={3}
    motifs={[]}
    codesDeTaxe={[]}
    illisible={false}
    onRetournee={vi.fn()}
  />
);

/** Ce que la personne voit quand la liste est là ; et l'écran qui la porte. */
const LECTURES: Array<{
  quoi: string;
  lecture: keyof typeof api;
  ecran: ReactNode;
  present: () => Promise<unknown>;
}> = [
  {
    quoi: "les qualifications du timbre",
    lecture: "qualificationsDuTimbre",
    ecran: (
      <TimbreAQualifier
        pieceId="avoir-1"
        proposition={
          {
            ok: true,
            proposition: { lignes: [] },
            reserves: [{ code: "timbre_a_qualifier" }],
          } as unknown as PropositionDePiece
        }
        onQualifie={async () => undefined}
      />
    ),
    present: () => screen.findByRole("button", { name: "Commercial" }),
  },
  {
    quoi: "le sens de l'écriture",
    lecture: "typesDeDocument",
    ecran: ecriture(SENS_A_TRANCHER, { lu: null }),
    present: () => screen.findByRole("button", { name: "Facture d'achat" }),
  },
  {
    quoi: "le journal de l'écriture",
    lecture: "journaux",
    ecran: ecriture(RIEN, null),
    present: () => screen.findByRole("option", { name: /Journal des achats/ }),
  },
  {
    quoi: "le logiciel du plan",
    lecture: "logicielsComptables",
    ecran: <PlanEtCodes cabinetId="c" clientId="k" nomDuClient="ATLAS" />,
    present: () => screen.findByRole("button", { name: "Odoo" }),
  },
  {
    quoi: "les codes du plan",
    lecture: "planDuLogiciel",
    ecran: <CodesDuPlan cabinetId="c" />,
    present: () => screen.findByText(/401100/),
  },
  {
    quoi: "les factures à réévaluer à la clôture",
    lecture: "piecesAReevaluer",
    ecran: <PiecesAReevaluer dossierId="d" />,
    present: () => screen.findByText("FOURNISSEUR SA"),
  },
];

const monter = (ecran: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ecran}
    </QueryClientProvider>,
  );

describe.each(LECTURES)("$quoi", ({ lecture, ecran, present }) => {
  beforeEach(() => {
    // Un dossier qui n'a pas encore choisi son logiciel : l'étape montre les logiciels offerts.
    if (lecture === "logicielsComptables")
      api.planDuLogiciel.mockResolvedValue({
        ...PLAN,
        mode: "par_client",
        logicielDuPlan: null,
        logiciel: null,
        referentiel: null,
        codes: [],
      });
  });

  it("se montre quand la lecture réussit", async () => {
    monter(ecran);
    expect(await present()).toBeTruthy();
  });

  it("dit l'échec de la lecture, et la relance d'un bouton", async () => {
    api[lecture].mockRejectedValueOnce(new Error("panne"));
    monter(ecran);
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /reessayer|retry/ }));
    expect(await present()).toBeTruthy();
  });
});
