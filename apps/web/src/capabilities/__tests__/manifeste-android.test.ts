// @vitest-environment jsdom
/**
 * Ce que le manifeste Android demande et ce qu'il interdit : l'accès au
 * stockage là où Android l'exige encore, et aucune copie des données de
 * l'application vers un autre téléphone.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ANDROID = "http://schemas.android.com/apk/res/android";
const lire = (chemin: string) =>
  new DOMParser().parseFromString(
    readFileSync(resolve(__dirname, "../../../../../android/app/src/main", chemin), "utf8"),
    "application/xml",
  );
const manifeste = lire("AndroidManifest.xml");
const application = manifeste.querySelector("application")!;

describe("le manifeste Android", () => {
  it("demande le stockage jusqu'à Android 10, et plus après", () => {
    const stockage = [...manifeste.querySelectorAll("uses-permission")]
      .map((p) => [p.getAttributeNS(ANDROID, "name"), p.getAttributeNS(ANDROID, "maxSdkVersion")])
      .filter(([nom]) => nom!.includes("EXTERNAL_STORAGE"));
    expect(stockage).toEqual([
      ["android.permission.READ_EXTERNAL_STORAGE", "29"],
      ["android.permission.WRITE_EXTERNAL_STORAGE", "29"],
    ]);
    expect(application.getAttributeNS(ANDROID, "requestLegacyExternalStorage")).toBe("true");
  });

  it("ne laisse rien partir, ni par la sauvegarde ni vers un nouveau téléphone", () => {
    expect(application.getAttributeNS(ANDROID, "allowBackup")).toBe("false");
    expect(application.getAttributeNS(ANDROID, "dataExtractionRules")).toBe(
      "@xml/data_extraction_rules",
    );
    const regles = lire("res/xml/data_extraction_rules.xml");
    const domaines = ["root", "file", "database", "sharedpref", "external"];
    const attendus = [
      ...domaines,
      ...domaines.filter((d) => d !== "external").map((d) => `device_${d}`),
    ].sort();
    for (const section of ["cloud-backup", "device-transfer"]) {
      const exclus = [...regles.querySelectorAll(`${section} > exclude`)];
      expect(exclus.map((e) => e.getAttribute("domain")).sort(), section).toEqual(attendus);
      expect(exclus.every((e) => e.getAttribute("path") === ".")).toBe(true);
    }
    expect(regles.querySelector("include")).toBeNull();
  });

  it("demande les avis, sans inscrire le téléphone chez Google avant l'accord", () => {
    const permissions = [...manifeste.querySelectorAll("uses-permission")].map((p) =>
      p.getAttributeNS(ANDROID, "name"),
    );
    expect(permissions).toContain("android.permission.POST_NOTIFICATIONS");
    const reglage = [...application.querySelectorAll("meta-data")].find(
      (m) => m.getAttributeNS(ANDROID, "name") === "firebase_messaging_auto_init_enabled",
    );
    expect(reglage?.getAttributeNS(ANDROID, "value")).toBe("false");
  });

  it("un seul service reçoit les avis : celui qui pose le portrait de Malica", () => {
    const services = [...application.querySelectorAll("service")].filter(
      (s) => s.getAttributeNS("http://schemas.android.com/tools", "node") !== "remove",
    );
    const reception = services.filter((s) => s.innerHTML.includes("MESSAGING_EVENT"));
    expect(reception.map((s) => s.getAttributeNS(ANDROID, "name"))).toEqual([".AvisDeMalica"]);
  });
});
