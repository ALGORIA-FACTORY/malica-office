// @vitest-environment jsdom
/**
 * La page Équipe dit l'état d'après le geste : les invitations en attente se lisent et
 * s'annulent, le rôle retenu se dit à l'invitation, une personne retirée laisse ses dossiers
 * sans collaborateur sur-le-champ, et l'écart de charge ne compte que ceux qui portent des
 * dossiers.
 *
 * Le vrai écran et ses vrais composants, devant un serveur simulé qui garde son état.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const serveur = vi.hoisted(() => ({
  role: "expert",
  membres: [] as Array<{
    tenantId: string;
    userId: string;
    email: string;
    nom: string;
    role: string;
  }>,
  affectations: [] as Array<Record<string, unknown>>,
  invitations: [] as Array<Record<string, unknown>>,
  clients: 0,
  courriel: "envoye",
  lu: { affectations: 0 },
  /** La porte qui ne répond pas, tant qu'elle porte un nom. */
  panne: "",
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: ({ children }: { children?: unknown }) => children,
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (k: string, v?: Record<string, unknown>) => (v ? `${k}|${Object.values(v).join("|")}` : k),
    locale: "fr",
  }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet" } }),
  useMalicaPanel: vi.fn(),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    acces: {
      monAcces: async () => {
        repondre("monAcces");
        return { role: serveur.role, droits: [] };
      },
      droitsDuCabinet: async () => {
        repondre("droitsDuCabinet");
        return {
          droits: ["dossier.tenir"],
          roles: [
            { role: "collaborateur", droits: { "dossier.tenir": { defaut: true, regle: null } } },
          ],
          membres: [],
        };
      },
    },
    supervision: {
      statistiques: async () => {
        repondre("statistiques");
        return { socle: { delaiMedianHeures: null } };
      },
      listClients: async () => {
        repondre("listClients");
        return Array.from({ length: serveur.clients }, (_, i) => ({
          tenantId: `c${i}`,
          name: `Société ${i}`,
          engagementStatus: "actif",
          aTraiter: 0,
        }));
      },
    },
    collab: {
      members: async () => [...serveur.membres],
      assignments: async () => {
        serveur.lu.affectations += 1;
        return serveur.affectations.map((a) => ({ ...a }));
      },
      stats: async () => [],
      invitations: async () => {
        repondre("invitations");
        return [...serveur.invitations];
      },
      inviter: async (i: { email: string; role: string }) => {
        const deja = serveur.invitations.some((x) => x["email"] === i.email);
        serveur.invitations = [
          ...serveur.invitations.filter((x) => x["email"] !== i.email),
          invitation(i.email, i.role),
        ];
        return { ...invitation(i.email, i.role), deja, ...ENVOI, courriel: serveur.courriel };
      },
      retirerCollaborateur: async (_c: string, membre: string) => {
        serveur.membres = serveur.membres.filter((m) => m.userId !== membre);
        for (const a of serveur.affectations)
          if (a["collaboratorId"] === membre) a["active"] = false;
        return { retire: true, affectations: 1 };
      },
    },
    identity: {
      revoquerInvitation: async (id: string) => {
        serveur.invitations = serveur.invitations.filter((x) => x["id"] !== id);
        return { id, statut: "revoquee" };
      },
    },
    parametrage: { reglagesCabinet: async () => ({ capaciteDossiers: 12 }) },
  }),
}));

/** La base ne répond pas à cette porte : la lecture échoue. */
const repondre = (porte: string) => {
  if (serveur.panne === porte) throw new Error("panne");
};
const ENVOI = { jeton: "d".repeat(64), lien: null };
const invitation = (email: string, role: string) => ({
  id: `i-${email}`,
  tenantId: "cabinet",
  email,
  role,
  createdAt: "2026-12-10T09:00:00Z",
  expiresAt: "2027-01-09T09:00:00Z",
  acceptedAt: null,
});

import { Route } from "@/routes/_authenticated/cabinet.equipe";

function monter() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Component = Route.options.component!;
  render(
    <QueryClientProvider client={client}>
      <Component />
    </QueryClientProvider>,
  );
}
const membre = (userId: string, nom: string, role: string) => ({
  tenantId: "cabinet",
  userId,
  email: `${userId}@x.tn`,
  nom,
  role,
});
const affecter = (client: number, qui: string) => ({
  id: `a${client}`,
  clientTenantId: `c${client}`,
  collaboratorId: qui,
  active: true,
  createdAt: "2026-12-01T09:00:00Z",
});
const chiffre = (label: string) =>
  screen.getByText(label).closest(".cb-kpi")!.querySelector("strong")!;

beforeEach(() => {
  Object.assign(serveur, {
    role: "expert",
    membres: [membre("e", "Experte", "expert"), membre("c", "Amine", "collaborateur")],
    affectations: [],
    invitations: [],
    clients: 0,
    courriel: "envoye",
    lu: { affectations: 0 },
    panne: "",
  });
});
afterEach(cleanup);

