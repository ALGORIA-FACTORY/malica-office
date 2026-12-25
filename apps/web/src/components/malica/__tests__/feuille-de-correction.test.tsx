// @vitest-environment jsdom
/**
 * La feuille du crayon : corriger un montant lu sur une facture (#355).
 *
 * La zone de la photo vient au-dessus de la saisie, la saisie se lit par les
 * outils décimaux du Socle à la précision de la devise, et le verdict « tombe
 * juste » ou « pas encore » vient du jugement du serveur, jamais de l'écran (R3).
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: Record<string, unknown>) =>
      vars ? `${cle} ${JSON.stringify(vars)}` : cle,
    locale: "fr",
  }),
}));
vi.mock("@/hooks/use-superposition", () => ({ useSuperposition: () => undefined }));

import type { JugementDUneCorrection } from "@malica/socle/ports/repositories";

import { FeuilleDeCorrection } from "../feuille-de-correction";

const ferme: JugementDUneCorrection = {
  ferme: true,
  etat: "tranche",
  devise: "TND",
  montants: { baseHt: "15000.000", tva: "2850.000", droits: ["1.000"], ttc: "17851.000" },
  aVerifier: [],
};
const nonFerme: JugementDUneCorrection = {
  ferme: false,
  etat: "incoherent",
  devise: "TND",
  montants: null,
  aVerifier: ["totals.vat"],
};

function monter(surcharge: Partial<Parameters<typeof FeuilleDeCorrection>[0]> = {}) {
  const gestes = {
    onEnregistrer: vi.fn(),
    onFermer: vi.fn(),
    onTermine: vi.fn(),
  };
  render(
    <FeuilleDeCorrection
      champ="TVA"
      lu="2 350,000"
      devise="TND"
      decimales={3}
      zone={<div data-testid="zone">la zone de la photo</div>}
      enCours={false}
      faitLe={0}
      erreur={null}
      jugement={null}
      montantsRetenus={[]}
      champsAVerifier={[]}
      {...gestes}
      {...surcharge}
    />,
  );
  return gestes;
}

describe("la feuille du crayon", () => {
  afterEach(cleanup);

  it("montre la zone de la photo AU-DESSUS de la saisie, et ce qui avait été lu", () => {
    monter();
    const zone = screen.getByTestId("zone");
    const saisie = screen.getByRole("textbox");
    // La zone précède la saisie dans le document.
    expect(zone.compareDocumentPosition(saisie) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/pme\.crayon\.lu/).textContent).toContain("2 350,000");
    // Le rappel, une fois : on corrige ce que la machine a mal lu.
    expect(screen.getAllByText("pme.crayon.aide")).toHaveLength(1);
  });

  it("lit la saisie par les outils du Socle : « 2 850,000 » s'enregistre « 2850.000 »", () => {
    const g = monter();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "2 850,000" } });
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.enregistrer" }));
    expect(g.onEnregistrer).toHaveBeenCalledWith("2850.000");
  });

  it("refuse en le disant une saisie illisible ou plus précise que la devise", () => {
    const g = monter();
    const champ = screen.getByRole("textbox");
    fireEvent.change(champ, { target: { value: "abc" } });
    expect(screen.getByRole("alert").textContent).toContain("saisie.refus.illisible");
    expect(
      (screen.getByRole("button", { name: "pme.crayon.enregistrer" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.change(champ, { target: { value: "2850,0001" } });
    expect(screen.getByRole("alert").textContent).toContain("saisie.refus.tropPrecis");
    expect(g.onEnregistrer).not.toHaveBeenCalled();
  });

  it("dit « la facture tombe juste » quand le jugement ferme, avec les montants retenus", () => {
    const g = monter({
      jugement: ferme,
      montantsRetenus: [
        { libelle: "Base HT", valeur: "15 000,000" },
        { libelle: "TVA", valeur: "2 850,000" },
        { libelle: "Total", valeur: "17 851,000" },
      ],
    });
    expect(screen.getByText("pme.crayon.ferme")).toBeTruthy();
    expect(screen.queryByText("pme.crayon.valeurRetenue")).toBeNull();
    expect(screen.getByText(/2 850,000/)).toBeTruthy();
    // Plus de « Valider ces montants » : le jugement est rendu, la coche du bouton referme.
    expect(screen.queryByRole("button", { name: "pme.crayon.valider" })).toBeNull();
    expect(g.onTermine).not.toHaveBeenCalled();
  });

  it("une fois le jugement rendu, la coche du bouton referme la feuille ; la saisie est éteinte", () => {
    const g = monter({ jugement: ferme, faitLe: 1 });
    const bouton = screen.getByRole("button", { name: "pme.crayon.enregistrer" });
    expect(bouton.getAttribute("data-etat")).toBe("fait");
    expect((screen.getByRole("textbox") as HTMLInputElement).disabled).toBe(true);
    // La zone de la photo et « lu » laissent la place au verdict.
    expect(screen.queryByTestId("zone")).toBeNull();
    // jsdom ne joue pas les animations : la fin de la coche se signale à la main.
    for (const nom of ["animationend", "webkitAnimationEnd"]) {
      const fin = new Event(nom, { bubbles: true });
      Object.defineProperty(fin, "animationName", { value: "bouton-enregistrer-tient" });
      bouton.querySelector(".coche")?.dispatchEvent(fin);
    }
    expect(g.onTermine).toHaveBeenCalled();
  });

  it("pendant l'enregistrement, le bouton dit « Enregistrement… » (Azure, jamais ambre)", () => {
    monter({ enCours: true });
    const bouton = screen.getByRole("button", { name: /pme\.crayon\.enregistrer/ });
    expect(bouton.getAttribute("data-etat")).toBe("cours");
    expect(bouton.textContent).toContain("pme.enregistrement.enCours");
  });

  it("dit la valeur retenue quand le jugement ne ferme pas, nomme le champ, ne bloque pas", () => {
    const g = monter({ jugement: nonFerme, champsAVerifier: ["TVA"] });
    expect(screen.getByText("pme.crayon.valeurRetenue")).toBeTruthy();
    expect(screen.queryByText("pme.crayon.ferme")).toBeNull();
    expect(screen.getByText(/pme\.crayon\.aVerifier/).textContent).toContain("TVA");
    // Rien n'est bloqué : la phrase le dit, la feuille se refermera sur la coche.
    expect(screen.getByText(/pme\.crayon\.sansBloquer/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "pme.crayon.encore" })).toBeNull();
    expect(g.onTermine).not.toHaveBeenCalled();
  });

  it("dit le refus de la base dans la langue de la personne", () => {
    monter({ erreur: "Ce montant a trop de décimales." });
    expect(screen.getByRole("alert").textContent).toBe("Ce montant a trop de décimales.");
  });
});

describe("la feuille du crayon pour une ligne", () => {
  afterEach(cleanup);

  it("le code de TVA se choisit dans la liste donnée, jamais saisi : pas de champ libre, pas de taux", () => {
    const g = monter({
      genre: "code",
      champ: "Code TVA — ligne 1",
      lu: "TVA19",
      choix: [
        { code: "TVA19", label: "TVA taux normal", taux: "0.190000" },
        { code: "TVA07", label: "TVA taux réduit", taux: "0.070000" },
      ],
    });
    expect(screen.queryByRole("textbox")).toBeNull();
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.textContent?.replace(/[●○]/, ""))).toEqual([
      "TVA19 · TVA taux normal",
      "TVA07 · TVA taux réduit",
    ]);
    const enregistrer = screen.getByRole("button", {
      name: "pme.crayon.enregistrer",
    }) as HTMLButtonElement;
    expect(enregistrer.disabled).toBe(true);
    fireEvent.click(radios[1]!);
    expect(radios[1]!.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(enregistrer);
    expect(g.onEnregistrer).toHaveBeenCalledWith("TVA07");
  });

  it("une quantité se lit par le Socle, avec six décimales au plus", () => {
    const g = monter({ genre: "quantite", champ: "Quantité — ligne 1", lu: "200" });
    const champ = screen.getByRole("textbox");
    fireEvent.change(champ, { target: { value: "2,5" } });
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.enregistrer" }));
    expect(g.onEnregistrer).toHaveBeenCalledWith("2.5");
    fireEvent.change(champ, { target: { value: "1,1234567" } });
    expect(screen.getByRole("alert").textContent).toContain("saisie.refus.tropPrecis");
  });

  it("un libellé s'écrit tel qu'imprimé, blancs resserrés, et jamais vide", () => {
    const g = monter({ genre: "texte", champ: "Libellé — ligne 1", lu: "Ramettes" });
    const champ = screen.getByRole("textbox");
    const enregistrer = screen.getByRole("button", {
      name: "pme.crayon.enregistrer",
    }) as HTMLButtonElement;
    fireEvent.change(champ, { target: { value: "   " } });
    expect(enregistrer.disabled).toBe(true);
    fireEvent.change(champ, { target: { value: "  Ramettes   A4 " } });
    fireEvent.click(enregistrer);
    expect(g.onEnregistrer).toHaveBeenCalledWith("Ramettes A4");
  });

  it("un montant de ligne suit les décimales de la devise", () => {
    monter({ genre: "montant", champ: "Prix unitaire HT — ligne 1", decimales: 2 });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "25,001" } });
    expect(screen.getByRole("alert").textContent).toContain("saisie.refus.tropPrecis");
  });
});

describe("la feuille du crayon pour la retenue à la source non lue", () => {
  afterEach(cleanup);

  const retenues = [
    {
      code: "RAS_MARCHES_ACQUISITIONS",
      taux: "0.015",
      libelle: "Retenue sur acquisitions",
      seuil: "1000.000",
      base: "ttc" as const,
      famille: "ir" as const,
      sens: "tous" as const,
    },
    {
      code: "rs_tva_publique",
      taux: "0.25",
      libelle: "TVA retenue par un payeur public",
      seuil: null,
      base: "tva" as const,
      famille: "tva" as const,
      sens: "vente" as const,
    },
  ];

  it("le taux se choisit dans la liste du référentiel, jamais un montant saisi : pas de champ libre", () => {
    monter({ genre: "retenue", champ: "Retenue à la source", lu: null, retenues });
    expect(screen.queryByRole("textbox")).toBeNull();
    const radios = screen.getAllByRole("radio");
    // « Aucune retenue » d'abord, puis chaque taux du référentiel avec son libellé, son taux, sa famille.
    expect(radios).toHaveLength(3);
    expect(radios[0]!.textContent).toContain("pme.crayon.retenue.aucune");
    expect(radios[1]!.textContent).toContain("Retenue sur acquisitions");
    expect(radios[1]!.textContent).toMatch(/1,5\s?%/u);
    expect(radios[1]!.textContent).toContain("pme.crayon.retenue.famille.ir");
    expect(radios[1]!.textContent).toContain("pme.crayon.retenue.seuil");
    expect(radios[2]!.textContent).toMatch(/25\s?%/u);
    expect(radios[2]!.textContent).toContain("pme.crayon.retenue.famille.tva");
    expect(radios[2]!.textContent).not.toContain("pme.crayon.retenue.seuil");
  });

  it("le groupe a un nom, et chaque choix un contour de focus visible", () => {
    monter({ genre: "retenue", champ: "Retenue à la source", lu: null, retenues });
    expect(screen.getByRole("radiogroup").getAttribute("aria-label")).toBe(
      "pme.crayon.champRetenue",
    );
    for (const r of screen.getAllByRole("radio"))
      expect(r.className).toContain("focus-visible:outline");
  });

  it("rien n'est enregistrable avant un choix ; le code choisi part tel quel, sans montant", () => {
    const g = monter({ genre: "retenue", champ: "Retenue à la source", lu: null, retenues });
    const enregistrer = screen.getByRole("button", {
      name: "pme.crayon.enregistrer",
    }) as HTMLButtonElement;
    expect(enregistrer.disabled).toBe(true);
    fireEvent.click(screen.getAllByRole("radio")[1]!);
    expect(enregistrer.disabled).toBe(false);
    fireEvent.click(enregistrer);
    expect(g.onEnregistrer).toHaveBeenCalledWith("RAS_MARCHES_ACQUISITIONS");
  });

  it("« aucune retenue » se choisit aussi : la valeur vide, qu'aucun code du référentiel ne porte", () => {
    const g = monter({ genre: "retenue", champ: "Retenue à la source", lu: null, retenues });
    fireEvent.click(screen.getAllByRole("radio")[0]!);
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.enregistrer" }));
    expect(g.onEnregistrer).toHaveBeenCalledWith("");
  });

  it("la liste vide se dit, et « aucune retenue » reste possible ; en chargement, on le dit", () => {
    monter({ genre: "retenue", champ: "Retenue à la source", lu: null, retenues: [] });
    expect(screen.getByText("pme.crayon.retenue.vide")).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    cleanup();
    monter({ genre: "retenue", champ: "Retenue à la source", lu: null });
    expect(screen.getByText("common.loading")).toBeTruthy();
  });

  it("l'aide dit que le montant est calculé, pas saisi", () => {
    monter({ genre: "retenue", champ: "Retenue à la source", lu: null, retenues });
    expect(screen.getByText("pme.crayon.aideRetenue")).toBeTruthy();
    expect(screen.queryByText("pme.crayon.aide")).toBeNull();
  });
});

describe("la feuille du crayon pour la date (10 décembre 2026)", () => {
  afterEach(cleanup);
  const date = (surcharge: Partial<Parameters<typeof FeuilleDeCorrection>[0]> = {}) =>
    monter({
      champ: "Date",
      genre: "date",
      lu: "03/11/2026",
      luCanonique: "2026-11-03",
      ...surcharge,
    });

  it("s'ouvre sur la date retenue, et la garder telle que lue, c'est « C'est juste »", () => {
    const g = date();
    const champ = screen.getByLabelText("pme.crayon.champDate") as HTMLInputElement;
    expect(champ.type).toBe("date");
    expect(champ.value).toBe("2026-11-03");
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.cestJuste" }));
    expect(g.onEnregistrer).toHaveBeenCalledWith("2026-11-03");
  });

  it("une autre date s'enregistre comme une correction", () => {
    const g = date();
    fireEvent.change(screen.getByLabelText("pme.crayon.champDate"), {
      target: { value: "2026-11-08" },
    });
    fireEvent.click(screen.getByRole("button", { name: "pme.crayon.enregistrer" }));
    expect(g.onEnregistrer).toHaveBeenCalledWith("2026-11-08");
  });

  it("une date déjà corrigée rouvre la date dite, pas la date lue", () => {
    date({ retenue: "2026-11-08" });
    expect((screen.getByLabelText("pme.crayon.champDate") as HTMLInputElement).value).toBe(
      "2026-11-08",
    );
  });

  it("une date à venir ne se propose pas au sélecteur", () => {
    date();
    const max = (screen.getByLabelText("pme.crayon.champDate") as HTMLInputElement).max;
    expect(max).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
