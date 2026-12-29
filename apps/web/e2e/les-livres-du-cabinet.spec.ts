/**
 * Les livres d'un client dans un vrai navigateur, avec leur vraie feuille de style : au téléphone,
 * aucun montant ne couvre un autre ; imprimée, la feuille d'inventaire porte chaque article.
 *
 * Seules les listes de biens et d'articles sont simulées : l'épreuve ne dépend pas de ce que le jeu
 * de données range dans ces livres.
 */
import { expect, test, type Page } from "@playwright/test";

import { preparerLAppareil } from "./comptes";

const BIENS = ["Fourgon", "Chariot"].map((label, i) => ({
  id: `00000000-0000-4000-8000-00000000000${i}`,
  tenantId: "client",
  categoryId: "categorie",
  label,
  miseEnService: "2025-01-01",
  valeurBrute: "185400.000",
  valeurResiduelle: "0.000",
  method: "lineaire",
  dureeAnnees: 5,
  coefficient: "1.0000",
  devise: "TND",
  status: "en_service",
  pieceId: null,
  createdAt: "2025-01-01T08:00:00Z",
}));
/** Assez d'articles pour plusieurs pages A4. */
const ARTICLES = Array.from({ length: 60 }, (_, i) => ({
  id: `article-${i + 1}`,
  tenantId: "client",
  categoryId: "categorie",
  reference: `REF-${String(i + 1).padStart(3, "0")}`,
  designation: `Article ${i + 1}`,
  unite: "u",
  methode: "cump",
  accountStock: "37",
  accountVariation: "6037",
  devise: "TND",
  active: true,
}));

test.beforeEach(async ({ page }) => {
  await preparerLAppareil(page, "fr");
  await page.route("**/rpc", async (route) => {
    const { depot, methode, args } = route.request().postDataJSON() as {
      depot: string;
      methode: string;
      args: unknown[];
    };
    const simule: Record<string, () => unknown> = {
      "immo.listAssets": () => BIENS,
      "stocks.listItems": () => ARTICLES,
      "stocks.mouvements": () => [
        {
          id: `mouvement-${String(args[1])}`,
          itemId: args[1],
          sens: "entree",
          at: "2026-01-10",
          quantite: "1000.000",
          coutUnitaire: "245.750",
          reference: null,
          pieceId: null,
        },
      ],
    };
    const reponse = simule[`${depot}.${methode}`];
    if (reponse) await route.fulfill({ json: { resultat: reponse() } });
    else await route.continue();
  });
});

/** Les paires de cellules d'une même ligne dont les textes se couvrent. */
const textesSuperposes = (page: Page) =>
  page.locator(".cb-livre-ligne").evaluateAll((lignes) =>
    lignes.flatMap((ligne) => {
      const cellules = [...ligne.children].map((cellule) => {
        const texte = document.createRange();
        texte.selectNodeContents(cellule);
        return { mot: cellule.textContent, r: texte.getBoundingClientRect() };
      });
      return cellules.flatMap((a, i) =>
        cellules
          .slice(i + 1)
          .filter(
            (b) =>
              Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 1 &&
              Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 1,
          )
          .map((b) => `${a.mot} × ${b.mot}`),
      );
    }),
  );

for (const [livre, ligne] of [
  ["immobilisations", "Fourgon"],
  ["stocks", "Article 1"],
] as const)
  for (const largeur of [360, 1280])
    test(`${livre} : aucun montant n'en couvre un autre à ${largeur} px`, async ({ page }) => {
      await page.setViewportSize({ width: largeur, height: 800 });
      await page.goto(`/cabinet/${livre}`);
      const premiere = page.locator(".cb-livre-ligne").filter({ hasText: ligne }).first();
      // Les montants sont calculés : la ligne n'en est plus à ses tirets.
      await expect(premiere).toContainText(/\d,\d{3}/);
      expect([...new Set(await textesSuperposes(page))]).toEqual([]);
    });

test("la feuille d'inventaire imprimée porte chaque article", async ({ page }) => {
  await page.goto("/cabinet/stocks");
  await page.getByRole("button", { name: "Inventaire" }).click();
  const lignes = page.locator(".cb-imprimable .cb-livre-ligne");
  await expect(lignes).toHaveCount(ARTICLES.length);
  await page.emulateMedia({ media: "print" });
  /*
   * Une ligne s'imprime si aucun ancêtre ne la coupe (hauteur bornée et débordement caché ou
   * défilant), et si aucun n'est fixe : un élément fixe se répète sur chaque page, au même endroit.
   */
  const perdues = await lignes.evaluateAll((toutes) =>
    toutes
      .filter((ligne) => {
        const bas = ligne.getBoundingClientRect().bottom;
        for (let a = ligne.parentElement; a && a !== document.body; a = a.parentElement) {
          const s = getComputedStyle(a);
          if (s.position === "fixed") return true;
          if (s.overflowY !== "visible" && bas > a.getBoundingClientRect().bottom + 1) return true;
        }
        return false;
      })
      .map((ligne) => ligne.firstElementChild?.textContent),
  );
  expect(perdues).toEqual([]);
});
