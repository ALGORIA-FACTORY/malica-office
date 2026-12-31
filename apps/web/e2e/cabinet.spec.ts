/**
 * L'expert-comptable, sur un bureau : le cabinet s'ouvre, ses dossiers sont
 * là, un dossier client s'ouvre.
 */
import { expect, test, type Page } from "@playwright/test";

import {
  DIRIGEANT,
  ETAT_DIRIGEANT,
  oublierCeQueLAppareilAGarde,
  preparerLAppareil,
} from "./comptes";
import { unMontantSeCorrige, uneVirguleTapeeReste } from "./saisie-des-montants";

test.beforeEach(async ({ page }) => {
  await preparerLAppareil(page, "fr");
});

test("la session ouverte mène au cabinet", async ({ page }) => {
  await page.goto("/office");
  await expect(page).toHaveURL(/\/cabinet/);
});

test("le cabinet liste ses dossiers et en ouvre un", async ({ page }) => {
  await page.goto("/cabinet/clients");
  await expect(page.getByText(/SOTUMAG/).first()).toBeVisible();
  await page
    .getByText(/SOTUMAG/)
    .first()
    .click();
  // Le client s'ouvre en une page, son dossier, sans tiroir intermédiaire (15 décembre 2026).
  await expect(page).toHaveURL(/\/cabinet\/dossier\//);
  await expect(page.getByRole("heading", { level: 1, name: /SOTUMAG/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Mandat", exact: true })).toBeVisible();
});

test("Honoraires a sa page à trois vues, Abonnements mène à la facture Malica", async ({
  page,
}) => {
  // Honoraires est un onglet de Dossiers (maquette du 13 décembre 2026).
  await page.goto("/cabinet/honoraires?vue=facturation");
  await expect(page.getByRole("heading", { name: "Honoraires", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Facturation/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("heading", { name: "Honoraires et mandats" })).toBeVisible();
  // Les abonnements des sociétés ont leur page (refonte, lot 9) ; la facture Malica y mène.
  await page.goto("/cabinet/abonnements");
  await expect(page.getByRole("heading", { name: "Abonnements", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Facture Malica", exact: true }).click();
  await expect(page).toHaveURL(/\/cabinet\/honoraires\?vue=malica$/);
});

test("une panne du portefeuille ne devient pas un mandat vide et la relance retrouve les dossiers", async ({
  page,
}) => {
  let panne = true;
  await page.route("**/rpc", async (route) => {
    const appel = route.request().postDataJSON() as { depot?: string; methode?: string };
    if (panne && appel.depot === "supervision" && appel.methode === "listClients") {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ erreur: "Portefeuille temporairement indisponible" }),
      });
    } else await route.continue();
  });
  await page.goto("/cabinet/clients");
  // Une panne (5xx) part au journal : l'écran dit sa phrase et offre la
  // relance, jamais le texte brut du serveur (27 octobre 2026).
  const alerte = page
    .getByRole("alert")
    .filter({ has: page.getByRole("button", { name: "Réessayer", exact: true }) });
  await expect(alerte).toBeVisible({ timeout: 20_000 });
  await expect(alerte).not.toContainText("Portefeuille temporairement indisponible");
  await expect(page.getByText("Aucun mandat actif.", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Mandats actifs", { exact: true })).toHaveCount(0);
  panne = false;
  await alerte.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(page.getByText(/SOTUMAG/).first()).toBeVisible();
  await expect(alerte).toHaveCount(0);
});

for (const largeur of [390, 1440]) {
  for (const chemin of [
    "clients",
    "bibliotheque",
    "propositions",
    "echeances",
    "notifications",
    "conseil",
    "pilotage",
    "equipe",
    "roles",
    "abonnements",
    "export",
    "reglages",
    "plan",
    "rapprochement",
    "etat-de-rapprochement",
    "tiers",
    "immobilisations",
    "stocks",
    "pv",
    "lecteurs",
  ]) {
    test(`comptabilité ${chemin} reste accessible à ${largeur} px`, async ({ page }, testInfo) => {
      const plantages: string[] = [];
      page.on("pageerror", (e) => plantages.push(e.message));
      await page.setViewportSize({ width: largeur, height: 900 });
      await page.goto(`/cabinet/${chemin}`);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/cabinet/${chemin}$`));
      if (chemin === "pilotage") {
        await expect(page.locator('.cb-rail a[aria-current="page"]')).toHaveCount(1);
        await expect(page.locator('.cb-rail a[aria-current="page"]')).toHaveText("Pilotage");
        await expect(page.locator('.cab-topbar a[aria-current="page"]')).toHaveText("Indicateurs");
      }
      const debordement = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(debordement).toBeLessThanOrEqual(1);
      expect(plantages).toEqual([]);
      await testInfo.attach(`comptabilite-${chemin}-${largeur}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });
  }
}

test("de la banque à son état de rapprochement, puis aux comptes de tiers", async ({ page }) => {
  await page.goto("/cabinet/rapprochement");
  await page.getByRole("link", { name: "État de rapprochement", exact: true }).click();
  await expect(page).toHaveURL(/\/cabinet\/etat-de-rapprochement\?compte=/);
  // L'état se lit sous l'onglet Banque, et ramène aux lignes du relevé.
  const onglets = page.getByRole("navigation", { name: "Livres", exact: true });
  await expect(onglets.locator('[aria-current="page"]')).toHaveText(/^Banque/);
  await expect(page.getByRole("link", { name: "Lignes du relevé", exact: true })).toBeVisible();
  await expect(page.getByText("Écart non expliqué", { exact: true })).toBeVisible();

  await onglets.getByRole("link", { name: "Tiers", exact: true }).click();
  await expect(page).toHaveURL(/\/cabinet\/tiers$/);
  await expect(page.getByRole("button", { name: /^Fournisseurs/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: /^Clients/ }).click();
  await expect(page.getByText("Lignes à lettrer", { exact: true })).toBeVisible();
});

/*
 * Réglages comptabilité (décisions du CEO du 31 octobre 2026) : douze sujets,
 * chacun arrêtable pour le cabinet, à 390 px, en français et en arabe (RTL),
 * des boutons de 48 px, et le ⓘ qui dit l'INCERTAIN. Depuis le lot 8 des
 * Réglages, les règles comptables ont leur propre onglet : /cabinet/regles.
 */
for (const [locale, pourLeCabinet, incertain] of [
  ["fr", "Pour toute la comptabilité", "INCERTAIN"],
  ["ar", "لكامل المحاسبة", "غير مؤكد"],
] as const) {
  test(`réglages comptabilité : douze sujets à 390 px, en ${locale}`, async ({ page }) => {
    const plantages: string[] = [];
    page.on("pageerror", (e) => plantages.push(e.message));
    await preparerLAppareil(page, locale);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto("/cabinet/regles");
    const boutons = page.getByRole("button", { name: pourLeCabinet, exact: true });
    await expect(boutons).toHaveCount(12, { timeout: 20_000 });
    const hauteur = (await boutons.first().boundingBox())?.height ?? 0;
    expect(hauteur).toBeGreaterThanOrEqual(48);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    const premier = page.locator("li").filter({ has: boutons.first() }).first();
    await premier.getByRole("button", { name: /^(En savoir plus|اعرف المزيد) — / }).click();
    await expect(page.getByRole("dialog").getByText(incertain, { exact: true })).toBeVisible();
    const debordement = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(debordement).toBeLessThanOrEqual(1);
    expect(plantages).toEqual([]);
  });
}

/**
 * La bibliothèque se range par client, puis par mois, puis par dossier (maquette validée du
 * 14 décembre 2026) : on ouvre le mois le plus récent, on revient par « Mois » pour éprouver
 * le retour, puis on le rouvre.
 */
/** La bibliothèque montre les clients en cartes : toucher la carte ouvre son panneau dessous. */
async function ouvrirLeClient(page: Page, nom: RegExp) {
  const carte = page.locator("button.cb-carte-client").filter({ hasText: nom }).first();
  await expect(carte).toBeVisible();
  await carte.click();
  await expect(page.locator("#cb-panneau-client")).toBeVisible();
}

async function ouvrirLesPremieresPieces(page: Page) {
  await page.locator(".cb-mois-carte-titre").first().click();
  await expect(page).toHaveURL(/mois=\d{4}-\d{2}/);
  await page.locator(".cb-mois-barre a").first().click();
  await expect(page).not.toHaveURL(/mois=/);
  await page.locator(".cb-mois-carte-titre").first().click();
  await expect(page.locator(".cb-mois-liste .cb-piece").first()).toBeVisible();
}

/** La première pièce du mois s'ouvre à droite ; « Ouvrir la revue » mène à sa page. */
async function ouvrirLaRevueDeLaPremiere(page: Page) {
  await page.locator(".cb-mois-liste .cb-piece-lien").first().click();
  // Par son adresse : l'épreuve passe aussi en arabe.
  await page.locator('.cb-piece-ouverte a[href*="/cabinet/piece/"]').click();
  await expect(page).toHaveURL(/\/cabinet\/piece\//);
}

for (const largeur of [360, 390, 1440]) {
  test(`bibliothèque : mois, pièces et pièce ouverte lisibles à ${largeur} px`, async ({
    page,
  }, testInfo) => {
    const plantages: string[] = [];
    page.on("pageerror", (e) => plantages.push(e.message));
    await page.setViewportSize({ width: largeur, height: 900 });
    await page.goto("/cabinet/bibliotheque");
    await ouvrirLeClient(page, /SOTUMAG/);
    for (const niveau of ["mois", "pieces", "piece"]) {
      if (niveau === "pieces") await page.locator(".cb-mois-carte-titre").first().click();
      if (niveau === "piece") await page.locator(".cb-mois-liste .cb-piece-lien").first().click();
      const attendu = {
        mois: ".cb-mois-carte",
        pieces: ".cb-mois-liste .cb-piece",
        piece: ".cb-piece-ouverte",
      };
      await expect(page.locator(attendu[niveau as keyof typeof attendu]).first()).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await testInfo.attach(`bibliotheque-${niveau}-${largeur}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    }
    // Échap remonte d'un niveau : la pièce se referme, le mois reste ouvert.
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/piece=/);
    await expect(page).toHaveURL(/mois=/);
    expect(plantages).toEqual([]);
  });
}

for (const largeur of [390, 1440]) {
  test(`bibliothèque : les chemises du client, et l'écriture libre d'une chemise à ${largeur} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    await page.goto("/cabinet/bibliotheque");
    await ouvrirLeClient(page, /SOTUMAG/);
    // Les sept dossiers de la société, vides compris.
    const tuiles = page.locator(".cb-chemises .poch");
    await expect(tuiles).toHaveCount(7);
    // Par l'adresse du dossier : l'épreuve passe aussi en arabe.
    await page.locator('.cb-chemises a[href*="dossier=fiscal_social"]').click();
    await expect(page).toHaveURL(/dossier=fiscal_social/);
    await page.locator(".cb-chemise-barre button[data-plein]").click();
    const fenetre = page.getByRole("dialog");
    await expect(fenetre.locator(".cb-pastilles input").first()).toBeChecked();
    expect(await fenetre.locator(".cb-pastilles label").count()).toBeGreaterThan(1);
    await page.keyboard.press("Escape");
    await expect(fenetre).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    // Banque se rapproche : son geste mène à l'écran de rapprochement, sur ce client.
    await page.locator('.cb-chemises a[href*="dossier=banque"]').click();
    await page.locator(".cb-chemise-barre button[data-plein]").click();
    await expect(page).toHaveURL(/\/cabinet\/rapprochement/);
  });
}

test("la bibliothèque ouvre les documents réels et prépare une sélection", async ({ page }) => {
  await page.goto("/cabinet/bibliotheque");
  await expect(page.getByRole("heading", { name: "Bibliothèque", exact: true })).toBeVisible();
  await ouvrirLeClient(page, /SOTUMAG/);
  await ouvrirLesPremieresPieces(page);
  const ligne = page.locator(".cb-mois-liste .cb-piece").first();
  await expect(ligne).toBeVisible();
  await ligne.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Tout télécharger (1)", exact: true }).click();
  const dialogue = page.getByRole("dialog");
  await expect(dialogue).toBeVisible();
  await expect(dialogue.getByText(/Les justificatifs et documents liés/)).toBeVisible();
  await dialogue.getByRole("button", { name: "Annuler", exact: true }).last().click();
  await expect(dialogue).not.toBeVisible();
  await ouvrirLaRevueDeLaPremiere(page);
  await page.getByRole("tab", { name: "Contrôles", exact: true }).click();
  await expect(
    page.getByText(/ne constituent pas une validation fiscale exhaustive/),
  ).toBeVisible();
});

for (const largeur of [390, 1440]) {
  test(`clients : Ouvrir mène au dossier, fiche en onglets, puis la facturation à ${largeur} px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    await page.goto("/cabinet/clients");
    await page.getByRole("button", { name: "Ouvrir", exact: true }).first().click();
    // Un seul endroit pour la fiche : la page du dossier, sans tiroir intermédiaire.
    await expect(page).toHaveURL(/\/cabinet\/dossier\//);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const fiche = page.getByRole("tablist").first();
    await expect(fiche.getByRole("tab", { name: "Dossier", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    for (const onglet of [
      "Société",
      "Propriétaire et places",
      "Mandat",
      "Abonnement",
      "Factures",
    ]) {
      await fiche.getByRole("tab", { name: onglet, exact: true }).click();
      await expect(fiche.getByRole("tab", { name: onglet, exact: true })).toHaveAttribute(
        "aria-selected",
        "true",
      );
    }
    // La facturation vit dans la page Honoraires (maquette du 13 décembre 2026).
    await page.goto("/cabinet/honoraires?vue=facturation");
    await expect(page.getByRole("heading", { name: "Honoraires et mandats" })).toBeVisible();
    const debordement = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(debordement).toBeLessThanOrEqual(1);
    await testInfo.attach(`clients-facturation-${largeur}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });

  test(`statistiques : vue accessible à ${largeur} px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    await page.goto("/cabinet/pilotage");
    const clients = page.getByRole("button", { name: "Clients", exact: true });
    await clients.click();
    await expect(clients).toHaveAttribute("aria-pressed", "true");
    await testInfo.attach(`statistiques-${largeur}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
    const debordement = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(debordement).toBeLessThanOrEqual(1);
  });
}

test("invitation : accès direct et adresse invalide refusée sans envoi", async ({ page }) => {
  const envois: string[] = [];
  page.on("request", (requete) => {
    if (!requete.url().endsWith("/rpc") || requete.method() !== "POST") return;
    const appel = requete.postDataJSON() as { depot?: string; methode?: string };
    if (appel.depot === "collab" && appel.methode === "inviter") envois.push(requete.url());
  });
  // L'invitation s'ouvre depuis la page Équipe (refonte, lot 9).
  await page.goto("/cabinet/equipe");
  await page.getByRole("button", { name: "Inviter", exact: true }).click();
  const adresse = page.locator("#inviter-l-equipe input[type=email]");
  await expect(adresse).toBeVisible();
  await adresse.fill("adresse-invalide");
  await page.locator('#inviter-l-equipe button[type="submit"]').click();
  expect(await adresse.evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(false);
  expect(envois).toEqual([]);
});

test("une panne des statistiques laisse les affectations accessibles", async ({ page }) => {
  await page.route("**/rpc", async (route) => {
    const appel = route.request().postDataJSON() as { depot?: string; methode?: string };
    if (
      (appel.depot === "supervision" && appel.methode === "statistiques") ||
      (appel.depot === "collab" && appel.methode === "stats")
    ) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ erreur: "Statistiques temporairement indisponibles" }),
      });
    } else await route.continue();
  });
  // La charge et les affectations vivent dans Équipe (refonte, lot 9).
  await page.goto("/cabinet/equipe");
  // Une panne (5xx) part au journal : l'alerte reste, sans le texte brut.
  await expect(page.getByRole("alert").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("alert").first()).not.toContainText(
    "Statistiques temporairement indisponibles",
  );
  await expect(page.locator(".cb-kpi strong").last()).toHaveText("—");
  await page.getByRole("button", { name: "Affecter", exact: true }).first().click();
  await expect(page.locator("form#affecter")).toBeVisible();
  await expect(page.locator("form#affecter select").first()).toBeEnabled();
});

// Données synthétiques pour exercer le geste de qualification sans inscrire
// une écriture dans le dossier de démonstration. L'API PostgreSQL prouve les calculs.
for (const largeur of [390, 1440]) {
  test(`retenue : rien ne s'inscrit avant qualification explicite à ${largeur} px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    let qualifie = false;
    await page.route("**/rpc", async (route) => {
      const appel = route.request().postDataJSON() as {
        depot?: string;
        methode?: string;
        args?: unknown[];
      };
      if (appel.depot === "capture" && appel.methode === "paiementsDUnePiece") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            resultat: [
              {
                id: "36a5e187-5430-47a4-a75e-7ebc9ef06940",
                moyenCode: "virement",
                montantMineur: 1970000,
                devise: "TND",
                payeLe: "2026-10-13",
                justificatifPieceId: null,
                createdAt: "2026-10-13T12:00:00Z",
                reference: "ESSAI-PARTIEL",
                annulePaiementId: null,
                eteint: false,
              },
            ],
          }),
        });
      } else if (appel.depot === "office" && appel.methode === "propositionDeReglement") {
        const q = appel.args?.[1] as
          { codes?: string[]; justification?: string; baseReglee?: string } | undefined;
        qualifie = !!q;
        if (q) {
          expect(q.codes).toEqual(["RAS_MARCHES_ACQUISITIONS"]);
          expect(q.justification).toBe("Certificat synthétique RS-1, acquisition qualifiée");
          expect(q.baseReglee).toBe("2000.000");
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            resultat: {
              ok: true,
              inscrite: null,
              ttc: "2000.000",
              paye: "1970.000",
              tauxDisponibles: [
                {
                  code: "RAS_MARCHES_ACQUISITIONS",
                  libelle: "Acquisition qualifiée — taux du pack",
                  taux: "0.015",
                  famille: "ir",
                  base: "ttc",
                  seuil: "1000",
                },
              ],
              retenue: q
                ? {
                    cas: "operee",
                    code: "RAS_MARCHES_ACQUISITIONS",
                    taux: "0.015",
                    libelle: "Acquisition qualifiée",
                    montant: "30.000",
                    ttc: "2000.000",
                    retenues: [
                      {
                        code: "RAS_MARCHES_ACQUISITIONS",
                        taux: "0.015",
                        libelle: "Acquisition qualifiée",
                        famille: "ir",
                        montant: "30.000",
                      },
                    ],
                  }
                : { cas: "a_confirmer" },
              ecriture: {
                journal: "BQ",
                dateEcriture: "2026-10-13",
                devise: "TND",
                libelle: "Règlement fournisseur · ESSAI-PARTIEL",
                lignes: [
                  {
                    account_code: "401",
                    libelle: "Fournisseur",
                    debit: q ? "2000.000" : "1970.000",
                    credit: "0.000",
                  },
                  { account_code: "532", libelle: "Virement", debit: "0.000", credit: "1970.000" },
                  ...(q
                    ? [
                        {
                          account_code: "432",
                          libelle: "Retenue",
                          debit: "0.000",
                          credit: "30.000",
                        },
                      ]
                    : []),
                ],
              },
            },
          }),
        });
      } else await route.continue();
    });
    await page.goto("/cabinet/bibliotheque");
    await ouvrirLeClient(page, /SOTUMAG/);
    await ouvrirLesPremieresPieces(page);
    await ouvrirLaRevueDeLaPremiere(page);
    await page.getByRole("tab", { name: /^Règlements et justificatifs/ }).click();
    // Le règlement tient dans sa carte : la date et le libellé en tête, le geste au pied.
    const inscription = page
      .locator(".cb-rv-carte", { hasText: "Règlement fournisseur · ESSAI-PARTIEL" })
      .getByRole("button", { name: "Inscrire", exact: true });
    await expect(inscription).toBeDisabled();
    await page
      .getByRole("combobox", { name: "Retenue à la source", exact: true })
      .selectOption("RAS_MARCHES_ACQUISITIONS");
    await page
      .getByLabel("Certificat ou justification fiscale", { exact: true })
      .fill("Certificat synthétique RS-1, acquisition qualifiée");
    await page.getByRole("button", { name: "Vérifier l’écriture", exact: true }).click();
    await expect(inscription).toBeEnabled();
    expect(qualifie).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
    await testInfo.attach(`qualification-retenue-${largeur}`, {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    });
  });
}

/*
 * « Ce que le lecteur a lu » (lecture prouvée en observation) : la section est
 * repliée, dit qu'elle n'est qu'une observation, met l'avertissement sous son
 * champ, à 390 px, en français et en arabe (RTL), sans défilement de côté. La
 * lecture est une réponse d'essai : le jeu de données n'en inscrit aucune.
 */
for (const [locale, titre, observation, avertissement] of [
  ["fr", "Ce que le lecteur a lu", /rien n’est modifié dans la lecture retenue/, "Avertissement"],
  ["ar", "ما قرأه القارئ", /لا يتغيّر شيء في القراءة المعتمدة/, "تنبيه"],
] as const) {
  test(`ce que le lecteur a lu : observation lisible à 390 px, en ${locale}`, async ({
    page,
  }, testInfo) => {
    const plantages: string[] = [];
    page.on("pageerror", (e) => plantages.push(e.message));
    await preparerLAppareil(page, locale);
    await page.setViewportSize({ width: 390, height: 900 });
    await page.route("**/rpc", async (route) => {
      const appel = route.request().postDataJSON() as { depot?: string; methode?: string };
      if (appel.depot === "capture" && appel.methode === "lectureObservee") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            resultat: {
              lectureId: "00000000-0000-4000-8000-000000000001",
              issue: "signalee",
              grille: { code: "facture", libelle: "Facture" },
              le: "2026-11-01T10:00:00.000Z",
              champs: [
                {
                  code: "matricule_fiscal_emetteur",
                  libelle: "Matricule fiscal de l'émetteur",
                  role: { code: "fournisseur", libelle: "Fournisseur" },
                  expert: { code: "identifiant", libelle: "Identifiant" },
                  statut: "prouve",
                  valeur: "1876543W/A/M/000",
                  rang: null,
                  instance: null,
                  citations: [{ page: 1, ordinal: 12 }],
                  avertissement: {
                    code: "lettre_de_controle_discordante",
                    libelle: "Lettre de contrôle discordante (essai)",
                  },
                },
                {
                  code: "quantite",
                  libelle: "Quantité",
                  role: null,
                  expert: { code: "nombre", libelle: "Nombre" },
                  statut: "deduit",
                  valeur: "40",
                  rang: 1,
                  instance: null,
                  citations: [],
                  avertissement: null,
                },
              ],
            },
          }),
        });
      } else await route.continue();
    });
    await page.goto("/cabinet/bibliotheque");
    await ouvrirLeClient(page, /SOTUMAG/);
    await ouvrirLesPremieresPieces(page);
    await ouvrirLaRevueDeLaPremiere(page);
    const bouton = page.getByRole("button", { name: titre });
    await expect(bouton).toHaveAttribute("aria-expanded", "false");
    await bouton.click();
    const section = page.locator(".cab-lecteur");
    await expect(section.getByText(observation)).toBeVisible();
    await expect(section.getByText("1876543W/A/M/000", { exact: true })).toBeVisible();
    await expect(section.locator("tr.cab-lecteur-avertissement")).toContainText(avertissement);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    const debordement = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(debordement).toBeLessThanOrEqual(1);
    expect(plantages).toEqual([]);
    await testInfo.attach(`ce-que-le-lecteur-a-lu-${locale}-390`, {
      body: await section.screenshot(),
      contentType: "image/png",
    });
  });
}

/*
 * La comptabilité au clic (maquette du 8 novembre 2026) : la file en piles,
 * l'écriture proposée, les demandes de la société, à toutes les tailles.
 */
const sansDebordement = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);

/** Une page peut ne pas défiler et couper quand même un bouton au bord. */
const rienHorsDeLEcran = async (page: Page) =>
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("main a, main button, main select, main input")]
        .filter((el) => el.offsetParent !== null && !el.closest(".overflow-x-auto"))
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
        .map((el) => el.textContent?.trim() || el.getAttribute("aria-label") || el.tagName),
    ),
  ).toEqual([]);

/** La journée range les pièces par client ; sans pièce du jour, elle s'ouvre sur les jours précédents. */
const carteDuClient = async (page: Page, nom?: string) => {
  const cartes = page.locator("section.cb-client", nom ? { hasText: nom } : {});
  await expect(page.locator("section.cb-client").first()).toBeVisible({ timeout: 20_000 });
  if ((await cartes.count()) === 0) {
    const autre = page.getByRole("button", {
      name: /Aujourd’hui|Jours précédents/,
      pressed: false,
    });
    await autre.click();
  }
  await expect(cartes.first()).toBeVisible();
  return cartes.first();
};

for (const largeur of [320, 375, 768, 1024, 1280, 1440]) {
  for (const chemin of ["", "/notifications", "/echeances", "/clients", "/propositions"]) {
    test(`au clic : ${chemin || "/aujourd'hui"} à ${largeur} px`, async ({ page }, testInfo) => {
      const plantages: string[] = [];
      page.on("pageerror", (e) => plantages.push(e.message));
      await page.setViewportSize({ width: largeur, height: 900 });
      await page.goto(`/cabinet${chemin}`);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      await sansDebordement(page);
      await rienHorsDeLEcran(page);
      expect(plantages).toEqual([]);
      await testInfo.attach(`clic${chemin.replace("/", "-")}-${largeur}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: "image/png",
      });
    });
  }
}

test("au clic : chaque client de la journée mène à une pièce", async ({ page }) => {
  await page.goto("/cabinet");
  const carte = await carteDuClient(page);
  await carte.locator('a[href*="/cabinet/piece/"]').first().click();
  await expect(page).toHaveURL(/\/cabinet\/piece\//);
  const ecriture = page.getByRole("tab", { name: "Écriture", exact: true });
  await expect(ecriture).toBeVisible({ timeout: 20_000 });
  // Le journal de la pièce est un onglet de la revue, comme sur la maquette.
  const journal = page.getByRole("tab", { name: /^Journal de la pièce/ });
  await expect(journal).toHaveAttribute("aria-selected", "false");
  await journal.click();
  await expect(journal).toHaveAttribute("aria-selected", "true");
  await ecriture.click();
  await expect(ecriture).toHaveAttribute("aria-selected", "true");
});

test("au clic : l'écriture proposée se lit, se modifie, se valide et passe à la suite", async ({
  page,
}, testInfo) => {
  await page.goto("/cabinet");
  // Le bandeau des écritures prêtes ouvre la première, à revoir une à une.
  const pretes = page.locator("section.cb-pretes");
  await expect(pretes).toBeVisible({ timeout: 20_000 });
  await pretes.getByRole("link", { name: "Revoir une à une" }).click();
  // La maquette du 14 décembre montre la proposition directement modifiable, ligne à ligne.
  await expect(page.getByText(/^Écriture proposée · /)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Débit = crédit")).toBeVisible();
  await testInfo.attach("ecriture-resume", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
  const adresse = page.url();
  const libelle = page.getByRole("textbox", { name: "Libellé, ligne 1" });
  await expect(libelle).toBeEditable();
  await libelle.fill("Changé puis abandonné");
  // Rien n'est inscrit tant qu'on ne valide pas : la page rechargée repart de la proposition.
  await page.reload();
  await expect(page.getByText("Débit = crédit")).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Valider", exact: false }).last().click();
  await expect(page).not.toHaveURL(adresse, { timeout: 20_000 });
  // Rouverte, elle est prise en charge et se corrige encore.
  await page.goto(adresse);
  await expect(page.getByRole("button", { name: "Modifier", exact: true })).toBeVisible({
    timeout: 20_000,
  });
});

test("au clic : une demande d'un client se refuse avec un motif", async ({
  page,
  browser,
}, testInfo) => {
  await page.goto("/cabinet");
  // La société demande le retour d'une de SES pièces, envoyée au cabinet.
  const carte = await carteDuClient(page, DIRIGEANT.dossier);
  const lienDeLaSociete = carte.locator('a[href*="/cabinet/piece/"]').first();
  await expect(lienDeLaSociete).toBeVisible();
  const aRappeler = ((await lienDeLaSociete.getAttribute("href")) ?? "").split("/").pop();
  const societe = await browser.newContext({ storageState: ETAT_DIRIGEANT });
  const appel = async (depot: string, methode: string, args: unknown[]) => {
    const r = await societe.request.post("/rpc", { data: { depot, methode, args } });
    expect(r.ok(), await r.text()).toBeTruthy();
  };
  await appel("collab", "demanderSurPiece", [aRappeler, "rappel"]);
  await societe.close();
  // La demande vient d'un AUTRE acteur, par l'API : aucun geste de cet écran
  // n'invalide la file, et l'appareil la garde trente secondes (#269). Un
  // rechargement rendrait la file d'avant la demande.
  await oublierCeQueLAppareilAGarde(page);
  await page.reload();
  const demandes = page.locator("section.cb-bloc", {
    has: page.getByRole("heading", { name: "Demandes des clients" }),
  });
  await expect(demandes).toBeVisible({ timeout: 20_000 });
  await testInfo.attach("demande", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });
  await demandes.getByRole("button", { name: "Refuser", exact: true }).click();
  const envoyer = demandes.getByRole("button", { name: "Refuser", exact: true });
  await expect(envoyer).toBeDisabled();
  await demandes
    .getByRole("textbox", { name: /Pourquoi vous refusez/ })
    .fill("La pièce est déjà comptabilisée.");
  await envoyer.click();
  await expect(demandes).toHaveCount(0, { timeout: 20_000 });
});

test("au clic : une échéance se coche par date sur un téléphone", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/cabinet/echeances");
  const ligne = (nom: RegExp) =>
    page.locator(".cb-livre-ligne").filter({ hasText: nom }).first().locator(".cb-livre-ouvrir");
  await page.getByRole("button", { name: /Voir les \d+ échéances suivantes/ }).click();

  // Une déclaration fiscale ne se coche pas : elle se dépose avec son PDF (27 décembre 2026).
  await ligne(/TVA.*(En retard|Sous 7 jours|À préparer)/).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Déposer" })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Marquer faite" })).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Une autre ligne s'ouvre en fenêtre ; on y coche, puis on rouvre (maquette du 14 décembre).
  const premiere = ligne(/cotisations CNSS/);
  await premiere.click();
  const geste = page.getByRole("dialog").getByRole("button", { name: /^(Marquer faite|Rouvrir)$/ });
  await expect(geste).toBeVisible();
  const avant = (await geste.textContent())?.trim();
  const ensuite = avant === "Rouvrir" ? "Marquer faite" : "Rouvrir";
  await geste.click();
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });
  await premiere.click();
  const retour = page.getByRole("dialog").getByRole("button", { name: ensuite, exact: true });
  await expect(retour).toBeVisible({ timeout: 20_000 });
  await retour.click();
  await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 20_000 });
});

