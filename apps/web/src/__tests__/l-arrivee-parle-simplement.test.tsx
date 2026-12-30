// @vitest-environment jsdom
/**
 * L'arrivée parle simplement (recette du 11 novembre 2026, lot 4).
 *
 *   4.1  « Vos espaces » : trois cartes (Société, Comptabilité, Tour), sans
 *        bandeau « Référentiel non ratifié » ni fiche technique (rôle,
 *        validation, juridiction, devise). Le pays se dit en mots.
 *   4.3  La bienvenue ne promet le forfait et l'invitation de la comptabilité
 *        qu'au propriétaire principal d'une société qui paie seule.
 *
 * Et l'entrée du 29 décembre 2026 : la bienvenue d'un compte sans société, la
 * carte fiscale qui remplit la fiche, la société créée qui ouvre l'accueil.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const monde = vi.hoisted(() => ({
  operateur: false,
  orgs: [] as unknown[],
  forfait: null as null | { titulaire: boolean; pris_en_charge_par: string | null },
  matricule: "1234567A/A/M/000" as string | null,
  invitation: null as null | { statut: string; email: string; envoyeeLe: string },
  invitationsRecues: [] as unknown[],
  offres: [] as unknown[],
}));
const appels = vi.hoisted(() => ({
  creer: vi.fn(async (..._a: unknown[]) => "org-1"),
  inviter: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({
    email: "",
    jeton: "j",
    lien: null,
  })),
  pack: vi.fn(async () => ({
    ratified: false,
    jurisdiction: "TN",
    version: "1",
    effectiveFrom: "",
  })),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    setLocale: () => undefined,
  }),
  LOCALES: ["fr", "en", "ar"],
  LOCALE_NAMES: { fr: "Français", en: "English", ar: "العربية" },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useSearch: () => recherche.valeur,
  }),
  Link: ({ children, to }: { children?: ReactNode; to?: string }) => <a href={to}>{children}</a>,
  useNavigate: () => nav.aller,
  useSearch: () => ({ etape: etapeDeLaSuite.valeur }),
}));
vi.mock("@/components/malica/InvitationsPourMoi", () => ({ InvitationsPourMoi: () => null }));
vi.mock("@/components/malica/LanguageSwitcher", () => ({ LanguageSwitcher: () => null }));
vi.mock("@/components/malica/mon-espace-parti", () => ({ LienMonEspaceParti: () => null }));
vi.mock("@/components/malica/se-deconnecter", () => ({
  SeDeconnecter: () => <button type="button">app.signout</button>,
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    matricule: monde.matricule,
    orgName: "Atelier Samia",
    adresse: null,
    tenantId: "org-1",
    jurisdiction: "TN",
    forfait: { ligne: monde.forfait },
  }),
}));

const adresse = vi.hoisted(() => ({
  etat: {
    confirmee: false,
    adresse: "samia@essai.test" as string | null,
    rendue: null as string | null,
    attendue: true,
    bandeau: false,
    mot_de_passe: true,
  },
}));
const carte = vi.hoisted(() => ({ choisir: vi.fn(), lire: vi.fn(), deposer: vi.fn() }));
vi.mock("@/capabilities/files", async (original) => {
  const vrai = await original<{ files: object }>();
  return { ...vrai, files: { ...vrai.files, choisir: carte.choisir } };
});
vi.mock("@/lib/deposer-un-papier", async (original) => ({
  ...(await original<object>()),
  deposerUnPapier: carte.deposer,
}));

const nav = vi.hoisted(() => ({ aller: vi.fn() }));
const recherche = vi.hoisted(() => ({ valeur: {} as Record<string, unknown> }));
const arrivee = vi.hoisted(() => ({ marquer: vi.fn(async (..._a: unknown[]) => true) }));
const saisie = vi.hoisted(() => ({ definir: vi.fn(async (..._a: unknown[]) => ({})) }));
const etapeDeLaSuite = vi.hoisted(() => ({
  valeur: "forfait" as "forfait" | "comptabilite" | "telephone",
}));

const INDICATIFS = vi.hoisted(() => [
  {
    pays: "TN",
    indicatif: "216",
    prefixeNational: null,
    groupes: [2, 3, 3],
    exemple: "20 123 456",
    zone: null,
  },
  {
    pays: "FR",
    indicatif: "33",
    prefixeNational: "0",
    groupes: [1, 2, 2, 2, 2],
    exemple: "6 12 34 56 78",
    zone: null,
  },
  {
    pays: "SN",
    indicatif: "221",
    prefixeNational: null,
    groupes: [2, 3, 2, 2],
    exemple: "77 123 45 67",
    zone: "bceao",
  },
]);
/** La règle est en base : le double ne répond que pour les numéros de l'essai. */
const telephone = vi.hoisted(() => ({
  examiner: vi.fn(async (pays: string, saisie: string) => {
    const sans = { indicatif: null, min: null, max: null, exemple: null };
    const chiffres = saisie.replace(/\D/g, "");
    if (pays === "TN" && chiffres === "20123456")
      return { raison: null, e164: "+21620123456", ...sans };
    if (pays === "FR" && chiffres === "33612345678")
      return { raison: null, e164: "+33612345678", ...sans };
    return { raison: "longueur", e164: null, ...sans, min: 8, max: 8 };
  }),
}));

