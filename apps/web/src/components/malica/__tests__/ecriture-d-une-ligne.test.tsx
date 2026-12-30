// @vitest-environment jsdom
/** L'écriture d'une ligne du relevé : préremplie, équilibrée, puis inscrite d'un geste. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { LigneDEcritureBancaire } from "@malica/socle/engines/banque/ecriture-de-ligne";
import type {
  CompteDuPlan,
  EcritureDeLigne,
  NatureDEcriture,
} from "@malica/socle/ports/repositories";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));

import { EcritureDUneLigne } from "../ecriture-d-une-ligne";

const ligne = (p: Partial<LigneDEcritureBancaire>): LigneDEcritureBancaire => ({
  ligneId: "l1",
  account_code: "",
  libelle: "",
  tax_code: "",
  debit: "",
  credit: "",
  ...p,
});
const nature = (p: Partial<NatureDEcriture> & { code: string }): NatureDEcriture => ({
  taxe: null,
  lignes: [],
  variantes: [],
  ...p,
});
const FRAIS = nature({
  code: "frais",
  lignes: [ligne({ account_code: "627", debit: "15.000" })],
  variantes: [
    {
      code: "TVA19",
      lignes: [
        ligne({ account_code: "627", debit: "12.605", tax_code: "TVA19" }),
        ligne({ account_code: "4366", debit: "2.395", tax_code: "TVA19" }),
      ],
    },
    { code: "EXO", lignes: [ligne({ account_code: "627", debit: "15.000", tax_code: "EXO" })] },
  ],
});
const PRET = nature({
  code: "pret",
  lignes: [ligne({ account_code: "16" }), ligne({ account_code: "651" })],
});
const AUTRE = nature({ code: "autre", lignes: [ligne({ debit: "15.000" })] });
const PLAN = ["16", "4366", "532", "627", "651"].map((code) => ({
  code,
  libelle: `Compte ${code}`,
})) as unknown as CompteDuPlan[];

const inscrire = vi.fn();

function Banc({
  nature: choisie = FRAIS,
  mariee = null,
  sens = "debit",
  corrige = false,
  modifiee = false,
  compteFacture = null,
}: {
  nature?: NatureDEcriture;
  mariee?: EcritureDeLigne["mariee"];
  sens?: EcritureDeLigne["sens"];
  corrige?: boolean;
  modifiee?: boolean;
  /** Le compte de charge d'une facture encore ouverte. */
  compteFacture?: string | null;
}) {
  return (
    <EcritureDUneLigne
      ecriture={{
        ligneId: "l1",
        sens,
        mariee,
        packVersionId: "p1",
        decimales: 3,
        banque: { compte: "532", libelle: "Banque" },
        compteDeTva: "4366",
        nature: choisie,
        operation: null,
        cle: "CION REMISE",
        appris: null,
      }}
      montantDeLaLigne="15.000"
      nature={choisie}
      plan={PLAN}
      codesDeTaxe={[
        { code: "TVA19", label: "TVA 19%" },
        { code: "TVA7", label: "TVA 7%" },
        { code: "EXO", label: "Exonéré" },
        { code: "SANSTVA", label: "Achat sans TVA", sens: "achat" },
        { code: "TVAND", label: "TVA non déductible", sens: "achat", motifRequis: true },
      ]}
      motifsDeTva={[
        { code: "HORS", libelle: "Hors exploitation", aide: null, typesDePiece: [] },
        { code: "PIECE", libelle: "Pièce non conforme", aide: null, typesDePiece: [] },
      ]}
      modifiee={modifiee}
      corrige={corrige}
      enCours={false}
      onValider={(lignes, retenir, sansFacture) =>
        sansFacture ? inscrire(lignes, retenir, sansFacture) : inscrire(lignes, retenir)
      }
      doubleUneFacture={(comptes) => comptes.some((c) => c === compteFacture)}
      autreGeste={<button type="button">ignorer</button>}
    />
  );
}
const bouton = (nom = "cab.banque.valider") =>
  screen.getByRole<HTMLButtonElement>("button", { name: nom });

afterEach(() => {
  cleanup();
  inscrire.mockReset();
});