test("au clic : les échéances lointaines se déplient", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/cabinet/echeances");
  const suite = page.getByRole("button", { name: /Voir les \d+ échéances suivantes/ });
  await expect(suite).toBeVisible({ timeout: 20_000 });
  const lignes = page.locator(".cb-livre-ligne");
  const avant = await lignes.count();
  await suite.click();
  await expect(page.getByRole("button", { name: "Ne garder que ce qui presse" })).toBeVisible();
  expect(await lignes.count()).toBeGreaterThan(avant);
});

test("au clic : les notifications se regroupent et les informations se déplient", async ({
  page,
}) => {
  await page.goto("/cabinet/notifications");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  const infos = page.getByRole("button", { name: /Voir les \d+ informations/ });
  if (await infos.count()) {
    await infos.click();
    await expect(page.getByRole("button", { name: "Masquer les informations" })).toBeVisible();
  }
});

test("l'accueil de la société lit ses sociétés et ses mois en un appel", async ({ browser }) => {
  const contexte = await browser.newContext({ storageState: ETAT_DIRIGEANT });
  const page = await contexte.newPage();
  const appels: string[] = [];
  page.on("request", (r) => {
    if (!r.url().endsWith("/rpc") || !r.postData()) return;
    const { depot, methode } = JSON.parse(r.postData()!) as { depot: string; methode: string };
    appels.push(`${depot}.${methode}`);
  });
  await page.goto("/pme");
  await page.waitForLoadState("networkidle");
  // Les mandats proposés ne s'affichent plus sur l'accueil : ils vivent dans les notifications.
  expect(appels.filter((a) => a === "identite.mandatsProposesDesSocietes")).toEqual([]);
  expect(appels.filter((a) => a === "identite.mandatsProposes")).toEqual([]);
  // Le mois affiché peut garder sa lecture ; la série de douze mois n'en fait qu'une.
  expect(appels.filter((a) => a === "referentiel.declarationTva").length).toBeLessThanOrEqual(1);
  await contexte.close();
});

test("un montant de l'écriture se corrige au clavier et à la souris", async ({ page }) => {
  await unMontantSeCorrige(page, "fr");
});

for (const locale of ["fr", "en"] as const)
  test(`un montant tapé avec une virgule la garde (${locale})`, async ({ page }) => {
    await preparerLAppareil(page, locale);
    await uneVirguleTapeeReste(page, locale);
  });