const vide = async () => [];
const depot = (m: Record<string, unknown>) => new Proxy(m, { get: (c, n: string) => c[n] ?? vide });
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () =>
    new Proxy(
      {
        identity: depot({
          listMyOrganizations: async () => monde.orgs,
          createOrganization: appels.creer,
          inviterMaComptabilite: appels.inviter,
          definirOrganisation: saisie.definir,
          invitationDeMaComptabilite: async () => monde.invitation,
          monCabinet: async () => null,
          marquerMonArriveeVue: arrivee.marquer,
        }),
        auth: depot({ adresse: async () => adresse.etat }),
        malica: depot({ lireCarte: carte.lire }),
        tour: depot({ suisJePlateforme: async () => monde.operateur }),
        collab: depot({ invitationsPourMoi: async () => monde.invitationsRecues }),
        facturation: depot({
          mesOffres: async () => monde.offres,
          maDescente: async () => null,
          monteeDevis: async () => null,
        }),
        referential: depot({
          activePack: appels.pack,
          juridictions: async () => [{ jurisdiction: "TN", currency: "TND" }],
          indicatifsTelephoniques: async () => INDICATIFS,
          examinerTelephone: telephone.examiner,
        }),
      } as Record<string, unknown>,
      { get: (c, n: string) => c[n] ?? depot({}) },
    ),
}));

import { Route as RouteBienvenue } from "@/routes/_authenticated/pme.bienvenue";
import { Route as RouteOffice } from "@/routes/_authenticated/office";
import { Route as RouteOnboarding } from "@/routes/_authenticated/onboarding";
import { ecouterLInvitationAInstaller } from "@/capabilities/installation-pwa";
import { Route as RouteSuite } from "@/routes/_authenticated/pme.suite";

const composant = (route: unknown) =>
  (route as { options: { component: () => ReactNode } }).options.component;

function rendre(Page: () => ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
}

const SOCIETE = {
  id: "pme-1",
  name: "Atelier Samia",
  kind: "pme",
  legalId: null,
  jurisdiction: "TN",
  currency: "TND",
  validationMode: "mandate",
  role: "dirigeant",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  recherche.valeur = {};
  window.sessionStorage.clear();
  Object.assign(monde, {
    operateur: false,
    orgs: [],
    forfait: null,
    matricule: "1234567A/A/M/000",
    invitation: null,
    invitationsRecues: [],
  });
});

