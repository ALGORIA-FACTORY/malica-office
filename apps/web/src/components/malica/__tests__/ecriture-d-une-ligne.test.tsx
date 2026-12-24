// @vitest-environment jsdom
/** L'écriture d'une sortie du relevé : préremplie, équilibrée, puis inscrite d'un geste. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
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
  libelle: p.code,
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
  natures = [FRAIS, PRET, AUTRE],
  reconnue = "frais",
  mariee = null,
}: {
  natures?: NatureDEcriture[];
  reconnue?: string | null;
  mariee?: EcritureDeLigne["mariee"];
}) {
  const [choisie, choisir] = useState(reconnue);
  return (
    <EcritureDUneLigne
      ecriture={{
        ligneId: "l1",
        mariee,
        packVersionId: "p1",
        decimales: 3,
        banque: { compte: "532", libelle: "Banque" },
        compteDeTva: "4366",
        reconnue,
        natures,
      }}
      montantDeLaLigne="15.000"
      nature={natures.find((n) => n.code === choisie) ?? null}
      onNature={choisir}
      plan={PLAN}
      codesDeTaxe={[
        { code: "TVA19", label: "TVA 19%" },
        { code: "TVA7", label: "TVA 7%" },
        { code: "EXO", label: "Exonéré" },
      ]}
      enCours={false}
      onInscrire={inscrire}
      ignorer={<button type="button">ignorer</button>}
    />
  );
}
const bouton = () => screen.getByRole<HTMLButtonElement>("button", { name: "cab.banque.inscrire" });

afterEach(() => {
  cleanup();
  inscrire.mockReset();
});

describe("l'écriture d'une ligne du relevé", () => {
  it("attend la taxe d'une commission, puis pose la TVA sans jamais la recalculer ici", () => {
    render(<Banc />);
    expect((screen.getByRole("radio", { name: "frais" }) as HTMLInputElement).checked).toBe(true);
    expect(bouton().disabled).toBe(true);
    expect(screen.getByText("cab.banque.manque.taxe")).toBeTruthy();

    const taxe = screen.getByRole("combobox", { name: /taxe/ });
    // Seuls les codes que la base admet pour cette nature sont proposés.
    expect([...taxe.querySelectorAll("option")].map((o) => o.value)).toEqual(["", "TVA19", "EXO"]);
    fireEvent.change(taxe, { target: { value: "TVA19" } });
    expect(bouton().disabled).toBe(false);

    fireEvent.click(bouton());
    const [code, lignes] = inscrire.mock.calls[0]!;
    expect(code).toBe("frais");
    // La ligne de la banque ne part pas : le serveur la pose lui-même.
    expect(
      lignes.map((l: LigneDEcritureBancaire) => [l.account_code, l.debit, l.tax_code]),
    ).toEqual([
      ["627", "12.605", "TVA19"],
      ["4366", "2.395", "TVA19"],
    ]);
  });

  it("complète le capital quand les intérêts d'une échéance sont saisis", () => {
    render(<Banc reconnue="pret" />);
    expect(bouton().disabled).toBe(true);
    expect(screen.getByText("cab.banque.manque.montant")).toBeTruthy();
    const debits = screen.getAllByRole("textbox", { name: /debit/ });
    fireEvent.change(debits[1]!, { target: { value: "2,500" } });
    expect(bouton().disabled).toBe(false);
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[0]![1].map((l: LigneDEcritureBancaire) => l.debit)).toEqual([
      "12.500",
      "2.500",
    ]);
  });

  it("n'écrit rien tant qu'aucune nature n'est choisie", () => {
    render(<Banc reconnue={null} />);
    expect(bouton().disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "autre" }));
    expect(screen.getByText("cab.banque.manque.compte")).toBeTruthy();
    expect(bouton().disabled).toBe(true);
  });

  it("dit l'écart et le pose sur la ligne ajoutée", () => {
    render(
      <Banc
        natures={[nature({ code: "x", lignes: [ligne({ account_code: "627", debit: "10.000" })] })]}
        reconnue="x"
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
    expect(inscrire.mock.calls[0]![1][1]).toMatchObject({
      account_code: "651",
      debit: "5.000",
      ligneId: "l1",
    });
    expect(inscrire.mock.calls[0]![1][1]).not.toHaveProperty("ajoutee");
  });

  it("équilibre la commission et sa TVA chacune de son côté", () => {
    render(
      <Banc
        mariee={{ ligneId: "l2", montant: "2.850" }}
        natures={[
          nature({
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
          }),
        ]}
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
    render(<Banc reconnue="autre" />);
    const compte = () => screen.getAllByLabelText(/pme\.journal\.account/)[0]!;
    fireEvent.change(compte(), { target: { value: "4366" } });
    expect(bouton().disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: /taxe/ }), { target: { value: "TVA7" } });
    // Le choix reste visible, et modifiable.
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: /taxe/ }).value).toBe("TVA7");
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[0]![1]).toEqual([
      ligne({ account_code: "4366", libelle: "Compte 4366", debit: "15.000", tax_code: "TVA7" }),
    ]);
    fireEvent.change(compte(), { target: { value: "627" } });
    fireEvent.click(bouton());
    expect(inscrire.mock.calls[1]![1][0].tax_code).toBeNull();
  });
});
