/**
 * Les liens d'app : ce que la page accepte d'un lien venu de l'extérieur, et
 * l'accord entre ses listes, les écrans du dépôt, le manifeste Android et le
 * fichier `assetlinks.json` que lit Android. Si l'un bouge sans les autres,
 * Android ouvre la coque pour un lien qu'elle n'a pas à prendre, ou laisse au
 * navigateur un écran qu'elle saurait ouvrir.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CHEMINS_DES_LIENS_D_APP,
  CHEMINS_RESERVES_AU_WEB,
  cheminDuLienDApp,
  PAGES_RESERVEES_AU_WEB,
} from "../liens-de-l-app";

const API = "https://pilote.example.test";
const lire = (chemin: string) =>
  readFileSync(new URL(`../../../../../${chemin}`, import.meta.url), "utf8");

describe("cheminDuLienDApp", () => {
  it("garde le chemin, la requête et l'ancre d'un écran de l'app", () => {
    expect(cheminDuLienDApp(`${API}/cabinet/clients?page=2#liste`, API)).toEqual({
      genre: "ecran",
      chemin: "/cabinet/clients?page=2#liste",
    });
    expect(cheminDuLienDApp(`${API}/pme`, API)).toEqual({ genre: "ecran", chemin: "/pme" });
    expect(cheminDuLienDApp(`${API}/pme/regler`, API)).toEqual({
      genre: "ecran",
      chemin: "/pme/regler",
    });
    expect(cheminDuLienDApp(`${API}/cabinet/regles`, API)).toEqual({
      genre: "ecran",
      chemin: "/cabinet/regles",
    });
  });

  it.each([
    "/pme/payer/p-1",
    "/cabinet/payer/p-1?retour=1",
    "/cabinet/regler/f-1",
    "/cabinet/abonnements",
    "/pme/abonnement",
    "/pme/reglages?page=abonnement",
    "/pme/reglages/?page=abonnement",
    "/pme/reglages?paiement=p-1&page=abonnement#haut",
    "/pme/reglages?page=factures",
  ])("laisse au navigateur ce qui n'est que sur le web : %s", (chemin) => {
    expect(cheminDuLienDApp(`${API}${chemin}`, API)).toEqual({ genre: "web" });
  });

  it("les autres pages des réglages restent dans l'app", () => {
    for (const chemin of ["/pme/reglages", "/pme/reglages?page=photo"]) {
      expect(cheminDuLienDApp(`${API}${chemin}`, API)).toEqual({ genre: "ecran", chemin });
    }
  });

  it("refuse une autre origine, un autre schéma, un chemin voisin ou inconnu", () => {
    for (const lien of [
      "https://ailleurs.example.test/pme",
      "https://ailleurs.example.test/pme/payer/p-1",
      "http://pilote.example.test/pme",
      `${API}/pmeX`,
      `${API}/pme/inconnu`,
      `${API}/auth`,
      `${API}/`,
    ]) {
      expect(cheminDuLienDApp(lien, API), lien).toBeNull();
    }
  });

  it("refuse ce qui n'est pas une adresse, et une origine d'API vide", () => {
    expect(cheminDuLienDApp("pas une adresse", API)).toBeNull();
    expect(cheminDuLienDApp(`${API}/pme`, "")).toBeNull();
  });
});

describe("les écrans du dépôt", () => {
  const dossier = new URL("../../routes/_authenticated/", import.meta.url);
  const fichiers = readdirSync(dossier).filter((f) => f.endsWith(".tsx"));
  /** « cabinet.regler.$factureId.tsx » → « /cabinet/regler/x ». */
  const adresse = (fichier: string) =>
    `/${fichier
      .replace(/\.tsx$/, "")
      .replace(/\.index$/, "")
      .split(".")
      .map((p) => (p.startsWith("$") ? "x" : p))
      .join("/")}`;

  it("chaque écran de la société et de la comptabilité est dans l'app, ou réservé au web", () => {
    const ecrans = fichiers.filter((f) => /^(pme|cabinet)\./.test(f));
    expect(ecrans.length).toBeGreaterThan(50);
    const perdus = ecrans.filter((f) => cheminDuLienDApp(API + adresse(f), API) === null);
    expect(perdus).toEqual([]);
  });

  it("un écran que la coque n'a pas n'est jamais pris par elle", () => {
    const horsCoque = fichiers.filter((f) =>
      /if \(!COMMERCE\) throw redirect/.test(readFileSync(new URL(f, dossier), "utf8")),
    );
    // La tour n'est pas un lien d'app : ni manifeste, ni liste.
    const attendus = horsCoque.filter((f) => !/^tour\b/.test(f));
    expect(attendus.length).toBe(CHEMINS_RESERVES_AU_WEB.length);
    for (const f of attendus) {
      expect(cheminDuLienDApp(API + adresse(f), API), f).toEqual({ genre: "web" });
    }
  });

  it("aucun chemin permis ne commence un chemin réservé", () => {
    for (const reserve of CHEMINS_RESERVES_AU_WEB) {
      for (const permis of CHEMINS_DES_LIENS_D_APP.prefixe) {
        expect(`${reserve}/x`.startsWith(permis), `${permis} prendrait ${reserve}`).toBe(false);
      }
    }
  });
});

