// @vitest-environment jsdom
/**
 * Ce que l'écran dit des questions à Malica : ce qu'il en reste, et pourquoi la saisie est fermée. Le site mène
 * aux offres et aux recharges ; l'application Android n'en dit rien. Dictionnaire français réel.
 */
import { fr } from "@malica/socle/messages-fr";
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

const cible = vi.hoisted(() => ({ COMMERCE: true }));
vi.mock("@/capabilities/coque", () => ({
  get COMMERCE() {
    return cible.COMMERCE;
  },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#offres">{children}</a>,
}));
vi.mock("@/i18n", async () => {
  const { remplirLeGabarit } = await import("@malica/socle/gabarit");
  return {
    useI18n: () => ({
      locale: "fr",
      t: (cle: string, v: Record<string, string | number> = {}) => {
        const dict = fr as Record<string, string>;
        const forme = v["count"] === 1 ? `${cle}#one` : `${cle}#other`;
        return remplirLeGabarit(dict[forme] ?? dict[cle] ?? cle, v);
      },
    }),
  };
});

import {
  QuestionsFermees,
  QuestionsFermeesAuCabinet,
  QuestionsRestantes,
} from "../questions-a-malica";

type Solde = Parameters<typeof QuestionsRestantes>[0]["solde"];
const SOLO: Solde = {
  payeur: "societe",
  restantes: 2,
  sur: 5,
  essai: false,
  parMois: 5,
  reprise: "2027-01-01",
  lots: true,
  offres: [
    { libelle: "Solo", questions: 5 },
    { libelle: "Team", questions: 10 },
  ],
};
const BASIC: Solde = { ...SOLO, restantes: 0, sur: 0, parMois: 0, reprise: null, lots: false };
const lu = (noeud: ReactNode) => render(noeud).container.textContent;
const carte = (solde: Solde, principal = true) =>
  lu(<QuestionsFermees solde={solde} principal={principal} />);

afterEach(() => {
  cleanup();
  cible.COMMERCE = true;
});

it("dit ce qu'il reste : au mois, pendant l'essai, ou sans rien qui revienne", () => {
  expect(lu(<QuestionsRestantes solde={SOLO} />)).toBe("Il vous reste 2 questions sur 5 ce mois");
  expect(lu(<QuestionsRestantes solde={{ ...SOLO, restantes: 1, sur: 3, essai: true }} />)).toBe(
    "Il vous reste 1 question sur 3 pendant l’essai",
  );
  expect(lu(<QuestionsRestantes solde={{ ...SOLO, reprise: null }} />)).toBe(
    "Il vous reste 2 questions sur 5",
  );
});

it("sur le site, une offre sans question nomme celles qui en donnent et y mène", () => {
  expect(carte(BASIC)).toBe(
    "Les questions à Malica s’ouvrent avec Solo5 questions par mois dans Solo, 10 dans Team.Voir les offres",
  );
});

it("à la dernière question, la carte dit quand elles reviennent et où en ajouter", () => {
  const finies =
    "Vos 5 questions du mois sont utilisées5 nouvelles questions arrivent le 1 janvier 2027. Vos conversations restent lisibles.";
  expect(carte({ ...SOLO, restantes: 0 })).toBe(`${finies}Ajouter des questions`);
  // Qui ne paie pas l'abonnement n'a pas de bouton d'achat.
  expect(carte({ ...SOLO, restantes: 0 }, false)).toBe(finies);
});

it("l'application Android ne nomme aucune offre et n'a aucun bouton", () => {
  cible.COMMERCE = false;
  expect(carte(BASIC)).toBe(
    "Les questions à Malica ne sont pas ouvertes pour votre sociétéVos conversations restent lisibles.",
  );
  expect(carte({ ...SOLO, restantes: 0 })).not.toContain("Ajouter");
});

it("une comptabilité lit si c'est fermé, ou quand ses questions reviennent", () => {
  const cabinet = (s: Solde) => lu(<QuestionsFermeesAuCabinet solde={s} suite="La suite." />);
  expect(cabinet({ ...BASIC, payeur: "comptabilite", offres: null })).toBe(
    "Les questions à Malica ne sont pas ouvertes pour votre comptabilité. La suite.",
  );
  expect(cabinet({ ...SOLO, payeur: "comptabilite", restantes: 0 })).toBe(
    "Vos 5 questions du mois sont utilisées. 5 nouvelles questions arrivent le 1 janvier 2027. La suite.",
  );
});
