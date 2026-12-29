// @vitest-environment jsdom
/**
 * « Pour qui ? » se demande avant de ranger les photos : elles naissent dans la société choisie, qui
 * s'ouvre avec elles. Une société archivée ne se propose pas ; avec une seule société, rien ne se
 * demande.
 */
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

const rangees = vi.hoisted(() => [] as Array<{ tenantId: string; entityId: string | null }>);

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));
vi.mock("@/capabilities/files", async (original) => {
  const vrai = await original<typeof import("@/capabilities/files")>();
  const photo = {
    blob: new Blob(["x"], { type: "application/pdf" }),
    name: "a.pdf",
    source: "photo",
  };
  return { ...vrai, files: { ...vrai.files, choisir: async () => [photo, photo] } };
});
vi.mock("@/lib/deposer-un-papier", () => ({
  deposerUnPapier: async (_: unknown, p: { tenantId: string; entityId: string | null }) => {
    rangees.push({ tenantId: p.tenantId, entityId: p.entityId });
    return `cle-${rangees.length}`;
  },
}));
vi.mock("@/lib/hors-ligne", async (original) => ({
  ...(await original<typeof import("@/lib/hors-ligne")>()),
  vidage: () => ({
    attendre: async (cle: string) => ({ pieceId: `piece-${cle}` }),
    elements: async () => [],
    abonner: () => () => undefined,
    ecouter: () => () => undefined,
  }),
}));
vi.mock("@/hooks/use-file-d-attente", () => ({
  useFileDAttente: () => ({
    elements: [],
    reessayer: vi.fn(),
    recibler: vi.fn(),
    abandonner: async () => null,
  }),
}));

import { usePme } from "@/components/malica/pme-context";
import { readActiveOrgId, writeActiveOrgId } from "@/lib/active-org";
import { photosEnAttente } from "@/lib/hors-ligne";
import { createRoute } from "@tanstack/react-router";
import { Route as Coque } from "@/routes/_authenticated/pme";

import { ouvrir, serveur, societe } from "./ecran-et-serveur-simules";

/** L'écran d'ajout : il demande des photos à la coque. */
function Ajout() {
  const pme = usePme();
  return (
    <button type="button" onClick={() => pme.capture("images")}>
      Importer
    </button>
  );
}

const rouvrir = async (societes: unknown[], recherche = "", plus: Record<string, unknown> = {}) => {
  serveur.repond({
    "identity.listMyOrganizations": societes,
    "identity.listEntities": (id: string) => [{ id: `entite-${id}`, isDefault: true }],
    "referential.activePack": { id: "pack-tn" },
    "facturation.monForfait": { statut: "active" },
    "referential.dossiers": [
      { code: "achats", libelle: "Achats", teinte: "a", periode: "mois", typeParDefaut: "fa" },
    ],
    ...plus,
  });
  const page = createRoute({
    getParentRoute: () => Coque,
    path: "/capturer",
    component: Ajout,
  } as never);
  return ouvrir(
    { route: page, chemin: "/capturer", sous: "/_authenticated/pme", coque: Coque },
    `/pme/capturer${recherche}`,
  );
};
/** Ouvrir l'écran d'ajout et y choisir deux photos. */
const demarrer = async (...ecran: Parameters<typeof rouvrir>) => {
  const vue = await rouvrir(...ecran);
  fireEvent.click(await screen.findByRole("button", { name: "Importer" }));
  return vue;
};

const question = () => screen.findByRole("dialog", { name: fr["pme.capture.dest.titre"] });
const type = () => screen.findByRole("dialog", { name: fr["pme.type.titre"] });
const passerLeType = async () =>
  fireEvent.click(within(await type()).getByRole("button", { name: fr["pme.type.passer"] }));
const continuer = async () =>
  fireEvent.click(
    within(await question()).getByRole("button", { name: fr["pme.capture.continuer"] }),
  );

const ALPHA = societe("alpha", "Alpha");
const BETA = societe("beta", "Beta");
const GAMMA = societe("gamma", "Gamma", { archiveeLe: "2026-10-01T00:00:00Z" });

beforeEach(() => {
  rangees.length = 0;
  serveur.remettreAZero();
  writeActiveOrgId("alpha");
});
afterEach(async () => {
  cleanup();
  for (const photo of await photosEnAttente().reprendre()) await photosEnAttente().lacher(photo);
  window.localStorage.clear();
});

