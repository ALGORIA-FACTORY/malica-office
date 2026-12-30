// @vitest-environment jsdom
/**
 * Corriger le type d'une pièce, côté PME.
 *
 * Décision du dirigeant, 29 octobre 2026 : dans un dossier dont le cabinet
 * tient les livres, le sens d'une pièce (achat ou vente) se tranche au
 * cabinet. La feuille ne propose donc plus les dossiers dont le type porte une
 * écriture ; un dossier autonome, ou sans cabinet, les garde.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@/hooks/use-superposition", () => ({ usePiegeDeFocus: () => undefined }));
vi.mock("@/hooks/use-dossiers", () => ({
  useDossiers: () => ({
    lectures: [],
    dossiers: [
      { code: "achats", libelle: "Achats", teinte: "a", periode: "mois", typeParDefaut: "fa" },
      { code: "ventes", libelle: "Ventes", teinte: "v", periode: "mois", typeParDefaut: "fv" },
      { code: "tickets", libelle: "Tickets", teinte: "t", periode: "mois", typeParDefaut: "tk" },
      { code: "banque", libelle: "Banque", teinte: "b", periode: "mois", typeParDefaut: "rb" },
      { code: "gouv", libelle: "Gouvernance", teinte: "g", periode: "annee", typeParDefaut: "dg" },
    ],
    // Les grilles au crayon : un type que plusieurs grilles lisent s'ouvre sur elles.
    grilles: [
      { grille: "rapport_cac", type: "dg" },
      { grille: "procuration", type: "dg" },
      { grille: "pv_age", type: "pv_age" },
    ],
    // Les codes sont ceux du référentiel de l'essai : seul `porteEcriture` décide.
    types: [
      {
        code: "fa",
        libelle: "Facture reçue",
        dossier: "achats",
        dossierSiVente: null,
        porteEcriture: true,
      },
      {
        code: "fv",
        libelle: "Facture émise",
        dossier: "ventes",
        dossierSiVente: null,
        porteEcriture: true,
      },
      {
        code: "tk",
        libelle: "Ticket",
        dossier: "tickets",
        dossierSiVente: null,
        porteEcriture: false,
      },
      {
        code: "rb",
        libelle: "Relevé",
        dossier: "banque",
        dossierSiVente: null,
        porteEcriture: false,
      },
      {
        code: "dg",
        libelle: "Document de gouvernance",
        dossier: "gouv",
        dossierSiVente: null,
        porteEcriture: false,
        proposeALaCapture: true,
      },
      {
        code: "pv_age",
        libelle: "PV d'AGE",
        dossier: "gouv",
        dossierSiVente: null,
        porteEcriture: false,
        proposeEnCorrection: true,
      },
      // Les sous-types des deux portes (planche 3) : leurs codes sont ceux du référentiel.
      {
        code: "facture_achat",
        proposeEnCorrection: true,
        libelle: "Facture d'achat",
        dossier: "achats",
        dossierSiVente: null,
        porteEcriture: true,
      },
      {
        code: "facture_vente",
        proposeEnCorrection: true,
        libelle: "Facture de vente",
        dossier: "ventes",
        dossierSiVente: null,
        porteEcriture: true,
      },
      {
        code: "avoir",
        proposeEnCorrection: true,
        libelle: "Avoir",
        dossier: "achats",
        dossierSiVente: "ventes",
        porteEcriture: false,
      },
    ],
  }),
}));

import { QuestionDuType } from "../question-du-type";

const proposes = () => screen.getAllByRole("button").map((b) => b.textContent ?? "");

describe("corriger le type d'une pièce", () => {
  afterEach(cleanup);

  it("le cabinet tient les livres : ni achat ni vente ne se choisit à la PME", () => {
    render(
      <QuestionDuType
        documents={["Ticket"]}
        actuel={{ typeDeDocument: "tk", kind: null }}
        sensAuCabinet
        mode="correction"
        onRepondre={vi.fn()}
        onAnnuler={vi.fn()}
      />,
    );
    const tuiles = proposes();
    expect(tuiles.some((x) => x.includes("Achats"))).toBe(false);
    expect(tuiles.some((x) => x.includes("Ventes"))).toBe(false);
    expect(tuiles.some((x) => x.includes("Banque"))).toBe(true);
  });

  it("le dossier où la pièce est déjà reste proposé : le choisir ne change rien", () => {
    render(
      <QuestionDuType
        documents={["Facture"]}
        actuel={{ typeDeDocument: "fa", kind: null }}
        sensAuCabinet
        mode="correction"
        onRepondre={vi.fn()}
        onAnnuler={vi.fn()}
      />,
    );
    const tuiles = proposes();
    expect(tuiles.some((x) => x.includes("Achats"))).toBe(true);
    expect(tuiles.some((x) => x.includes("Ventes"))).toBe(false);
  });

  it("un dossier autonome, ou sans cabinet, garde tous ses dossiers", () => {
    render(
      <QuestionDuType
        documents={["Ticket"]}
        actuel={{ typeDeDocument: "tk", kind: null }}
        mode="correction"
        onRepondre={vi.fn()}
        onAnnuler={vi.fn()}
      />,
    );
    const tuiles = proposes();
    expect(tuiles.some((x) => x.includes("Achats"))).toBe(true);
    expect(tuiles.some((x) => x.includes("Ventes"))).toBe(true);
  });

  /*
   * Le dirigeant, 21 novembre 2026 : « je n'ai pas pu cliquer Ventes en haut, et lorsque je
   * clique Avoir en bas le bouton en haut revient à l'achat ».
   */
  it("la porte touchée s'encadre aussitôt", () => {
    render(
      <QuestionDuType
        documents={["Avoir"]}
        actuel={{ typeDeDocument: "avoir", kind: null }}
        mode="correction"
        onRepondre={vi.fn()}
        onAnnuler={vi.fn()}
      />,
    );
    const ventes = screen.getByRole("button", { name: /Ventes/ });
    expect(ventes.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(ventes);
    expect(ventes.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Achats/ }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("Ventes → Avoir dit un avoir SUR VENTE ; Achats → Avoir, sur achat", () => {
    const onRepondre = vi.fn();
    render(
      <QuestionDuType
        documents={["Avoir"]}
        actuel={{ typeDeDocument: "avoir", kind: null }}
        mode="correction"
        onRepondre={onRepondre}
        onAnnuler={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Ventes/ }));
    fireEvent.click(screen.getByRole("button", { name: "Avoir" }));
    expect(onRepondre).toHaveBeenLastCalledWith("avoir", "facture_vente");
    fireEvent.click(screen.getByRole("button", { name: /Achats/ }));
    fireEvent.click(screen.getByRole("button", { name: "Avoir" }));
    expect(onRepondre).toHaveBeenLastCalledWith("avoir", "facture_achat");
  });

  it("le cabinet tient les livres : la PME propose le côté d'un avoir, pas une facture", () => {
    render(
      <QuestionDuType
        documents={["Avoir"]}
        actuel={{ typeDeDocument: "avoir", kind: null }}
        sensAuCabinet
        mode="correction"
        onRepondre={vi.fn()}
        onAnnuler={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Ventes/ }));
    expect(screen.queryByRole("button", { name: "Avoir" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Facture de vente" })).toBeNull();
  });

  /*
   * Le dirigeant, 9 décembre 2026 : la personne doit pouvoir dire « PV d'AGE ». Le second niveau
   * vient du référentiel pour chaque dossier, pas d'une liste écrite dans le code.
   */
  it("en correction, Gouvernance ouvre ses types précis, tirés du référentiel", () => {
    const onRepondre = vi.fn();
    render(
      <QuestionDuType
        documents={["PV"]}
        actuel={{ typeDeDocument: "dg", kind: null }}
        mode="correction"
        onRepondre={onRepondre}
        onAnnuler={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Gouvernance/ }));
    fireEvent.click(screen.getByRole("button", { name: "PV d'AGE" }));
    expect(onRepondre).toHaveBeenLastCalledWith("pv_age", undefined);
  });

  it("un type que plusieurs grilles lisent s'ouvre sur elles : la grille part avec son type", () => {
    const onRepondre = vi.fn();
    render(
      <QuestionDuType
        documents={["Rapport"]}
        actuel={{ typeDeDocument: "dg", kind: null, grille: "procuration" }}
        mode="correction"
        onRepondre={onRepondre}
        onAnnuler={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Gouvernance/ }));
    // « Document de gouvernance » ne se propose plus seul : ses grilles le remplacent.
    expect(screen.queryByRole("button", { name: "Document de gouvernance" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "pme.famille.titre.procuration" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "pme.famille.titre.rapport_cac" }));
    expect(onRepondre).toHaveBeenLastCalledWith("dg", undefined, "rapport_cac");
  });
});

