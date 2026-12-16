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
 *
 * Et le journal des sorties (13 décembre 2026) : l'archive s'y inscrit avant d'être remise, et
 * l'écran dit sa référence ; une inscription refusée ne remet rien.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const journal = vi.hoisted(() => ({ notes: [] as Array<{ ou: string; raison: unknown }> }));
vi.mock("@/lib/journal-atelier", () => ({
  noterAuJournal: (ou: string, raison: unknown) => journal.notes.push({ ou, raison }),
}));

const documentsLies = vi.hoisted(() => vi.fn());
const inscrireTelechargement = vi.hoisted(() => vi.fn());
const enregistrerUnFichier = vi.hoisted(() => vi.fn());
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ supervision: { documentsLies, inscrireTelechargement } }),
}));
vi.mock("@/capabilities/enregistrer-un-fichier", () => ({ enregistrerUnFichier }));
vi.mock("@/lib/archive-comptable", () => ({
  construireArchiveComptable: async () => new Blob(["zip d'essai"]),
}));
const appeler = vi.hoisted(() => vi.fn());
vi.mock("@/lib/transport", () => ({ transport: () => ({ appeler }) }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars?.["reference"] ? `${cle}:${String(vars["reference"])}` : cle,
    locale: "fr",
    dir: "ltr",
  }),
}));

import { TelechargerDossierComptable } from "../telecharger-dossier-comptable";

beforeEach(() => {
  journal.notes.length = 0;
  documentsLies.mockReset();
  inscrireTelechargement.mockReset();
  enregistrerUnFichier.mockReset();
  // Par défaut, le serveur ne tamponne pas (archive trop volumineuse) : repli sur l'inscription seule.
  appeler.mockReset();
  appeler.mockResolvedValue(
    new Response(JSON.stringify({ etat: "trop_volumineuse" }), {
      headers: { "Content-Type": "application/json" },
    }),
  );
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

  it("inscrit l'archive au journal des sorties avant de la remettre, et dit sa référence", async () => {
    documentsLies.mockResolvedValue({ documents: [{ id: "p1" }, { id: "lie" }] });
    inscrireTelechargement.mockResolvedValue({ reference: "S-0007" });
    enregistrerUnFichier.mockResolvedValue({ chemin: null });
    monter();
    fireEvent.click(screen.getAllByText("cab.biblio.download", { selector: "button" }).at(-1)!);
    await screen.findByText(/cab\.biblio\.sortie\.inscrite:S-0007/);
    // Les pièces de l'archive, documents liés compris, et sa taille.
    expect(inscrireTelechargement).toHaveBeenCalledWith("c", ["p1", "lie"], 11);
    expect(inscrireTelechargement.mock.invocationCallOrder[0]!).toBeLessThan(
      enregistrerUnFichier.mock.invocationCallOrder[0]!,
    );
  });

  it("ouvre l'archive sur les copies tamponnées EXPORTÉE, dont la sortie porte la référence", async () => {
    documentsLies.mockResolvedValue({ documents: [{ id: "p1" }, { id: "lie" }] });
    appeler.mockResolvedValue(
      new Response("%PDF-", {
        headers: { "Content-Type": "application/pdf", "X-Malica-Sortie": "S-0009" },
      }),
    );
    enregistrerUnFichier.mockResolvedValue({ chemin: null });
    monter();
    fireEvent.click(screen.getAllByText("cab.biblio.download", { selector: "button" }).at(-1)!);
    await screen.findByText(/cab\.biblio\.sortie\.inscrite:S-0009/);
    const [chemin, init] = appeler.mock.calls[0]! as [string, RequestInit];
    expect(chemin).toBe("/impressions");
    expect(JSON.parse(String(init.body))).toMatchObject({
      pieces: ["p1", "lie"],
      cabinetId: "c",
      nature: "telechargement",
    });
    // La sortie est déjà inscrite par le serveur : pas de seconde ligne.
    expect(inscrireTelechargement).not.toHaveBeenCalled();
  });

  it("ne remet pas l'archive quand le journal refuse de l'inscrire", async () => {
    documentsLies.mockResolvedValue({ documents: [{ id: "p1" }] });
    inscrireTelechargement.mockRejectedValue(new Error("refus.introuvable.dossier"));
    monter();
    fireEvent.click(screen.getAllByText("cab.biblio.download", { selector: "button" }).at(-1)!);
    await waitFor(() => expect(inscrireTelechargement).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("alert", { hidden: true })).toBeTruthy());
    expect(enregistrerUnFichier).not.toHaveBeenCalled();
  });
});
