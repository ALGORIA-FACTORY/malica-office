/**
 * La clé d'un matricule relue seule dans sa case (carte de la DGI, 19 décembre 2026).
 *
 * La case du matricule, relue en grand, rend la clé avec les confusions de l'œil dans les deux
 * sens : la normalisation est positionnelle (glyphe → chiffre dans le noyau, chiffre → lettre à
 * la place de la lettre), par la seule table du pack, et la clé n'est rendue que pour un candidat
 * UNIQUE qui tient la règle de la lettre. Le matricule d'essai est celui de la carte fictive
 * « HSB JEWELRY SUARL » : 0909090/S/A/M/000. Aucune donnée réelle.
 */
import { describe, expect, it } from "vitest";

import { cleDeLaCase, lettreDeControle, normaliserMatricule } from "../matricule.ts";

import { FORMAT_D_ESSAI } from "./regles-de-lecture-d-essai.ts";

const NOYAU = "0909090";
const CLE = "0909090S";

describe("la clé se lit dans sa case", () => {
  it("la clé d'essai tient la règle du pack (la lettre S est calculée, pas écrite)", () => {
    expect(
      lettreDeControle(normaliserMatricule(`${CLE}/A/M/000`, FORMAT_D_ESSAI), FORMAT_D_ESSAI),
    ).toBe("conforme");
  });

  it.each([
    ["la case telle qu'imprimée", "0909090S"],
    ["la lettre séparée", "0909090 S"],
    ["la lettre après une barre", "0909090/S"],
    ["l'intitulé fondu avant", "Matricule Fiscal 0909090S"],
    ["l'intitulé arabe fondu après", "0909090S المعرف الجبائي"],
    ["une espace dans le noyau", "090 9090S"],
    ["la lettre lue 5", "09090905"],
    ["un O pour un 0 dans le noyau", "O909090S"],
    ["un O au milieu, la lettre en minuscule", "0909O90s"],
    ["chiffres arabes", "٠٩٠٩٠٩٠S"],
  ])("%s → 0909090S", (_nom, texte) => {
    const lu = cleDeLaCase(texte, FORMAT_D_ESSAI);
    expect(lu.cle).toBe(CLE);
    expect(lu.candidats).toEqual([CLE]);
  });

  it("la lettre lue « 5 » : la correction est dite", () => {
    expect(cleDeLaCase("09090905", FORMAT_D_ESSAI).corrections).toEqual(["5 lu pour la lettre S"]);
  });

  it("la confiance est la plus faible des huit caractères retenus", () => {
    const texte = "MF 0909090S";
    const caracteres = [0.1, 0.1, 0.2, 0.99, 0.98, 0.97, 0.96, 0.95, 0.94, 0.93, 0.85];
    expect(cleDeLaCase(texte, FORMAT_D_ESSAI, caracteres).confiance).toBe(0.85);
    // des probabilités qui ne comptent pas un nombre par caractère ne disent rien
    expect(cleDeLaCase(texte, FORMAT_D_ESSAI, [0.9]).confiance).toBeNull();
  });

  it("une mutation d'un seul chiffre ne rend jamais une clé (zéro faux)", () => {
    for (let k = 0; k < NOYAU.length; k++) {
      for (let d = 0; d <= 9; d++) {
        if (String(d) === NOYAU[k]) continue;
        const mute = `${NOYAU.slice(0, k)}${String(d)}${NOYAU.slice(k + 1)}S`;
        const lu = cleDeLaCase(mute, FORMAT_D_ESSAI);
        expect(lu.cle, mute).toBeNull();
      }
    }
  });

  it("une lettre mutée ne rend jamais une clé", () => {
    for (const l of FORMAT_D_ESSAI.controle!.alphabet) {
      if (l === "S") continue;
      expect(cleDeLaCase(`${NOYAU}${l}`, FORMAT_D_ESSAI).cle).toBeNull();
    }
  });

  it("un noyau découpé dans un nombre plus long n'est pas une clé", () => {
    expect(cleDeLaCase("10909090S", FORMAT_D_ESSAI).cle).toBeNull();
    expect(cleDeLaCase("0909090S1", FORMAT_D_ESSAI).cle).toBeNull();
  });

  it("deux candidats qui tiennent la règle : rien n'est rendu", () => {
    // deux clés valides dans la même case : on ne choisit pas
    const autre = ["1", "2", "3", "4", "5", "6", "7"].join("");
    const lettre = [...FORMAT_D_ESSAI.controle!.alphabet].find(
      (l) =>
        lettreDeControle(normaliserMatricule(`${autre}${l}`, FORMAT_D_ESSAI), FORMAT_D_ESSAI) ===
        "conforme",
    )!;
    const lu = cleDeLaCase(`${CLE} ${autre}${lettre}`, FORMAT_D_ESSAI);
    expect(lu.cle).toBeNull();
    expect(lu.candidats).toHaveLength(2);
  });

  it("sans règle de la lettre au pack, rien n'est rendu", () => {
    expect(cleDeLaCase(CLE, { ...FORMAT_D_ESSAI, controle: null }).cle).toBeNull();
  });

  it("rien de lisible : rien n'est rendu", () => {
    expect(cleDeLaCase("Matricule Fiscal", FORMAT_D_ESSAI).cle).toBeNull();
    expect(cleDeLaCase("", FORMAT_D_ESSAI).cle).toBeNull();
  });
});
