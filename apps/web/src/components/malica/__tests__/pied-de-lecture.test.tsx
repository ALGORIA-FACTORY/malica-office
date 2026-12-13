// @vitest-environment jsdom
/**
 * Le pied de « Ce que j'ai lu, ligne par ligne » nomme les montants non lus.
 *
 * Le 10 novembre 2026, sur une facture manuscrite, l'écran accusait « un total
 * qui ne ferme pas » alors que la TVA et le total n'avaient pas été lus (#344).
 * Ces épreuves tiennent la différence : un montant non lu se nomme et mène à sa
 * zone ; seul un total lu qui ne ferme pas garde l'ancien message.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, vars?: { champs?: string }) =>
      vars?.champs ? `${cle} [${vars.champs}]` : cle,
    locale: "fr",
  }),
}));

import { PiedDeLecture, type MontantDuPied } from "../pied-de-lecture";

const lu = (champ: string, libelle: string, valeur: string | null, aUneSource = true) =>
  ({ champ, libelle, valeur, aUneSource }) satisfies MontantDuPied;

function monter(
  surcharge: Partial<Parameters<typeof PiedDeLecture>[0]> = {},
  onVoirLaSource = vi.fn(),
) {
  render(
    <PiedDeLecture
      base={lu("totals.base_ht", "Base HT", "15 000,000")}
      tva={lu("totals.vat", "TVA", "2 850,000")}
      droits={[
        {
          cle: "timbre-0",
          champ: "other_charges[0].amount",
          libelle: "Droit de timbre",
          valeur: "1,000",
        },
      ]}
      total={lu("totals.ttc", "Total lu sur la pièce", "17 851,000")}
      devise="TND"
      parLeCabinet={false}
      totalNeFermePas={false}
      onVoirLaSource={onVoirLaSource}
      {...surcharge}
    />,
  );
  return onVoirLaSource;
}

describe("le pied de « Ce que j'ai lu, ligne par ligne »", () => {
  afterEach(cleanup);

  it("ne dit rien quand tout est lu et que le total ferme", () => {
    monter();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("17 851,000 TND")).toBeTruthy();
  });

  /*
   * 10 novembre 2026, facture manuscrite : TVA située mais non lue, total non
   * lu. L'écran disait « Les montants lus ne vérifient pas ce total ».
   */
  it("nomme les montants non lus au lieu de parler d'un total qu'il n'a pas", () => {
    const voir = monter({
      tva: lu("totals.vat", "TVA", null),
      total: lu("totals.ttc", "Total lu sur la pièce", null, false),
      totalNeFermePas: true,
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "pme.detail.montantsNonLus [TVA et Total lu sur la pièce]",
    );
    expect(screen.queryByText("pme.detail.totalNeFermePas")).toBeNull();
    // Située sans être lue : la TVA mène à sa zone sur la pièce.
    fireEvent.click(screen.getByRole("button", { name: "pme.detail.nonLuVoir" }));
    expect(voir).toHaveBeenCalledWith("totals.vat");
    // Sans source, rien à ouvrir, et aucune devise posée après « non lu ».
    expect(screen.getByText("pme.detail.nonLu").tagName).toBe("SPAN");
    expect(screen.queryByText(/TND/)).toBeNull();
  });

  it("garde le message d'avant quand le total est lu mais ne ferme pas", () => {
    monter({ totalNeFermePas: true });
    // Le « ! » est un signe (aria-hidden) : le message reste celui d'avant.
    expect(screen.getByRole("alert").textContent?.replace(/^!\s*/, "")).toBe(
      "pme.detail.totalNeFermePas",
    );
  });

  /*
   * 10 novembre 2026 : un crayon à côté de CHAQUE composante du pied, et trois
   * états distincts par champ — lu, prouvé par le calcul, saisi (avec le nom).
   */
  it("met un crayon à côté de chaque composante, nommé par son champ", () => {
    const corriger = vi.fn();
    monter({ onCorriger: corriger });
    const crayons = screen.getAllByRole("button", { name: /^pme\.crayon\.modifier/ });
    expect(crayons).toHaveLength(4);
    fireEvent.click(crayons[1]!);
    expect(corriger).toHaveBeenCalledWith("totals.vat", "TVA");
    fireEvent.click(crayons[2]!);
    expect(corriger).toHaveBeenCalledWith("other_charges[0].amount", "Droit de timbre");
  });

  it("n'offre aucun crayon quand la pièce est engagée, ni sur un montant du cabinet", () => {
    monter();
    expect(screen.queryAllByRole("button", { name: /pme\.crayon\.modifier/ })).toHaveLength(0);
    cleanup();
    monter({ parLeCabinet: true, onCorriger: vi.fn() });
    expect(screen.queryAllByRole("button", { name: /pme\.crayon\.modifier/ })).toHaveLength(0);
  });

  it("dit pour chaque champ s'il est lu, prouvé par le calcul ou corrigé — et par qui", () => {
    monter({
      base: { ...lu("totals.base_ht", "Base HT", "15 000,000"), etat: { genre: "prouve" } },
      tva: {
        ...lu("totals.vat", "TVA", "2 850,000"),
        etat: {
          genre: "corrige",
          aRevoir: false,
          raison: null,
          par: "Amel Ben Salah",
          parVous: false,
          confirme: false,
        },
        lue: "2 350,000",
      },
      total: { ...lu("totals.ttc", "Total lu sur la pièce", "17 851,000"), etat: { genre: "lu" } },
    });
    expect(screen.getByText(/pme\.champ\.prouve/)).toBeTruthy();
    expect(screen.getByText(/pme\.champ\.corrige\.par/)).toBeTruthy();
    // La valeur lue reste à côté de la valeur corrigée.
    expect(screen.getByText(/pme\.champ\.lue/)).toBeTruthy();
    expect(screen.getByText("pme.champ.lu")).toBeTruthy();
    // Chaque ligne porte sa clé : le retour du geste y ramène la vue.
    expect(document.querySelector('[data-retour-cle="totals.vat"]')).not.toBeNull();
  });

  it("corrigé par vous mais le total ne ferme pas : « total à revoir », en ambre", () => {
    monter({
      totalNeFermePas: true,
      tva: {
        ...lu("totals.vat", "TVA", "2 850,000"),
        etat: {
          genre: "corrige",
          aRevoir: true,
          raison: "pme.lecture.raison.ne_ferme_pas",
          par: null,
          parVous: true,
          confirme: false,
        },
      },
    });
    const mot = screen.getByText(/pme\.champ\.corrige\.vous/);
    expect(mot.textContent).toContain("pme.champ.totalARevoir");
    expect(mot.closest(".mot-champ")?.getAttribute("data-ton")).toBe("am");
  });

  it("ne dit pas « non lu » d'un montant que le cabinet a tranché", () => {
    monter({ parLeCabinet: true, tva: lu("totals.vat", "TVA", null, false) });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("pme.detail.nonLu")).toBeNull();
  });

  // Pilote, 22 novembre 2026 (MAP) : la retenue à la source et le net à payer se montrent.
  it("avec une retenue : le total TTC, la retenue, puis le net à payer, chacun à sa place", () => {
    const corriger = vi.fn();
    monter({
      total: lu("totals.ttc", "Net à payer", "17 315,470"),
      retenue: lu("totals.withholding", "Retenue à la source", "535,530"),
      totalAvantRetenue: "17 851,000",
      onCorriger: corriger,
    });
    expect(screen.getByText("pme.extract.totalAvantRetenue")).toBeTruthy();
    expect(screen.getByText("17 851,000 TND")).toBeTruthy();
    expect(screen.getByText("− 535,530")).toBeTruthy();
    expect(screen.getByText("17 315,470 TND")).toBeTruthy();
  });

  it("sans retenue lue : la ligne se montre vide, avec son crayon pour la dire", () => {
    const corriger = vi.fn();
    monter({
      retenue: lu("totals.withholding", "Retenue à la source", null, false),
      onCorriger: corriger,
    });
    expect(screen.getByText("Retenue à la source")).toBeTruthy();
    expect(screen.queryByText("pme.extract.totalAvantRetenue")).toBeNull();
  });

  // 9 décembre 2026 : une retenue que rien n'a lue se dit en mots, jamais « Lu sur la pièce ».
  it("dit « Rien de lu » d'une retenue absente, sans la dire lue", () => {
    monter({
      retenue: {
        champ: "totals.withholding",
        libelle: "Retenue à la source",
        valeur: null,
        aUneSource: false,
        etat: { genre: "lu" },
      },
      onCorriger: vi.fn(),
    });
    expect(screen.getByText("pme.extract.retenue.rienDeLu")).toBeTruthy();
    expect(screen.queryByText("pme.champ.lu")).toBeNull();
    expect(screen.queryByText("—")).toBeNull();
  });

  // La remise lue par le moteur se MONTRE, sans crayon : la base lue est déjà nette.
  it("montre la remise lue, sans crayon", () => {
    monter({
      remise: { libelle: "Remise", valeur: "50,000", prouvee: true },
      onCorriger: vi.fn(),
    });
    expect(screen.getByText("50,000 TND")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remise/ })).toBeNull();
    // Les montants, eux, gardent leur crayon.
    expect(screen.getAllByRole("button").length).toBeGreaterThan(0);
  });

  // 12 décembre 2026, ticket de pharmacie : « Total TTC 118,047 », timbre 1,000, net 119,047.
  it("montre le TTC imprimé avant le timbre, sans crayon, avant les droits", () => {
    monter({
      ttcImprime: { libelle: "Total TTC", valeur: "17 850,000", prouvee: true },
      onCorriger: vi.fn(),
    });
    const ttc = screen.getByText("17 850,000 TND");
    const timbre = screen.getByText("1,000");
    expect(ttc.compareDocumentPosition(timbre) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Total TTC/ })).toBeNull();
  });

  it("ne montre aucun TTC imprimé d'une écriture du cabinet", () => {
    monter({
      ttcImprime: { libelle: "Total TTC", valeur: "17 850,000", prouvee: true },
      parLeCabinet: true,
    });
    expect(screen.queryByText("17 850,000 TND")).toBeNull();
  });
});