describe("4.1 — vos espaces : Société, Comptabilité, Tour", () => {
  it("un compte sans organisation (un opérateur) voit les deux cartes à créer, sans bandeau technique", async () => {
    monde.operateur = true;
    rendre(composant(RouteOffice));
    await screen.findByText("espaces.societe");
    expect(screen.getAllByText("espaces.creer")).toHaveLength(2);
    expect(appels.pack).not.toHaveBeenCalled();
  });

  // 22 novembre 2026 : un compte neuf, sans invitation reçue, entre directement dans la
  // création de sa société.
  it("un compte neuf sans invitation entre directement dans la création de sa société", async () => {
    rendre(composant(RouteOffice));
    await waitFor(() =>
      expect(nav.aller).toHaveBeenCalledWith({ to: "/onboarding", replace: true }),
    );
  });

  // Pilote, 23 novembre 2026 : juste après la création, la liste en cache était encore
  // vide ; l'écran renvoyait à la création au lieu d'entrer dans la société.
  it("juste après la création, une liste en cache vide ne renvoie pas à la création", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(["tour-suis-je"], false);
    client.setQueryData(["invitations-pour-moi"], []);
    client.setQueryData(["my-organizations"], []);
    await client.invalidateQueries({ queryKey: ["my-organizations"] });
    monde.orgs = [SOCIETE];
    const Page = composant(RouteOffice);
    render(
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(nav.aller).toHaveBeenCalledWith({ to: "/pme" }));
    expect(nav.aller).not.toHaveBeenCalledWith({ to: "/onboarding", replace: true });
  });

  // Recette D du 3 décembre 2026 (D-05) : la dirigeante d'une société, invitée comme
  // collaboratrice d'un cabinet, était renvoyée dans sa société sans jamais voir l'invitation.
  it("une dirigeante invitée par un cabinet reste ici pour lire son invitation", async () => {
    monde.orgs = [SOCIETE];
    monde.invitationsRecues = [
      { id: "inv-1", organisation: "Cabinet Gamma", role: "collaborateur" },
    ];
    rendre(composant(RouteOffice));
    await screen.findByText("espaces.societe");
    await new Promise((r) => setTimeout(r, 50));
    expect(nav.aller).not.toHaveBeenCalledWith({ to: "/pme" });
  });

  it("sans invitation, la dirigeante d'une seule société entre dans sa société", async () => {
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOffice));
    await waitFor(() => expect(nav.aller).toHaveBeenCalledWith({ to: "/pme" }));
  });

  it("ni rôle, ni mode de validation, ni juridiction : trois cartes, peu de texte", async () => {
    monde.operateur = true;
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOffice));
    await screen.findByText("espaces.societe");
    expect(screen.queryByText("mandate")).toBeNull();
  });

  it("la carte Société dit combien de sociétés, et toute la carte mène à l'espace", async () => {
    monde.operateur = true;
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOffice));
    const n = await screen.findByText(/^espaces\.societes/);
    expect(n.closest("a")?.getAttribute("href")).toBe("/pme");
    expect(screen.getByText("AS")).toBeTruthy();
  });

  // Décision du dirigeant, 6 décembre 2026 : trois espaces, la tour aux seuls opérateurs.
  it("un client voit la Société et la Comptabilité à créer, jamais la tour", async () => {
    monde.orgs = [SOCIETE];
    monde.invitationsRecues = [
      { id: "inv-1", organisation: "Cabinet Gamma", role: "collaborateur" },
    ];
    rendre(composant(RouteOffice));
    await screen.findByText(/^espaces\.societes/);
    const compta = screen.getByText("espaces.comptabilite");
    expect(compta.closest("a")?.getAttribute("href")).toBe("/onboarding");
    expect(screen.getByText("espaces.pasEncore")).toBeTruthy();
    expect(screen.queryByText("espaces.tour")).toBeNull();
  });

  it("un opérateur voit la tour en troisième carte", async () => {
    monde.operateur = true;
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOffice));
    const tour = await screen.findByText("espaces.tour");
    expect(tour.closest("a")?.getAttribute("href")).toBe("/tour");
    expect(screen.getByText("espaces.comptabilite")).toBeTruthy();
  });

  it("à la création, le pays se dit en mots, et la devise de son référentiel", async () => {
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOnboarding));
    const option = await screen.findByText(/arrivee\.societe\.juridiction/);
    expect(option.textContent).toContain("Tunisie");
    expect(option.textContent).toContain("TND");
  });
});

describe("la bienvenue d'un compte sans société", () => {
  const sansCarte = () =>
    fireEvent.click(screen.getByRole("button", { name: "arrivee.bienvenue.sansCarte" }));

  it("salue, propose de photographier la carte, et mène à la fiche vide sans elle", async () => {
    rendre(composant(RouteOnboarding));
    expect(
      await screen.findByRole("button", { name: "arrivee.bienvenue.photographier" }),
    ).toBeTruthy();
    expect(screen.queryByLabelText("onboarding.name")).toBeNull();
    sansCarte();
    expect((screen.getByLabelText("onboarding.name") as HTMLInputElement).value).toBe("");
    expect(await screen.findByText("arrivee.societe.titre")).toBeTruthy();
  });

  it("dit l'adresse du compte, avec « Modifier », tant qu'elle peut se corriger", async () => {
    rendre(composant(RouteOnboarding));
    expect(await screen.findByText("samia@essai.test")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "adresse.modifier" }));
    expect(screen.getByText("adresse.changer.titre")).toBeTruthy();
  });

  it("une comptabilité se crée depuis la bienvenue", async () => {
    rendre(composant(RouteOnboarding));
    expect(
      (await screen.findByText("arrivee.bienvenue.comptable")).closest("a")?.getAttribute("href"),
    ).toBe("/onboarding");
  });

  it("un compte qui a déjà une organisation va droit à la fiche", async () => {
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOnboarding));
    expect(await screen.findByText(/arrivee\.societe\.juridiction/)).toBeTruthy();
    expect(screen.queryByText("arrivee.bienvenue.photographier")).toBeNull();
  });

  // Recette du 3 décembre 2026 (A-03) : un compte sans société arrivait ici sans aucun moyen de
  // se déconnecter. Sur un poste partagé, la session restait ouverte.
  it("on peut toujours partir : dès la bienvenue, par « Modifier », et depuis la fiche", async () => {
    adresse.etat = { ...adresse.etat, confirmee: true };
    rendre(composant(RouteOnboarding));
    expect(await screen.findByRole("button", { name: "app.signout" })).toBeTruthy();
    sansCarte();
    expect(screen.getByRole("button", { name: "app.signout" })).toBeTruthy();
    cleanup();
    adresse.etat = { ...adresse.etat, confirmee: false };
    rendre(composant(RouteOnboarding));
    fireEvent.click(await screen.findByRole("button", { name: "adresse.modifier" }));
    expect(screen.getByRole("button", { name: "app.signout" })).toBeTruthy();
  });
});

