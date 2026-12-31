/**
 * La comptabilité, en arabe, sur un bureau : tout en miroir, les écrans de la refonte
 * (Aujourd'hui, Indicateurs, Équipe, Rôles, Abonnements) dans la langue, sans débordement,
 * et les montants en chiffres latins.
 */
import { expect, test } from "@playwright/test";

import { preparerLAppareil } from "./comptes";
import { unMontantSeCorrige, uneVirguleTapeeReste } from "./saisie-des-montants";

test.beforeEach(async ({ page }) => {
  await preparerLAppareil(page, "ar");
});

test("la comptabilité se tient de droite à gauche, en arabe", async ({ page }) => {
  await page.goto("/cabinet");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.locator("html")).toHaveAttribute("lang", "ar");
  await expect(page.locator(".cb-rail")).toBeVisible();
  // Le rail est au bord de début : à droite en arabe.
  const rail = await page.locator(".cb-rail").boundingBox();
  const largeur = page.viewportSize()?.width ?? 0;
  expect(rail && rail.x + rail.width / 2).toBeGreaterThan(largeur / 2);
});

for (const [chemin, titre] of [
  ["pilotage", "المؤشرات"],
  ["equipe", "الفريق"],
  ["roles", "الأدوار"],
  ["abonnements", "الاشتراكات"],
  ["etat-de-rapprochement", "الدفاتر"],
  ["tiers", "الدفاتر"],
] as const) {
  test(`${chemin} : le titre en arabe, sans débordement ni chiffre arabe-indien`, async ({
    page,
  }) => {
    const plantages: string[] = [];
    page.on("pageerror", (e) => plantages.push(e.message));
    await page.goto(`/cabinet/${chemin}`);
    await expect(page.getByRole("heading", { level: 1, name: titre, exact: true })).toBeVisible();
    const debordement = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(debordement).toBeLessThanOrEqual(1);
    const texte = await page.locator("main").innerText();
    expect(texte).not.toMatch(/[٠-٩]/);
    expect(plantages).toEqual([]);
  });
}

test("un montant de l'écriture se corrige au clavier et à la souris", async ({ page }) => {
  await unMontantSeCorrige(page, "ar");
});

test("un montant tapé avec une virgule la garde (ar)", async ({ page }) => {
  await uneVirguleTapeeReste(page, "ar");
});
