/**
 * Un montant se saisit et se corrige comme on l'attend, dans un vrai navigateur : au clavier la
 * frappe remplace l'ancien montant, à la souris elle va là où la personne a cliqué.
 */
import { expect, type Page } from "@playwright/test";
import { MESSAGES, type Locale } from "@malica/socle/messages";

export async function unMontantSeCorrige(page: Page, locale: Locale) {
  const dit = (cle: keyof (typeof MESSAGES)["fr"]) => MESSAGES[locale][cle] as string;
  await page.goto("/cabinet/journal");
  await page
    .getByRole("button", { name: dit("cab.libre.geste") })
    .first()
    .click();
  const fenetre = page.getByRole("dialog");
  await fenetre.getByLabel(dit("cab.depot.justificatif.note")).check();
  await fenetre.getByRole("textbox").fill("Saisie des montants");
  await fenetre.getByRole("button", { name: dit("cab.depot.etablir.note") }).click();

  const montants = page.locator(".cb-ecr-grille input[inputmode=decimal]");
  const debit = montants.nth(0);
  const credit = montants.nth(1);
  const milliers = locale === "fr" ? /^1\s800$/ : /^1,800$/;

  await debit.fill("1500");
  await credit.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.type("1800");
  await credit.focus();
  await expect(debit).toHaveValue(milliers);

  // Rempli sans frappe ni clic, comme une dictée ou une extension.
  await debit.fill("1500");
  await credit.focus();
  await debit.fill("1800");
  await credit.focus();
  await expect(debit).toHaveValue(milliers);

  // Aller lire un montant dans une autre fenêtre puis revenir : le montant reste sélectionné.
  await debit.fill("1500");
  await credit.focus();
  await page.keyboard.press("Shift+Tab");
  await debit.evaluate((champ) => {
    for (const annonce of ["focusout", "focusin"])
      champ.dispatchEvent(new FocusEvent(annonce, { bubbles: true }));
  });
  await page.keyboard.type("1800");
  await credit.focus();
  await expect(debit).toHaveValue(milliers);

  // Un clic au bord du dernier chiffre : le suivant s'écrit à la suite.
  const cadre = (await debit.boundingBox())!;
  await page.mouse.click(cadre.x + cadre.width - 4, cadre.y + cadre.height / 2);
  await page.keyboard.press("Backspace");
  await page.keyboard.type("5");
  await expect(debit).toHaveValue("1805");

  // Un double clic prend le montant entier.
  await credit.focus();
  await debit.dblclick();
  await page.keyboard.type("1800");
  await credit.focus();
  await expect(debit).toHaveValue(milliers);
}

/**
 * Un montant tapé avec une virgule la garde, quelle que soit la langue du navigateur, et la molette
 * n'y change rien. La fenêtre des réglages se referme sans rien enregistrer.
 */
export async function uneVirguleTapeeReste(page: Page, locale: Locale) {
  const dit = (cle: keyof (typeof MESSAGES)["fr"]) => MESSAGES[locale][cle] as string;
  await page.goto("/cabinet/reglages");
  await page
    .getByRole("button", { name: dit("cab.settings.doubleValidation.titre") })
    .first()
    .click();
  const fenetre = page.getByRole("dialog");
  await fenetre.getByRole("radio", { name: dit("cab.settings.doubleValidation.auDela") }).click();
  const seuil = fenetre.getByRole("textbox", { name: dit("cab.settings.doubleValidation") });
  await seuil.fill("");
  await seuil.pressSequentially("1250,500");
  await seuil.hover();
  await page.mouse.wheel(0, 120);
  await expect(seuil).toHaveValue("1250,500");
  await expect(seuil).toHaveJSProperty("validationMessage", "");
}