describe("la carte remplit la société, la personne confirme", () => {
  const PRIS = { blob: new Blob(["%PDF-1.7"]), source: "import" };
  const importer = async () => {
    rendre(composant(RouteOnboarding));
    const bouton = await screen.findByRole("button", { name: "arrivee.bienvenue.importer" });
    await waitFor(() => expect((bouton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(bouton);
  };

  it("lue : le nom et le matricule sont là, rien n'est créé avant « C'est bien moi », puis la carte se range", async () => {
    carte.choisir.mockResolvedValue([PRIS]);
    carte.lire.mockResolvedValue({
      carte: { raison_sociale: "Atelier Samia", matricule_fiscal: "1234567A/M/000" },
    });
    await importer();
    expect(await screen.findByText("arrivee.societe.lue")).toBeTruthy();
    // La lecture d'une carte n'exige pas de société : il n'y en a pas encore.
    expect(carte.lire).toHaveBeenCalledWith({ jurisdiction: "TN", fichier: PRIS.blob });
    expect((screen.getByLabelText("onboarding.name") as HTMLInputElement).value).toBe(
      "Atelier Samia",
    );
    expect(appels.creer).not.toHaveBeenCalled();
    fireEvent.change(await telephoneDeLaSociete(), { target: { value: "20123456" } });
    await screen.findByText("+21620123456");
    fireEvent.click(screen.getByRole("button", { name: "arrivee.societe.confirmer" }));
    await waitFor(() => expect(nav.aller).toHaveBeenCalledWith({ to: "/pme" }));
    expect(appels.creer.mock.calls[0]![0]).toMatchObject({ kind: "pme", name: "Atelier Samia" });
    await waitFor(() =>
      expect(carte.deposer).toHaveBeenCalledWith(
        PRIS,
        expect.objectContaining({
          tenantId: "org-1",
          documentKind: "carte_identification_fiscale",
        }),
      ),
    );
  });

  it("illisible : l'écran le dit et garde les deux chemins", async () => {
    carte.choisir.mockResolvedValue([PRIS]);
    carte.lire.mockResolvedValue({ carte: { raison_sociale: null, matricule_fiscal: null } });
    await importer();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("button", { name: "arrivee.bienvenue.sansCarte" })).toBeTruthy();
    expect(appels.creer).not.toHaveBeenCalled();
  });
});

/** Le champ du téléphone, une fois le pays de la juridiction choisi d'office. */
const telephoneDeLaSociete = async () => {
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: /onboarding\.telephone\.choisirPays/ }).dataset["pays"],
    ).toBe("TN"),
  );
  return screen.getByLabelText("onboarding.telephone") as HTMLInputElement;
};

