/**
 * Les liens d'app : ce que la page accepte d'un lien venu de l'extérieur, et
 * l'accord entre sa liste et celle du manifeste Android. Si l'une bouge sans
 * l'autre, Android ouvre la coque pour un lien qu'elle jette, ou laisse au
 * navigateur un écran que la coque saurait ouvrir.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHEMINS_DES_LIENS_D_APP, cheminDuLienDApp } from "../liens-de-l-app";

const API = "https://pilote.example.test";

describe("cheminDuLienDApp", () => {
  it("garde le chemin, la requête et l'ancre d'un écran de l'app", () => {
    expect(cheminDuLienDApp(`${API}/cabinet/clients?page=2#liste`, API)).toBe(
      "/cabinet/clients?page=2#liste",
    );
    expect(cheminDuLienDApp(`${API}/pme`, API)).toBe("/pme");
  });

  it("refuse une autre origine, un autre schéma, un chemin voisin", () => {
    expect(cheminDuLienDApp("https://ailleurs.example.test/pme", API)).toBeNull();
    expect(cheminDuLienDApp("http://pilote.example.test/pme", API)).toBeNull();
    expect(cheminDuLienDApp(`${API}/pmeX`, API)).toBeNull();
    expect(cheminDuLienDApp(`${API}/auth`, API)).toBeNull();
    expect(cheminDuLienDApp(`${API}/`, API)).toBeNull();
  });

  it("refuse ce qui n'est pas une adresse, et une origine d'API vide", () => {
    expect(cheminDuLienDApp("pas une adresse", API)).toBeNull();
    expect(cheminDuLienDApp(`${API}/pme`, "")).toBeNull();
  });
});

describe("le manifeste Android", () => {
  const manifeste = readFileSync(
    new URL("../../../../../android/app/src/main/AndroidManifest.xml", import.meta.url),
    "utf8",
  );

  it("déclare exactement les écrans de CHEMINS_DES_LIENS_D_APP", () => {
    const filtre = /<intent-filter android:autoVerify="true">([\s\S]*?)<\/intent-filter>/.exec(
      manifeste,
    );
    expect(filtre, "filtre autoVerify introuvable").not.toBeNull();
    const declares = [...filtre![1]!.matchAll(/android:pathPrefix="([^"]+)"/g)].map((m) => m[1]);
    expect([...declares].sort()).toEqual([...CHEMINS_DES_LIENS_D_APP].sort());
  });

  it("annonce ses déclarations pour le partage des identifiants", () => {
    expect(manifeste).toMatch(/android:name="asset_statements"/);
  });
});
