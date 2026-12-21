// @vitest-environment jsdom
/**
 * Le téléphone d'une société déjà inscrite (21 décembre 2026) : les Réglages le montrent et le
 * changent, le dirigeant seul ; une société inscrite avant qu'il soit exigé voit un bandeau qui
 * mène à cet écran. La règle est en base : le double ne répond que pour les numéros de l'essai.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({
  role: "dirigeant" as string,
  telephone: "+21671234567" as string | null,
  aConfirmer: false,
}));
const INDICATIFS = vi.hoisted(() => [
  {
    pays: "TN",
    indicatif: "216",
    prefixeNational: null,
    groupes: [2, 3, 3],
    exemple: "20 123 456",
    zone: null,
  },
]);
const appels = vi.hoisted(() => ({
  poser: vi.fn(async (input: { tenantId: string }) => ({
    id: input.tenantId,
    telephone: "+21698765432",
    telephonePays: "TN",
  })),
  examiner: vi.fn(async (_pays: string, saisie: string) => {
    const sans = { indicatif: null, min: null, max: null, exemple: null };
    const chiffres = saisie.replace(/\D/g, "");
    if (chiffres === "71234567" || chiffres === "98765432")
      return { raison: null, e164: `+216${chiffres}`, ...sans };
    return { raison: "longueur", e164: null, ...sans, min: 8, max: 8 };
  }),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    search,
    children,
    className,
  }: {
    to: string;
    search?: { page?: string };
    children: ReactNode;
    className?: string;
  }) => (
    <a href={search?.page ? `${to}?page=${search.page}` : to} className={className}>
      {children}
    </a>
  ),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, valeurs?: Record<string, unknown>) =>
      valeurs ? `${cle} ${Object.values(valeurs).join(" ")}` : cle,
    locale: "fr",
  }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "org-1",
    jurisdiction: "TN",
    telephone: etat.telephone,
    telephonePays: etat.telephone ? "TN" : null,
    telephoneAConfirmer: etat.aConfirmer,
    dossiers: [{ id: "org-1", name: "Algoria", role: etat.role }],
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    identity: { poserTelephone: appels.poser },
    referential: {
      indicatifsTelephoniques: async () => INDICATIFS,
      examinerTelephone: appels.examiner,
    },
  }),
}));

import { BandeauTelephoneManquant } from "../components/malica/bandeau-telephone-manquant";
import { TelephoneDeLaSociete } from "../components/malica/telephone-de-la-societe";
import { saisieEnregistree } from "../lib/telephone-saisi";

function monter(noeud: ReactNode) {
  render(<QueryClientProvider client={new QueryClient()}>{noeud}</QueryClientProvider>);
}
const champ = () => screen.getByLabelText("onboarding.telephone") as HTMLInputElement;
const bouton = () =>
  screen.getByRole("button", {
    name: "pme.reglages.telephone.enregistrer",
  }) as HTMLButtonElement;

beforeEach(() => {
  etat.role = "dirigeant";
  etat.telephone = "+21671234567";
  etat.aConfirmer = false;
  appels.poser.mockClear();
});
afterEach(cleanup);

describe("le téléphone de la société, dans les Réglages", () => {
  it("reprend le numéro enregistré, sans l'indicatif, et n'écrit rien tant qu'il est le même", async () => {
    monter(<TelephoneDeLaSociete />);
    await waitFor(() => expect(champ().value).toBe("71 234 567"));
    await waitFor(() => expect(screen.getByLabelText("onboarding.telephone.valide")).toBeTruthy());
    expect(bouton().disabled).toBe(true);
  });

  it("enregistre un nouveau numéro que la base accepte", async () => {
    monter(<TelephoneDeLaSociete />);
    await waitFor(() => expect(champ().value).toBe("71 234 567"));
    fireEvent.change(champ(), { target: { value: "98 765 432" } });
    await waitFor(() => expect(bouton().disabled).toBe(false));
    fireEvent.click(bouton());
    await waitFor(() =>
      expect(appels.poser).toHaveBeenCalledWith({
        tenantId: "org-1",
        pays: "TN",
        saisie: "98765432",
      }),
    );
  });

  it("dit pourquoi un numéro est refusé, sans écrire", async () => {
    monter(<TelephoneDeLaSociete />);
    await waitFor(() => expect(champ().value).toBe("71 234 567"));
    fireEvent.change(champ(), { target: { value: "2012" } });
    await waitFor(() => expect(bouton().disabled).toBe(false));
    fireEvent.click(bouton());
    expect(await screen.findByText("refus.telephone.longueur 8")).toBeTruthy();
    expect(appels.poser).not.toHaveBeenCalled();
  });

  it("s'ouvre vide sur le numéro provisoire, et accepte de le remplacer par lui-même", async () => {
    etat.aConfirmer = true;
    monter(<TelephoneDeLaSociete />);
    await screen.findByLabelText("onboarding.telephone");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /onboarding\.telephone\.choisirPays/ }).dataset["pays"],
      ).toBe("TN"),
    );
    expect(champ().value).toBe("");
    // Le dirigeant confirme : même le numéro provisoire s'écrit, pour lever le doute.
    fireEvent.change(champ(), { target: { value: "71 234 567" } });
    await waitFor(() => expect(bouton().disabled).toBe(false));
    fireEvent.click(bouton());
    await waitFor(() => expect(appels.poser).toHaveBeenCalled());
  });

  it("se lit seulement, pour qui n'est pas le dirigeant", () => {
    etat.role = "collaborateur";
    monter(<TelephoneDeLaSociete />);
    expect(screen.getByText("+21671234567")).toBeTruthy();
    expect(screen.getByText("pme.reglages.telephone.dirigeant")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("le bandeau d'une société sans téléphone", () => {
  it("mène à l'écran qui l'enregistre", () => {
    monter(<BandeauTelephoneManquant />);
    expect(screen.getByText("pme.telephone.manquant.titre")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "pme.telephone.manquant.action" }).getAttribute("href"),
    ).toBe("/pme/reglages?page=telephone");
  });
});

describe("la saisie d'un numéro enregistré", () => {
  it("ôte l'indicatif du pays, et reste vide sans numéro ou sans référentiel", () => {
    expect(saisieEnregistree("+21671234567", "TN", INDICATIFS)).toEqual({
      pays: "TN",
      saisie: "71234567",
    });
    expect(saisieEnregistree(null, null, INDICATIFS)).toEqual({ pays: "", saisie: "" });
    expect(saisieEnregistree("+21671234567", "TN", [])).toEqual({ pays: "TN", saisie: "" });
  });
});
