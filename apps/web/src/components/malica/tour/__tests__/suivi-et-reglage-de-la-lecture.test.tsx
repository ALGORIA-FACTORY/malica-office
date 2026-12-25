// @vitest-environment jsdom
/**
 * Tour › suivre et régler la lecture (maquette du 25 décembre 2026) : le suivi des lectures en trois onglets,
 * la dépense et les plafonds propres, les réponses de Malica, les réquisitions, les établissements.
 *
 * Rendus en français, en anglais et en arabe ; aucune clé de message brute ; l'écran transmet ce que la
 * personne a saisi et montre ce que la base rend. Données d'essai FICTIVES.
 */
import { MESSAGES } from "@malica/socle/messages";
import { remplirLeGabarit } from "@malica/socle/gabarit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const langue = vi.hoisted(() => ({ courante: "fr" as "fr" | "en" | "ar" }));

vi.mock("@/i18n", async () => {
  const { MESSAGES: M } = await import("@malica/socle/messages");
  const { remplirLeGabarit: remplir } = await import("@malica/socle/gabarit");
  return {
    useI18n: () => ({
      t: (cle: string, v?: Record<string, string | number>) =>
        remplir((M[langue.courante] as Record<string, string>)[cle] ?? cle, v ?? {}),
      locale: langue.courante,
      dir: langue.courante === "ar" ? "rtl" : "ltr",
    }),
    localeRangee: () => langue.courante,
  };
});
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, params }: { children: ReactNode; params?: { section?: string } }) => (
    <a href={`/tour/${params?.section ?? ""}`}>{children}</a>
  ),
}));

const m = vi.hoisted(() => ({
  tour: {
    lecturesEnAttente: vi.fn(),
    parcoursDUnePiece: vi.fn(),
    seuilsDeLecture: vi.fn(),
    reglerSeuilDeLecture: vi.fn(),
    chercherOrganisations: vi.fn(),
    depenseIaDuMois: vi.fn(),
    plafondsPropres: vi.fn(),
    reglerPlafondPropre: vi.fn(),
    retirerPlafondPropre: vi.fn(),
    qualiteDeLAssistant: vi.fn(),
    requisitions: vi.fn(),
    deposerRequisition: vi.fn(),
    signerRequisition: vi.fn(),
    servirRequisition: vi.fn(),
    etablissements: vi.fn(),
    fermerEtablissement: vi.fn(),
  },
  juger: vi.fn(),
  envoyer: vi.fn(),
  nouveau: vi.fn(),
  enregistrerUnFichier: vi.fn(),
  tours: [] as Array<Record<string, unknown>>,
  organisations: [] as Array<{ id: string; kind: string }>,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    tour: m.tour,
    conversations: { juger: m.juger },
    referential: {
      typesDeDocument: async () => [{ code: "facture", libelle: "Facture d'essai" }],
    },
  }),
}));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({
  enregistrerUnFichier: m.enregistrerUnFichier,
}));
vi.mock("@/hooks/use-mes-espaces", () => ({
  useMesEspaces: () => ({
    organisations: { isSuccess: true },
    pmeOrgs: m.organisations,
    cabinetOrgs: [],
  }),
}));
vi.mock("@/hooks/use-conversation-malica", () => ({
  useConversationMalica: () => ({
    tours: m.tours,
    enCours: false,
    envoyer: m.envoyer,
    nouveau: m.nouveau,
  }),
}));
vi.mock("@/components/malica/conversation-malica", () => ({
  ReponseDeMalica: ({ tour }: { tour: { contenu: string } }) => <p>{tour.contenu}</p>,
}));

import { chargerLaLangue } from "@/i18n/dictionnaires";
import { ErreurApi } from "@/lib/transport/erreurs";

import { LaDepenseDuMois, LesPlafondsPropres } from "../depense-des-modeles";
import { LesEtablissements } from "../etablissements";
import {
  JugerUneReponse,
  LaQualiteDesReponses,
  LesControlesAutomatiques,
} from "../juger-les-reponses";
import { LesRequisitions } from "../requisitions";
import { SECTIONS } from "../sections";
import { LeSuiviDesLectures } from "../suivi-des-lectures";

