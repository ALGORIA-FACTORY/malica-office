// @vitest-environment jsdom
/**
 * L'écran d'une note d'honoraires émise (recette du 3 décembre 2026).
 *
 * E-01 — « Enregistrer l'encaissement » part une seule fois.
 *
 * Le bouton n'était grisé qu'au rendu qui suit `isPending` : un double clic
 * partait avant, et posait deux encaissements. La base refuse désormais le
 * second (verrou de la note) ; l'écran, lui, ne l'envoie plus : le bouton se
 * grise dès le premier clic, et un second envoi du formulaire ne part pas.
 * Après un refus, le geste redevient possible.
 *
 * E-02 — la note numérotée se télécharge en PDF, au nom de son numéro ; un
 * brouillon n'a pas de bouton. Le dessin lui-même est éprouvé par
 * `capabilities/__tests__/la-note-d-honoraires-en-pdf.test.ts`.
 */
import type { FactureHonorairesDossier } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const appels = vi.hoisted(() => ({
  encaisser: vi.fn((_: unknown) => new Promise<never>(() => undefined)),
  pdf: vi.fn((_: unknown) => undefined),
  enregistrer: vi.fn(async (_: Blob, nom: string) => ({ chemin: nom })),
  avoir: vi.fn((_: unknown) => new Promise<never>(() => undefined)),
  emettre: vi.fn((_: unknown) => new Promise<never>(() => undefined)),
  rendre: vi.fn(async (_: unknown) => ({ id: "r1", aRendre: "0.000" })),
  certificat: vi.fn(async (_: unknown) => ({ id: "c1" })),
  qualifier: vi.fn(async (_: unknown) => ({ id: "s1" })),
  modifier: vi.fn(async (_: unknown) => ({ id: "f1" })),
  calculer: vi.fn(async (_: unknown) => ({}) as unknown),
  supprimerBrouillon: vi.fn((_: unknown) => new Promise<never>(() => undefined)),
  facture: vi.fn(async (_: unknown) => null as unknown),
}));
const monde = vi.hoisted(() => ({
  statut: "emise",
  reglee: false,
  brouillon: {} as Record<string, unknown>,
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/capabilities/facture-pdf", () => ({
  rendreFactureEnPdf: async (f: { fichier: string }) => {
    appels.pdf(f);
    return { blob: new Blob(["%PDF"]), name: f.fichier };
  },
}));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({
  enregistrerUnFichier: appels.enregistrer,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ factureId: "f1" }),
  }),
  useNavigate: () => vi.fn(),
  useBlocker: () => ({ status: "idle" }),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  Navigate: ({ to }: { to: string }) => <p data-redirige={to} />,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "pack", currency: "TND" } }),
  useMalicaPanel: vi.fn(),
}));

const FACTURE: FactureHonorairesDossier = {
  id: "f1",
  tenantId: "cabinet",
  clientTenantId: "pme-1",
  clientName: "Atelier Samia",
  mandatId: null,
  numero: "H-2026-0003",
  periodeDu: "2026-11-01",
  periodeAu: "2026-11-30",
  statut: "emise",
  tauxTvaCode: "TVA_NORMAL",
  tauxTva: "0.19",
  totalHt: "713.000",
  totalTva: "135.470",
  droitsFixes: "1.000",
  droitsLibelle: "Droit de timbre",
  totalTtc: "849.470",
  encaisse: "0.000",
  retenu: "0.000",
  reste: "849.470",
  aRendre: "0.000",
  certificatAttendu: false,
  devise: "TND",
  emiseLe: "2026-12-03",
  echeanceLe: "2099-01-02",
  payeeLe: null,
  annuleeLe: null,
  avoirDe: null,
  createdAt: "2026-12-03T00:00:00.000Z",
  cabinet: { name: "Cabinet d'essai", legalId: "1234567A/A/M/000", adresse: "1 rue de l'Essai" },
  client: {
    name: "Atelier Samia",
    legalId: "7654321B/A/M/000",
    adresse: "2 avenue Fictive",
    statut: "professionnel",
  },
  origine: null,
  manques: [],
  mandat: null,
  lignes: [],
  encaissements: [],
  remboursements: [],
  mentions: [],
};

