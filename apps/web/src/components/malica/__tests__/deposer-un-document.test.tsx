// @vitest-environment jsdom
/**
 * Déposer un document dans le dossier d'un client (13 décembre 2026) : la fenêtre ne propose
 * que les types qui se déposent, n'accepte qu'un PDF, dit ce qui va se passer selon la
 * visibilité, puis crée la pièce et envoie ses octets, avec une clé par fenêtre.
 */
import type { Echeance } from "@malica/socle/ports/repositories";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const collab = vi.hoisted(() => ({
  deposerDocument: vi.fn(async () => ({ pieceId: "p-1", deja: false })),
}));
/** Le calcul du mois, tel que le serveur le rend. */
const depotOffice = vi.hoisted(() => ({
  tvaADeclarer: vi.fn(),
  calcul: {
    periode: "2026-11",
    devise: "TND",
    decimales: 3,
    collectee: "350.000",
    deductible: "200.000",
    credit: "100.000" as string | null,
    tvaRetenue: null,
    pieces: ["a", "b"],
    aCocher: [{ pieceId: "c", libelle: "Facture Ksar", jour: "2026-11-04", montant: "119.000" }],
    horsDuCalcul: 0,
  },
}));
const capture = vi.hoisted(() => ({
  deposerOctets: vi.fn(async () => undefined),
  etablirLaNote: vi.fn(async () => undefined),
}));
/** Le type de la note justificative, que le référentiel marque `etabli_par_malica`. */
const referentiel = vi.hoisted(() => ({
  typeDeNote: null as null | { code: string; libelle: string; dossier: string },
  dansLaChemise: [] as Array<{ code: string; libelle: string; dossier: string }>,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, params }: { children: unknown; params: { pieceId: string } }) =>
    createElement("a", { href: `/cabinet/piece/${params.pieceId}` }, children as never),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ enabled }: { enabled: boolean }) => ({
    data: enabled ? depotOffice.calcul : undefined,
    isError: false,
  }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(async () => undefined) }),
  useMutation: ({
    mutationFn,
    onSuccess,
    onError,
  }: {
    mutationFn: () => Promise<unknown>;
    onSuccess?: (r: unknown) => Promise<void> | void;
    onError?: (e: unknown) => void;
  }) => ({
    isPending: false,
    mutate: () => void mutationFn().then((r) => onSuccess?.(r), onError),
  }),
}));
vi.mock("@/hooks/use-dossiers", () => ({
  useDossiers: () => ({
    types: [
      { code: "declaration_tva", libelle: "Déclaration de TVA", dossier: "fiscal_social" },
      { code: "declaration_impot", libelle: "Déclaration fiscale", dossier: "fiscal_social" },
    ],
    typesDeDepot: [
      { code: "declaration_tva", libelle: "Déclaration de TVA", dossier: "fiscal_social" },
      { code: "declaration_cnss", libelle: "Déclaration CNSS", dossier: "fiscal_social" },
    ],
    typesASaisir: [
      { code: "facture_achat", libelle: "Facture d'achat", dossier: "achats" },
      { code: "ticket_caisse", libelle: "Reçu / ticket", dossier: "tickets_recus" },
      ...referentiel.dansLaChemise,
    ],
    typeDeNote: referentiel.typeDeNote,
    parCode: (code: string) =>
      code === "fiscal_social"
        ? { libelle: "Fiscal et social" }
        : code === "autres"
          ? { libelle: "Autres" }
          : null,
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ collab, capture, office: depotOffice }),
}));

import { I18nProvider } from "@/i18n";
import { DeposerUnDocument } from "@/components/malica/deposer-un-document";

const echeance = (id: string, tenantId: string, status: string): Echeance => ({
  id,
  tenantId,
  kind: "TVA",
  label: "TVA mensuelle",
  period: "2026-11",
  dueDate: "2026-12-28",
  enRetardApres: "2026-12-28",
  status,
  faitLe: null,
  regle: null,
  texteSource: null,
  article: null,
  periodicite: null,
  dateLegale: "2026-12-28",
  dateOrigine: "loi",
  reportMotif: null,
  reportSource: null,
  depotPieceId: null,
  documentType: null,
  grille: null,
  nomCourt: null,
  estTva: false,
  tvaARevoir: null,
});

