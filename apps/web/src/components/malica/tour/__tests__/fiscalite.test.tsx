// @vitest-environment jsdom
/**
 * Tour › Fiscalité (décision du CEO du 1er décembre 2026) : ce qui est en vigueur et son historique, la
 * publication d'une période, le contrôle (trou, chevauchement, couverture de la prochaine échéance), le
 * comblement et le journal. Rendu en français, en anglais et en arabe (RTL) ; cibles de 44 px ; montants,
 * taux et dates lus de gauche à droite. Aucune valeur d'ici n'est celle d'une loi : données d'essai FICTIVES.
 */
import type { ControleFiscalDeLaTour, FiscaliteDeLaTour } from "@malica/socle/ports/repositories";
import { MESSAGES } from "@malica/socle/messages";
import { remplirLeGabarit } from "@malica/socle/gabarit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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

/** Ce que l'écran demande à la tour : le relevé, le contrôle, la publication, le comblement. */
const tour = vi.hoisted(() => ({
  fiscaliteLire: vi.fn(),
  fiscaliteControler: vi.fn(),
  fiscalitePublier: vi.fn(),
  fiscaliteCombler: vi.fn(),
}));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ tour }) }));

import { chargerLaLangue } from "@/i18n/dictionnaires";
import { ErreurApi } from "@/lib/transport/erreurs";

import {
  ControlerLaFiscalite,
  LaFiscaliteEnVigueur,
  LeJournalDeLaFiscalite,
  PublierLaFiscalite,
} from "../fiscalite";

const FICTIF = "Source d'essai (TEST FICTIF)";

/** Un relevé d'essai : la loi de l'épreuve est fictive (21 et 1,5), jamais celle d'une loi de finances. */
const RELEVE: FiscaliteDeLaTour = {
  jour: "2027-01-10",
  juridiction: "TN",
  pack: "TEST.1",
  en_vigueur: {
    taux: "0.210000",
    timbre: "1.500000",
    devise: "TND",
    code_tva: "CODE-ESSAI",
    refus: null,
  },
  lignes: [
    {
      nature: "tva",
      code: "CODE-ESSAI",
      label: "TEST FICTIF",
      valeur: "0.190000",
      valide_du: "2026-01-01",
      valide_au: "2026-12-31",
      reference: FICTIF,
      sans_source: false,
      pack: "TEST.1",
    },
    {
      nature: "tva",
      code: "CODE-ESSAI",
      label: "TEST FICTIF",
      valeur: "0.210000",
      valide_du: "2027-01-01",
      valide_au: null,
      reference: null,
      sans_source: true,
      pack: "TEST.1",
    },
    {
      nature: "parametre",
      code: "param.essai",
      label: "param.essai",
      valeur: "1.500000",
      valide_du: "2027-01-01",
      valide_au: null,
      reference: FICTIF,
      sans_source: false,
      pack: "TEST.1",
    },
  ],
  prochaine_echeance: "2027-02-01",
  journal: [
    {
      le: "2027-01-05T09:30:00Z",
      par: "Opératrice d'essai",
      geste: "publiee",
      motif: "Motif d'essai",
      source: FICTIF,
      payload: {},
    },
    {
      le: "2027-01-06T10:00:00Z",
      par: "Opératrice d'essai",
      geste: "controlee",
      motif: null,
      source: null,
      payload: { du: "2027-01-01", au: "2027-02-01", plages: 2 },
    },
  ],
};

/** Un contrôle d'essai : un trou PASSÉ, un chevauchement, et une échéance prochaine non couverte. */
const CONTROLE: ControleFiscalDeLaTour = {
  du: "2027-01-01",
  au: "2027-02-01",
  plages: [
    {
      du: "2027-01-03",
      au: "2027-01-05",
      jours: 3,
      refus: "refus.referentiel.manquant",
      detail: "aucune ligne CODE-ESSAI au 2027-01-03",
    },
    {
      du: "2027-01-20",
      au: "2027-02-01",
      jours: 13,
      refus: "refus.referentiel.ambigu",
      detail: "2 lignes CODE-ESSAI se chevauchent au 2027-01-20",
    },
  ],
  echeance: { jour: "2027-02-01", ok: false, refus: "refus.referentiel.ambigu", detail: null },
};