describe("l'adresse de l'application publiée", () => {
  it("est celle du site : un lien reçu par courriel s'ouvre dans l'application", () => {
    const adresse = (cible: string) =>
      /^VITE_API_URL=(.+)$/m.exec(lire(`apps/web/.env.coque-${cible}`))?.[1];
    expect(adresse("pilote")).toBe(adresse("prod"));
    expect(cheminDuLienDApp(`${adresse("prod")}/pme`, adresse("pilote")!)).toEqual({
      genre: "ecran",
      chemin: "/pme",
    });
  });
});

describe("le manifeste Android", () => {
  const manifeste = lire("android/app/src/main/AndroidManifest.xml");

  it("déclare exactement les écrans de CHEMINS_DES_LIENS_D_APP", () => {
    const filtre = /<intent-filter android:autoVerify="true">([\s\S]*?)<\/intent-filter>/.exec(
      manifeste,
    );
    expect(filtre, "filtre autoVerify introuvable").not.toBeNull();
    const declares = (attribut: string) =>
      [...filtre![1]!.matchAll(new RegExp(`android:${attribut}="([^"]+)"`, "g"))]
        .map((m) => m[1])
        .sort();
    expect(declares("path")).toEqual([...CHEMINS_DES_LIENS_D_APP.exact].sort());
    expect(declares("pathPrefix")).toEqual([...CHEMINS_DES_LIENS_D_APP.prefixe].sort());
    expect(filtre![1]).not.toMatch(/pathPattern|pathAdvancedPattern|pathSuffix/);
  });

  it("annonce ses déclarations pour le partage des identifiants", () => {
    expect(manifeste).toMatch(/android:name="asset_statements"/);
  });
});

describe("assetlinks.json", () => {
  it("exclut exactement ce qui est réservé au web, puis laisse tout le reste", () => {
    const [app, site] = JSON.parse(lire("infra/caddy/well-known/assetlinks.json")) as Array<{
      relation_extensions?: Record<string, { dynamic_app_link_components: unknown[] }>;
    }>;
    expect(app!.relation_extensions).toEqual({
      "delegate_permission/common.handle_all_urls": {
        dynamic_app_link_components: [
          ...CHEMINS_RESERVES_AU_WEB.map((c) => ({ "/": `${c}*`, exclude: true })),
          ...PAGES_RESERVEES_AU_WEB.pages.map((page) => ({
            "/": PAGES_RESERVEES_AU_WEB.chemin,
            "?": { page },
            exclude: true,
          })),
          // Sans cette dernière ligne, plus aucun lien n'ouvrirait l'application.
          { "/": "*" },
        ],
      },
    });
    expect(site!.relation_extensions).toBeUndefined();
  });
});