const fenetre = (props: Partial<Parameters<typeof DeposerUnDocument>[0]> = {}) => {
  const onDepose = vi.fn();
  render(
    createElement(
      I18nProvider,
      null,
      createElement(DeposerUnDocument, {
        clients: [
          { id: "k", nom: "Transports Ksar" },
          { id: "m", nom: "Café Medina" },
        ],
        echeances: [echeance("e-1", "k", "a_venir"), echeance("e-2", "m", "a_venir")],
        clientId: "k",
        echeanceId: "e-1",
        onFermer: vi.fn(),
        onDepose,
        ...props,
      }),
    ),
  );
  return { dialogue: screen.getByRole("dialog"), onDepose };
};

describe("déposer un document", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    referentiel.typeDeNote = null;
    referentiel.dansLaChemise = [];
  });

  it("écriture libre sans justificatif : Malica établit la note, sans PDF à choisir", async () => {
    referentiel.typeDeNote = {
      code: "note_justificative",
      libelle: "Note justificative",
      dossier: "autres",
    };
    const { dialogue, onDepose } = fenetre({ aSaisir: true, echeances: [], echeanceId: null });
    fireEvent.click(
      within(dialogue).getByRole("radio", {
        name: "Pas de justificatif : Malica établit une note justificative",
      }),
    );
    expect(within(dialogue).queryByLabelText("Fichier")).toBeNull();
    const etablir = within(dialogue).getByRole("button", {
      name: "Établir la note et saisir",
    }) as HTMLButtonElement;
    expect(etablir.disabled).toBe(true);
    fireEvent.change(within(dialogue).getByLabelText("Objet de l'écriture"), {
      target: { value: "  Régularisation de l'écart de caisse de novembre  " },
    });
    expect(within(dialogue).getByRole("status").textContent).toContain("Autres");
    expect(etablir.disabled).toBe(false);

    fireEvent.click(etablir);
    await waitFor(() => expect(onDepose).toHaveBeenCalledWith("p-1"));
    expect(collab.deposerDocument).toHaveBeenCalledWith({
      clientId: "k",
      type: "note_justificative",
      visible: true,
      idempotencyKey: expect.any(String),
      echeanceId: null,
      aSaisir: true,
    });
    expect(capture.etablirLaNote).toHaveBeenCalledWith(
      "p-1",
      "Régularisation de l'écart de caisse de novembre",
      "fr",
    );
    expect(capture.deposerOctets).not.toHaveBeenCalled();
  });

  it("un PDF seul, la suite dite, la pièce puis ses octets", async () => {
    const { dialogue, onDepose } = fenetre();
    expect(dialogue.getAttribute("aria-label")).toBe("Déposer une déclaration");
    const deposer = within(dialogue).getByRole("button", { name: "Déposer" }) as HTMLButtonElement;
    expect(deposer.disabled).toBe(true);

    // Les échéances du client choisi seulement.
    const [, echeances] = within(dialogue).getAllByRole("combobox") as HTMLSelectElement[];
    expect([...echeances!.options].map((o) => o.value)).toEqual(["", "e-1"]);

    const fichier = within(dialogue).getByLabelText("Fichier") as HTMLInputElement;
    fireEvent.change(fichier, {
      target: { files: [new File(["x"], "tej.png", { type: "image/png" })] },
    });
    expect(within(dialogue).getByRole("alert").textContent).toBe("Seul un PDF se dépose.");
    expect(deposer.disabled).toBe(true);

    const pdf = new File(["%PDF-1.7"], "tej.pdf", { type: "application/pdf" });
    fireEvent.change(fichier, { target: { files: [pdf] } });
    expect(within(dialogue).getByRole("status").textContent).toContain(
      "L’échéance passe à « Déposée » et le document est rangé dans Fiscal et social.",
    );
    fireEvent.click(within(dialogue).getByRole("radio", { name: "Interne à l’équipe comptable" }));
    expect(within(dialogue).getByRole("status").textContent).toContain(
      "le dirigeant ne le voit pas",
    );

    fireEvent.click(deposer);
    await waitFor(() => expect(onDepose).toHaveBeenCalled());
    expect(collab.deposerDocument).toHaveBeenCalledWith({
      clientId: "k",
      type: "declaration_tva",
      visible: false,
      idempotencyKey: expect.any(String),
      echeanceId: "e-1",
    });
    expect(capture.deposerOctets).toHaveBeenCalledWith("p-1", pdf, "application/pdf");
  });

  it("depuis une chemise : ses seuls types, en pastilles, sans la note d'un autre dossier", async () => {
    referentiel.typeDeNote = { code: "note", libelle: "Note", dossier: "autres" };
    referentiel.dansLaChemise = [
      { code: "autre_fiscal", libelle: "Document fiscal", dossier: "fiscal_social" },
      { code: "declaration_tva", libelle: "Déclaration de TVA", dossier: "fiscal_social" },
      { code: "bulletin_paie", libelle: "Bulletin de paie", dossier: "fiscal_social" },
    ];
    const { dialogue, onDepose } = fenetre({
      aSaisir: true,
      clients: [{ id: "k", nom: "Transports Ksar" }],
      echeances: [],
      echeanceId: null,
      chemise: {
        code: "fiscal_social",
        libelle: "Fiscal et social",
        typeParDefaut: "autre_fiscal",
      },
    });
    expect(dialogue.textContent).toContain("Transports Ksar · Fiscal et social");
    const pastilles = within(dialogue).getAllByRole("radio") as HTMLInputElement[];
    expect(pastilles.map((p) => p.closest("label")?.textContent)).toEqual([
      "Déclaration de TVA",
      "Bulletin de paie",
    ]);
    fireEvent.click(pastilles[1]!);
    const pdf = new File(["%PDF-1.7"], "paie.pdf", { type: "application/pdf" });
    fireEvent.change(within(dialogue).getByLabelText("Justificatif"), { target: { files: [pdf] } });
    fireEvent.click(within(dialogue).getByRole("button", { name: "Déposer et saisir" }));
    await waitFor(() => expect(onDepose).toHaveBeenCalledWith("p-1"));
    expect(collab.deposerDocument).toHaveBeenCalledWith(
      expect.objectContaining({ type: "bulletin_paie", aSaisir: true, visible: true }),
    );
  });

  describe("une déclaration fiscale", () => {
    const impot = (id: string, nomCourt: string, reste: Partial<Echeance> = {}): Echeance => ({
      ...echeance(id, "k", "a_venir"),
      label: `${nomCourt} : déclaration`,
      documentType: "declaration_impot",
      grille: "declaration_mensuelle",
      nomCourt,
      ...reste,
    });
    const DU_MOIS = [
      impot("tva", "TVA"),
      impot("rs", "Retenues"),
      impot("tcl", "TCL"),
      impot("deja", "Timbre", { status: "fait" }),
      impot("autre-mois", "TFP", { period: "2026-10" }),
      impot("autre-client", "FOPROLOS", { tenantId: "m" }),
      impot("sans-formulaire", "Trimestre", { grille: null }),
    ];

    it("sur sa ligne : le PDF et ce qu'il couvre, coché d'avance, rien d'autre", async () => {
      const { dialogue, onDepose } = fenetre({ echeances: DU_MOIS, echeanceId: "tva" });
      expect(dialogue.getAttribute("aria-label")).toBe("Déclaration déposée");
      expect(dialogue.textContent).toContain("Transports Ksar · novembre 2026");
      expect(within(dialogue).queryAllByRole("combobox")).toHaveLength(0);
      expect(within(dialogue).queryAllByRole("radio")).toHaveLength(0);
      const couvre = within(dialogue).getByRole("group", { name: "Ce PDF couvre aussi" });
      const pastilles = within(couvre).getAllByRole("button");
      expect(pastilles.map((p) => [p.textContent, p.getAttribute("aria-pressed")])).toEqual([
        ["Retenues", "true"],
        ["TCL", "true"],
      ]);

      const deposer = within(dialogue).getByRole("button", {
        name: "Déclaration déposée",
      }) as HTMLButtonElement;
      expect(deposer.disabled).toBe(true);
      fireEvent.click(pastilles[0]!);
      expect(pastilles[0]!.getAttribute("aria-pressed")).toBe("false");
      const pdf = new File(["%PDF-1.7"], "declaration.pdf", { type: "application/pdf" });
      fireEvent.change(within(dialogue).getByLabelText("Déclaration et accusé"), {
        target: { files: [pdf] },
      });
      fireEvent.click(deposer);
      await waitFor(() => expect(onDepose).toHaveBeenCalled());
      expect(collab.deposerDocument).toHaveBeenCalledWith({
        clientId: "k",
        type: "declaration_impot",
        visible: true,
        idempotencyKey: expect.any(String),
        echeanceId: "tva",
        couvre: ["tcl"],
      });
    });

    describe("de TVA", () => {
      const DE_TVA = [impot("tva", "TVA", { estTva: true }), impot("rs", "Retenues")];
      const joindre = (dialogue: HTMLElement) =>
        fireEvent.change(within(dialogue).getByLabelText("Déclaration et accusé"), {
          target: { files: [new File(["%PDF-1.7"], "d.pdf", { type: "application/pdf" })] },
        });
      const saisir = (dialogue: HTMLElement, champ: string, value: string) =>
        fireEvent.change(within(dialogue).getByRole("textbox", { name: champ }), {
          target: { value },
        });
      const bouton = (dialogue: HTMLElement, name = "Déclaration déposée") =>
        within(dialogue).getByRole("button", { name }) as HTMLButtonElement;

      it("les montants du calcul se confirment ; un écart demande son motif", async () => {
        const { dialogue, onDepose } = fenetre({ echeances: DE_TVA, echeanceId: "tva" });
        expect(dialogue.textContent).toContain("2 pièces cochées · 1 non cochée");
        expect(within(dialogue).getByRole("link").getAttribute("href")).toBe("/cabinet/piece/c");
        expect(dialogue.textContent).toContain("TVA à payer50,00050,000");
        expect(dialogue.textContent).toContain("Montants concordants");
        expect(bouton(dialogue).disabled).toBe(true);
        joindre(dialogue);
        expect(bouton(dialogue).disabled).toBe(false);

        saisir(dialogue, "TVA déductible", "180,5");
        expect(dialogue.textContent).toContain("Le montant déposé diffère du calcul.");
        expect(dialogue.textContent).toContain("TVA à payer50,00069,500");
        expect(bouton(dialogue).disabled).toBe(true);
        fireEvent.change(within(dialogue).getByLabelText("Motif"), {
          target: { value: " TVA non déductible " },
        });
        fireEvent.change(within(dialogue).getByLabelText("Date de dépôt"), {
          target: { value: "2026-12-15" },
        });
        fireEvent.click(bouton(dialogue));
        await waitFor(() => expect(onDepose).toHaveBeenCalled());
        expect(collab.deposerDocument).toHaveBeenCalledWith(
          expect.objectContaining({
            echeanceId: "tva",
            couvre: ["rs"],
            tva: {
              collectee: "350.000",
              deductible: "180.5",
              credit: "100.000",
              motif: "TVA non déductible",
              deposeeLe: "2026-12-15",
            },
          }),
        );
      });

      it("une taxe reprise d'un mois déclaré se dépose avec son signe", () => {
        const { dialogue } = fenetre({ echeances: DE_TVA, echeanceId: "tva" });
        joindre(dialogue);
        saisir(dialogue, "TVA collectée", "-190,000");
        // -190 - 200 - 100
        expect(dialogue.textContent).toContain("Crédit à reporter50,000490,000");
        fireEvent.change(within(dialogue).getByLabelText("Motif"), {
          target: { value: "Vente annulée" },
        });
        expect(bouton(dialogue).disabled).toBe(false);
      });

      it("un autre mois repart de son calcul ; des montants corrigés ouvrent un autre dépôt", async () => {
        const autre = impot("tva-10", "TVA", { estTva: true, period: "2026-10" });
        const { dialogue, onDepose } = fenetre({ echeances: [...DE_TVA, autre] });
        const choisir = (value: string) =>
          fireEvent.change(within(dialogue).getAllByRole("combobox")[1]!, { target: { value } });
        const deductible = () =>
          within(dialogue).getByRole("textbox", { name: "TVA déductible" }) as HTMLInputElement;
        choisir("tva");
        const calculee = deductible().value;
        saisir(dialogue, "TVA déductible", "180,5");
        fireEvent.change(within(dialogue).getByLabelText("Motif"), {
          target: { value: "Prorata" },
        });
        choisir("tva-10");
        expect(deductible().value).toBe(calculee);
        expect(within(dialogue).queryByLabelText("Motif")).toBeNull();

        joindre(dialogue);
        capture.deposerOctets.mockRejectedValueOnce(new Error("coupure"));
        fireEvent.click(bouton(dialogue));
        await waitFor(() => expect(within(dialogue).getByRole("alert")).toBeTruthy());
        fireEvent.click(bouton(dialogue));
        await waitFor(() => expect(onDepose).toHaveBeenCalled());
        saisir(dialogue, "TVA déductible", "180,5");
        fireEvent.change(within(dialogue).getByLabelText("Motif"), {
          target: { value: "Prorata" },
        });
        fireEvent.click(bouton(dialogue));
        await waitFor(() => expect(collab.deposerDocument).toHaveBeenCalledTimes(3));
        const cles = collab.deposerDocument.mock.calls.map(
          (appel) => (appel as unknown as [{ idempotencyKey: string }])[0].idempotencyKey,
        );
        expect(cles[1]).toBe(cles[0]);
        expect(cles[2]).not.toBe(cles[0]);
      });

      it("un crédit inconnu se saisit, il n'est pas mis à zéro", () => {
        const connu = depotOffice.calcul.credit;
        depotOffice.calcul.credit = null;
        try {
          const { dialogue } = fenetre({ echeances: DE_TVA, echeanceId: "tva" });
          joindre(dialogue);
          expect(dialogue.textContent).toContain("Malica ne connaît pas la déclaration précédente");
          expect(bouton(dialogue).disabled).toBe(true);
          saisir(dialogue, "Crédit du mois précédent", "200");
          expect(dialogue.textContent).toContain("Crédit à reporter—50,000");
          expect(dialogue.textContent).not.toContain("Malica ne connaît pas");
          expect(bouton(dialogue).disabled).toBe(false);
        } finally {
          depotOffice.calcul.credit = connu;
        }
      });

      it("couverte par le PDF d'un autre impôt, elle demande ses montants ; décochée, non", () => {
        const { dialogue } = fenetre({ echeances: DE_TVA, echeanceId: "rs" });
        expect(within(dialogue).queryByRole("table")).not.toBeNull();
        fireEvent.click(within(dialogue).getByRole("button", { name: "TVA" }));
        expect(within(dialogue).queryByRole("table")).toBeNull();
      });

      it("déjà déposée, elle se rectifie", () => {
        const { dialogue } = fenetre({
          echeances: [impot("tva", "TVA", { estTva: true, status: "fait" })],
          echeanceId: "tva",
        });
        expect(dialogue.getAttribute("aria-label")).toBe("Déclaration rectificative");
        expect(bouton(dialogue, "Rectificative déposée").disabled).toBe(true);
      });
    });

    it("choisie dans la liste : la liste reste, le type et la visibilité disparaissent", () => {
      const { dialogue } = fenetre({ echeances: DU_MOIS, echeanceId: null });
      const [, echeances] = within(dialogue).getAllByRole("combobox") as HTMLSelectElement[];
      expect(within(dialogue).getAllByRole("radio").length).toBeGreaterThan(0);
      fireEvent.change(echeances!, { target: { value: "rs" } });
      expect(within(dialogue).getAllByRole("combobox")).toHaveLength(2);
      expect(within(dialogue).queryAllByRole("radio")).toHaveLength(0);
      const couvre = within(dialogue).getByRole("group", { name: "Ce PDF couvre aussi" });
      expect(couvre.textContent).toContain("TVA");
    });
  });

  it("changer de client retire l'échéance de l'autre", () => {
    const { dialogue } = fenetre();
    const [client, echeances] = within(dialogue).getAllByRole("combobox") as HTMLSelectElement[];
    fireEvent.change(client!, { target: { value: "m" } });
    expect(echeances!.value).toBe("");
    expect([...echeances!.options].map((o) => o.value)).toEqual(["", "e-2"]);
  });

  it("écriture libre : un type comptable, visible, hors échéance, puis la revue de la pièce", async () => {
    const { dialogue, onDepose } = fenetre({ aSaisir: true, echeances: [], echeanceId: null });
    expect(dialogue.getAttribute("aria-label")).toBe("Écriture libre");
    // Ni échéance ni visibilité : la pièce rejoint le dossier du client, vue de lui.
    expect(within(dialogue).queryAllByRole("radio")).toHaveLength(0);
    const [, types] = within(dialogue).getAllByRole("combobox") as HTMLSelectElement[];
    expect([...types!.options].map((o) => o.value)).toEqual(["facture_achat", "ticket_caisse"]);

    const pdf = new File(["%PDF-1.7"], "facture.pdf", { type: "application/pdf" });
    fireEvent.change(within(dialogue).getByLabelText("Fichier"), { target: { files: [pdf] } });
    fireEvent.click(within(dialogue).getByRole("button", { name: "Déposer et saisir" }));
    await waitFor(() => expect(onDepose).toHaveBeenCalledWith("p-1"));
    expect(collab.deposerDocument).toHaveBeenCalledWith({
      clientId: "k",
      type: "facture_achat",
      visible: true,
      idempotencyKey: expect.any(String),
      echeanceId: null,
      aSaisir: true,
    });
  });

  describe("reprendre après un envoi coupé", () => {
    const cles = () =>
      collab.deposerDocument.mock.calls.map(
        (appel) => (appel as unknown as [{ idempotencyKey: string }])[0].idempotencyKey,
      );
    /** Un premier dépôt dont le fichier ne part pas, un choix changé (ou non), un second essai. */
    const reprendre = async (
      props: Parameters<typeof fenetre>[0],
      changer: (dialogue: HTMLElement) => void,
    ) => {
      const { dialogue, onDepose } = fenetre(props);
      fireEvent.change(within(dialogue).getByLabelText(/^(Fichier|Déclaration et accusé)$/), {
        target: { files: [new File(["%PDF-1.7"], "d.pdf", { type: "application/pdf" })] },
      });
      const envoyer = () =>
        fireEvent.click(
          within(dialogue).getByRole("button", { name: /^(Déposer|Déclaration déposée)$/ }),
        );
      capture.deposerOctets.mockRejectedValueOnce(new Error("coupure"));
      envoyer();
      await waitFor(() => expect(within(dialogue).getByRole("alert")).toBeTruthy());
      changer(dialogue);
      envoyer();
      await waitFor(() => expect(onDepose).toHaveBeenCalled());
      expect(cles()).toHaveLength(2);
    };
    const choisir = (dialogue: HTMLElement, rang: number, value: string) =>
      fireEvent.change(within(dialogue).getAllByRole("combobox")[rang]!, { target: { value } });
    const DEUX = [
      echeance("e-1", "k", "a_venir"),
      echeance("e-3", "k", "a_venir"),
      echeance("e-2", "m", "a_venir"),
    ];

    it("sans rien changer, c'est le même dépôt", async () => {
      await reprendre({}, () => undefined);
      expect(cles()[1]).toBe(cles()[0]);
    });

    it.each([
      ["le type", { echeances: DEUX }, (d: HTMLElement) => choisir(d, 2, "declaration_cnss")],
      ["l'échéance", { echeances: DEUX }, (d: HTMLElement) => choisir(d, 1, "e-3")],
      ["le client", { echeances: DEUX }, (d: HTMLElement) => choisir(d, 0, "m")],
      [
        "ce que le PDF couvre",
        {
          echeances: ["un", "deux"].map((id) => ({
            ...echeance(id, "k", "a_venir"),
            documentType: "declaration_impot",
            grille: "declaration_mensuelle",
            nomCourt: id,
          })),
          echeanceId: "un",
        },
        (d: HTMLElement) => fireEvent.click(within(d).getByRole("button", { name: "deux" })),
      ],
    ])("changer %s ouvre un autre dépôt, jamais celui de l'ancien choix", async (_n, props, g) => {
      await reprendre(props, g);
      expect(cles()[1]).not.toBe(cles()[0]);
    });
  });
});