describe("la société créée ouvre l'accueil", () => {
  const remplir = async () => {
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOnboarding));
    await screen.findByText(/arrivee\.societe\.juridiction/);
    fireEvent.change(screen.getByLabelText("onboarding.name"), {
      target: { value: "Atelier Samia" },
    });
    fireEvent.change(screen.getByLabelText(/pme\.recu\.matricule/), {
      target: { value: "1234567A/M/000" },
    });
    fireEvent.change(await telephoneDeLaSociete(), { target: { value: "20123456" } });
    await screen.findByText("+21620123456");
  };

  it("la société naît en mandat, devient celle de l'en-tête, l'arrivée est vue, et l'accueil s'ouvre", async () => {
    await remplir();
    fireEvent.click(screen.getByRole("button", { name: "arrivee.continuer" }));
    await waitFor(() => expect(nav.aller).toHaveBeenCalledWith({ to: "/pme" }));
    expect(carte.deposer).not.toHaveBeenCalled();
    const saisie = appels.creer.mock.calls[0]![0] as Record<string, unknown>;
    expect(saisie).toMatchObject({
      kind: "pme",
      name: "Atelier Samia",
      legalId: "1234567A/M/000",
      validationMode: "mandate",
      currency: "TND",
      telephone: { pays: "TN", saisie: "20123456" },
    });
    expect(arrivee.marquer).toHaveBeenCalledTimes(1);
    expect(appels.inviter).not.toHaveBeenCalled();
  });

  it("l'identifiant RNE, facultatif, s'écrit collé et en majuscule", async () => {
    await remplir();
    const champ = screen.getByLabelText(/onboarding\.identifiantUnique/) as HTMLInputElement;
    fireEvent.change(champ, { target: { value: "1958330 v" } });
    expect(champ.value).toBe("1958330V");
    fireEvent.click(screen.getByRole("button", { name: "arrivee.continuer" }));
    await waitFor(() => expect(appels.creer).toHaveBeenCalled());
    const saisie = appels.creer.mock.calls[0]![0] as Record<string, unknown>;
    expect(saisie["identifiantUnique"]).toBe("1958330V");
  });

  it("un refus à la création s'annonce au lecteur d'écran (re-test F-20)", async () => {
    appels.creer.mockRejectedValueOnce(new Error("refus.societe.matricule_archive"));
    await remplir();
    fireEvent.click(screen.getByRole("button", { name: "arrivee.continuer" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(nav.aller).not.toHaveBeenCalled();
  });

  it("une comptabilité créée entre par le choix des espaces", async () => {
    recherche.valeur = { nature: "cabinet" };
    await remplir();
    expect(screen.getByText("arrivee.compta.titre")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "arrivee.continuer" }));
    await waitFor(() => expect(nav.aller).toHaveBeenCalledWith({ to: "/office" }));
    expect(appels.creer.mock.calls[0]![0]).toMatchObject({ kind: "cabinet" });
    expect(arrivee.marquer).not.toHaveBeenCalled();
  });

  it("une comptabilité créée depuis une invitation revient à l'invitation (11 déc. 2026)", async () => {
    recherche.valeur = { nature: "cabinet", suite: "/invitation" };
    await remplir();
    fireEvent.click(screen.getByRole("button", { name: "arrivee.continuer" }));
    await waitFor(() => expect(nav.aller).toHaveBeenCalledWith({ to: "/invitation" }));
    expect(appels.creer.mock.calls[0]![0]).toMatchObject({ kind: "cabinet" });
  });
});

describe("le téléphone de la société, exigé avec son indicatif (21 décembre 2026)", () => {
  it("le pays de la juridiction est choisi, les chiffres se regroupent, le format international se dit", async () => {
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOnboarding));
    const champ = await telephoneDeLaSociete();
    fireEvent.change(champ, { target: { value: "20123456" } });
    expect(champ.value).toBe("20 123 456");
    expect(await screen.findByText("+21620123456")).toBeTruthy();
    expect(screen.getByRole("img", { name: "onboarding.telephone.valide" })).toBeTruthy();
  });

  it("un numéro collé au format international choisit le pays de son indicatif", async () => {
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOnboarding));
    const champ = await telephoneDeLaSociete();
    fireEvent.change(champ, { target: { value: "+33 6 12 34 56 78" } });
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /onboarding\.telephone\.choisirPays/ }).dataset["pays"],
      ).toBe("FR"),
    );
    expect(champ.value).toBe("6 12 34 56 78");
  });

  it("sans téléphone, « Continuer » ne crée rien et le dit sous le champ", async () => {
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOnboarding));
    await telephoneDeLaSociete();
    fireEvent.change(screen.getByLabelText("onboarding.name"), {
      target: { value: "Atelier Samia" },
    });
    fireEvent.click(screen.getByRole("button", { name: "arrivee.continuer" }));
    expect((await screen.findByRole("alert")).textContent).toContain("refus.telephone.requis");
    expect(appels.creer).not.toHaveBeenCalled();
  });

  it("la liste des pays met la juridiction d'abord, puis la zone BCEAO, puis les autres", async () => {
    monde.orgs = [SOCIETE];
    rendre(composant(RouteOnboarding));
    await telephoneDeLaSociete();
    fireEvent.click(screen.getByRole("button", { name: /onboarding\.telephone\.choisirPays/ }));
    const groupes = [...screen.getByRole("listbox").querySelectorAll('[role="group"]')].map((g) =>
      g.getAttribute("aria-label"),
    );
    expect(groupes).toEqual([
      "onboarding.telephone.groupe.juridiction",
      "onboarding.telephone.groupe.bceao",
      "onboarding.telephone.groupe.autres",
    ]);
    fireEvent.click(screen.getByRole("option", { name: /\+33/ }));
    expect(
      screen.getByRole("button", { name: /onboarding\.telephone\.choisirPays/ }).dataset["pays"],
    ).toBe("FR");
  });
});

