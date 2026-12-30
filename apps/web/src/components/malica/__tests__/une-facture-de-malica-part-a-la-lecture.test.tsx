// @vitest-environment jsdom
/**
 * « Vos factures » : chaque facture de Malica montre sa première page et part à la lecture de
 * la société facturée par le chemin d'une pièce importée (6 décembre 2026).
 *
 * Ce qui est jugé ici : la miniature est découpée dans le PDF de la facture ; « Lecture » ouvre
 * la question de l'import et ne dépose rien avant sa réponse ; l'envoi passe par la file de
 * l'appareil, sous la clé que la base a donnée, avec le type répondu, chez son auteur ; la
 * capture s'ouvre ensuite sur « Pour qui ? » ; deux réponses ne font qu'un dépôt ; « Envoyée »
 * vient de la base ; une facture d'une autre société de la licence dit où l'envoyer.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FactureDuTitulaire } from "@malica/socle/ports/repositories";

const file = vi.hoisted(() => ({ deposer: vi.fn(), attendre: vi.fn() }));
const navigate = vi.hoisted(() => vi.fn());
const rendre = vi.hoisted(() => vi.fn());
const pages = vi.hoisted(() => vi.fn());

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "org-facturee",
    entityId: "etab-1",
    aUnCabinet: false,
    dossiers: [
      { id: "org-facturee", name: "Société facturée" },
      { id: "org-soeur", name: "Société sœur" },
    ],
  }),
}));
vi.mock("@/lib/hors-ligne", () => ({ vidage: () => file }));
vi.mock("@/hooks/use-telecharger-la-facture", () => ({
  useRendreLaFacture: () => rendre,
  erreurDuPdf: () => "erreur",
}));
vi.mock("@/capabilities/pages-du-pdf", () => ({ pagesJpegDuPdf: pages }));
// La question de l'import, telle qu'elle répond : un dossier, ou « Je ne sais pas ».
vi.mock("@/components/malica/question-du-type", () => ({
  QuestionDuType: (p: { onRepondre: (code: string) => void; onPasser: () => void }) => (
    <div role="dialog">
      <button type="button" onClick={() => p.onRepondre("facture_achat")}>
        achats
      </button>
      <button type="button" onClick={() => p.onPasser()}>
        passer
      </button>
    </div>
  ),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: ReactNode; [k: string]: unknown }) => (
    <a data-to={String(props["to"])} data-envoyee={props["data-envoyee"] ? "" : undefined}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
}));

import { ApercuDeFacture, EnvoyerALaLecture } from "../facture-vers-la-lecture";

const PDF = new Blob(["%PDF-1.4"], { type: "application/pdf" });

function facture(champs: Partial<FactureDuTitulaire> = {}): FactureDuTitulaire {
  return {
    facture_id: "fac-1",
    numero: "MO-TN-I11-2026-000001",
    periode: "2026-11-01",
    emise_le: "2026-11-01",
    echeance_le: "2026-11-01",
    montant_ttc: "1.000",
    reste_du: "0",
    devise: "TND",
    etat: "payee",
    societe_id: "org-facturee",
    cle_de_lecture: "facture-malica:fac-1",
    piece_id: null,
    offre_code: "solo",
    objet: null,
    avoir_de: null,
    origine_numero: null,
    origine_le: null,
    motif: null,
    avoirs: [],
    ...champs,
  };
}

function rendu(noeud: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{noeud}</QueryClientProvider>);
}

beforeEach(() => {
  rendre.mockResolvedValue({ blob: PDF, name: "facture.pdf" });
  file.deposer.mockImplementation(async (e: { cle: string }) => e.cle);
  file.attendre.mockResolvedValue({ etat: "enregistree", pieceId: "piece-1" });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("une facture de Malica part à la lecture", () => {
  it("sa miniature est la première page de SON PDF", async () => {
    pages.mockReturnValue([new Blob(["jpeg"], { type: "image/jpeg" })]);
    const { container } = rendu(<ApercuDeFacture factureId="fac-1" />);
    expect(container.querySelector(".apercu.vignette")).toBeTruthy();
    await waitFor(() => expect(rendre).toHaveBeenCalledWith("fac-1"));
    await waitFor(() => expect(pages).toHaveBeenCalledTimes(1));
  });

  it("« Lecture » pose la question de l'import ; la réponse part par la file, puis « Pour qui ? »", async () => {
    rendu(<EnvoyerALaLecture facture={facture()} />);
    fireEvent.click(screen.getByText("pme.reglages.factures.lecture.envoyer"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(file.deposer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("achats"));
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(file.deposer).toHaveBeenCalledTimes(1);
    const [element, octets] = file.deposer.mock.calls[0]!;
    expect(element).toMatchObject({
      cle: "facture-malica:fac-1",
      tenantId: "org-facturee",
      entityId: "etab-1",
      source: "pdf",
      vis: "personnel",
      contentType: "application/pdf",
      documentKind: "facture_achat",
      remplace: null,
      nomFichier: "facture.pdf",
    });
    expect(octets).toBe(PDF);
    expect(navigate).toHaveBeenCalledWith({
      to: "/pme/capturer",
      search: { pieces: "piece-1", depart: "destination" },
    });
  });

  it("« Je ne sais pas » part sans type ; un second toucher pendant l'envoi ne redépose rien", async () => {
    let lacher!: (v: unknown) => void;
    file.attendre.mockReturnValue(new Promise((r) => (lacher = r)));
    rendu(<EnvoyerALaLecture facture={facture()} />);
    const bouton = screen.getByText("pme.reglages.factures.lecture.envoyer");
    fireEvent.click(bouton);
    fireEvent.click(screen.getByText("passer"));
    await waitFor(() => expect((bouton as HTMLButtonElement).disabled).toBe(true));
    fireEvent.click(bouton);
    expect(screen.queryByRole("dialog")).toBeNull();
    lacher({ etat: "enregistree", pieceId: "piece-1" });
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(file.deposer).toHaveBeenCalledTimes(1);
    expect(file.deposer.mock.calls[0]![0]).toMatchObject({ documentKind: null });
  });

  it("un refus de l'API se dit, et la capture ne s'ouvre pas", async () => {
    file.attendre.mockResolvedValue({
      etat: "echec_definitif",
      pieceId: null,
      derniereErreur: "refus",
    });
    rendu(<EnvoyerALaLecture facture={facture()} />);
    fireEvent.click(screen.getByText("pme.reglages.factures.lecture.envoyer"));
    fireEvent.click(screen.getByText("achats"));
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("déjà née dans la base, elle dit « Envoyée » et mène à sa pièce", () => {
    rendu(<EnvoyerALaLecture facture={facture({ piece_id: "piece-1" })} />);
    expect(screen.getByText("pme.reglages.factures.lecture.envoyee")).toBeTruthy();
    expect(screen.queryByText("pme.reglages.factures.lecture.envoyer")).toBeNull();
  });

  it("facturée à une autre société de la licence, elle dit où l'envoyer et ne dépose rien", () => {
    rendu(<EnvoyerALaLecture facture={facture({ societe_id: "org-soeur" })} />);
    expect(screen.getByText(/pme\.reglages\.factures\.lecture\.autreSociete/)).toBeTruthy();
    expect(screen.queryByText("pme.reglages.factures.lecture.envoyer")).toBeNull();
    expect(file.deposer).not.toHaveBeenCalled();
  });

  it("sans société où déposer (l'appelant n'en est pas membre), aucun geste", () => {
    const { container } = rendu(<EnvoyerALaLecture facture={facture({ societe_id: null })} />);
    expect(container.textContent).toBe("");
  });
});
