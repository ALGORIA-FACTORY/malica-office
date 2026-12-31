// @vitest-environment jsdom
/**
 * « Demander l'avis » se ferme quand la réponse est déjà chez la comptabilité (AST-03, décision du
 * dirigeant : « le désactiver une fois déposée »).
 *
 * ================================================================== POURQUOI
 *
 * Quand une réponse est à relire, l'assistant la dépose lui-même dans la file de la comptabilité et le
 * dit sous la réponse. Le bouton « Demander l'avis de votre comptabilité » restait pourtant actif, et son
 * détail promettait « Elle recevra votre question… » : un clic ne servait qu'à s'entendre répondre « déjà »
 * par le serveur. Le serveur dit désormais, à la fin du flux, si la réponse est déposée (`auCabinet`) ; le
 * bouton se ferme alors, pour de bon (`disabled`, `aria-disabled`), et dit « Déjà transmise ».
 *
 * Ce qui ne change pas : la bannière « Adresse à confirmer » (par conception), l'annonce « ANNONCER » du
 * 11 novembre, et le bouton actif quand la réponse n'est PAS déposée.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ar } from "@malica/socle/messages-ar";
import { en } from "@malica/socle/messages-en";
import { fr } from "@malica/socle/messages-fr";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({ options }),
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a className={className}>{children}</a>
  ),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "pme-1",
    societeAffichee: null,
    forfait: { ligne: null },
    dossiers: [{ tenantId: "pme-1" }],
  }),
}));
// L'ouverture a ses propres épreuves (`le-chat-pme-section-11`).
vi.mock("@/components/malica/accueil-de-malica", () => ({ AccueilDeMalica: () => null }));
vi.mock("@/hooks/use-fiches-des-societes", () => ({
  useFichesDesSocietes: () => ({ ids: [], fiches: { data: [] } }),
}));
vi.mock("@/hooks/use-pieces-lues", () => ({ usePiecesLuesDesSocietes: () => [] }));
vi.mock("@/hooks/use-mon-acces", () => ({
  useMonAcces: () => ({ data: { role: "dirigeant" }, isPending: false }),
}));
vi.mock("@/hooks/use-revenir", () => ({ useRevenir: () => vi.fn() }));

/** Ce que la fin du flux dit de la réponse : déposée chez la comptabilité, ou non. */
let auCabinet: boolean | undefined = true;
/** Le domaine de la réponse peut-il aller à la comptabilité ? Le serveur le dit. */
let partageable = true;
const demanderLAvis = vi.fn<(q: Record<string, unknown>) => Promise<unknown>>();

vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    conversations: {
      lister: async () => [],
      ouvrir: async () => [],
      supprimer: async () => undefined,
    },
    conseil: {
      contexte: async () => ({
        cabinetId: "cab-1",
        cabinetNom: null,
        seuil: null,
        appelantMembre: true,
      }),
      questions: async () => ({ payeur: "plateforme" }),
    },
    identity: { monProfil: async () => ({ prenom: "Amel" }) },
    malica: {
      demanderLAvis: (q: Record<string, unknown>) => demanderLAvis(q),
      converser: async (q: Record<string, unknown>, on: (ev: Record<string, unknown>) => void) => {
        on({ type: "debut", conversationId: "fil-1" });
        on({ type: "texte", texte: "La retenue est de 1,5 %." });
        on({
          type: "fin",
          fin: {
            conversationId: "fil-1",
            messageId: "message-1",
            titre: null,
            reponse: "La retenue est de 1,5 %.",
            sources: [],
            propositions: [],
            suggestions: [],
            blocs: [],
            chiffresRetires: 0,
            sansCitations: false,
            partageable,
            ...(auCabinet === undefined ? {} : { auCabinet }),
          },
        });
        return undefined;
      },
    },
  }),
}));

import { chargerLesEspaces } from "@/i18n/dictionnaires";
import { I18nProvider } from "@/i18n";

import { Route } from "../routes/_authenticated/pme.malica";

const Ecran = (Route as unknown as { options: { component: ComponentType } }).options.component;
const DICTIONNAIRES = { fr, en, ar } as const;
type Langue = keyof typeof DICTIONNAIRES;
const LANGUES: Langue[] = ["fr", "en", "ar"];

async function afficherEtPoser(langue: Langue, question = "Quel taux de retenue ?") {
  window.localStorage.setItem("malica.locale", langue);
  await chargerLesEspaces(langue);
  const d = DICTIONNAIRES[langue];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <Ecran />
      </I18nProvider>
    </QueryClientProvider>,
  );
  await poser(d, question);
  return d;
}

