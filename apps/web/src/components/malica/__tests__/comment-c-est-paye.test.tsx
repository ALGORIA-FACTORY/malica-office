// @vitest-environment jsdom
/**
 * « Comment avez-vous payé ? » — la déclaration et la correction d'un règlement.
 *
 * Garantit les gardes de la feuille « Ajouter un règlement » : on n'inscrit rien tant que
 * l'historique n'a pas répondu, un montant inconnu n'est jamais remplacé par zéro, un
 * montant partiel qui s'arrondit à zéro ou qui dépasse le reste à payer est refusé en disant
 * pourquoi, une référence n'est exigée que si le moyen en porte une, et une correction
 * abandonnée ne préremplit pas l'ajout suivant. Le règlement alimente la comptabilité :
 * une somme inventée ou en trop s'y retrouverait.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaiementDUnePiece } from "@malica/socle/ports/repositories";

const api = vi.hoisted(() => ({
  paiements: vi.fn(),
  solde: vi.fn(),
  amende: vi.fn(),
  inscrire: vi.fn(),
  motifs: vi.fn(),
  annuler: vi.fn(),
  corriger: vi.fn(),
  rattacher: vi.fn(),
  remplacer: vi.fn(),
  choisir: vi.fn(),
  deposer: vi.fn(),
  attendre: vi.fn(),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({ tenantId: "dossier", entityId: "societe", packId: "pack", jurisdiction: "TN" }),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) =>
      cle === "pme.paiement.amendeEspeces" ? `${cle} ${JSON.stringify(v)}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/capabilities/files", () => ({
  files: { choisir: api.choisir, newIdempotencyKey: () => "cle" },
  FichierNonPdf: class extends Error {
    noms: string[] = [];
  },
}));
vi.mock("@/lib/hors-ligne", () => ({
  vidage: () => ({ deposer: api.deposer, attendre: api.attendre, abandonner: vi.fn() }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    referential: {
      moyensDePaiement: async () => [
        { code: "especes", libelle: "Espèces", exigeJustificatif: false, exigeReference: false },
        { code: "cheque", libelle: "Chèque", exigeJustificatif: false, exigeReference: true },
        { code: "virement", libelle: "Virement", exigeJustificatif: true, exigeReference: false },
        { code: "non_paye", libelle: "Non payé", exigeJustificatif: false, exigeReference: false },
      ],
      typesDeDocument: async () => [],
    },
    capture: {
      paiementsDUnePiece: api.paiements,
      soldeDUnePiece: api.solde,
      amendePourEspeces: api.amende,
      enregistrerPaiement: api.inscrire,
      piecesIssuesDe: async () => [],
      motifsDAnnulation: api.motifs,
      annulerPaiement: api.annuler,
      corrigerPaiement: api.corriger,
      rattacherJustificatif: api.rattacher,
      remplacerJustificatif: api.remplacer,
      miniature: async () => null,
      apercu: async () => null,
    },
  }),
}));

import { CommentCEstPaye } from "../comment-c-est-paye";

/** L'écran de la pièce tient la feuille ; ce banc fait de même. */
function Banc({
  ttcMineur,
  vis = "personnel",
  devise = "TND",
  decimales = 3,
  sens = "depense",
}: {
  ttcMineur: number | null;
  vis?: "personnel" | "partage";
  devise?: string;
  decimales?: number;
  sens?: "depense" | "revenu";
}) {
  const [ouvert, setOuvert] = useState(false);
  return (
    <CommentCEstPaye
      pieceId="piece"
      visDeLaPiece={vis}
      dateDeLaPiece="2026-10-21"
      ttcMineur={ttcMineur}
      devise={devise}
      sens={sens}
      tiers="Fournisseur"
      reference="F1"
      decimales={decimales}
      ajoutOuvert={ouvert}
      onAjout={setOuvert}
      onInscrit={inscrit}
    />
  );
}

/** L'écran de la pièce ramène l'état du règlement quand la feuille s'est refermée. */
const inscrit = vi.fn();

/**
 * jsdom ne joue pas les animations : la fin de la coche se signale à la main. Sans
 * `AnimationEvent` dans jsdom, React écoute la forme préfixée : les deux partent.
 */