const ORG = { organisation_id: "org-1", nom: "Société d'essai SARL", matricule: "0000000A" };
const REQUISITION = {
  id: "req-1",
  societe: "Société d'essai SARL",
  autorite: "controle_fiscal",
  reference: "ESSAI-7",
  portee: "metadonnees",
  motif: "Demande écrite d'essai",
  ouverte_le: "2026-12-01T09:00:00.000Z",
  close_le: "2027-01-31T00:00:00.000Z",
  depose_par: "operateur-1@essai.local",
  depose_par_moi: false,
  approuve_par: null as string | null,
  approuve_le: null as string | null,
  expiree: false,
  servie_le: null as string | null,
};
const ETABLISSEMENT = {
  id: "etab-1",
  nom: "Siège",
  principal: true,
  ferme_le: null as string | null,
  motif: null as string | null,
  pieces_en_cours: 0,
};

const monter = (noeud: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {noeud}
    </QueryClientProvider>,
  );
const dit = (cle: string, v?: Record<string, string | number>) =>
  remplirLeGabarit((MESSAGES[langue.courante] as Record<string, string>)[cle] ?? cle, v ?? {});
const bouton = (cle: string) => screen.getByRole("button", { name: dit(cle) }) as HTMLButtonElement;
const saisir = (libelle: string, valeur: string) =>
  fireEvent.change(screen.getByLabelText(libelle), { target: { value: valeur } });
