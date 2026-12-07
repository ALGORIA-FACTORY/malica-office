// @vitest-environment jsdom
/**
 * « Transmettre le rôle de propriétaire principal » (demande du 6 décembre 2026).
 *
 * Le propriétaire principal trouve toujours le bouton. Sans autre propriétaire, il dit en
 * une phrase qu'il faut d'abord en inviter un, et renvoie à l'invitation ; avec un autre
 * propriétaire, la transmission garde ses deux temps. La liste des utilisateurs nomme le
 * titulaire « Propriétaire principal ».
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  titulaire: true,
  sieges: vi.fn(),
  transmettre: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: () => null,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, p?: Record<string, unknown>) =>
      p ? `${cle} ${Object.values(p).join(" ")}` : cle,
    locale: "fr",
  }),
}));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({
    tenantId: "societe-a",
    currency: "TND",
    forfait: { ligne: { offre: "team", titulaire: api.titulaire } },
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    auth: { session: async () => ({ id: "moi" }) },
    facturation: { sieges: api.sieges, transmettreLicence: api.transmettre },
  }),
}));

import { MesProprietaires, TransmettreLeRole } from "../abonnement-pilote";
import { roleLisible } from "@/lib/role-lisible";

function siege(user_id: string, role: string, nom: string, titulaire = false) {
  return { user_id, nom, role, tenant_id: "societe-a", organisation: "A", email: null, titulaire };
}

function monter(onInviter?: () => void) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MesProprietaires onInviter={onInviter} />
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe("transmettre le rôle de propriétaire principal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.titulaire = true;
    api.transmettre.mockResolvedValue({ ok: true });
  });

  it("sans autre propriétaire : le bouton dit d'en inviter un, et y mène", async () => {
    api.sieges.mockResolvedValue([siege("moi", "dirigeant", "Moi", true)]);
    const inviter = vi.fn();
    monter(inviter);
    fireEvent.click(screen.getByRole("button", { name: "pme.reglages.proprietaires.transmettre" }));
    expect(await screen.findByText("pme.reglages.proprietaires.dabord")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "pme.reglages.proprietaires.inviter" }));
    expect(inviter).toHaveBeenCalledTimes(1);
    expect(api.transmettre).not.toHaveBeenCalled();
  });

  it("sans places à offrir : la phrase seule, sans bouton d'invitation", async () => {
    api.sieges.mockResolvedValue([siege("moi", "dirigeant", "Moi", true)]);
    monter();
    fireEvent.click(screen.getByRole("button", { name: "pme.reglages.proprietaires.transmettre" }));
    expect(await screen.findByText("pme.reglages.proprietaires.dabord")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "pme.reglages.proprietaires.inviter" })).toBeNull();
  });

  it("avec un autre propriétaire : la transmission se confirme en deux temps", async () => {
    api.sieges.mockResolvedValue([
      siege("moi", "dirigeant", "Moi", true),
      siege("leila", "dirigeant", "Leila"),
      siege("sami", "collaborateur", "Sami"),
    ]);
    monter(vi.fn());
    fireEvent.click(screen.getByRole("button", { name: "pme.reglages.proprietaires.transmettre" }));
    // Un utilisateur n'est jamais proposé : on ne transmet qu'à un propriétaire.
    fireEvent.click(
      await screen.findByRole("button", { name: "pme.reglages.proprietaires.transmettre.a Leila" }),
    );
    expect(screen.queryByText(/Sami/)).toBeNull();
    // Le panneau ouvert n'a qu'un geste principal : le bouton qui l'a ouvert dit « Annuler », en contour.
    expect(screen.getByRole("button", { name: "common.cancel" }).className).toContain("btn-sec");
    expect(api.transmettre).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "pme.reglages.proprietaires.transmettre.confirmer Leila",
      }),
    );
    await waitFor(() => expect(api.transmettre).toHaveBeenCalledWith("societe-a", "leila"));
  });

  it("« Annuler » referme le panneau", async () => {
    api.sieges.mockResolvedValue([
      siege("moi", "dirigeant", "Moi", true),
      siege("leila", "dirigeant", "Leila"),
    ]);
    monter(vi.fn());
    fireEvent.click(screen.getByRole("button", { name: "pme.reglages.proprietaires.transmettre" }));
    await screen.findByRole("button", { name: "pme.reglages.proprietaires.transmettre.a Leila" });
    fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
    expect(
      screen.queryByRole("button", { name: "pme.reglages.proprietaires.transmettre.a Leila" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "pme.reglages.proprietaires.transmettre" }),
    ).toBeTruthy();
  });

  it("n'apparaît pas à qui n'est pas propriétaire principal", () => {
    api.titulaire = false;
    api.sieges.mockResolvedValue([]);
    monter(vi.fn());
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("depuis la fiche d'un propriétaire, dans « Utilisateurs »", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.transmettre.mockResolvedValue({ ok: true });
  });

  it("« Transmettre le rôle » s'arme, puis se confirme en nommant la personne", async () => {
    const retour = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TransmettreLeRole
          tenantId="societe-b"
          userId="leila"
          nom="Leila"
          libelle="pme.reglages.proprietaires.transmettre"
          onRetour={retour}
        />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "pme.reglages.proprietaires.transmettre" }));
    expect(api.transmettre).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "pme.reglages.proprietaires.transmettre.confirmer Leila",
      }),
    );
    await waitFor(() => expect(api.transmettre).toHaveBeenCalledWith("societe-b", "leila"));
    await waitFor(() =>
      expect(retour).toHaveBeenLastCalledWith("pme.reglages.proprietaires.transmis Leila"),
    );
  });
});

describe("le propriétaire principal se nomme dans la liste", () => {
  const t = (k: string) => k;
  it("le titulaire se lit « Propriétaire principal », un autre propriétaire « Propriétaire »", () => {
    expect(roleLisible("dirigeant", t, true)).toBe("pme.reglages.org.principal");
    expect(roleLisible("dirigeant", t)).toBe("pme.membres.role.dirigeant");
    expect(roleLisible("collaborateur", t, false)).toBe("pme.membres.role.collaborateur");
  });
});
