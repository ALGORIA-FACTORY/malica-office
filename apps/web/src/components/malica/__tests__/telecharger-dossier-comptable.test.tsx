// @vitest-environment jsdom
/**
 * « Panne d'écran bibliothèque » à vide (recette du 27 novembre 2026, TOU-22).
 *
 * Le journal des pannes de la tour montrait plusieurs « Panne d'écran » de la bibliothèque à la même minute,
 * au détail illisible (« object : null »). Ce n'étaient pas des plantages : le bouton « Télécharger le dossier »,
 * monté sur chaque carte de la bibliothèque du cabinet, calculait `texteDeLErreur(telecharger.error, …)` à CHAQUE
 * rendu, y compris quand il n'y avait AUCUNE erreur (`error === null`). `texteDeLErreur(null)` tient pour une
 * panne : une référence neuve, et une ligne au journal, à chaque rendu de chaque carte.
 *
 * Verrou : un bouton qui n'a rien raté n'écrit rien au journal, et seule une vraie panne de l'archive y va.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const journal = vi.hoisted(() => ({ notes: [] as Array<{ ou: string; raison: unknown }> }));
vi.mock("@/lib/journal-atelier", () => ({
  noterAuJournal: (ou: string, raison: unknown) => journal.notes.push({ ou, raison }),
}));

const documentsLies = vi.hoisted(() => vi.fn());
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ supervision: { documentsLies } }),
}));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({ enregistrerUnFichier: vi.fn() }));
vi.mock("@/lib/transport", () => ({ transport: () => ({ appeler: vi.fn() }) }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (cle: string) => cle, locale: "fr", dir: "ltr" }),
}));

import { TelechargerDossierComptable } from "../telecharger-dossier-comptable";

beforeEach(() => {
  journal.notes.length = 0;
  documentsLies.mockReset();
  // jsdom ne connaît pas <dialog>.showModal.
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
});
afterEach(cleanup);

function monter() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TelechargerDossierComptable
        cabinetId="c"
        clientId="k"
        nomClient="Société d'essai"
        pieces={["p1"]}
      />
    </QueryClientProvider>,
  );
}

describe("le bouton « Télécharger le dossier »", () => {
  it("n'inscrit aucune panne au journal tant qu'il n'a rien raté, quel que soit le nombre de rendus", () => {
    const { rerender } = monter();
    for (let i = 0; i < 3; i += 1) rerender(<></>);
    monter();
    monter();
    expect(journal.notes).toEqual([]);
  });

  it("inscrit une seule fois la vraie panne de l'archive, et la dit sous une référence", async () => {
    documentsLies.mockRejectedValue(new Error("moteur : archive impossible"));
    monter();
    // Le dernier bouton « télécharger » est celui de la boîte : c'est lui qui prépare l'archive.
    fireEvent.click(screen.getAllByText("cab.biblio.download", { selector: "button" }).at(-1)!);
    await waitFor(() => expect(journal.notes).toHaveLength(1));
    expect(journal.notes[0]?.ou).toBe("bibliothèque");
    expect((journal.notes[0]?.raison as Error).message).toBe("moteur : archive impossible");
  });
});