describe("l'écriture d'une ligne du relevé", () => {
  it("attend la taxe d'une commission, puis pose la TVA sans jamais la recalculer ici", () => {
    render(<Banc />);
    expect(bouton().disabled).toBe(true);
    expect(screen.getByText("cab.banque.manque.taxe")).toBeTruthy();

    const taxe = screen.getByRole("combobox", { name: /taxe/ });
    // Seuls les codes que la base admet pour cette nature sont proposés.
    expect([...taxe.querySelectorAll("option")].map((o) => o.value)).toEqual(["", "TVA19", "EXO"]);
    fireEvent.change(taxe, { target: { value: "TVA19" } });
    expect(bouton().disabled).toBe(false);

    fireEvent.click(bouton());
    const [lignes] = inscrire.mock.calls[0]!;
    // La ligne de la banque ne part pas : le serveur la pose lui-même.
    expect(
      lignes.map((l: LigneDEcritureBancaire) => [l.account_code, l.debit, l.tax_code]),
    ).toEqual([
      ["627", "12.605", "TVA19"],
      ["4366", "2.395", "TVA19"],
    ]);
  });

  it("complète le capital quand les intérêts d'une échéance sont saisis", () => {
    render(<Banc nature={PRET} />);
    expect(bouton().disabled).toBe(true);
    expect(screen.getByText("cab.banque.manque.montant")).toBeTruthy();
    const debits = screen.getAllByRole("textbox", { name: /debit/ });
    fireEvent.change(debits[1]!, { target: { value: "2,500" } });
    expect(bouton().disabled).toBe(false);
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[0]![0].map((l: LigneDEcritureBancaire) => l.debit)).toEqual([
      "12.500",
      "2.500",
    ]);
  });

  it("n'écrit rien tant que le compte n'est pas choisi", () => {
    render(<Banc nature={AUTRE} />);
    expect(screen.getByText("cab.banque.manque.compte")).toBeTruthy();
    expect(bouton().disabled).toBe(true);
  });

  it("dit l'écart et le pose sur la ligne ajoutée", () => {
    render(
      <Banc
        nature={nature({ code: "x", lignes: [ligne({ account_code: "627", debit: "10.000" })] })}
      />,
    );
    expect(screen.getByText(/cab\.banque\.manque\.ecart/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /debit/ }).at(-1)!);
    expect(screen.getByText("cab.banque.manque.compte")).toBeTruthy();
    const comptes = screen.getAllByLabelText(/pme\.journal\.account/);
    expect(document.activeElement).toBe(comptes[1]);
    fireEvent.change(comptes[1]!, { target: { value: "651" } });
    expect(bouton().disabled).toBe(false);
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[0]![0][1]).toMatchObject({
      account_code: "651",
      debit: "5.000",
      ligneId: "l1",
    });
    expect(inscrire.mock.calls[0]![0][1]).not.toHaveProperty("ajoutee");
  });

  it("équilibre la commission et sa TVA chacune de son côté", () => {
    render(
      <Banc
        mariee={{ ligneId: "l2", montant: "2.850" }}
        nature={nature({
          code: "frais",
          lignes: [
            ligne({ account_code: "627", debit: "15.000", tax_code: "TVA19" }),
            ligne({
              account_code: "4366",
              debit: "2.850",
              tax_code: "TVA19",
              ligneId: "l2",
            }),
          ],
        })}
      />,
    );
    expect(bouton().disabled).toBe(false);
    const debits = screen.getAllByRole("textbox", { name: /debit/ });
    // Le total resterait juste, mais aucune des deux lignes du relevé ne le serait.
    fireEvent.change(debits[0]!, { target: { value: "14,000" } });
    fireEvent.change(debits[1]!, { target: { value: "3,850" } });
    expect(bouton().disabled).toBe(true);
  });

  it("garde le compte et les lignes du comptable quand la taxe se choisit après", () => {
    render(<Banc />);
    const comptes = () => screen.getAllByLabelText(/pme\.journal\.account/);
    fireEvent.change(comptes()[0]!, { target: { value: "651" } });
    fireEvent.click(screen.getAllByRole("button", { name: /debit/ }).at(-1)!);
    fireEvent.change(comptes()[1]!, { target: { value: "16" } });
    fireEvent.change(screen.getByRole("combobox", { name: /taxe/ }), {
      target: { value: "TVA19" },
    });
    expect(comptes().map((c) => (c as HTMLInputElement).value)).toEqual([
      "651",
      "4366",
      "16",
      "532",
    ]);
  });

  it("demande son code à une ligne du modèle portée au compte de TVA", () => {
    render(<Banc nature={AUTRE} />);
    const compte = () => screen.getAllByLabelText(/pme\.journal\.account/)[0]!;
    fireEvent.change(compte(), { target: { value: "4366" } });
    expect(bouton().disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: /taxe/ }), { target: { value: "TVA7" } });
    // Le choix reste visible, et modifiable.
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: /taxe/ }).value).toBe("TVA7");
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[0]![0]).toEqual([
      ligne({ account_code: "4366", libelle: "Compte 4366", debit: "15.000", tax_code: "TVA7" }),
    ]);
    fireEvent.change(compte(), { target: { value: "627" } });
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[1]![0][0].tax_code).toBeNull();
  });

  const codesOfferts = () =>
    [...screen.getByRole("combobox", { name: /taxe/ }).querySelectorAll("option")].map(
      (o) => o.value,
    );
  const AU_COUT = nature({
    ...FRAIS,
    variantes: [
      ...FRAIS.variantes,
      {
        code: "TVAND",
        lignes: [ligne({ account_code: "627", debit: "15.000", tax_code: "TVAND" })],
      },
    ],
  });

  it("demande le motif d'une TVA qui reste au coût, et l'envoie", () => {
    render(<Banc nature={AU_COUT} />);
    fireEvent.change(screen.getByRole("combobox", { name: /ligne\.taxe/ }), {
      target: { value: "TVAND" },
    });
    expect(bouton().disabled).toBe(true);
    expect(screen.getByText("refus.ecriture.taxe_motif")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: /motif_tva/ }), {
      target: { value: "HORS" },
    });
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[0]![0]).toMatchObject([
      { account_code: "627", debit: "15.000", tax_code: "TVAND", motif_tva: "HORS" },
    ]);
  });

  it("corrige une écriture dont seul le motif change", () => {
    const deja = nature({
      ...AU_COUT,
      lignes: [
        ligne({ account_code: "627", debit: "15.000", tax_code: "TVAND", motif_tva: "HORS" }),
      ],
    });
    render(<Banc corrige nature={deja} />);
    expect(bouton("cab.banque.corriger").disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: /motif_tva/ }), {
      target: { value: "PIECE" },
    });
    expect(bouton("cab.banque.corriger").disabled).toBe(false);
  });

  it("n'offre un code d'achat ni au compte de la TVA, ni à de l'argent qui entre", () => {
    const auCompteDeLaTva = nature({
      code: "x",
      lignes: [ligne({ account_code: "4366", debit: "15.000" })],
    });
    const { unmount } = render(<Banc nature={auCompteDeLaTva} />);
    expect(codesOfferts()).toEqual(["", "TVA19", "TVA7", "EXO"]);
    unmount();
    const remise = nature({
      ...FRAIS,
      lignes: [ligne({ account_code: "651", credit: "15.000" })],
      variantes: [
        {
          code: "TVA19",
          lignes: [ligne({ account_code: "627", credit: "15.000", tax_code: "TVA19" })],
        },
      ],
    });
    render(<Banc sens="credit" nature={remise} />);
    fireEvent.click(screen.getAllByRole("button", { name: /credit/ }).at(-1)!);
    const comptes = screen.getAllByLabelText(/pme\.journal\.account/);
    fireEvent.change(comptes[2]!, { target: { value: "627" } });
    const taxes = screen.getAllByRole("combobox", { name: /taxe/ });
    expect([...taxes[1]!.querySelectorAll("option")].map((o) => o.value)).toEqual([
      "",
      "TVA19",
      "TVA7",
      "EXO",
    ]);
  });

  it("met la banque au débit, et en tête, quand l'argent entre", () => {
    render(
      <Banc
        sens="credit"
        nature={nature({
          code: "vente",
          lignes: [ligne({ account_code: "16", credit: "15.000" })],
        })}
      />,
    );
    const comptes = screen.getAllByLabelText<HTMLInputElement>(/pme\.journal\.account/);
    expect(comptes.map((c) => c.value)).toEqual(["532", "16"]);
    fireEvent.change(comptes[1]!, { target: { value: "651" } });
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[0]![0]).toMatchObject([{ account_code: "651", credit: "15.000" }]);
  });

  it("propose de retenir un choix changé, et le laisse décocher", () => {
    render(<Banc nature={AUTRE} />);
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.change(screen.getAllByLabelText(/pme\.journal\.account/)[0]!, {
      target: { value: "651" },
    });
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[0]![1]).toBe(true);
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[1]![1]).toBe(false);
  });

  it("ne corrige une écriture que si elle change", () => {
    const deja = nature({ code: "x", lignes: [ligne({ account_code: "627", debit: "15.000" })] });
    render(<Banc corrige nature={deja} />);
    expect(bouton("cab.banque.corriger").disabled).toBe(true);
    fireEvent.change(screen.getAllByLabelText(/pme\.journal\.account/)[0]!, {
      target: { value: "651" },
    });
    expect(bouton("cab.banque.corriger").disabled).toBe(false);
  });

  it("une charge que porte une facture ouverte attend qu'on dise que la ligne ne la règle pas", () => {
    render(<Banc nature={AUTRE} compteFacture="651" />);
    const compte = () => screen.getAllByLabelText(/pme\.journal\.account/)[0]!;
    fireEvent.change(compte(), { target: { value: "651" } });
    expect(bouton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("switch", { name: "cab.banque.sans_facture" }));
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[0]![2]).toBe(true);
  });
});