describe("la page Équipe suit ce qui vient de changer", () => {
  it("les invitations en attente se lisent, avec leur rôle et leur date, et s'annulent", async () => {
    serveur.invitations = [invitation("erreur@x.tn", "expert")];
    monter();
    const liste = (await screen.findByText("cab.equipe.attente.titre")).closest("section")!;
    expect(within(liste).getByText("erreur@x.tn")).toBeTruthy();
    expect(within(liste).getByText("cab.rail.role.expert")).toBeTruthy();
    expect(within(liste).getByText("10/12")).toBeTruthy();
    fireEvent.click(
      within(liste).getByRole("button", { name: /attente\.annuler\.nom\|erreur@x\.tn/ }),
    );
    expect(serveur.invitations).toHaveLength(1);
    fireEvent.click(within(liste).getByRole("button", { name: "cab.equipe.attente.confirmer" }));
    expect(await screen.findByText("cab.equipe.attente.annulee|erreur@x.tn")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("erreur@x.tn")).toBeNull());
  });

  it("un collaborateur ne voit pas les invitations en attente", async () => {
    serveur.role = "collaborateur";
    serveur.invitations = [invitation("x@x.tn", "assistant")];
    monter();
    await screen.findByText("Amine");
    expect(screen.queryByText("cab.equipe.attente.titre")).toBeNull();
  });

  it("réinviter dit le rôle retenu, et que l'invitation d'avant ne sert plus", async () => {
    serveur.invitations = [invitation("n@x.tn", "expert")];
    monter();
    fireEvent.click(await screen.findByRole("button", { name: /^cab\.equipe\.inviter$/ }));
    fireEvent.change(screen.getByPlaceholderText("cab.onb.2.email"), {
      target: { value: "n@x.tn" },
    });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "assistant" } });
    fireEvent.click(screen.getByRole("button", { name: "cab.onb.2.inviter" }));
    const dit = await screen.findByText(/cab\.onb\.2\.envoyee\|n@x\.tn\|cab\.onb\.role\.assistant/);
    expect(dit.textContent).toContain("cab.onb.2.deja");
    // La liste derrière la fenêtre se relit : le rôle y est le nouveau.
    const liste = screen.getByText("cab.equipe.attente.titre").closest("section")!;
    await waitFor(() => expect(within(liste).getByText("cab.rail.role.assistant")).toBeTruthy());
    expect(screen.queryByText("pme.inviterCompta.copier")).toBeNull();
  });

  it.each(["echec", "non_configure"])(
    "courriel « %s » : l'écran ne dit pas « envoyée » et donne le lien",
    async (courriel) => {
      serveur.courriel = courriel;
      monter();
      fireEvent.click(await screen.findByRole("button", { name: /^cab\.equipe\.inviter$/ }));
      fireEvent.change(screen.getByPlaceholderText("cab.onb.2.email"), {
        target: { value: "n@x.tn" },
      });
      fireEvent.click(screen.getByRole("button", { name: "cab.onb.2.inviter" }));
      await screen.findByText(/cab\.onb\.2\.invitee\|n@x\.tn/);
      expect(screen.queryByText(/cab\.onb\.2\.envoyee/)).toBeNull();
      expect(screen.getByRole("button", { name: "pme.inviterCompta.copier" })).toBeTruthy();
    },
  );

  it("un collaborateur retiré laisse ses dossiers sans collaborateur, et la fenêtre se ferme", async () => {
    serveur.clients = 1;
    serveur.affectations = [affecter(0, "c")];
    monter();
    await screen.findAllByText("Amine");
    expect(chiffre("cab.pil.kpi.sans").textContent).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "cab.equipe.retirer" }));
    const fenetre = screen.getByRole("dialog");
    fireEvent.click(within(fenetre).getByRole("button", { name: "cab.equipe.retirer" }));
    fireEvent.click(within(fenetre).getByRole("button", { name: "cab.equipe.retirer.confirmer" }));
    expect(await screen.findByText("cab.equipe.retire|Amine")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(chiffre("cab.pil.kpi.sans").textContent).toBe("1"));
    expect(screen.queryByText("cab.pil.journal.active")).toBeNull();
    expect(screen.getByText("cab.pil.journal.passee")).toBeTruthy();
    expect(serveur.lu.affectations).toBeGreaterThan(1);
  });

  it("l'écart de charge ne compte pas le responsable, qui supervise sans porter de dossier", async () => {
    serveur.membres.push(membre("d", "Dora", "assistant"));
    serveur.clients = 6;
    serveur.affectations = [0, 1, 2, 3, 4, 5].map((i) => affecter(i, i % 2 ? "c" : "d"));
    monter();
    await screen.findAllByText("Dora");
    expect(chiffre("cab.pil.kpi.ecart").textContent).toBe("0");
  });

  it.each([
    ["droitsDuCabinet", "les gestes de chacun", () => screen.findAllByText("cab.equipe.gestes")],
    ["monAcces", "mon rôle", () => screen.findByRole("button", { name: "cab.equipe.inviter" })],
    ["statistiques", "les délais", () => screen.findByText("cab.equipe.kpi.delai")],
    ["listClients", "les dossiers", () => screen.findByText("cab.pil.kpi.sans")],
    ["invitations", "les invitations", () => screen.findByText("n@x.tn")],
  ])("%s ne répond pas : la page le dit, et « Réessayer » relit %s", async (porte, _quoi, lu) => {
    serveur.panne = porte;
    serveur.invitations = [invitation("n@x.tn", "assistant")];
    monter();
    const alerte = await screen.findByRole("alert");
    serveur.panne = "";
    fireEvent.click(within(alerte).getByRole("button", { name: "common.reessayer" }));
    await lu();
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
