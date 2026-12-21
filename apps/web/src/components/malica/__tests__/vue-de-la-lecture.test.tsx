// @vitest-environment jsdom
/**
 * Les soldes et les lignes d'un relevé, les résolutions et les voix d'un procès-verbal se relisent à
 * « Vérifier la lecture » (OCR-26, OCR-27 ; recette du 27 novembre 2026).
 *
 * Les textes sont ceux du dictionnaire français, interpolés : on lit ce que la personne lit. Les
 * montants arrivent du serveur en décimal de la devise ; l'écran les met en forme pour la langue.
 * Noms et montants fictifs.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";
import type { VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";

const { vueDeLaLecture } = vi.hoisted(() => ({ vueDeLaLecture: vi.fn() }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (k: string, p?: Record<string, string | number>) =>
      ((fr as Record<string, string>)[k] ?? k).replace(/\{(\w+)\}/g, (_, c) =>
        String(p?.[c] ?? ""),
      ),
    locale: "fr",
  }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ capture: { vueDeLaLecture } }),
}));

import { VueDeLaLecture as Vue } from "../vue-de-la-lecture";

afterEach(cleanup);

const v = (
  role: string,
  type: string,
  valeur: string | null,
  extra: Partial<VueDeLaLecture["groupes"][number]["valeurs"][number]> = {},
) =>
  ({
    role,
    type,
    valeur,
    sens: null,
    statut: valeur === null ? null : "prouve",
    ...extra,
  }) as never;

const RELEVE: VueDeLaLecture = {
  grille: "releve_bancaire",
  groupes: [
    {
      code: "soldes",
      valeurs: [
        v("solde_initial", "montant", "1000.000", { sens: "C" }),
        v("total_credits", "montant", "300.000"),
        v("total_debits", "montant", null),
        v("solde_final", "montant", "1200.000", { sens: "C" }),
      ],
    },
  ],
  colonnes: ["date", "libelle", "debit", "credit", "solde", "facture"],
  rangees: [
    {
      rang: 1,
      statut: "prouve",
      valeurs: [
        v("date", "date", "2026-04-02"),
        v("libelle", "texte", "VIR CLIENT"),
        v("debit", "montant", null),
        v("credit", "montant", "300.000"),
        v("solde", "montant", "1300.000"),
        v("facture", "identifiant", null),
      ],
    },
    {
      rang: 2,
      statut: "prouve",
      valeurs: [
        v("date", "date", "2026-04-09"),
        v("libelle", "texte", "REGLEMENT FOURNISSEUR"),
        v("debit", "montant", "100.000"),
        v("credit", "montant", null),
        v("solde", "montant", "1200.000"),
        v("facture", "identifiant", "0711"),
      ],
    },
  ],
  fermeture: { statut: "prouvee", rang: null, motif: null },
  ecran: null,
};

const PV: VueDeLaLecture = {
  grille: "pv_ago",
  groupes: [
    {
      code: "quorum",
      valeurs: [v("quorum_taux", "taux", "100"), v("titres_presents", "nombre", "2000")],
    },
    { code: "affectation", valeurs: [v("dividendes", "montant", "14000.000")] },
  ],
  colonnes: ["numero", "objet", "resultat", "pour", "contre", "abstentions"],
  rangees: [
    {
      rang: 1,
      statut: "prouve",
      valeurs: [
        v("numero", "nombre", "1"),
        v("objet", "liste", "approbation des comptes"),
        v("resultat", "liste", "adoptée"),
        v("pour", "nombre", "2000"),
        v("contre", "nombre", "0"),
        v("abstentions", "nombre", "0"),
      ],
    },
  ],
  fermeture: { statut: "prouvee", rang: null, motif: null },
  ecran: null,
};

function monter(vue: VueDeLaLecture | null) {
  vueDeLaLecture.mockResolvedValue(vue);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Vue pieceId="p1" devise="TND" jour={(d) => (d === null ? null : `le ${d}`)} />
    </QueryClientProvider>,
  );
}

describe("la vue d'un relevé", () => {
  it("montre les soldes, avec la devise et le sens, et « je n'ai pas lu » pour un total non lu", async () => {
    monter(RELEVE);
    const soldes = await screen.findByRole("group", { name: fr["pme.vue.groupe.soldes"] });
    expect(within(soldes).getByText(fr["pme.vue.role.solde_initial"])).toBeTruthy();
    expect(soldes.textContent).toMatch(/1\s?000,000\s+TND/);
    expect(soldes.textContent).toContain(fr["pme.vue.sens.C"]);
    const debits = within(soldes).getByText(fr["pme.vue.role.total_debits"]).closest("div")!;
    expect(debits.textContent).toContain(fr["pme.capture.lu.nonLu"]);
  });

  it("dit le sens codé par son libellé du référentiel, jamais le code brut", async () => {
    monter({
      ...RELEVE,
      groupes: [
        {
          code: "soldes",
          valeurs: [
            v("solde_initial", "montant", "1000.000", { sens: "credit", sensLibelle: "Créditeur" }),
          ],
        },
      ],
    });
    const soldes = await screen.findByRole("group", { name: fr["pme.vue.groupe.soldes"] });
    expect(soldes.textContent).toContain("(Créditeur)");
    expect(soldes.textContent).not.toContain("credit)");
  });

  it("montre chaque ligne : date, libellé, montants, solde, numéro de facture", async () => {
    monter(RELEVE);
    const table = await screen.findByRole("table", { name: fr["pme.vue.rangees.releve_bancaire"] });
    for (const col of ["date", "libelle", "debit", "credit", "solde", "facture"])
      expect(
        within(table).getByRole("columnheader", { name: fr[`pme.vue.role.${col}` as never] }),
      ).toBeTruthy();
    const lignes = within(table).getAllByRole("row").slice(1);
    expect(lignes).toHaveLength(2);
    expect(lignes[1]!.textContent).toContain("le 2026-04-09");
    expect(lignes[1]!.textContent).toContain("REGLEMENT FOURNISSEUR");
    expect(lignes[1]!.textContent).toMatch(/100,000/);
    expect(lignes[1]!.textContent).toContain("0711");
    // Une ligne dit son rang par un mot : « ligne 2 », pas seulement par sa place.
    expect(within(lignes[1]!).getByRole("rowheader").getAttribute("aria-label")).toBe("ligne 2");
  });

  it("une case vide d'une ligne se dit par un tiret nommé, pas « je n'ai pas lu » : un débit n'a pas de crédit", async () => {
    monter(RELEVE);
    const table = await screen.findByRole("table");
    const ligne = within(table).getAllByRole("row")[2]!;
    // La ligne 2 est un débit : sa case « crédit » est vide par nature, et sa facture est lue.
    expect(ligne.textContent).not.toContain(fr["pme.capture.lu.nonLu"]);
    expect(within(ligne).getByRole("img", { name: fr["pme.vue.videDeLigne"] }).textContent).toBe(
      "—",
    );
    // Un total du résumé qui manque, lui, reste « je n'ai pas lu ».
    expect(screen.getAllByText(fr["pme.capture.lu.nonLu"])).toHaveLength(1);
  });

  it("dit la fermeture prouvée par un mot", async () => {
    monter(RELEVE);
    const s = await screen.findByRole("status");
    expect(s.textContent).toBe(fr["pme.vue.fermeture.prouvee.releve_bancaire"]);
    expect(s.getAttribute("data-fermeture")).toBe("prouvee");
  });

  it("signale la ligne en cause d'un écart, par un mot sur la ligne et dans le message", async () => {
    const ecart: VueDeLaLecture = {
      ...RELEVE,
      rangees: [RELEVE.rangees[0]!, { ...RELEVE.rangees[1]!, statut: "signale" }],
      fermeture: { statut: "signalee", rang: 2, motif: "ligne" },
    };
    monter(ecart);
    const s = await screen.findByRole("status");
    expect(s.textContent).toContain("Écart signalé à la ligne 2");
    expect(s.getAttribute("data-fermeture")).toBe("signalee");
    const lignes = screen.getAllByRole("row").slice(1);
    expect(lignes[1]!.getAttribute("data-statut")).toBe("signale");
    expect(lignes[1]!.textContent).toContain(fr["pme.vue.statut.signale"]);
    expect(lignes[0]!.textContent).toContain(fr["pme.vue.statut.prouve"]);
  });

  it("dit l'attendu et le calculé d'un nouveau solde qui ne se ferme pas", async () => {
    monter({
      ...RELEVE,
      fermeture: {
        statut: "signalee",
        rang: null,
        motif: "solde",
        attendu: "1250.000",
        calcule: "1200.000",
      },
    });
    const s = await screen.findByRole("status");
    expect(s.textContent).toMatch(/1\s?250,000\s+TND/);
    expect(s.textContent).toMatch(/1\s?200,000\s+TND/);
  });

  it("dit que des totaux imprimés ne sont pas la somme des lignes", async () => {
    monter({ ...RELEVE, fermeture: { statut: "signalee", rang: null, motif: "totaux" } });
    expect((await screen.findByRole("status")).textContent).toBe(
      fr["pme.vue.fermeture.signalee.totaux"],
    );
  });

  it("une fermeture non établie ne se dit pas prouvée", async () => {
    monter({ ...RELEVE, fermeture: { statut: "non_prouvee", rang: null, motif: null } });
    const s = await screen.findByRole("status");
    expect(s.textContent).toBe(fr["pme.vue.fermeture.non_prouvee.releve_bancaire"]);
    expect(s.getAttribute("data-fermeture")).toBe("non_prouvee");
  });
});

describe("la vue d'un procès-verbal", () => {
  it("montre le quorum, l'affectation, chaque résolution avec ses voix", async () => {
    monter(PV);
    await screen.findByRole("group", { name: fr["pme.vue.groupe.quorum"] });
    expect(
      screen.getByRole("group", { name: fr["pme.vue.groupe.affectation"] }).textContent,
    ).toMatch(/14\s?000,000\s+TND/);
    const table = screen.getByRole("table", { name: fr["pme.vue.rangees.pv_ago"] });
    const ligne = within(table).getAllByRole("row")[1]!;
    expect(ligne.textContent).toContain("approbation des comptes");
    expect(ligne.textContent).toContain("adoptée");
    expect(ligne.textContent).toContain("2000");
    expect(within(table).getByRole("columnheader", { name: fr["pme.vue.role.pour"] })).toBeTruthy();
  });

  it("ne rend AUCUN verdict juridique : il le dit, et aucun de ses mots ne juge", async () => {
    monter(PV);
    await screen.findByRole("table");
    expect(screen.getByText(fr["pme.vue.note.pv_ago"])).toBeTruthy();
    const note = "pme.vue.note.pv_ago";
    const mots = Object.entries(fr as Record<string, string>)
      // Les mots qui disent ce qui se ferme et ce qui ne se ferme pas : jamais un jugement.
      .filter(([k]) => /^pme\.vue\.(fermeture|statut)/.test(k) && k !== note)
      .filter(([, texte]) =>
        /valid|légal|régulier|irrégulier|conforme|nul\b|frauduleu/i.test(texte),
      );
    expect(mots).toEqual([]);
  });

  it("signale la résolution dont les voix ne se recoupent pas", async () => {
    monter({
      ...PV,
      rangees: [{ ...PV.rangees[0]!, statut: "signale" }],
      fermeture: { statut: "signalee", rang: 1, motif: "ligne" },
    });
    expect((await screen.findByRole("status")).textContent).toContain(
      "Écart signalé à la résolution 1",
    );
  });
});

describe("sans vue", () => {
  it("une facture n'a pas de vue : rien ne se montre", async () => {
    const { container } = monter(null);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.innerHTML).toBe("");
  });

  it("une vue sans aucune rangée lue ne montre pas de tableau vide", async () => {
    monter({ ...RELEVE, rangees: [], fermeture: null });
    await screen.findByRole("group", { name: fr["pme.vue.groupe.soldes"] });
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("la mise en page (RTL, mobile 360 px, contraste)", () => {
  const feuille = readFileSync(path.resolve(__dirname, "../../../styles-pme.css"), "utf8");
  const bloc = feuille
    .split("\n")
    .filter((l) => l.includes(".vue-lue"))
    .join("\n");

  it("a des règles, en propriétés logiques seulement : pas de gauche ni de droite physiques", () => {
    expect(bloc.length).toBeGreaterThan(200);
    expect(bloc).not.toMatch(
      /(^|[;{\s])(left|right|margin-left|margin-right|padding-left|padding-right|border-left|border-right|text-align:\s*(left|right)):/,
    );
    expect(bloc).not.toMatch(/text-align:\s*(left|right)/);
  });

  it("s'empile à 360 px : une ligne devient un bloc libellé / valeur, rien ne déborde", () => {
    expect(feuille).toMatch(/@media\s*\(max-width:\s*640px\)\s*\{[^@]*\.vue-lue[^@]*data-label/s);
  });

  it("l'étiquette d'une case empilée garde la police du texte, pas celle d'un montant", () => {
    const regle = /vue-lue td\[data-label\]::before\{([^}]*)\}/.exec(feuille)?.[1] ?? "";
    expect(regle).toMatch(/font-family:var\(--sans\)/);
    expect(regle).toMatch(/font-weight:400/);
  });

  it("ne dit un statut qu'avec un mot et des jetons de la marque : jamais une couleur en dur", () => {
    expect(bloc).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(bloc).toMatch(/var\(--ve\)/);
    expect(bloc).toMatch(/var\(--acc\)/);
  });
});