function monter(...cartes: Array<() => React.JSX.Element>) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      {cartes.map((C, i) => (
        <C key={i} />
      ))}
    </QueryClientProvider>,
  );
}
const TOUTES = [
  LaFiscaliteEnVigueur,
  PublierLaFiscalite,
  ControlerLaFiscalite,
  LeJournalDeLaFiscalite,
];

const phrase = (cle: string, v: Record<string, string | number> = {}) =>
  remplirLeGabarit((MESSAGES[langue.courante] as Record<string, string>)[cle]!, v);

beforeAll(async () => {
  await chargerLaLangue("en");
  await chargerLaLangue("ar");
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  langue.courante = "fr";
});

function preparer(locale: "fr" | "en" | "ar" = "fr") {
  langue.courante = locale;
  tour.fiscaliteLire.mockResolvedValue(RELEVE);
  tour.fiscaliteControler.mockResolvedValue(CONTROLE);
  tour.fiscalitePublier.mockResolvedValue({});
  tour.fiscaliteCombler.mockResolvedValue({});
}

describe("l'écran Fiscalité : ce qui est en vigueur", () => {
  it("montre ce que la base rend : taux en pourcentage, timbre avec sa devise, code, jour, historique", async () => {
    preparer();
    monter(LaFiscaliteEnVigueur);
    const carte = await waitFor(() => {
      const c = document.querySelector("[data-fiscalite-vigueur]") as HTMLElement;
      expect(c.querySelector("dl")).toBeTruthy();
      return c;
    });
    const valeurs = Array.from(carte.querySelectorAll("dd")).map((d) => d.textContent);
    expect(valeurs[0]).toMatch(/^21\s?%$/);
    expect(valeurs[1]).toContain("1,500");
    expect(valeurs[1]).toContain("TND");
    expect(valeurs[2]).toBe("CODE-ESSAI");
    expect(carte.textContent).toContain("10/01/2027");
    expect(carte.querySelectorAll("[data-fiscalite-ligne]")).toHaveLength(3);
    expect(carte.querySelector("[data-fiscalite-verdict]")?.textContent).toContain(
      "texte officiel",
    );
  });

  it("une ligne sans source écrite porte la mention datée « à vérifier sur le texte officiel »", async () => {
    preparer();
    monter(LaFiscaliteEnVigueur);
    await screen.findByText(/CODE-ESSAI/, { selector: "dd bdi" });
    const sansSource = document.querySelectorAll('[data-sans-source="oui"]');
    expect(sansSource).toHaveLength(1);
    const mention = sansSource[0]!.querySelector("[data-a-confirmer]")!;
    expect(mention.textContent).toContain("à vérifier sur le texte officiel");
    expect(mention.textContent).toContain("10/01/2027");
    expect(document.querySelectorAll('[data-sans-source="non"] [data-a-confirmer]')).toHaveLength(
      0,
    );
  });

  it("un trou aujourd'hui se dit, nommé, sans casser l'écran", async () => {
    preparer();
    tour.fiscaliteLire.mockResolvedValue({
      ...RELEVE,
      en_vigueur: { refus: "refus.referentiel.manquant" },
    });
    monter(LaFiscaliteEnVigueur);
    const alerte = await waitFor(() => {
      const a = document.querySelector("[data-fiscalite-trou-aujourdhui]");
      expect(a).toBeTruthy();
      return a!;
    });
    expect(alerte.textContent).toContain(phrase("refus.referentiel.manquant"));
    expect(document.querySelectorAll("[data-fiscalite-ligne]")).toHaveLength(3);
  });
});