const LIGNE = {
  id: "l1",
  ordre: 1,
  libelle: "Forfait d'essai",
  quantite: "1.000",
  prixUnitaire: "713.000",
  montantHt: "713.000",
};

const vide = async () => [];
const depot = (methodes: Record<string, unknown>) =>
  new Proxy(methodes, { get: (cible, nom: string) => cible[nom] ?? vide });
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () =>
    new Proxy(
      {
        honoraires: depot({
          notesOuvertes: async () => true,
          facture: appels.facture,
          encaisser: appels.encaisser,
          avoir: appels.avoir,
          emettre: appels.emettre,
          supprimerBrouillon: appels.supprimerBrouillon,
          rendre: appels.rendre,
          recevoirCertificat: appels.certificat,
          qualifierLeClient: appels.qualifier,
          modifierBrouillon: appels.modifier,
          calculerReglement: appels.calculer,
        }),
        referential: depot({ activePack: async () => null }),
        acces: depot({
          monAcces: async () => ({
            droits: ["honoraires.facturer", "honoraires.encaisser", "honoraires.avoir"],
          }),
        }),
      } as Record<string, unknown>,
      { get: (cible, nom: string) => cible[nom] ?? depot({}) },
    ),
}));

import { Route } from "@/routes/_authenticated/cabinet.facture.$factureId";

/** La note telle que la base la rend, selon l'état du monde. */
function noteDuMonde(): FactureHonorairesDossier {
  if (monde.statut === "brouillon")
    return {
      ...FACTURE,
      statut: "brouillon",
      numero: null,
      emiseLe: null,
      lignes: [LIGNE],
      ...monde.brouillon,
    };
  if (monde.statut === "avoir")
    return {
      ...FACTURE,
      numero: "H-2026-0008",
      emiseLe: "2026-12-20",
      avoirDe: "f0",
      origine: { numero: ANNULEE.numero!, emiseLe: ANNULEE.emiseLe! },
      totalTtc: "-849.470",
    };
  if (monde.statut === "annulee")
    return {
      ...ANNULEE,
      id: "f1",
      ...(monde.reglee ? { ...REGLEE, aRendre: "300.000" } : {}),
    };
  return { ...FACTURE, ...(monde.reglee ? REGLEE : {}) };
}

/** Deux règlements reçus : leur somme (300,000) ne se lit sur aucune de leurs lignes. */
const REGLEE = {
  encaisse: "300.000",
  reste: "549.470",
  encaissements: ["100.000", "200.000"].map((montant, i) => ({
    id: `e${i}`,
    montant,
    encaisseLe: "2026-12-10",
    moyen: "virement",
    reference: null,
    retenues: [],
    certificat: null,
  })),
};

/** La note que l'avoir annule, telle que la même porte la rend. */
const ANNULEE: FactureHonorairesDossier = {
  ...FACTURE,
  id: "f0",
  statut: "annulee",
  annuleeLe: "2026-12-20",
};

const Page = (Route as unknown as { options: { component: () => ReactNode } }).options.component;

/** La base : ce que le client peut retenir, et le calcul quand il retient (exemple du total 849,470). */
function reponseDeLaBase(input: { regle: string; retenues: { code: string }[] }) {
  const retenu = input.retenues.length > 0;
  return {
    regle: input.regle,
    argent: retenu ? "824.016" : input.regle,
    retenues: retenu
      ? [{ code: "IR_3", famille: "ir", taux: "0.03", assiette: "848.470", montant: "25.454" }]
      : [],
    possibles: [
      { code: "IR_10", famille: "ir", taux: "0.10", libelle: "Dix", parDefaut: false },
      { code: "IR_3", famille: "ir", taux: "0.03", libelle: "Trois", parDefaut: true },
    ],
  };
}