const choisirLaSociete = async () => {
  saisir(dit("tour.support.chercher"), "essai");
  fireEvent.click(await screen.findByRole("button", { name: /Société d'essai SARL/ }));
};

beforeAll(async () => {
  await chargerLaLangue("en");
  await chargerLaLangue("ar");
});
beforeEach(() => {
  m.tour.chercherOrganisations.mockResolvedValue([ORG]);
  m.tour.plafondsPropres.mockResolvedValue([]);
  m.tour.qualiteDeLAssistant.mockResolvedValue({
    justes: 38,
    fausses: 3,
    controles: { retirer: 4, signaler: 2 },
  });
  m.tours = [];
  m.organisations = [{ id: "org-1", kind: "pme" }];
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  langue.courante = "fr";
});

describe("les écrans parlent les trois langues", () => {
  for (const l of ["fr", "en", "ar"] as const) {
    it(`${l} : aucune clé brute`, async () => {
      langue.courante = l;
      m.tour.lecturesEnAttente.mockResolvedValue([
        {
          tenant_id: "org-1",
          dossier: "Dossier d'essai",
          etat: "en_panne",
          motif: null,
          pieces: 7,
          plus_ancienne_min: 134,
          seuil_min: 10,
          alerte: true,
        },
      ]);
      m.tour.depenseIaDuMois.mockResolvedValue({
        total: 12.5,
        plafond: 50,
        modeles: [{ modele: "essai-1", appels: 3, echecs: 1, latence_ms: 1800, cout: 12.5 }],
      });
      m.tour.requisitions.mockResolvedValue([REQUISITION]);
      m.tour.etablissements.mockResolvedValue([
        ETABLISSEMENT,
        { ...ETABLISSEMENT, id: "etab-2", nom: "Dépôt", principal: false, pieces_en_cours: 2 },
        { ...ETABLISSEMENT, id: "etab-3", nom: "Ancien", ferme_le: "2026-01-05T00:00:00.000Z" },
      ]);
      const { container } = monter(
        <>
          <LeSuiviDesLectures />
          <LaDepenseDuMois />
          <LesPlafondsPropres />
          <JugerUneReponse />
          <LaQualiteDesReponses />
          <LesControlesAutomatiques />
          <LesRequisitions />
          <LesEtablissements organisation="org-1" />
        </>,
      );
      await screen.findByText("Dossier d'essai");
      await screen.findByText("essai-1");
      await screen.findByText("Dépôt");
      await screen.findByText(dit("tour.requisitions.etat.a_signer"));
      fireEvent.click(bouton("tour.requisitions.nouvelle"));
      expect(container.textContent).not.toMatch(/\b(tour|common|refus)\.[a-z]/i);
      // Sans les marques de sens d'écriture qui isolent chaque nombre.
      const texte = (container.textContent ?? "").replace(/[\u2066-\u2069]/g, "");
      expect(texte).toContain(dit("tour.duree.h", { h: 2, m: 14 }));
    });
  }

  it("le suivi est au menu, sous la lecture", () => {
    expect(SECTIONS.suivi.libelle).toBe("tour.menu.suivi");
  });
});

describe("le parcours d'une pièce", () => {
  it("demande une référence et un motif, puis dit où la lecture s'est arrêtée", async () => {
    m.tour.lecturesEnAttente.mockResolvedValue([]);
    m.tour.parcoursDUnePiece.mockResolvedValue({
      piece: {
        id: "aaaaaaaa-0000-4000-8000-000000000001",
        societe: "Société d'essai SARL",
        type: "facture",
        deposee_le: "2026-12-20T08:00:00.000Z",
        etat: "lue",
        pages: 1,
      },
      etapes: [
        {
          le: "2026-12-20T08:00:01.000Z",
          etape: "ocr",
          issue: "ok",
          duree_ms: 900,
          repetitions: 1,
          code: null,
        },
        {
          le: "2026-12-20T08:00:02.000Z",
          etape: "extraction",
          issue: "refus",
          duree_ms: null,
          repetitions: 0,
          code: "lecture.vide",
        },
      ],
      controle: {
        le: "2026-12-20T08:00:03.000Z",
        grille: "Avoir",
        corrigee: false,
        comptes: { regles: { respectee: 1, contredite: 1 }, champs: { lu: 9, manquant: 1 } },
        regles: [{ code: "P01", texte: "L'avoir ne dépasse pas la facture d'essai" }],
        champs: [{ code: "date_avoir", libelle: "Date de l'avoir", issue: "manquant" }],
      },
    });
    monter(<LeSuiviDesLectures />);
    fireEvent.click(bouton("tour.suivi.onglet.piece"));
    saisir(dit("tour.suivi.reference"), "aaaaaaaa");
    expect(bouton("tour.suivi.consulter").disabled).toBe(true);
    saisir(dit("common.motif"), "Appel d'essai");
    fireEvent.click(bouton("tour.suivi.consulter"));
    const arret = (await screen.findByText(dit("tour.suivi.arret"))).closest("section")!;
    expect(m.tour.parcoursDUnePiece).toHaveBeenCalledWith("aaaaaaaa", "Appel d'essai");
    expect(arret.textContent).toContain(dit("tour.suivi.etape.extraction"));
    expect(arret.textContent).toContain("lecture.vide");
    const regles = (await screen.findByText(dit("tour.suivi.regles.controle"))).closest("section")!;
    expect(regles.textContent).toContain(`${dit("tour.suivi.regles.contredites")} 1`);
    expect(regles.textContent).toContain("L'avoir ne dépasse pas la facture d'essai");
    expect(regles.textContent).toContain("Date de l'avoir");
    expect(regles.textContent).not.toContain(dit("tour.suivi.regles.illisibles"));
    expect(regles.textContent).not.toContain(dit("tour.suivi.regles.corrigee"));
  });
});

describe("les seuils d'une organisation", () => {
  it("envoie une part exacte, et n'offre pas de changer le seuil des montants faux", async () => {
    const seuil = { sens: "min", propre: null, motif: null, arrete_le: null };
    m.tour.lecturesEnAttente.mockResolvedValue([]);
    m.tour.seuilsDeLecture.mockResolvedValue([
      {
        ...seuil,
        code: "S1",
        mesure: "exactitude_champs_critiques",
        general: 0.98,
        modifiable: true,
      },
      { ...seuil, code: "S2", mesure: "montants_faux_acceptes", general: 0, modifiable: false },
    ]);
    monter(<LeSuiviDesLectures />);
    fireEvent.click(bouton("tour.suivi.onglet.seuils"));
    await choisirLaSociete();
    await screen.findByText(dit("tour.suivi.seuils.nonModifiable"));
    expect(screen.getAllByRole("textbox")).toHaveLength(2);
    saisir(
      `${dit("tour.suivi.seuil.exactitude_champs_critiques")}, ${dit("tour.suivi.seuils.propre")}`,
      "99,5",
    );
    saisir(dit("common.motif"), "Dossier exigeant");
    fireEvent.click(bouton("tour.enregistrer"));
    await waitFor(() =>
      expect(m.tour.reglerSeuilDeLecture).toHaveBeenCalledWith(
        "org-1",
        "S1",
        "0.995000",
        "Dossier exigeant",
      ),
    );
  });
});

describe("le plafond propre", () => {
  it("se pose avec un motif, se retire avec un motif, et dit le refus de la base", async () => {
    m.tour.plafondsPropres.mockResolvedValue([
      {
        organisation_id: "org-2",
        nom: "Autre essai",
        plafond: 5,
        depuis: "2026-12-01T00:00:00.000Z",
      },
    ]);
    m.tour.reglerPlafondPropre.mockRejectedValue(
      new ErreurApi("refus.plafond.propre_a_baisser", 409),
    );
    m.tour.retirerPlafondPropre.mockResolvedValue([]);
    monter(<LesPlafondsPropres />);
    await choisirLaSociete();
    saisir(dit("tour.plafondPropre.plafond"), "7,50");
    expect(bouton("tour.enregistrer").disabled).toBe(true);
    saisir(dit("common.motif"), "Essai de plafond");
    fireEvent.click(bouton("tour.enregistrer"));
    await waitFor(() =>
      expect(m.tour.reglerPlafondPropre).toHaveBeenCalledWith("org-1", "7.50", "Essai de plafond"),
    );
    expect(await screen.findByText(dit("refus.plafond.propre_a_baisser"))).toBeTruthy();

    const ligne = screen.getByText("Autre essai").closest("li")!;
    fireEvent.click(within(ligne).getByRole("button"));
    fireEvent.change(within(ligne).getByLabelText(dit("common.motif")), {
      target: { value: "Fin d'essai" },
    });
    fireEvent.click(within(ligne).getByRole("button", { name: dit("tour.plafondPropre.retirer") }));
    await waitFor(() =>
      expect(m.tour.retirerPlafondPropre).toHaveBeenCalledWith("org-2", "Fin d'essai"),
    );
  });
});

describe("juger une réponse", () => {
  it("juge la réponse affichée, avec la réponse attendue quand elle est fausse", async () => {
    m.tours = [
      { role: "user", contenu: "Question d'essai" },
      { role: "assistant", contenu: "Réponse d'essai", messageId: "msg-1" },
    ];
    monter(<JugerUneReponse />);
    expect(screen.getByText("Réponse d'essai")).toBeTruthy();
    expect(bouton("tour.enregistrer").disabled).toBe(true);
    fireEvent.click(bouton("tour.juger.faux"));
    saisir(dit("tour.juger.attendue"), "La bonne réponse");
    fireEvent.click(bouton("tour.enregistrer"));
    await waitFor(() =>
      expect(m.juger).toHaveBeenCalledWith({
        tenantId: "org-1",
        messageId: "msg-1",
        verdict: "faux",
        attendu: "La bonne réponse",
      }),
    );
  });

  it("un opérateur sans organisation l'apprend", () => {
    m.organisations = [];
    monter(<JugerUneReponse />);
    expect(screen.getByText(dit("tour.juger.sansOrganisation"))).toBeTruthy();
  });
});

describe("les réquisitions", () => {
  it("celui qui a déposé ne signe pas ; un autre opérateur, oui", async () => {
    m.tour.requisitions.mockResolvedValue([{ ...REQUISITION, depose_par_moi: true }]);
    const { unmount } = monter(<LesRequisitions />);
    expect(await screen.findByText(dit("tour.requisitions.autreOperateur"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: dit("tour.requisitions.signer") })).toBeNull();
    unmount();
    m.tour.requisitions.mockResolvedValue([REQUISITION]);
    m.tour.signerRequisition.mockResolvedValue([{ ...REQUISITION, approuve_par: "b@essai.local" }]);
    monter(<LesRequisitions />);
    fireEvent.click(await screen.findByRole("button", { name: dit("tour.requisitions.signer") }));
    expect(await screen.findByText(dit("tour.requisitions.etat.prete"))).toBeTruthy();
  });

  it("servir remet l'inventaire en fichier", async () => {
    m.tour.requisitions.mockResolvedValue([
      { ...REQUISITION, approuve_par: "b@essai.local", approuve_le: "2026-12-02T09:00:00.000Z" },
    ]);
    m.tour.servirRequisition.mockResolvedValue({
      requisition: "req-1",
      servie_le: "2026-12-03T09:00:00.000Z",
      pieces: 1,
      inventaire: [{ piece_id: "p-1", empreinte: "abc" }],
    });
    monter(<LesRequisitions />);
    fireEvent.click(await screen.findByRole("button", { name: dit("tour.requisitions.servir") }));
    expect(await screen.findByText(dit("tour.requisitions.remise", { count: "1" }))).toBeTruthy();
    const [blob, nom] = m.enregistrerUnFichier.mock.calls[0]!;
    expect(blob).toBeInstanceOf(Blob);
    expect(nom).toBe("inventaire-ESSAI-7.xlsx");
  });

  it("une réquisition expirée ne se sert plus", async () => {
    m.tour.requisitions.mockResolvedValue([
      { ...REQUISITION, approuve_par: "b@essai.local", expiree: true },
    ]);
    monter(<LesRequisitions />);
    await screen.findByText(dit("tour.requisitions.etat.expiree"));
    expect(screen.queryByRole("button", { name: dit("tour.requisitions.servir") })).toBeNull();
  });
});

describe("les établissements d'une société", () => {
  it("le seul ouvert ne se ferme pas ; un autre se ferme avec un motif", async () => {
    m.tour.etablissements.mockResolvedValue([ETABLISSEMENT]);
    const { unmount } = monter(<LesEtablissements organisation="org-1" />);
    await screen.findByText("Siège");
    expect(screen.queryByRole("button")).toBeNull();
    unmount();

    m.tour.etablissements.mockResolvedValue([
      ETABLISSEMENT,
      { ...ETABLISSEMENT, id: "etab-2", nom: "Dépôt", principal: false },
      { ...ETABLISSEMENT, id: "etab-3", nom: "Atelier", principal: false, pieces_en_cours: 2 },
    ]);
    m.tour.fermerEtablissement.mockResolvedValue({ archive: true, pieces: 0 });
    monter(<LesEtablissements organisation="org-1" />);
    const occupe = (await screen.findByText("Atelier")).closest("li")!;
    expect(within(occupe).queryByRole("button")).toBeNull();
    expect(within(occupe).getByRole("link").getAttribute("href")).toBe("/tour/suivi");
    const ligne = screen.getByText("Dépôt").closest("li")!;
    fireEvent.click(within(ligne).getByRole("button"));
    const fermer = within(ligne).getByRole("button", {
      name: dit("tour.etablissements.fermer.confirmer"),
    }) as HTMLButtonElement;
    expect(fermer.disabled).toBe(true);
    fireEvent.change(within(ligne).getByLabelText(dit("common.motif")), {
      target: { value: "Fin de bail" },
    });
    fireEvent.click(fermer);
    await waitFor(() =>
      expect(m.tour.fermerEtablissement).toHaveBeenCalledWith("etab-2", "Fin de bail"),
    );
  });
});
