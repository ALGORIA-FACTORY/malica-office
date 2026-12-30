// @vitest-environment jsdom
/**
 * Malica recopie un numéro de pièce tel qu'il est : ses tirets bas ne sont pas de la mise en forme.
 */
import { cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { ReponseDeMalica } from "@/components/malica/conversation-malica";

import { monter, serveur } from "./ecran-et-serveur-simules";

beforeEach(() => serveur.remettreAZero());
afterEach(cleanup);

async function ecrit(contenu: string) {
  const { container } = monter(
    <ReponseDeMalica
      tour={{ role: "assistant", contenu }}
      tenantId="alpha"
      espace="pme"
      panneau={{ ouverte: null, ouvrir: vi.fn(), fermer: vi.fn() }}
      surSuggestion={() => undefined}
    />,
  );
  await waitFor(() => expect(container.textContent).not.toBe(""));
  return container;
}

describe("un numéro qui contient des tirets bas", () => {
  it.each([
    "La facture FAC_2026_001 est payée.",
    "Les factures A_12 et B_13 attendent.",
    "La pièce REÇU_É2026_É01 est rangée.",
    "الفاتورة رقم_2026_001 مدفوعة",
  ])("se lit en entier : « %s »", async (phrase) => {
    const reponse = await ecrit(phrase);
    expect(reponse.textContent).toBe(phrase);
    expect(reponse.querySelector("em")).toBeNull();
  });

  it("se lit en entier dans un tableau", async () => {
    const reponse = await ecrit("| Numéro | État |\n|---|---|\n| FAC_2026_001 | payée |");
    expect(reponse.querySelector("td")!.textContent).toBe("FAC_2026_001");
  });
});

describe("ce qui n'est pas de la mise en forme", () => {
  it.each([
    "Le total est 3*4*5, puis 2**3**4.",
    "Écrivez à amel_ben_ali@essai.local ou à _compta_@essai.local.",
    "Voir https://essai.local/_guide_/fac_2026_001 pour la suite.",
  ])("se recopie tel quel : « %s »", async (phrase) => {
    const reponse = await ecrit(phrase);
    expect(reponse.textContent).toBe(phrase);
    expect(reponse.querySelector("em, strong")).toBeNull();
  });
});

describe("la mise en forme de Malica", () => {
  it("garde un numéro et un courriel entiers dans le gras et l'italique", async () => {
    const reponse = await ecrit(
      "**FAC_2026_001**, _la pièce FAC_2026_002_ et **a_b_c@essai.local**",
    );
    expect([...reponse.querySelectorAll("em, strong")].map((e) => e.textContent)).toEqual([
      "FAC_2026_001",
      "la pièce FAC_2026_002",
      "a_b_c@essai.local",
    ]);
  });

  it("met en gras un mot arabe collé à sa particule", async () => {
    const reponse = await ecrit("الأداء و**الضريبة** معًا");
    expect(reponse.querySelector("strong")!.textContent).toBe("الضريبة");
    expect(reponse.textContent).toBe("الأداء والضريبة معًا");
  });

  it("garde l'italique, le gras et le code", async () => {
    const reponse = await ecrit("Un _mot_, (_deux_), **trois** et `FAC_2026_001`.");
    expect([...reponse.querySelectorAll("em")].map((e) => e.textContent)).toEqual(["mot", "deux"]);
    expect(reponse.querySelector("strong")!.textContent).toBe("trois");
    expect(reponse.querySelector("code")!.textContent).toBe("FAC_2026_001");
  });
});