function rendre() {
  appels.calculer.mockImplementation(async (i) => reponseDeLaBase(i as never));
  appels.facture.mockImplementation(async (id) => (id === "f0" ? ANNULEE : noteDuMonde()));
  afficher();
}

function afficher() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
}

async function ouvrirLeFormulaire() {
  rendre();
  fireEvent.click(await screen.findByText("cab.hono.facture.encaisser"));
  return screen.getByText("cab.hono.encaisser.valider").closest("button")!;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.assign(monde, { statut: "emise", reglee: false, brouillon: {} });
});

describe("le formulaire d'encaissement", () => {
  it("un double clic n'envoie qu'un encaissement, et le bouton se grise dès le premier", async () => {
    const bouton = await ouvrirLeFormulaire();
    const formulaire = bouton.closest("form")!;
    // Deux envois dans la même tâche, avant tout rendu : ce que fait un double clic.
    act(() => {
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(bouton.hasAttribute("disabled")).toBe(true);
    await act(async () => undefined);
    expect(appels.encaisser).toHaveBeenCalledTimes(1);
  });

  it("après un refus, le geste redevient possible", async () => {
    appels.encaisser.mockImplementationOnce(() =>
      Promise.reject(Object.assign(new Error("refus.honoraires.trop_percu"), {})),
    );
    const bouton = await ouvrirLeFormulaire();
    const formulaire = bouton.closest("form")!;
    await act(async () => {
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(bouton.hasAttribute("disabled")).toBe(false);
    await act(async () => {
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(appels.encaisser).toHaveBeenCalledTimes(2);
  });
});

describe("le PDF de la note", () => {
  it("émise : « Télécharger en PDF » enregistre le fichier au nom du numéro", async () => {
    rendre();
    fireEvent.click(await screen.findByText("cab.hono.facture.pdf"));
    await waitFor(() => expect(appels.enregistrer).toHaveBeenCalledTimes(1));
    expect(appels.enregistrer.mock.calls[0]![1]).toBe("H-2026-0003.pdf");
  });

  it("brouillon : pas de bouton", async () => {
    monde.statut = "brouillon";
    rendre();
    await screen.findByText("cab.hono.facture.emettre");
    expect(screen.queryByText("cab.hono.facture.pdf")).toBeNull();
  });
});

describe("après la recette du 4 décembre", () => {
  it("N-02 : un double clic sur « Émettre l'avoir » n'envoie qu'un avoir, et le bouton se grise", async () => {
    rendre();
    fireEvent.click(await screen.findByText("cab.hono.facture.avoir"));
    const bouton = screen.getByText("cab.hono.facture.avoir.confirmer").closest("button")!;
    act(() => {
      bouton.click();
      bouton.click();
    });
    expect(bouton.hasAttribute("disabled")).toBe(true);
    await act(async () => undefined);
    expect(appels.avoir).toHaveBeenCalledTimes(1);
  });

  it("N-01 : après un refus d'encaissement, la note est relue", async () => {
    appels.encaisser.mockImplementationOnce(() =>
      Promise.reject(new Error("refus.honoraires.encaissable")),
    );
    const bouton = await ouvrirLeFormulaire();
    const lectures = appels.facture.mock.calls.length;
    await act(async () => {
      bouton
        .closest("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await waitFor(() => expect(appels.facture.mock.calls.length).toBeGreaterThan(lectures));
  });

  it("au-delà du reste dû, l'écran le dit lui-même et rien ne part", async () => {
    const bouton = await ouvrirLeFormulaire();
    const champ = bouton
      .closest("form")!
      .querySelector<HTMLInputElement>("input[inputmode=decimal]")!;
    fireEvent.change(champ, { target: { value: "900" } });
    await act(async () => {
      bouton
        .closest("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(appels.encaisser).not.toHaveBeenCalled();
    expect(screen.getByText(/refus\.honoraires\.trop_percu/)).toBeTruthy();
    expect(bouton.closest("form")!.noValidate).toBe(true);
  });

  it("N-05 : un avoir s'intitule « Avoir », sans échéance", async () => {
    monde.statut = "avoir";
    rendre();
    expect(await screen.findByText(/cab\.hono\.facture\.titre\.avoir/)).toBeTruthy();
    expect(screen.queryByText(/cab\.hono\.facture\.echeance/)).toBeNull();
  });
});

describe("un geste définitif sur un brouillon se confirme", () => {
  it.each([
    ["cab.hono.facture.emettre", "emettre"],
    ["cab.hono.facture.supprimer", "supprimerBrouillon"],
  ] as const)("%s : le premier clic demande, il ne fait pas", async (libelle, porte) => {
    monde.statut = "brouillon";
    // Une boîte du navigateur vaudrait confirmation : la personne y répond « non ».
    const boite = vi.fn(() => false);
    vi.stubGlobal("confirm", boite);
    try {
      rendre();
      const bouton = (await screen.findByText(libelle)).closest("button")!;
      expect(bouton.disabled).toBe(false);
      const avant = screen.getAllByRole("button").length;
      await act(async () => void fireEvent.click(bouton));
      expect(appels[porte]).not.toHaveBeenCalled();
      // Et la question est posée : une boîte, ou de nouveaux boutons à l'écran.
      expect(boite.mock.calls.length + screen.getAllByRole("button").length).toBeGreaterThan(avant);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("un brouillon s'enregistre", () => {
  it("pas avec un prix qui ne se lit pas : le champ dit pourquoi", async () => {
    monde.statut = "brouillon";
    rendre();
    const bouton = (await screen.findByText("cab.hono.facture.enregistrer")).closest("button")!;
    const prix = screen.getByLabelText<HTMLInputElement>("cab.hono.col.pu");
    fireEvent.change(prix, { target: { value: "1.250,5" } });
    await act(async () => void fireEvent.click(bouton));
    expect(appels.modifier).not.toHaveBeenCalled();
    expect(prix.validationMessage).toBe("saisie.refus.illisible");
    fireEvent.change(prix, { target: { value: "1250,5" } });
    await act(async () => void fireEvent.click(bouton));
    expect(appels.modifier).toHaveBeenCalledWith(
      expect.objectContaining({ lignes: [expect.objectContaining({ prixUnitaire: "1250.5" })] }),
    );
  });
});

describe("un avoir nomme la note qu'il annule", () => {
  it("le PDF porte son numéro et sa date", async () => {
    monde.statut = "avoir";
    rendre();
    fireEvent.click(await screen.findByText("cab.hono.facture.pdf"));
    await waitFor(() => expect(appels.pdf).toHaveBeenCalledTimes(1));
    const imprime = JSON.stringify(appels.pdf.mock.calls[0]![0]);
    expect(imprime).toContain("H-2026-0008");
    expect(imprime).toContain(ANNULEE.numero);
    expect(imprime).toContain("03/12/2026");
  });

  it("l'écran porte son numéro", async () => {
    monde.statut = "avoir";
    rendre();
    await screen.findByText("H-2026-0008");
    await waitFor(() => expect(document.body.textContent).toContain(ANNULEE.numero));
  });
});

describe("annuler une note déjà réglée", () => {
  const sommesDites = () => (document.body.textContent ?? "").split("300,000").length - 1;

  it("avant l'avoir, l'avertissement dit la somme déjà encaissée", async () => {
    monde.reglee = true;
    rendre();
    const bouton = await screen.findByText("cab.hono.facture.avoir");
    const avant = sommesDites();
    fireEvent.click(bouton);
    await screen.findByText("cab.hono.facture.avoir.confirmer");
    expect(sommesDites()).toBeGreaterThan(avant);
  });

  it("après l'avoir, la note annulée dit encore la somme reçue du client", async () => {
    Object.assign(monde, { statut: "annulee", reglee: true });
    rendre();
    await screen.findByText("cab.hono.statut.annulee");
    expect(sommesDites()).toBeGreaterThan(0);
  });
});

describe("la note qui ne se lit pas", () => {
  it("absente : l'écran le dit", async () => {
    appels.facture.mockImplementation(async () => null);
    afficher();
    expect(await screen.findByText("cab.hono.facture.introuvable")).toBeTruthy();
  });

  it("en panne : l'écran dit la panne, jamais que la note n'existe pas", async () => {
    appels.facture.mockImplementation(async () => Promise.reject(new Error("réseau coupé")));
    afficher();
    await waitFor(() => expect(appels.facture).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("common.loading")).toBeNull());
    expect(screen.queryByText("cab.hono.facture.introuvable")).toBeNull();
    expect(document.body.textContent).not.toBe("");
  });
});

describe("ce que le client a retenu", () => {
  it("la base propose le taux d'office, calcule, et l'argent reçu part avec la retenue", async () => {
    const bouton = await ouvrirLeFormulaire();
    fireEvent.click(await screen.findByLabelText("cab.hono.retenue"));
    expect(await screen.findByText("824,016 TND")).toBeTruthy();
    expect(screen.getByText("25,454 TND")).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>("cab.hono.retenue.source").value).toBe("IR_3");
    expect(screen.getByLabelText<HTMLInputElement>("cab.hono.retenue.assiette").value).toBe(
      "848,470",
    );
    await act(async () => void fireEvent.submit(bouton.closest("form")!));
    expect(appels.encaisser.mock.calls[0]![0]).toMatchObject({
      montant: "824.016",
      retenues: [{ code: "IR_3", assiette: "848.470" }],
      certificat: null,
    });
  });

  it("l'assiette se vide pour en taper une autre, et reprend le calcul si on la quitte vide", async () => {
    await ouvrirLeFormulaire();
    fireEvent.click(await screen.findByLabelText("cab.hono.retenue"));
    await screen.findByText("824,016 TND");
    const assiette = () => screen.getByLabelText<HTMLInputElement>("cab.hono.retenue.assiette");
    fireEvent.change(assiette(), { target: { value: "" } });
    expect(assiette().value).toBe("");
    fireEvent.blur(assiette());
    expect(assiette().value).toBe("848,470");
    fireEvent.change(assiette(), { target: { value: "" } });
    // Aller lire un montant dans une autre fenêtre n'est pas quitter le champ.
    act(() => assiette().focus());
    fireEvent.blur(assiette());
    expect(assiette().value).toBe("");
    fireEvent.change(assiette(), { target: { value: "500" } });
    await waitFor(() =>
      expect(appels.calculer.mock.lastCall![0]).toMatchObject({
        retenues: [{ code: "IR_3", assiette: "500" }],
      }),
    );
  });

  it("l'assiette illisible reste telle que tapée, dit pourquoi, et l'encaissement ne part pas", async () => {
    const bouton = await ouvrirLeFormulaire();
    fireEvent.click(await screen.findByLabelText("cab.hono.retenue"));
    await screen.findByText("824,016 TND");
    const assiette = () => screen.getByLabelText<HTMLInputElement>("cab.hono.retenue.assiette");
    fireEvent.change(assiette(), { target: { value: "1.250,5" } });
    fireEvent.blur(assiette());
    expect(assiette().value).toBe("1.250,5");
    await waitFor(() => expect(bouton.disabled).toBe(false));
    await act(async () => void fireEvent.submit(bouton.closest("form")!));
    expect(appels.encaisser).not.toHaveBeenCalled();
    expect(assiette().validationMessage).toBe("saisie.refus.illisible");
    // La retenue décochée puis recochée repart du calcul, sans champ vide.
    fireEvent.click(screen.getByLabelText("cab.hono.retenue"));
    fireEvent.click(screen.getByLabelText("cab.hono.retenue"));
    expect(assiette().value).toBe("848,470");
    fireEvent.change(assiette(), { target: { value: "500,5" } });
    await waitFor(() =>
      expect(appels.calculer.mock.lastCall![0]).toMatchObject({
        retenues: [{ code: "IR_3", assiette: "500.5" }],
      }),
    );
    await waitFor(() => expect(bouton.disabled).toBe(false));
    await act(async () => void fireEvent.submit(bouton.closest("form")!));
    expect(appels.encaisser).toHaveBeenCalledTimes(1);
  });

  it("aucune retenue possible : le formulaire n'en parle pas", async () => {
    rendre();
    appels.calculer.mockResolvedValue({
      regle: "849.470",
      argent: "849.470",
      retenues: [],
      possibles: [],
    });
    fireEvent.click(await screen.findByText("cab.hono.facture.encaisser"));
    await waitFor(() => expect(appels.calculer).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByLabelText("cab.hono.retenue")).toBeNull();
  });

  it("la note soldée attend son certificat, qui s'enregistre ensuite", async () => {
    rendre();
    appels.facture.mockResolvedValue({
      ...FACTURE,
      statut: "payee",
      encaisse: "824.016",
      retenu: "25.454",
      reste: "0.000",
      certificatAttendu: true,
      encaissements: [
        {
          ...REGLEE.encaissements[0]!,
          montant: "824.016",
          retenues: [{ famille: "ir", taux: "0.0300", assiette: "848.470", montant: "25.454" }],
        },
      ],
    });
    expect(await screen.findByText(/statut\.payee · cab\.hono\.certificat\.attendu/)).toBeTruthy();
    fireEvent.click(screen.getByText("cab.hono.certificat.enregistrer"));
    fireEvent.change(screen.getByLabelText("cab.hono.certificat.reference"), {
      target: { value: "C-12" },
    });
    const envoi = screen.getAllByText("cab.hono.certificat.enregistrer").at(-1)!;
    await act(async () => void fireEvent.submit(envoi.closest("form")!));
    expect(appels.certificat.mock.calls[0]![0]).toMatchObject({
      encaissementId: "e0",
      reference: "C-12",
    });
  });
});

describe("l'argent d'une note annulée", () => {
  it("se rend depuis la note, une fois", async () => {
    Object.assign(monde, { statut: "annulee", reglee: true });
    rendre();
    fireEvent.click(await screen.findByText("cab.hono.rendre"));
    const formulaire = screen.getByText(/cab\.hono\.rendre\.titre/).closest("form")!;
    act(() => {
      fireEvent.submit(formulaire);
      fireEvent.submit(formulaire);
    });
    await act(async () => undefined);
    expect(appels.rendre).toHaveBeenCalledTimes(1);
    expect(appels.rendre.mock.calls[0]![0]).toMatchObject({ factureId: "f1", montant: "300.000" });
    expect(appels.calculer).not.toHaveBeenCalled();
  });
});

describe("ce qui manque au brouillon", () => {
  it("se lit à l'écran, et « Émettre » attend", async () => {
    monde.statut = "brouillon";
    monde.brouillon = { manques: [{ cle: "refus.honoraires.adresse_client", bloque: true }] };
    rendre();
    expect(await screen.findByText("refus.honoraires.adresse_client")).toBeTruthy();
    expect(screen.getByText("cab.hono.facture.emettre").closest("button")!.disabled).toBe(true);
  });

  it("un simple avertissement ne retient pas l'émission", async () => {
    monde.statut = "brouillon";
    monde.brouillon = { manques: [{ cle: "cab.hono.verif.adresse.manque", bloque: false }] };
    rendre();
    expect(await screen.findByText("cab.hono.verif.adresse.manque")).toBeTruthy();
    expect(screen.getByText("cab.hono.facture.emettre").closest("button")!.disabled).toBe(false);
  });

  it("ce que le client est s'enregistre avec le brouillon", async () => {
    monde.statut = "brouillon";
    rendre();
    fireEvent.change(await screen.findByLabelText("cab.hono.client.statut"), {
      target: { value: "particulier" },
    });
    await act(async () => void fireEvent.click(screen.getByText("cab.hono.facture.enregistrer")));
    expect(appels.qualifier.mock.calls[0]![0]).toMatchObject({
      clientTenantId: "pme-1",
      statut: "particulier",
    });
    expect(appels.modifier).toHaveBeenCalledTimes(1);
  });
});
