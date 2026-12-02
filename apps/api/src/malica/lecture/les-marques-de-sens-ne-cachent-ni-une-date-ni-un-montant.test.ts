/**
 * OCR-37 (recette v29) — la date arabe en photo : ce que le sens d'écriture (RTL) ne doit plus cacher.
 *
 * Le constat du 27 novembre 2026 (vente arabe 0711) : date imprimée ٢٠٢٦/٠٢/١٩ lue 19/06/2016, montants
 * « 25 107,734 » lus 107,734. Trois étages en répondent :
 *
 *   1. le milliers et l'ordre d'une ligne arabe (290b158e, 1806f191) ;
 *   2. une date lue des années avant sa réception se demande au lieu de se ranger (7111325e) ;
 *   3. CE TEST — la couche de texte d'un document arabe glisse des MARQUES DE SENS invisibles (U+200E, U+200F,
 *      U+061C, U+202A à U+202E, U+2066 à U+2069) entre les chiffres et les séparateurs, et écrit la barre d'une
 *      date de plusieurs façons (« ⁄ », « ∕ », « ／ », le « ٫ » arabe). Une date ainsi écrite ne se lisait pas :
 *      rendue absente, donc demandée — jamais fausse, mais une pièce lisible partait en saisie à la main. Un
 *      montant de même (« ‏25 107,734‏ »).
 *
 * Ce qui ne change pas, et qu'on éprouve aussi : une date dont l'ordre est renversé (« ٩١/٢٠/٦٢٠٢ »,
 * « ٢٠٢٦/١٩/٠٢ ») ne se rattrape pas au jugé — elle reste absente et se demande. Un chiffre mal reconnu (02 lu 06)
 * n'est pas du ressort d'une normalisation : c'est l'étage 2 qui l'attrape.
 *
 * Les marques sont écrites en échappements : une réécriture de fichier a déjà perdu des plages d'écriture arabe.
 *
 *   node --experimental-strip-types --test src/malica/lecture/les-marques-de-sens-ne-cachent-ni-une-date-ni-un-montant.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { lireUnMontantImprime } from "@malica/socle/montant-imprime";

import { deviseDEssai } from "../../scan/devise-d-essai.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { normalizeDate } from "./token-plan.ts";

const DATES = REGLES_DE_LECTURE_D_ESSAI.dates;
const DINAR = deviseDEssai(3);

const RLM = "‏";
const LRM = "‎";
const ALM = "؜";
const RLE = "‫";
const PDF = "‬";
const RLI = "⁧";
const PDI = "⁩";

const CHIFFRES = (s: string) => s.replace(/\d/g, (c) => String.fromCharCode(0x0660 + Number(c)));

describe("OCR-37 — une date arabe se lit malgré les marques de sens", () => {
  const attendu = "2026-02-19";
  const cas: Array<[string, string]> = [
    ["sans marque, année d'abord", CHIFFRES("2026/02/19")],
    ["sans marque, année en dernier", CHIFFRES("19/02/2026")],
    ["marques autour de la date", `${RLM}${CHIFFRES("2026/02/19")}${RLM}`],
    [
      "marque de part et d'autre de chaque barre",
      `${CHIFFRES("2026")}${RLM}/${RLM}${CHIFFRES("02")}${RLM}/${RLM}${CHIFFRES("19")}`,
    ],
    ["marque collée à la barre, en latin", `19${RLM}/02${RLM}/2026`],
    ["encadrée d'un encastrement droite-gauche", `${RLE}${CHIFFRES("19/02/2026")}${PDF}`],
    ["encadrée d'un isolat droite-gauche", `${RLI}${CHIFFRES("19/02/2026")}${PDI}`],
    ["marque gauche-droite autour d'une date latine", `${LRM}19/02/2026${LRM}`],
    ["marque de lettre arabe devant", `${ALM}${CHIFFRES("19/02/2026")}`],
    ["barre fractionnaire U+2044", CHIFFRES("19 ⁄ 02 ⁄ 2026")],
    ["barre de division U+2215", CHIFFRES("19∕02∕2026")],
    ["barre pleine chasse U+FF0F", CHIFFRES("19／02／2026")],
    ["séparateur décimal arabe U+066B", CHIFFRES("19٫02٫2026")],
    ["tiret U+2011 (insécable)", CHIFFRES("19‑02‑2026")],
    ["tiret U+2212 (moins)", CHIFFRES("19−02−2026")],
    ["précédée d'un libellé arabe", `التاريخ : ${RLM}${CHIFFRES("19/02/2026")}`],
  ];
  for (const [nom, texte] of cas)
    it(nom, () => {
      assert.equal(normalizeDate(texte, DATES), attendu);
    });

  it("une date dont l'ordre est renversé ne se rattrape pas au jugé : elle reste absente, donc demandée", () => {
    for (const t of [
      CHIFFRES("91/20/6202"),
      CHIFFRES("2026/19/02"),
      `${RLM}${CHIFFRES("91/20/6202")}`,
    ])
      assert.equal(normalizeDate(t, DATES), null, t);
  });

  it("les marques ne fabriquent pas une date : une référence collée à un nombre reste une référence", () => {
    assert.equal(normalizeDate(`CEV${RLM}-26-04-0778`, DATES), null);
    assert.equal(normalizeDate(`05/05${RLM}-15/05`, DATES), null);
  });
});

describe("OCR-37 — un montant arabe se lit malgré les marques de sens", () => {
  const lu = (t: string) => lireUnMontantImprime(t, DINAR).lectures.map((l) => l.mineur);
  const cas: Array<[string, string]> = [
    ["marques autour", `${RLM}25 107,734${RLM}`],
    ["marque dans le groupe de milliers", `25${RLM} 107,734`],
    [
      "chiffres arabes, marque devant",
      `${RLM}${CHIFFRES("25")} ${CHIFFRES("107")}٫${CHIFFRES("734")}`,
    ],
    ["encastrement droite-gauche", `${RLE}25 107,734${PDF}`],
  ];
  for (const [nom, texte] of cas)
    it(nom, () => {
      assert.deepEqual(lu(texte), [25107734]);
    });

  it("sans marque : la même lecture, inchangée", () => {
    assert.deepEqual(lu("25 107,734"), [25107734]);
  });
});