async function poser(d: (typeof DICTIONNAIRES)[Langue], question: string) {
  const champ = await screen.findByLabelText(d["pme.malica.composer"]);
  fireEvent.change(champ, { target: { value: question } });
  fireEvent.submit(champ.closest("form")!);
  await waitFor(() => expect(document.querySelector(".gestes :is(.avis, .prive)")).not.toBeNull());
}

/** Le bouton de l'avis : le geste de la comptabilité, sous la réponse. */
const bouton = () => document.querySelector("button.avis") as HTMLButtonElement | null;

beforeEach(() => {
  // Le salut dépend de l'heure : 10 h, le matin.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 9, 10, 0, 0));
  demanderLAvis.mockReset();
  demanderLAvis.mockResolvedValue({ etat: "envoye", deja: false });
  auCabinet = true;
  partageable = true;
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.localStorage.clear();
});

describe("« Demander l'avis » une fois la réponse déposée chez la comptabilité", () => {
  for (const langue of LANGUES) {
    it(`${langue} — le bouton est réellement désactivé, le dit, et ne promet plus « elle recevra »`, async () => {
      const d = await afficherEtPoser(langue);
      await waitFor(() => expect(bouton()!.disabled).toBe(true));
      const b = bouton()!;
      expect(b.getAttribute("aria-disabled")).toBe("true");
      expect(b.textContent).toContain(d["pme.malica.avis.transmise"]);
      expect(b.title).toBe(d["pme.malica.avis.deja"]);
      // Aucune clé brute ne passe à l'écran.
      expect(b.textContent).not.toMatch(/pme\.malica\./);

      fireEvent.click(b);
      expect(demanderLAvis).not.toHaveBeenCalled();
    });
  }

  it("une réponse non déposée laisse le bouton actif : un clic demande l'avis", async () => {
    auCabinet = false;
    const d = await afficherEtPoser("fr");
    const b = bouton()!;
    expect(b.disabled).toBe(false);
    expect(b.hasAttribute("aria-disabled")).toBe(false);
    expect(b.title).toBe(d["pme.malica.avis.detail"]);
    expect(b.textContent).not.toContain(d["pme.malica.avis.transmise"]);
    fireEvent.click(b);
    await waitFor(() => expect(demanderLAvis).toHaveBeenCalledTimes(1));
  });

  it("une réponse qui ne regarde pas la comptabilité n'offre pas le geste, et se dit privée", async () => {
    auCabinet = false;
    partageable = false;
    const d = await afficherEtPoser("fr", "Quelle est la capitale du Japon ?");
    expect(bouton()).toBeNull();
    expect(document.querySelector(".prive")!.textContent).toBe(d["pme.assistant.geste.prive"]);
  });

  it("un serveur qui ne dit rien ne ferme rien : le geste reste possible", async () => {
    auCabinet = undefined;
    await afficherEtPoser("fr");
    expect(bouton()!.disabled).toBe(false);
  });

  it("une question nouvelle, dont la réponse n'est pas déposée, rouvre le bouton", async () => {
    const d = await afficherEtPoser("fr");
    await waitFor(() => expect(bouton()!.disabled).toBe(true));
    auCabinet = false;
    await poser(d, "Et pour les honoraires ?");
    await waitFor(() => expect(bouton()!.disabled).toBe(false));
    expect(bouton()!.hasAttribute("aria-disabled")).toBe(false);
  });

  it("le bouton déjà demandé (le serveur dit « déjà ») se ferme de la même façon", async () => {
    auCabinet = false;
    demanderLAvis.mockResolvedValue({ etat: "envoye", deja: true });
    const d = await afficherEtPoser("fr");
    fireEvent.click(bouton()!);
    await waitFor(() => expect(bouton()!.disabled).toBe(true));
    expect(bouton()!.getAttribute("aria-disabled")).toBe("true");
    expect(bouton()!.textContent).toContain(d["pme.malica.avis.transmise"]);
  });

  it("le vocabulaire est celui de la PME, sans jargon, dans les trois langues", () => {
    expect(fr["pme.malica.avis.transmise"]).toBe("Déjà transmise");
    for (const d of [fr, en, ar]) {
      expect(d["pme.malica.avis.transmise"]).toBeTruthy();
      expect(d["pme.malica.avis.transmise"]).not.toMatch(/cabinet|arbitrage|file d'attente|queue/i);
    }
    expect(fr["pme.malica.avis.deja"]).toContain("votre comptabilité");
    expect(en["pme.malica.avis.deja"]).toContain("your accounting team");
    expect(ar["pme.malica.avis.deja"]).toContain("محاسبتكم");
  });
});