describe("4.3 — la bienvenue ne promet que ce qu'on peut faire", () => {
  it("au propriétaire principal qui paie seul : la suite est promise", () => {
    monde.forfait = { titulaire: true, pris_en_charge_par: null };
    rendre(composant(RouteBienvenue));
    expect(screen.getByText("pme.bienvenue.pied")).toBeTruthy();
  });

  it("à un dirigeant dont la comptabilité a choisi l'abonnement : rien n'est promis", () => {
    monde.forfait = { titulaire: true, pris_en_charge_par: "Compta Trabelsi" };
    rendre(composant(RouteBienvenue));
    expect(screen.queryByText("pme.bienvenue.pied")).toBeNull();
  });

  it("à un co-propriétaire : rien n'est promis", () => {
    monde.forfait = { titulaire: false, pris_en_charge_par: null };
    rendre(composant(RouteBienvenue));
    expect(screen.queryByText("pme.bienvenue.pied")).toBeNull();
  });
});

describe("le matricule fiscal : l'écran ne dit « voici » que ce qu'il montre", () => {
  // Recette du 14 novembre 2026, point 3 : « Voici votre matricule fiscal » au-dessus d'un « — ».
  it("un matricule lu s'annonce comme tel", () => {
    rendre(composant(RouteBienvenue));
    expect(screen.getByText("pme.bienvenue.ditTitre")).toBeTruthy();
    expect(screen.queryByText("pme.bienvenue.ditSansMatricule")).toBeNull();
  });

  it("sans matricule, l'écran ne prétend pas en montrer un", () => {
    monde.matricule = null;
    rendre(composant(RouteBienvenue));
    expect(screen.queryByText("pme.bienvenue.ditTitre")).toBeNull();
    expect(screen.getByText("pme.bienvenue.ditSansMatricule")).toBeTruthy();
  });
});

describe("UX-06 / ONB-30 — l'arrivée vue s'écrit sur le compte, par chaque sortie", () => {
  const sorties = [
    ["c'est exact", { name: "pme.bienvenue.exact" }],
    ["corriger", { name: "pme.bienvenue.corriger" }],
    ["la flèche de retour", { name: "pme.regler.retour" }],
  ] as const;
  for (const [nom, bouton] of sorties) {
    it(`${nom} l'écrit une fois sur le serveur, jamais dans le stockage de l'appareil`, async () => {
      window.localStorage.clear();
      rendre(composant(RouteBienvenue));
      fireEvent.click(screen.getByRole("button", bouton));
      await waitFor(() => expect(arrivee.marquer).toHaveBeenCalledTimes(1));
      expect(window.localStorage.length).toBe(0);
    });
  }
});