function finDeLaCoche(bouton: HTMLElement) {
  for (const nom of ["animationend", "webkitAnimationEnd"]) {
    const fin = new Event(nom, { bubbles: true });
    Object.defineProperty(fin, "animationName", { value: "bouton-enregistrer-tient" });
    bouton.querySelector(".coche")?.dispatchEvent(fin);
  }
}

function monter(
  ttcMineur: number | null = 119000,
  vis: "personnel" | "partage" = "personnel",
  monnaie: { devise: string; decimales: number } = { devise: "TND", decimales: 3 },
  sens: "depense" | "revenu" = "depense",
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <Banc ttcMineur={ttcMineur} vis={vis} sens={sens} {...monnaie} />
    </QueryClientProvider>,
  );
  return Object.assign(client, { demonter: unmount });
}

/**
 * Ouvre la feuille « Ajouter un règlement » et rend ses deux commandes.
 *
 * Depuis le 24 octobre 2026, toucher un moyen le CHOISIT ; c'est
 * « Enregistrer » qui inscrit. Les gardes éprouvées ici sont les mêmes
 * qu'avant : elles portent désormais sur ce bouton.
 */
async function ouvrirLaFeuille() {
  const ajouter = await screen.findByRole("button", { name: "pme.paiement.ajouterUn" });
  await waitFor(() => expect((ajouter as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(ajouter);
  const especes = await screen.findByRole("button", { name: "Espèces" });
  return {
    especes,
    enregistrer: () =>
      screen.getByRole("button", {
        name: /^(pme\.paiement\.enregistrer|common\.loading)/,
      }) as HTMLButtonElement,
  };
}

describe("la déclaration d'un règlement", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.solde.mockResolvedValue(null);
    api.amende.mockResolvedValue(null);
    api.paiements.mockResolvedValue([]);
    api.inscrire.mockResolvedValue({});
    api.motifs.mockResolvedValue([]);
  });
  afterEach(cleanup);

  it("exige un choix du montant puis remet ce choix à zéro après inscription", async () => {
    monter();
    const { especes, enregistrer } = await ouvrirLaFeuille();
    const tout = screen.getByRole("button", { name: "pme.paiement.tout" });
    expect(tout.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(especes);
    // Le moyen est choisi, le montant ne l'est pas : rien ne part.
    expect(enregistrer().disabled).toBe(true);
    fireEvent.click(tout);
    await waitFor(() => expect(enregistrer().disabled).toBe(false));
    fireEvent.click(enregistrer());
    await waitFor(() =>
      expect(api.inscrire).toHaveBeenCalledWith(expect.objectContaining({ montantMineur: 119000 })),
    );
    // Le bouton se resserre en coche (jamais une ligne « Enregistré. ») ; la coche finie, la
    // feuille se ferme et l'écran ramène l'état du règlement. Rouverte, rien n'est pré-choisi.
    await waitFor(() => expect(enregistrer().getAttribute("data-etat")).toBe("fait"));
    expect(inscrit).not.toHaveBeenCalled();
    finDeLaCoche(enregistrer());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(inscrit).toHaveBeenCalled();
    const seconde = await ouvrirLaFeuille();
    expect(
      screen.getByRole("button", { name: "pme.paiement.tout" }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(seconde.enregistrer().disabled).toBe(true);
  });

  it("prévient de l'amende d'un achat payé en espèces, sans empêcher d'enregistrer", async () => {
    api.amende.mockResolvedValue({
      seuil: "5000.000",
      amende: "2380.000",
      devise: "TND",
      reference: "Texte, art. 1",
    });
    monter(11_900_000);
    const { especes, enregistrer } = await ouvrirLaFeuille();
    expect(screen.queryByText(/amendeEspeces/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.tout" }));
    fireEvent.click(especes);
    const phrase = (await screen.findByText(/amendeEspeces/)).textContent!;
    expect(phrase).toContain("Texte, art. 1");
    expect(phrase.replace(/\s/g, " ")).toMatch(/2 380,000 TND/);
    expect(phrase.replace(/\s/g, " ")).toMatch(/5 000,000 TND/);
    expect(api.amende).toHaveBeenCalledWith(
      "piece",
      "especes",
      expect.any(String),
      11_900_000,
      null,
    );
    expect(enregistrer().disabled).toBe(false);
  });

  it("ne dit rien d'une amende quand la base n'en rend pas, ni pour une vente", async () => {
    const { demonter } = monter(11_900_000);
    const { especes } = await ouvrirLaFeuille();
    fireEvent.click(especes);
    expect(api.amende).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.tout" }));
    await waitFor(() => expect(api.amende).toHaveBeenCalled());
    expect(screen.queryByText(/amendeEspeces/)).toBeNull();
    demonter();
    api.amende.mockClear();
    monter(11_900_000, "personnel", { devise: "TND", decimales: 3 }, "revenu");
    fireEvent.click((await ouvrirLaFeuille()).especes);
    expect(api.amende).not.toHaveBeenCalled();
  });

  it("n'inscrit rien tant que l'historique n'a pas répondu", async () => {
    api.paiements.mockReturnValue(new Promise(() => {}));
    monter();
    const ajouter = await screen.findByRole("button", { name: "pme.paiement.ajouterUn" });
    expect((ajouter as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(ajouter);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      ((await screen.findByRole("button", { name: "Non payé" })) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(api.inscrire).not.toHaveBeenCalled();
  });

  it("rend une panne visible et permet de relire l'historique", async () => {
    api.paiements.mockRejectedValueOnce(new Error("Historique indisponible"));
    monter();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "pme.paiement.ajouterUn" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "common.reessayer" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(api.paiements).toHaveBeenCalledTimes(2);
  });

  it("sans règle en vigueur pour le pays, le bloc le dit au lieu de se taire", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["ref-pack", "TN"], null);
    monter(119000, "personnel", undefined, "depense", client);
    expect((await screen.findByRole("alert")).textContent).toContain("common.reessayer");
  });

  /** Le total entier, réglé d'un virement. */
  const toutRegle = [
    {
      id: "virement",
      moyenCode: "virement",
      montantMineur: 119000,
      devise: "TND",
      decimales: 3,
      eteint: false,
      justificatifPieceId: null,
      annulePaiementId: null,
      reference: null,
    } as PaiementDUnePiece,
  ];

  it("dit « rien ne reste à payer » quand le solde de la pièce est lu et le confirme", async () => {
    api.paiements.mockResolvedValue(toutRegle);
    monter();
    expect(await screen.findByText("pme.paiement.phrase.paye")).toBeTruthy();
  });

  it("ne conclut pas « rien ne reste à payer » quand le solde de la pièce ne se lit pas", async () => {
    api.paiements.mockResolvedValue(toutRegle);
    api.solde.mockRejectedValue(new Error("Solde indisponible"));
    monter();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("pme.paiement.phrase.paye")).toBeNull();
    // Rien ne s'inscrit non plus sur un reste inconnu : le geste attend, visible.
    const ajouter = screen.getByRole("button", { name: "pme.paiement.ajouterUn" });
    expect((ajouter as HTMLButtonElement).disabled).toBe(true);
  });

  it("ne remplace pas un règlement de montant inconnu par zéro", async () => {
    api.paiements.mockResolvedValue([
      {
        id: "ancien",
        moyenCode: "especes",
        montantMineur: null,
        devise: "TND",
        decimales: 3,
        eteint: false,
        justificatifPieceId: null,
        annulePaiementId: null,
        reference: null,
      } as PaiementDUnePiece,
    ]);
    monter();
    await screen.findByText("pme.paiement.incomplet");
    const { especes, enregistrer } = await ouvrirLaFeuille();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.tout" }));
    fireEvent.click(especes);
    expect(enregistrer().disabled).toBe(true);
  });

  it("conserve le constat non payé sans exiger un montant fictif", async () => {
    monter(null);
    const nonPaye = await screen.findByRole("button", { name: "Non payé" });
    await waitFor(() => expect((nonPaye as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(nonPaye);
    await waitFor(() =>
      expect(api.inscrire).toHaveBeenCalledWith(
        expect.objectContaining({ moyenCode: "non_paye", montantMineur: null, payeLe: null }),
      ),
    );
  });

  it("après « pas encore payé », la feuille s'ouvre prête à saisir, sans rien annoncer d'enregistré", async () => {
    monter();
    const nonPaye = await screen.findByRole("button", { name: "Non payé" });
    await waitFor(() => expect((nonPaye as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(nonPaye);
    await waitFor(() => expect(api.inscrire).toHaveBeenCalledTimes(1));
    const { especes, enregistrer } = await ouvrirLaFeuille();
    expect(enregistrer().getAttribute("data-etat")).toBe("repos");
    // Le règlement saisi ensuite part vraiment, et c'est lui que la coche annonce.
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.tout" }));
    fireEvent.click(especes);
    await waitFor(() => expect(enregistrer().disabled).toBe(false));
    fireEvent.click(enregistrer());
    await waitFor(() => expect(enregistrer().getAttribute("data-etat")).toBe("fait"));
    expect(api.inscrire).toHaveBeenLastCalledWith(
      expect.objectContaining({ moyenCode: "especes", montantMineur: 119000 }),
    );
  });

  it("refuse un montant partiel qui s'arrondit à zéro", async () => {
    monter();
    const { especes, enregistrer } = await ouvrirLaFeuille();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.partie" }));
    fireEvent.change(screen.getByLabelText("pme.paiement.combien"), {
      target: { value: "0,0001" },
    });
    fireEvent.click(especes);
    expect(enregistrer().disabled).toBe(true);
    // Revue de la PR 144 : le bouton se grisait sans un mot. La raison se dit.
    expect(screen.getByRole("alert").textContent).toBe("saisie.refus.tropPrecis");
  });

  it("ne reproche rien à un montant qui s'inscrit", async () => {
    monter();
    await ouvrirLaFeuille();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.partie" }));
    fireEvent.change(screen.getByLabelText("pme.paiement.combien"), {
      target: { value: "12,500" },
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("inscrit seulement le reste après un acompte connu", async () => {
    api.paiements.mockResolvedValue([
      {
        id: "acompte",
        moyenCode: "especes",
        montantMineur: 50000,
        devise: "TND",
        decimales: 3,
        eteint: false,
        justificatifPieceId: null,
        annulePaiementId: null,
        reference: null,
      } as PaiementDUnePiece,
    ]);
    monter();
    const { especes, enregistrer } = await ouvrirLaFeuille();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.tout" }));
    fireEvent.click(especes);
    await waitFor(() => expect(enregistrer().disabled).toBe(false));
    fireEvent.click(enregistrer());
    await waitFor(() =>
      expect(api.inscrire).toHaveBeenCalledWith(expect.objectContaining({ montantMineur: 69000 })),
    );
  });

  it("respecte un montant partiel saisi avec une virgule", async () => {
    monter();
    const { especes, enregistrer } = await ouvrirLaFeuille();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.partie" }));
    fireEvent.change(screen.getByLabelText("pme.paiement.combien"), {
      target: { value: "12,500" },
    });
    fireEvent.click(especes);
    await waitFor(() => expect(enregistrer().disabled).toBe(false));
    fireEvent.click(enregistrer());
    await waitFor(() =>
      expect(api.inscrire).toHaveBeenCalledWith(expect.objectContaining({ montantMineur: 12500 })),
    );
  });

  /*
   * 10 novembre 2026, relevé sur le staging : une pièce au total négatif
   * (Base HT -1 560,000). « J'ai tout payé » restait choisi, « Enregistrer »
   * gris sans un mot, et « Une partie seulement » annonçait « Au plus
   * 0,000 TND » en laissant partir 1 000,000 TND.
   */
  it.each([0, -1856400])(
    "dit qu'il n'y a rien à régler sur un total de %i, et ne laisse rien choisir",
    async (ttc) => {
      monter(ttc);
      const { especes, enregistrer } = await ouvrirLaFeuille();
      fireEvent.click(especes);
      expect(screen.getByText("pme.paiement.rienARegler").getAttribute("role")).toBe("status");
      for (const cle of ["pme.paiement.tout", "pme.paiement.partie"])
        expect((screen.getByRole("button", { name: cle }) as HTMLButtonElement).disabled).toBe(
          true,
        );
      expect(screen.queryByText("pme.paiement.borne")).toBeNull();
      expect(enregistrer().disabled).toBe(true);
      expect(api.inscrire).not.toHaveBeenCalled();
    },
  );

  it("ne laisse pas partir un montant au-dessus de ce qui reste à payer", async () => {
    monter();
    const { especes, enregistrer } = await ouvrirLaFeuille();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.partie" }));
    fireEvent.click(especes);
    const saisie = screen.getByLabelText("pme.paiement.combien");
    fireEvent.change(saisie, { target: { value: "120" } });
    expect(screen.getByRole("alert").textContent).toBe("pme.paiement.borne");
    expect(enregistrer().disabled).toBe(true);
    // Au plafond exact, le montant part.
    fireEvent.change(saisie, { target: { value: "119" } });
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(enregistrer().disabled).toBe(false));
  });

  it("exige la référence quand le moyen en porte une, et seulement alors", async () => {
    monter();
    const { especes, enregistrer } = await ouvrirLaFeuille();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.tout" }));
    fireEvent.click(especes);
    expect(screen.queryByLabelText("pme.paiement.reference")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Chèque" }));
    await waitFor(() => expect(enregistrer().disabled).toBe(true));
    fireEvent.change(screen.getByLabelText("pme.paiement.reference"), {
      target: { value: "0012345" },
    });
    await waitFor(() => expect(enregistrer().disabled).toBe(false));
    fireEvent.click(enregistrer());
    await waitFor(() =>
      expect(api.inscrire).toHaveBeenCalledWith(
        expect.objectContaining({ moyenCode: "cheque", reference: "0012345" }),
      ),
    );
  });
});

/** 25 décembre 2026 : ce qui se déduit du total se voit avant de payer, et la base le compte. */
describe("un avoir rattaché, une retenue imprimée", () => {
  const solde = (autre: object) => ({
    devise: "TND",
    totalMineur: 119000,
    eteintMineur: 0,
    avoirs: [],
    retenueMineur: 0,
    retenueAVerifier: false,
    suivieParLaComptabilite: true,
    ...autre,
  });
  const avoir = (montantMineur: number) => ({ pieceId: "a", reference: "A-031", montantMineur });
  beforeEach(() => {
    vi.resetAllMocks();
    api.paiements.mockResolvedValue([]);
    api.inscrire.mockResolvedValue({});
    api.motifs.mockResolvedValue([]);
  });
  afterEach(cleanup);
  const part = (montantMineur: number) =>
    waitFor(() =>
      expect(api.inscrire).toHaveBeenCalledWith(expect.objectContaining({ montantMineur })),
    );

  it("l'avoir est déduit : « J'ai tout payé » inscrit le reste", async () => {
    api.solde.mockResolvedValue(solde({ avoirs: [avoir(19000)] }));
    monter();
    expect(await screen.findByText("pme.paiement.etat.aPayer")).toBeTruthy();
    expect(screen.getByText("pme.paiement.compte.avoir")).toBeTruthy();
    const { especes, enregistrer } = await ouvrirLaFeuille();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.tout" }));
    fireEvent.click(especes);
    await waitFor(() => expect(enregistrer().disabled).toBe(false));
    fireEvent.click(enregistrer());
    await part(100000);
  });

  it("un avoir qui couvre la facture : rien à payer, aucun bouton pour payer", async () => {
    api.solde.mockResolvedValue(solde({ avoirs: [avoir(119000)] }));
    monter();
    expect(await screen.findByText("pme.paiement.etat.couverte")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "pme.paiement.ajouterUn" })).toBeNull();
  });

  it("la retenue imprimée se choisit : le net, ou le total en le disant", async () => {
    api.solde.mockResolvedValue(solde({ retenueMineur: 9000 }));
    monter(110000);
    const { especes, enregistrer } = await ouvrirLaFeuille();
    fireEvent.click(especes);
    expect(enregistrer().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /pme\.paiement\.choix\.total/ }));
    expect(screen.getByRole("alert").textContent).toContain("pme.paiement.retenue.expliqueSuivie");
    fireEvent.click(screen.getByRole("button", { name: /pme\.paiement\.choix\.net/ }));
    expect(screen.queryByRole("alert")).toBeNull();
    await waitFor(() => expect(enregistrer().disabled).toBe(false));
    fireEvent.click(enregistrer());
    await part(110000);
  });

  it("le total payé s'inscrit, et ne promet pas une comptabilité qui n'existe pas", async () => {
    api.solde.mockResolvedValue(solde({ retenueMineur: 9000, suivieParLaComptabilite: false }));
    monter(110000);
    const { especes, enregistrer } = await ouvrirLaFeuille();
    fireEvent.click(especes);
    fireEvent.click(screen.getByRole("button", { name: /pme\.paiement\.choix\.total/ }));
    expect(screen.getByRole("alert").textContent).toContain("pme.paiement.retenue.expliqueSeule");
    await waitFor(() => expect(enregistrer().disabled).toBe(false));
    fireEvent.click(enregistrer());
    await part(119000);
  });

  it("payée au total malgré la retenue : l'état demande une vérification", async () => {
    api.solde.mockResolvedValue(solde({ retenueMineur: 9000, retenueAVerifier: true }));
    api.paiements.mockResolvedValue([
      {
        id: "r",
        moyenCode: "especes",
        montantMineur: 119000,
        devise: "TND",
        decimales: 3,
        payeLe: "2026-10-22",
        eteint: false,
        justificatifPieceId: null,
        annulePaiementId: null,
        reference: null,
      } as PaiementDUnePiece,
    ]);
    monter(110000);
    expect(await screen.findByText("pme.paiement.etat.retenueAVerifier")).toBeTruthy();
    expect(screen.getByText("pme.paiement.phrase.retenueSuivie")).toBeTruthy();
  });
});

describe("corriger un règlement", () => {
  const regle = {
    id: "regle",
    moyenCode: "especes",
    montantMineur: 119000,
    devise: "TND",
    decimales: 3,
    payeLe: "2026-10-22",
    eteint: false,
    justificatifPieceId: null,
    annulePaiementId: null,
    reference: null,
  } as PaiementDUnePiece;
  const motif = (code: string, remplace: boolean) => ({
    id: `m-${code}`,
    code,
    libelle: code,
    exigeUneNote: false,
    pour: "reglement" as const,
    proposable: true,
    remplace,
  });

  beforeEach(() => {
    vi.resetAllMocks();
    api.solde.mockResolvedValue(null);
    api.amende.mockResolvedValue(null);
    api.paiements.mockResolvedValue([regle]);
    api.motifs.mockResolvedValue([
      motif("montant_errone", true),
      motif("inscrit_en_double", false),
    ]);
    api.annuler.mockResolvedValue({});
    api.corriger.mockResolvedValue({});
  });
  afterEach(cleanup);

  it("un motif qui retire annule sans réinscrire", async () => {
    monter();
    fireEvent.click(await screen.findByText("pme.paiement.corrigerCe"));
    fireEvent.click(await screen.findByRole("button", { name: "inscrit_en_double" }));
    const retirer = await screen.findByRole("button", { name: "pme.paiement.correction.retirer" });
    fireEvent.click(retirer);
    await waitFor(() => expect(api.annuler).toHaveBeenCalledWith("regle", "m-inscrit_en_double"));
    expect(api.corriger).not.toHaveBeenCalled();
  });

  it("un ancien règlement sans montant se corrige avec le bon montant", async () => {
    api.paiements.mockResolvedValue([{ ...regle, montantMineur: null }]);
    monter();
    fireEvent.click(await screen.findByText("pme.paiement.corrigerCe"));
    fireEvent.change(screen.getByLabelText("pme.paiement.combien"), {
      target: { value: "119" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "montant_errone" }));
    const enregistrer = await screen.findByRole("button", {
      name: "pme.paiement.correction.enregistrer",
    });
    await waitFor(() => expect((enregistrer as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(enregistrer);
    await waitFor(() =>
      expect(api.corriger).toHaveBeenCalledWith(
        expect.objectContaining({ paiementId: "regle", montantMineur: 119000 }),
      ),
    );
  });

  /** 25 décembre 2026 : la feuille lisait des centimes comme des millimes. */
  const EUROS = { devise: "EUR", decimales: 2 };
  const enregistrerLaCorrection = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "montant_errone" }));
    const bouton = (await screen.findByRole("button", {
      name: "pme.paiement.correction.enregistrer",
    })) as HTMLButtonElement;
    return bouton;
  };

  it("un règlement en euros se reprend et part au centime", async () => {
    api.paiements.mockResolvedValue([{ ...regle, ...EUROS, montantMineur: 25_000 }]);
    monter(25_000, "personnel", EUROS);
    fireEvent.click(await screen.findByText("pme.paiement.corrigerCe"));
    const montant = screen.getByLabelText("pme.paiement.combien") as HTMLInputElement;
    expect(Number(montant.value.replace(",", "."))).toBe(250);
    fireEvent.change(montant, { target: { value: "125,50" } });
    const bouton = await enregistrerLaCorrection();
    await waitFor(() => expect(bouton.disabled).toBe(false));
    fireEvent.click(bouton);
    await waitFor(() =>
      expect(api.corriger).toHaveBeenCalledWith(
        expect.objectContaining({ montantMineur: 12_550, devise: "EUR" }),
      ),
    );
  });

  it("un règlement inscrit dans une autre devise ne reprend pas son montant", async () => {
    api.paiements.mockResolvedValue([{ ...regle, montantMineur: 100_000 }]);
    monter(25_000, "personnel", EUROS);
    expect(await screen.findByText(/^100,000 TND$/)).toBeTruthy();
    fireEvent.click(await screen.findByText("pme.paiement.corrigerCe"));
    const montant = screen.getByLabelText("pme.paiement.combien") as HTMLInputElement;
    expect(montant.value).toBe("");
    fireEvent.change(montant, { target: { value: "100" } });
    const bouton = await enregistrerLaCorrection();
    await waitFor(() => expect(bouton.disabled).toBe(false));
    fireEvent.click(bouton);
    await waitFor(() =>
      expect(api.corriger).toHaveBeenCalledWith(
        expect.objectContaining({ montantMineur: 10_000, devise: "EUR" }),
      ),
    );
  });

  it("le total relu plus bas : le montant inscrit reste corrigeable, il ne monte pas", async () => {
    api.paiements.mockResolvedValue([{ ...regle, montantMineur: 1_000_000 }]);
    monter(800_000);
    fireEvent.click(await screen.findByText("pme.paiement.corrigerCe"));
    const bouton = await enregistrerLaCorrection();
    await waitFor(() => expect(bouton.disabled).toBe(false));
    expect(screen.queryByText("pme.paiement.borne")).toBeNull();
    fireEvent.change(screen.getByLabelText("pme.paiement.combien"), {
      target: { value: "1000,001" },
    });
    expect((await screen.findByRole("alert")).textContent).toBe("refus.paiement.depasse_le_total");
    expect(bouton.disabled).toBe(true);
  });

  it("une correction abandonnée ne préremplit pas l'ajout suivant", async () => {
    api.paiements.mockResolvedValue([{ ...regle, montantMineur: 50000 }]);
    monter();
    fireEvent.click(await screen.findByText("pme.paiement.corrigerCe"));
    fireEvent.click(await screen.findByRole("button", { name: "common.fermer" }));
    const ajouter = await screen.findByRole("button", { name: "pme.paiement.ajouterUn" });
    fireEvent.click(ajouter);
    await screen.findByRole("button", { name: "Espèces" });
    expect(
      (
        screen.getByRole("button", {
          name: /^(pme\.paiement\.enregistrer|common\.loading)/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

/**
 * 24 décembre 2026 : la preuve d'un virement est un PDF ou une capture d'écran, et seul
 * l'appareil photo s'ouvrait. Le règlement s'inscrit, puis la feuille offre les trois moyens.
 */
describe("joindre le justificatif d'un règlement", () => {
  const prouve = {
    id: "regle",
    moyenCode: "virement",
    montantMineur: 119000,
    devise: "TND",
    decimales: 3,
    payeLe: "2026-10-22",
    eteint: false,
    justificatifPieceId: "ancien",
    annulePaiementId: null,
    reference: null,
  } as PaiementDUnePiece;

  beforeEach(() => {
    vi.resetAllMocks();
    api.solde.mockResolvedValue(null);
    api.amende.mockResolvedValue(null);
    api.paiements.mockResolvedValue([]);
    api.inscrire.mockResolvedValue("nouveau-reglement");
    api.motifs.mockResolvedValue([]);
    api.choisir.mockResolvedValue([
      { blob: new Blob(["%PDF-"], { type: "application/pdf" }), name: "ordre.pdf", source: "pdf" },
    ]);
    api.deposer.mockResolvedValue("cle");
    api.attendre.mockResolvedValue({ etat: "deposee", pieceId: "preuve" });
  });
  afterEach(cleanup);

  async function reglerParVirement() {
    const { enregistrer } = await ouvrirLaFeuille();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.tout" }));
    fireEvent.click(screen.getByRole("button", { name: "Virement" }));
    await waitFor(() => expect(enregistrer().disabled).toBe(false));
    fireEvent.click(enregistrer());
    await waitFor(() => expect(enregistrer().getAttribute("data-etat")).toBe("fait"));
    finDeLaCoche(enregistrer());
    return screen.findByRole("dialog", { name: "pme.paiement.preuve.joindre" });
  }

  it("inscrit le règlement d'abord, puis joint le PDF choisi", async () => {
    monter();
    await reglerParVirement();
    expect(api.inscrire).toHaveBeenCalledTimes(1);
    expect(api.choisir).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "pme.joindre.pdf" }));
    await waitFor(() => expect(api.rattacher).toHaveBeenCalledWith("nouveau-reglement", "preuve"));
    expect(api.choisir).toHaveBeenCalledWith("pdf", false);
    expect(api.deposer).toHaveBeenCalledWith(
      expect.objectContaining({ documentKind: "justificatif_paiement", sourcePieceId: "piece" }),
      expect.anything(),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("« Plus tard » garde le règlement et ne joint rien", async () => {
    monter();
    await reglerParVirement();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.preuve.plusTard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.rattacher).not.toHaveBeenCalled();
    expect(api.annuler).not.toHaveBeenCalled();
  });

  it("un sélecteur refermé sans rien choisir laisse la feuille ouverte", async () => {
    api.choisir.mockResolvedValue([]);
    monter();
    await reglerParVirement();
    fireEvent.click(screen.getByRole("button", { name: "pme.joindre.image" }));
    await waitFor(() => expect(api.choisir).toHaveBeenCalledWith("images", false));
    expect(screen.queryByRole("dialog")).not.toBeNull();
    expect(api.deposer).not.toHaveBeenCalled();
  });

  it("dit que le document attend le réseau au lieu de se taire", async () => {
    api.paiements.mockResolvedValue([{ ...prouve, justificatifPieceId: null }]);
    api.attendre.mockResolvedValue({ etat: "en_attente", pieceId: null });
    monter();
    fireEvent.click(await screen.findByRole("button", { name: "pme.paiement.preuve.joindre" }));
    fireEvent.click(screen.getByRole("button", { name: "pme.capture.photo" }));
    expect((await screen.findByText("pme.joindre.horsLigne")).getAttribute("role")).toBe("status");
    expect(api.rattacher).not.toHaveBeenCalled();
  });

  it("remplace un justificatif encore chez la société", async () => {
    api.paiements.mockResolvedValue([prouve]);
    monter();
    fireEvent.click(await screen.findByRole("button", { name: "pme.paiement.preuve.remplacer" }));
    fireEvent.click(screen.getByRole("button", { name: "pme.joindre.pdf" }));
    await waitFor(() => expect(api.remplacer).toHaveBeenCalledWith("ancien", "preuve"));
    expect(api.rattacher).not.toHaveBeenCalled();
  });

  it("n'efface jamais un justificatif déjà transmis : le nouveau s'ajoute", async () => {
    api.paiements.mockResolvedValue([prouve]);
    monter(119000, "partage");
    fireEvent.click(await screen.findByRole("button", { name: "pme.paiement.preuve.remplacer" }));
    fireEvent.click(screen.getByRole("button", { name: "pme.joindre.pdf" }));
    await waitFor(() => expect(api.rattacher).toHaveBeenCalledWith("regle", "preuve"));
    expect(api.remplacer).not.toHaveBeenCalled();
  });

  it("une vente s'encaisse : la feuille ne demande jamais comment on a payé", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <Banc ttcMineur={119000} sens="revenu" />
      </QueryClientProvider>,
    );
    const ajouter = await screen.findByRole("button", { name: "pme.paiement.ajouterUn" });
    await screen.findByRole("button", { name: "pme.paiement.etat.nonPayeVente" });
    await waitFor(() => expect((ajouter as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(ajouter);
    expect(screen.getByRole("dialog", { name: "pme.paiement.titreVente" })).toBeTruthy();
    expect(screen.getByText("pme.paiement.manque.montant")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "pme.paiement.toutVente" }));
    expect(screen.getByText("pme.paiement.manque.moyen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Chèque" }));
    expect(screen.getByText("pme.paiement.manque.reference")).toBeTruthy();
    expect(screen.getByLabelText("pme.paiement.quandVente")).toBeTruthy();
    for (const mot of ["titre", "tout", "quand"])
      expect(screen.queryByText(`pme.paiement.${mot}`)).toBeNull();
  });
});
