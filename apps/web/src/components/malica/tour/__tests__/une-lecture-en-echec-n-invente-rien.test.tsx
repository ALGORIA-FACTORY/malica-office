// @vitest-environment jsdom
/**
 * Tour › une lecture qui échoue, ou qui n'a pas encore répondu, n'invente rien : l'écran ne dit pas
 * « aucun », ne propose pas une valeur que la base n'a pas rendue, et n'enregistre rien.
 *
 * Chaque section de la tour y passe, telle que le menu la compose. Dictionnaire français réel.
 */
import { MESSAGES } from "@malica/socle/messages";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", async () => {
  const { MESSAGES: M } = await import("@malica/socle/messages");
  const { remplirLeGabarit: remplir } = await import("@malica/socle/gabarit");
  return {
    useI18n: () => ({
      t: (cle: string, v?: Record<string, string | number>) =>
        remplir((M.fr as Record<string, string>)[cle] ?? cle, v ?? {}),
      locale: "fr",
      dir: "ltr",
    }),
    localeRangee: () => "fr",
  };
});
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#lien">{children}</a>,
  createFileRoute: () => (options: unknown) => ({ options }),
}));

/** Toute porte de la base répond ce que l'épreuve décide : une panne, un silence, ou une valeur. */
const base = vi.hoisted(() => ({
  reponse: (_porte: string): Promise<unknown> => Promise.reject(new Error("panne")),
}));
const depot = vi.hoisted(
  () =>
    new Proxy(
      {},
      {
        get:
          (_c, porte: string) =>
          (...a: unknown[]) => (void a, base.reponse(porte)),
      },
    ),
);
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => new Proxy({}, { get: () => depot }),
}));
vi.mock("@/lib/capture-du-guide", () => ({
  lireUneCapture: () => base.reponse("lireUneCapture"),
  deposerUneCapture: vi.fn(),
}));

import { FicheDeLaPme } from "../fiche-pme";
import { SECTIONS } from "../sections";

const panne = () => Promise.reject(new Error("panne"));
const silence = () => new Promise<never>(() => {});

function monter(...cartes: readonly ComponentType[]) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {cartes.map((Carte, i) => (
        <Carte key={i} />
      ))}
    </QueryClientProvider>,
  );
}
const tourner = () => new Promise((r) => setTimeout(r, 20));
afterEach(() => {
  cleanup();
  base.reponse = panne;
});

/** Les phrases qui affirment une absence : elles ne valent que sur une lecture réussie. */
const ABSENCES = Object.entries(MESSAGES.fr)
  .filter(([cle]) => /^tour\..*\.(aucune?|vide|absente?|sansTrou|sansOrganisation)$/u.test(cle))
  .map(([, phrase]) => phrase);
const FR: Record<string, string> = MESSAGES.fr;
const dit = (cle: string) => FR[cle] ?? cle;

describe("une lecture qui n'a pas abouti", () => {
  for (const [section, { cartes }] of Object.entries(SECTIONS))
    for (const [etat, reponse] of [
      ["en panne", panne],
      ["en attente", silence],
    ] as const)
      it(`${section}, ${etat} : aucune absence affirmée, rien à enregistrer`, async () => {
        base.reponse = reponse;
        monter(...cartes);
        await tourner();
        for (const phrase of ABSENCES) expect(screen.queryAllByText(phrase), phrase).toEqual([]);
        for (const motif of screen.queryAllByLabelText(dit("common.motif")))
          fireEvent.change(motif, { target: { value: "essai" } });
        for (const b of screen.queryAllByRole<HTMLButtonElement>("button", {
          name: dit("tour.enregistrer"),
        }))
          expect(b.disabled).toBe(true);
      });

  it("l'image de chargement s'arrête quand la lecture échoue", async () => {
    for (const { cartes } of Object.values(SECTIONS)) {
      const { container } = monter(...cartes);
      await tourner();
      expect(container.querySelector(`[aria-label="${dit("common.loading")}"]`)).toBeNull();
      expect(container.textContent).not.toContain(dit("common.loading"));
      cleanup();
    }
  });

  it("l'historique d'une société en panne ne dit pas qu'elle n'en a pas", async () => {
    const pme = {
      id: "p-1",
      nom: "Alpha",
      licence_id: "l-1",
      statut: "active",
      offre_code: "solo",
      offre_libelle: "Solo",
      lectures_consommees: 1,
      lectures_droit: 10,
      documents: 1,
      offert: null,
    } as unknown as Parameters<typeof FicheDeLaPme>[0]["pme"];
    const { container } = monter(() => <FicheDeLaPme pme={pme} fermer={() => {}} />);
    await tourner();
    expect(container.ownerDocument.body.textContent).not.toContain(dit("tour.historique.vide"));
  });
});

describe("un réglage que la base ne porte pas encore", () => {
  it("Abonnement : aucun champ ne se remplit d'une valeur que la base n'a pas rendue", async () => {
    base.reponse = async () => ({
      report_mois: 1,
      annuel_ouvert: true,
      annuel_mois_offerts: 2,
      essai_jours: 7,
      renouvellement_delai_jours: 10,
      releve_blocage_jours: null,
      releve_suspension_jours: null,
      decide_le: null,
    });
    monter(SECTIONS.grille.cartes[1]);
    const champ = (cle: string) => screen.getByLabelText<HTMLInputElement>(dit(cle));
    await waitFor(() => expect(champ("tour.abonnement.essai").value).toBe("7"));
    expect(champ("tour.abonnement.releve.blocage").value).toBe("");
    expect(champ("tour.abonnement.releve.suspension").value).toBe("");
    fireEvent.change(champ("common.motif"), { target: { value: "essai" } });
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: dit("tour.enregistrer") }).disabled,
    ).toBe(true);
  });

  it("Relecture de l'assistant : absente, elle se choisit en entier avant de s'enregistrer", async () => {
    base.reponse = async (porte) => (porte === "relectureDeLAssistant" ? null : panne());
    monter(SECTIONS.assistant.cartes[4]);
    expect(await screen.findByText(dit("tour.assistant.relecture.absente"))).toBeTruthy();
    fireEvent.change(screen.getByLabelText(dit("common.motif")), {
      target: { value: "essai" },
    });
    const enregistrer = screen.getByRole<HTMLButtonElement>("button", {
      name: dit("tour.enregistrer"),
    });
    const choix = screen.getAllByRole<HTMLSelectElement>("combobox");
    expect(choix.map((c) => c.value)).toEqual(["", "", ""]);
    for (const [i, valeur] of ["annoncer", "marquer", "active"].entries()) {
      expect(enregistrer.disabled).toBe(true);
      fireEvent.change(choix[i]!, { target: { value: valeur } });
    }
    expect(enregistrer.disabled).toBe(false);
  });
});