describe("C1 — « C'est exact » mène à l'offre, puis à la comptabilité et au téléphone", () => {
  // L'écran de l'offre se charge à la demande : sa première compilation, sur une machine chargée,
  // dépasse la seconde d'attente d'une épreuve. On la fait avant.
  beforeAll(async () => {
    await import("@/components/malica/abonnement-pilote");
  });

  // Recette du 14 novembre 2026 : « C'est exact — commencer » ouvrait « Ajouter des pièces ».
  it("qui promet la suite va d'abord au forfait et à la comptabilité", () => {
    monde.forfait = { titulaire: true, pris_en_charge_par: null };
    rendre(composant(RouteBienvenue));
    fireEvent.click(screen.getByRole("button", { name: "pme.bienvenue.exact" }));
    expect(nav.aller).toHaveBeenCalledWith({ to: "/pme/suite" });
  });

  it("les autres entrent directement par « Ajouter des pièces »", () => {
    monde.forfait = { titulaire: false, pris_en_charge_par: null };
    rendre(composant(RouteBienvenue));
    fireEvent.click(screen.getByRole("button", { name: "pme.bienvenue.exact" }));
    expect(nav.aller).toHaveBeenCalledWith({ to: "/pme/capturer" });
  });

  it("l'offre se garde d'un geste, puis la comptabilité", async () => {
    etapeDeLaSuite.valeur = "forfait";
    rendre(composant(RouteSuite));
    fireEvent.click(await screen.findByRole("button", { name: "arrivee.continuer" }));
    expect(nav.aller).toHaveBeenCalledWith({ to: "/pme/suite", search: { etape: "comptabilite" } });
    // L'étape « Votre offre » marque l'arrivée en cours : le paiement y ramènera.
    expect(window.sessionStorage.getItem("malica.arrivee-en-cours")).toBe("1");
  });

  it("les offres se choisissent dans l'étape ; celle du site est signalée, jamais choisie d'avance (11 déc. 2026)", async () => {
    etapeDeLaSuite.valeur = "forfait";
    monde.forfait = { titulaire: true, pris_en_charge_par: null };
    const offre = (code: string, courant = false) => ({
      code,
      libelle: code,
      courant,
      empechement: null,
      prix_mensuel_ht: "19.000",
      prix_ttc: "23.610",
      lectures_par_organisation: 70,
      lectures_incluses: 70,
      sieges_inclus: 0,
      organisations_incluses: 1,
    });
    monde.offres = [offre("basic", true), offre("solo"), offre("team")];
    window.sessionStorage.setItem("malica.offre-du-site", "solo");
    const { container } = rendre(composant(RouteSuite));
    const coche = (code: string) =>
      container.querySelector(`[data-offre="${code}"]`)?.getAttribute("aria-checked");
    await waitFor(() => expect(coche("basic")).toBe("true"));
    expect(coche("solo")).toBe("false");
    expect(container.querySelector('[data-offre="solo"]')?.textContent).toContain(
      "arrivee.offre.site",
    );
    // La personne choisit elle-même : alors seulement le paiement se propose.
    fireEvent.click(container.querySelector('[data-offre="solo"]')!);
    expect(coche("solo")).toBe("true");
    expect(await screen.findByRole("button", { name: /^arrivee\.payer\.bouton/ })).toBeTruthy();
    expect(appels.creer).not.toHaveBeenCalled();
    // L'offre en cours se reprend : « Continuer » la garde, et la suggestion s'oublie.
    fireEvent.click(container.querySelector('[data-offre="basic"]')!);
    fireEvent.click(screen.getByRole("button", { name: "arrivee.continuer" }));
    expect(window.sessionStorage.getItem("malica.offre-du-site")).toBeNull();
    monde.offres = [];
    monde.forfait = null;
  });

  it("la comptabilité invitée à la création ne se redemande pas", async () => {
    etapeDeLaSuite.valeur = "forfait";
    monde.invitation = {
      statut: "en_attente",
      email: "cabinet@exemple.tn",
      envoyeeLe: "2026-11-23T10:00:00Z",
    };
    rendre(composant(RouteSuite));
    const continuer = await screen.findByRole("button", { name: "arrivee.continuer" });
    await waitFor(() => {
      fireEvent.click(continuer);
      expect(nav.aller).toHaveBeenLastCalledWith({
        to: "/pme/suite",
        search: { etape: "telephone" },
      });
    });
  });

  it("à l'étape comptabilité : l'e-mail, et l'invitation part ; puis le téléphone", async () => {
    etapeDeLaSuite.valeur = "comptabilite";
    rendre(composant(RouteSuite));
    expect(screen.getByText("arrivee.compta.carte")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("arrivee.compta.email"), {
      target: { value: "cabinet@exemple.tn" },
    });
    fireEvent.click(screen.getByRole("button", { name: "arrivee.compta.envoyer" }));
    await waitFor(() =>
      expect(nav.aller).toHaveBeenCalledWith({ to: "/pme/suite", search: { etape: "telephone" } }),
    );
    expect(appels.inviter).toHaveBeenCalledWith("org-1", "cabinet@exemple.tn", "fr_ar");
    etapeDeLaSuite.valeur = "forfait";
  });

  it("« Plus tard » passe la comptabilité, sans rien envoyer", () => {
    etapeDeLaSuite.valeur = "comptabilite";
    rendre(composant(RouteSuite));
    fireEvent.click(screen.getByRole("button", { name: "arrivee.plusTard" }));
    expect(nav.aller).toHaveBeenCalledWith({ to: "/pme/suite", search: { etape: "telephone" } });
    expect(appels.inviter).not.toHaveBeenCalled();
    etapeDeLaSuite.valeur = "forfait";
  });

  it("une invitation refusée se dit, et l'écran reste", async () => {
    appels.inviter.mockRejectedValueOnce(new Error("refus"));
    etapeDeLaSuite.valeur = "comptabilite";
    rendre(composant(RouteSuite));
    fireEvent.change(screen.getByLabelText("arrivee.compta.email"), {
      target: { value: "cabinet@exemple.tn" },
    });
    fireEvent.click(screen.getByRole("button", { name: "arrivee.compta.envoyer" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(nav.aller).not.toHaveBeenCalled();
    etapeDeLaSuite.valeur = "forfait";
  });

  it("puis le téléphone : le web, Google Play et l'App Store « Bientôt », sans lien (maquette H)", () => {
    etapeDeLaSuite.valeur = "telephone";
    window.sessionStorage.setItem("malica.arrivee-en-cours", "1");
    const { container } = rendre(composant(RouteSuite));
    expect(screen.getAllByText("pme.suite.telephone").length).toBeGreaterThan(0);
    expect(screen.getByText("Google Play")).toBeTruthy();
    expect(screen.getByText("pme.suite.telephone.ios")).toBeTruthy();
    expect(screen.getAllByText("pme.suite.telephone.bientot")).toHaveLength(2);
    // Aucun magasin ne mène nulle part tant que sa fiche publique n'est pas ouverte.
    expect(container.querySelectorAll("[data-app] a, a[data-app]")).toHaveLength(0);
    // Sans annonce d'installation du navigateur, l'écran dit le chemin du menu.
    expect(screen.getByText("pme.suite.telephone.web.aide")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "pme.suite.telephone.continuer" }));
    expect(nav.aller).toHaveBeenCalledWith({ to: "/pme" });
    // La dernière étape : l'arrivée est finie.
    expect(window.sessionStorage.getItem("malica.arrivee-en-cours")).toBeNull();
    etapeDeLaSuite.valeur = "forfait";
  });

  it("le navigateur qui propose l'installation : le badge web l'ouvre d'un geste", async () => {
    const arret = ecouterLInvitationAInstaller();
    const prompt = vi.fn().mockResolvedValue(undefined);
    const annonce = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt,
    });
    window.dispatchEvent(annonce);
    expect(annonce.defaultPrevented).toBe(true);
    etapeDeLaSuite.valeur = "telephone";
    const { container } = rendre(composant(RouteSuite));
    const web = container.querySelector('button[data-app="web"]') as HTMLButtonElement;
    expect(web).toBeTruthy();
    expect(screen.queryByText("pme.suite.telephone.web.aide")).toBeNull();
    fireEvent.click(web);
    expect(prompt).toHaveBeenCalledTimes(1);
    // L'invitation ne sert qu'une fois : le badge redevient une simple porte.
    await waitFor(() => expect(container.querySelector('button[data-app="web"]')).toBeNull());
    arret();
    etapeDeLaSuite.valeur = "forfait";
  });
});