describe("avec plusieurs sociétés", () => {
  it("rien n'est rangé avant la réponse ; la société choisie reçoit les photos et s'ouvre", async () => {
    const vue = await demarrer([ALPHA, BETA]);
    const feuille = within(await question());
    fireEvent.change(feuille.getByRole("searchbox"), { target: { value: "be" } });
    fireEvent.click(feuille.getByRole("button", { name: /Beta/ }));
    expect(rangees).toEqual([]);
    await continuer();
    await passerLeType();
    await waitFor(() => expect(readActiveOrgId()).toBe("beta"));
    expect(rangees).toEqual([
      { tenantId: "beta", entityId: null },
      { tenantId: "beta", entityId: null },
    ]);
    await waitFor(() => expect(vue.adresse()).toContain("piece-cle-1"));
  });

  it("sans rien changer, elles vont dans la société ouverte", async () => {
    await demarrer([ALPHA, BETA]);
    await continuer();
    await passerLeType();
    await waitFor(() => expect(rangees).toHaveLength(2));
    expect(rangees[0]).toEqual({ tenantId: "alpha", entityId: "entite-alpha" });
    expect(readActiveOrgId()).toBe("alpha");
  });

  it("la société ouverte, quittée pour une autre, se reprend d'un toucher", async () => {
    await demarrer([ALPHA, BETA]);
    const feuille = within(await question());
    fireEvent.change(feuille.getByRole("searchbox"), { target: { value: "be" } });
    fireEvent.click(feuille.getByRole("button", { name: /Beta/ }));
    fireEvent.click(feuille.getByRole("button", { name: /Alpha/ }));
    await continuer();
    await passerLeType();
    await waitFor(() => expect(rangees[0]?.tenantId).toBe("alpha"));
  });

  it("depuis Privé, la question se pose aussi, sans celle du type", async () => {
    await demarrer([ALPHA, BETA], "?pour=moi");
    await continuer();
    await waitFor(() => expect(rangees).toHaveLength(2));
    expect(screen.queryByRole("dialog", { name: fr["pme.type.titre"] })).toBeNull();
  });

  it("hors ligne, celle d'une autre société se range sans attendre le serveur", async () => {
    await demarrer([ALPHA, BETA], "", {
      "identity.listEntities": (id: string) =>
        id === "beta" ? new Promise(() => {}) : [{ id: `entite-${id}`, isDefault: true }],
    });
    const reseau = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      const feuille = within(await question());
      fireEvent.change(feuille.getByRole("searchbox"), { target: { value: "be" } });
      fireEvent.click(feuille.getByRole("button", { name: /Beta/ }));
      await continuer();
      await passerLeType();
      await waitFor(() => expect(rangees).toHaveLength(2));
      // L'établissement n'est pas inventé : la base donne celui par défaut de Beta.
      expect(rangees[1]).toEqual({ tenantId: "beta", entityId: null });
    } finally {
      reseau.mockRestore();
    }
  });

  it("sans abonnement actif, la société choisie le dit et reçoit quand même les photos", async () => {
    await demarrer([ALPHA, BETA], "", {
      "facturation.monForfait": (id: string) => ({
        statut: id === "beta" ? "suspendue" : "active",
      }),
    });
    const feuille = within(await question());
    const dit = fr["pme.refus.organisation_sans_licence"];
    expect(feuille.queryByText(dit)).toBeNull();
    fireEvent.change(feuille.getByRole("searchbox"), { target: { value: "be" } });
    fireEvent.click(feuille.getByRole("button", { name: /Beta/ }));
    await feuille.findByText(dit);
    await continuer();
    await passerLeType();
    await waitFor(() => expect(rangees.map((r) => r.tenantId)).toEqual(["beta", "beta"]));
  });

  it("un second lot arrivé pendant la question s'ajoute au premier", async () => {
    await demarrer([ALPHA, BETA]);
    await question();
    fireEvent.click(screen.getByRole("button", { name: "Importer" }));
    await within(await question()).findByText(
      fr["pme.capture.lot.nonLues#other"].replace("{count}", "4"),
    );
    await continuer();
    await passerLeType();
    await waitFor(() => expect(rangees).toHaveLength(4));
  });

  it("ouverte mais archivée, la société ne reçoit rien : une autre se choisit", async () => {
    writeActiveOrgId("gamma");
    await demarrer([GAMMA, BETA]);
    const feuille = within(await question());
    const suite = feuille.getByRole("button", { name: fr["pme.capture.continuer"] });
    expect(suite).toHaveProperty("disabled", true);
    fireEvent.change(feuille.getByRole("searchbox"), { target: { value: "be" } });
    fireEvent.click(feuille.getByRole("button", { name: /Beta/ }));
    expect(suite).toHaveProperty("disabled", false);
  });

  it("une société archivée ne se propose pas", async () => {
    await demarrer([ALPHA, BETA, GAMMA]);
    const feuille = within(await question());
    fireEvent.change(feuille.getByRole("searchbox"), { target: { value: "gam" } });
    feuille.getByText(fr["pme.societes.aucune"]);
  });
});

describe("l'application fermée pendant la question", () => {
  const compte = (n: number) => fr["pme.capture.lot.nonLues#other"].replace("{count}", `${n}`);

  it("les photos sont gardées, et la question se repose à la réouverture", async () => {
    await demarrer([ALPHA, BETA]);
    await question();
    cleanup();
    await rouvrir([ALPHA, BETA]);
    within(await question()).getByText(compte(2));
    expect(rangees).toEqual([]);
    await continuer();
    await passerLeType();
    await waitFor(() => expect(rangees).toHaveLength(2));
  });

  it("fermée à la question du type, rien n'est perdu non plus", async () => {
    await demarrer([ALPHA]);
    await type();
    cleanup();
    await rouvrir([ALPHA]);
    await passerLeType();
    await waitFor(() => expect(rangees).toHaveLength(2));
  });

  it("la réponse donnée, elles ne se redemandent plus", async () => {
    await demarrer([ALPHA, BETA]);
    await continuer();
    await passerLeType();
    await waitFor(() => expect(rangees).toHaveLength(2));
    cleanup();
    await rouvrir([ALPHA, BETA]);
    await screen.findByRole("button", { name: "Importer" });
    expect(await photosEnAttente().reprendre()).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("avec une seule société qui reçoit", () => {
  it("la question du type vient d'emblée", async () => {
    await demarrer([ALPHA, GAMMA]);
    await type();
    expect(screen.queryByRole("dialog", { name: fr["pme.capture.dest.titre"] })).toBeNull();
  });
});