describe("dire le type à l'import", () => {
  afterEach(cleanup);

  const alImport = () => {
    const onRepondre = vi.fn();
    const onPasser = vi.fn();
    render(
      <QuestionDuType
        documents={["scan.jpg"]}
        mode="capture"
        onRepondre={onRepondre}
        onPasser={onPasser}
      />,
    );
    return { onRepondre, onPasser };
  };

  it("« Ventes » s'ouvre sur ses types précis ; l'avoir part avec son côté", () => {
    const { onRepondre } = alImport();
    fireEvent.click(screen.getByRole("button", { name: /Ventes/ }));
    expect(onRepondre).not.toHaveBeenCalled();
    expect(proposes()).toEqual(["", "Facture de vente", "Avoir", "pme.type.passer"]);
    fireEvent.click(screen.getByRole("button", { name: "Avoir" }));
    expect(onRepondre).toHaveBeenCalledExactlyOnceWith("avoir", "facture_vente");
  });

  it("le retour rend les dossiers, et « Je ne sais pas » garde le dossier choisi", () => {
    const { onRepondre, onPasser } = alImport();
    fireEvent.click(screen.getByRole("button", { name: /Achats/ }));
    fireEvent.click(screen.getByRole("button", { name: "common.retour" }));
    expect(screen.queryByRole("button", { name: /Ventes/ })).not.toBeNull();
    expect(document.activeElement?.textContent).toContain("Achats");
    fireEvent.click(screen.getByRole("button", { name: /Achats/ }));
    fireEvent.click(screen.getByRole("button", { name: "pme.type.passer" }));
    expect(onRepondre).toHaveBeenCalledExactlyOnceWith("fa");
    expect(onPasser).not.toHaveBeenCalled();
  });

  it("les types seuls : la grille se trouve à la lecture", () => {
    alImport();
    fireEvent.click(screen.getByRole("button", { name: /Gouvernance/ }));
    expect(screen.queryByRole("button", { name: "Document de gouvernance" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /pme\.famille/ })).toBeNull();
  });

  it("un dossier d'un seul type répond d'un toucher", () => {
    const { onRepondre } = alImport();
    fireEvent.click(screen.getByRole("button", { name: /Banque/ }));
    expect(onRepondre).toHaveBeenCalledExactlyOnceWith("rb");
  });
});