describe("le matricule se saisit une fois, et se confirme avec « C'est exact »", () => {
  it("sans matricule, « C'est exact » l'enregistre dans la société, puis entre", async () => {
    monde.matricule = null;
    monde.forfait = { titulaire: false, pris_en_charge_par: null };
    rendre(composant(RouteBienvenue));
    fireEvent.change(screen.getByLabelText(/pme\.bienvenue\.matricule\.saisir/), {
      target: { value: "1234567A/A/M/000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "pme.bienvenue.exact" }));
    await waitFor(() => expect(nav.aller).toHaveBeenCalledWith({ to: "/pme/capturer" }));
    expect(saisie.definir.mock.calls[0]![0]).toMatchObject({
      tenantId: "org-1",
      name: "Atelier Samia",
      legalId: "1234567A/A/M/000",
      jurisdiction: "TN",
    });
  });

  it("si l'enregistrement échoue, l'écran reste et le dit : rien n'est marqué vu", async () => {
    monde.matricule = null;
    saisie.definir.mockRejectedValueOnce(new Error("refus.identifiant.invalide"));
    rendre(composant(RouteBienvenue));
    fireEvent.change(screen.getByLabelText(/pme\.bienvenue\.matricule\.saisir/), {
      target: { value: "PAS-VALIDE" },
    });
    fireEvent.click(screen.getByRole("button", { name: "pme.bienvenue.exact" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(nav.aller).not.toHaveBeenCalled();
  });
});