describe("(c) le contrôle : un trou, un chevauchement, l'échéance, visibles à l'écran", () => {
  it("la plage proposée va d'aujourd'hui à la prochaine échéance ; le résultat nomme chaque défaut", async () => {
    preparer();
    monter(LaFiscaliteEnVigueur, ControlerLaFiscalite);
    const carte = await waitFor(() => {
      const c = document.querySelector("[data-fiscalite-controle]") as HTMLElement;
      const dates = c.querySelectorAll<HTMLInputElement>('input[type="date"]');
      expect(dates[0]!.value).toBe(RELEVE.jour);
      expect(dates[1]!.value).toBe(RELEVE.prochaine_echeance);
      return c;
    });
    fireEvent.click(
      within(carte).getByRole("button", { name: phrase("tour.fiscalite.controle.lancer") }),
    );
    await waitFor(() =>
      expect(tour.fiscaliteControler).toHaveBeenCalledWith(RELEVE.jour, RELEVE.prochaine_echeance),
    );
    await waitFor(() => expect(carte.querySelector("[data-fiscalite-plage]")).toBeTruthy());
    const trou = carte.querySelector('[data-fiscalite-plage="trou"]')!;
    const chevauchement = carte.querySelector('[data-fiscalite-plage="chevauchement"]')!;
    expect(trou.textContent).toContain(phrase("tour.fiscalite.genre.trou"));
    expect(trou.textContent).toContain("03/01/2027");
    expect(trou.textContent).toContain("05/01/2027");
    expect(trou.textContent).toContain(phrase("refus.referentiel.manquant"));
    expect(chevauchement.textContent).toContain(phrase("tour.fiscalite.genre.chevauchement"));
    expect(chevauchement.textContent).toContain(phrase("refus.referentiel.ambigu"));
    // Un chevauchement ne se comble pas depuis la tour : il le dit, il n'offre pas de faux geste.
    expect(chevauchement.querySelector("button")).toBeNull();
    expect(chevauchement.textContent).toContain(phrase("tour.fiscalite.combler.chevauchement"));
    const echeance = carte.querySelector('[data-fiscalite-echeance="non-couverte"]')!;
    expect(echeance.textContent).toContain("01/02/2027");
  });

  it("une plage saine le dit", async () => {
    preparer();
    tour.fiscaliteControler.mockResolvedValue({ ...CONTROLE, plages: [], echeance: null });
    monter(LaFiscaliteEnVigueur, ControlerLaFiscalite);
    await screen.findByText(phrase("tour.fiscalite.controle.lancer"));
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: phrase("tour.fiscalite.controle.lancer"),
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: phrase("tour.fiscalite.controle.lancer") }));
    await waitFor(() => expect(document.querySelector("[data-fiscalite-sain]")).toBeTruthy());
  });
});

describe("(d) combler un trou passé, et publier", () => {
  it("combler transmet les jours du trou, la fraction du taux, la référence et le motif ; puis relance le contrôle", async () => {
    preparer();
    monter(LaFiscaliteEnVigueur, ControlerLaFiscalite);
    await waitFor(() =>
      expect(
        (document.querySelector('[data-fiscalite-controle] input[type="date"]') as HTMLInputElement)
          .value,
      ).toBe(RELEVE.jour),
    );
    fireEvent.click(screen.getByRole("button", { name: phrase("tour.fiscalite.controle.lancer") }));
    const ouvrir = await screen.findByRole("button", {
      name: phrase("tour.fiscalite.combler.ouvrir"),
    });
    fireEvent.click(ouvrir);
    const zone = document.querySelector("[data-fiscalite-combler]") as HTMLElement;
    fireEvent.change(within(zone).getByLabelText(phrase("tour.fiscalite.combler.taux")), {
      target: { value: "7,25" },
    });
    fireEvent.change(within(zone).getByLabelText(phrase("tour.fiscalite.publier.reference")), {
      target: { value: FICTIF },
    });
    fireEvent.change(within(zone).getByLabelText(phrase("tour.fiscalite.motif")), {
      target: { value: "Motif d'essai" },
    });
    fireEvent.click(
      within(zone).getByRole("button", { name: phrase("tour.fiscalite.combler.valider") }),
    );
    await waitFor(() =>
      expect(tour.fiscaliteCombler).toHaveBeenCalledWith(
        "2027-01-03",
        "2027-01-05",
        "0.0725",
        null,
        null,
        FICTIF,
        "Motif d'essai",
      ),
    );
    // Le contrôle est relancé : l'écran ne croit pas son propre geste.
    await waitFor(() => expect(tour.fiscaliteControler).toHaveBeenCalledTimes(2));
  });

  it("un trou à venir ne se comble pas : l'écran dit de publier", async () => {
    preparer();
    tour.fiscaliteControler.mockResolvedValue({
      ...CONTROLE,
      plages: [{ ...CONTROLE.plages[0]!, du: "2027-03-01", au: "2027-03-02", jours: 2 }],
    });
    monter(LaFiscaliteEnVigueur, ControlerLaFiscalite);
    await waitFor(() =>
      expect(
        (document.querySelector('[data-fiscalite-controle] input[type="date"]') as HTMLInputElement)
          .value,
      ).toBe(RELEVE.jour),
    );
    fireEvent.click(screen.getByRole("button", { name: phrase("tour.fiscalite.controle.lancer") }));
    const trou = await waitFor(() => {
      const t = document.querySelector('[data-fiscalite-plage="trou"]');
      expect(t).toBeTruthy();
      return t as HTMLElement;
    });
    expect(trou.querySelector("button")).toBeNull();
    expect(trou.textContent).toContain(phrase("tour.fiscalite.combler.futur"));
  });

  it("publier transmet la date, le taux en fraction, le timbre, la référence et le motif ; le formulaire se vide", async () => {
    preparer();
    monter(LaFiscaliteEnVigueur, PublierLaFiscalite);
    await screen.findByText(/CODE-ESSAI/, { selector: "dd bdi" });
    const carte = document.querySelector("[data-fiscalite-publier]") as HTMLElement;
    const dateChamp = carte.querySelector('input[type="date"]') as HTMLInputElement;
    expect(dateChamp.min).toBe("2027-01-11");
    fireEvent.change(dateChamp, { target: { value: "2027-06-01" } });
    fireEvent.change(within(carte).getByLabelText(phrase("tour.fiscalite.publier.taux")), {
      target: { value: "21" },
    });
    fireEvent.change(within(carte).getByLabelText(phrase("tour.fiscalite.publier.timbre")), {
      target: { value: "1,5" },
    });
    fireEvent.change(within(carte).getByLabelText(phrase("tour.fiscalite.publier.reference")), {
      target: { value: FICTIF },
    });
    fireEvent.change(within(carte).getByLabelText(phrase("tour.fiscalite.motif")), {
      target: { value: "Motif d'essai" },
    });
    fireEvent.click(
      within(carte).getByRole("button", { name: phrase("tour.fiscalite.publier.valider") }),
    );
    await waitFor(() =>
      expect(tour.fiscalitePublier).toHaveBeenCalledWith(
        "2027-06-01",
        "0.21",
        "1.5",
        null,
        FICTIF,
        "Motif d'essai",
      ),
    );
    await waitFor(() => expect(carte.querySelector("[data-fiscalite-retour]")).toBeTruthy());
    expect(
      (within(carte).getByLabelText(phrase("tour.fiscalite.motif")) as HTMLInputElement).value,
    ).toBe("");
  });

  it("un taux illisible n'est pas transmis : l'écran le dit", async () => {
    preparer();
    monter(LaFiscaliteEnVigueur, PublierLaFiscalite);
    await screen.findByText(/CODE-ESSAI/, { selector: "dd bdi" });
    const carte = document.querySelector("[data-fiscalite-publier]") as HTMLElement;
    fireEvent.change(carte.querySelector('input[type="date"]')!, {
      target: { value: "2027-06-01" },
    });
    fireEvent.change(within(carte).getByLabelText(phrase("tour.fiscalite.publier.taux")), {
      target: { value: "101" },
    });
    expect(carte.textContent).toContain(phrase("tour.fiscalite.saisie_invalide"));
    expect(
      (
        within(carte).getByRole("button", {
          name: phrase("tour.fiscalite.publier.valider"),
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

describe("(b) un refus nommé se dit dans la langue de la personne", () => {
  for (const locale of ["fr", "en", "ar"] as const) {
    for (const cle of [
      "refus.fiscalite.motif_manquant",
      "refus.fiscalite.reference_manquante",
      "refus.fiscalite.retroactive",
    ]) {
      it(`${cle} en ${locale}`, async () => {
        preparer(locale);
        await chargerLaLangue(locale);
        tour.fiscalitePublier.mockRejectedValue(new ErreurApi(cle, 422));
        monter(LaFiscaliteEnVigueur, PublierLaFiscalite);
        await waitFor(() =>
          expect(document.querySelector("[data-fiscalite-vigueur] dl")).toBeTruthy(),
        );
        const carte = document.querySelector("[data-fiscalite-publier]") as HTMLElement;
        fireEvent.change(carte.querySelector('input[type="date"]')!, {
          target: { value: "2027-06-01" },
        });
        fireEvent.change(within(carte).getByLabelText(phrase("tour.fiscalite.publier.taux")), {
          target: { value: "21" },
        });
        // Ni référence ni motif : l'écran transmet, la base refuse, l'écran le dit.
        fireEvent.click(
          within(carte).getByRole("button", { name: phrase("tour.fiscalite.publier.valider") }),
        );
        await waitFor(() => expect(carte.querySelector("[data-fiscalite-retour]")).toBeTruthy());
        const dit = carte.querySelector("[data-fiscalite-retour]")!.textContent!;
        expect(dit).toBe(phrase(cle));
        expect(dit).not.toContain("refus.");
      });
    }
  }
});

describe("(e) trois langues, RTL, cibles de 44 px", () => {
  for (const locale of ["fr", "en", "ar"] as const) {
    it(`${locale} : aucune clé nue à l'écran, montants et dates lus de gauche à droite`, async () => {
      preparer(locale);
      monter(...TOUTES);
      await waitFor(() =>
        expect(document.querySelector("[data-fiscalite-vigueur] dl")).toBeTruthy(),
      );
      fireEvent.click(
        screen.getByRole("button", { name: phrase("tour.fiscalite.controle.lancer") }),
      );
      await waitFor(() => expect(document.querySelector("[data-fiscalite-plage]")).toBeTruthy());
      const racine = document.body;
      expect(racine.textContent).not.toMatch(/tour\.fiscalite\.|refus\.[a-z_]+\./);
      // Tous les montants, taux, codes et dates sont isolés en gauche-à-droite.
      for (const dd of Array.from(document.querySelectorAll("[data-fiscalite-vigueur] dd"))) {
        // Isolé DANS la case : posé sur elle, le sens l'éloignait de son intitulé en arabe.
        expect(dd.getAttribute("dir"), dd.textContent ?? "").toBeNull();
        expect(dd.querySelector(':scope > [dir="ltr"]')?.textContent).toBe(dd.textContent);
      }
      for (const td of Array.from(
        document.querySelectorAll("[data-fiscalite-ligne] td:nth-child(n+2):nth-child(-n+5)"),
      )) {
        // Isolé DANS la cellule : posé sur elle, le sens l'éloignait de son intitulé en arabe.
        expect(td.getAttribute("dir"), td.textContent ?? "").toBeNull();
        expect(td.querySelector(':scope > [dir="ltr"]')?.textContent).toBe(td.textContent);
      }
      for (const input of Array.from(document.querySelectorAll('input[type="date"]')))
        expect(input.getAttribute("dir")).toBe("ltr");
      // Des marges et des alignements LOGIQUES : jamais gauche/droite en dur.
      expect(racine.innerHTML).not.toMatch(
        /(?:^|[\s"'])(?:-?m[lr]|p[lr])-\d|text-(?:left|right)|float-(?:left|right)|border-[lr]\b|\b(?:left|right)-\d/,
      );
      if (locale === "ar") {
        expect(racine.textContent).toContain(phrase("tour.fiscalite.vigueur.titre"));
        expect(racine.textContent).toMatch(/[؀-ۿ]/);
      }
    });
  }

  it("chaque champ, chaque bouton et chaque détail porte une cible de 44 px au moins (min-h-11)", async () => {
    preparer();
    monter(...TOUTES);
    await waitFor(() => expect(document.querySelector("[data-fiscalite-vigueur] dl")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: phrase("tour.fiscalite.controle.lancer") }));
    fireEvent.click(
      await screen.findByRole("button", { name: phrase("tour.fiscalite.combler.ouvrir") }),
    );
    const cibles = Array.from(document.querySelectorAll("input, button, summary"));
    expect(cibles.length).toBeGreaterThan(12);
    const trop_petites = cibles.filter((c) => !/\bmin-h-11\b/.test(c.getAttribute("class") ?? ""));
    expect(trop_petites.map((c) => c.outerHTML.slice(0, 120))).toEqual([]);
  });

  it("le journal dit qui, quoi, d'après quelle source et pourquoi", async () => {
    preparer();
    monter(LeJournalDeLaFiscalite);
    const publiee = await waitFor(() => {
      const l = document.querySelector('[data-fiscalite-geste="publiee"]');
      expect(l).toBeTruthy();
      return l as HTMLElement;
    });
    expect(publiee.textContent).toContain("Opératrice d'essai");
    expect(publiee.textContent).toContain(
      phrase("tour.fiscalite.journal.motif", { motif: "Motif d'essai" }),
    );
    expect(publiee.textContent).toContain(
      phrase("tour.fiscalite.journal.source", { source: FICTIF }),
    );
    const controlee = document.querySelector('[data-fiscalite-geste="controlee"]')!;
    expect(controlee.textContent).toContain("01/01/2027");
    expect(controlee.textContent).toContain("2");
  });
});
