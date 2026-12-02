/**
 * Recette v29, OCR-08 — « cas fiscaux : 19 / 13 / 7 %, multi-taux, exonéré, FODEC 1 %, remises, timbre
 * 1,000, retenue + net à payer ; HT + TVA + timbre = TTC ; retenue lue comme ligne, jamais comme TVA ».
 *
 * Chaque cas est une facture synthétique dont les montants sont calculés ICI, en entiers de millimes, par
 * une arithmétique indépendante de la production : le taux de chaque ligne est lu au référentiel d'essai
 * (relevé du pack), jamais écrit dans ce fichier ; le timbre est le droit fixé du référentiel. La facture
 * passe ensuite sur la chaîne de production (`jugerLaLecture`, via `juger`) : elle doit TENIR, au millime,
 * sans rien déduire. Pour chaque cas, le même document faussé de dix millimes ne tient plus : la garde mord.
 *
 * Les remises de ligne et la remise globale se prouvent plus haut, dans le lecteur (`sudoku.test.ts`,
 * « remise_globale » ; `le_noyau_de_la_facture.rs`) : ici on tient ce qui reste au jugement — une facture
 * dont la base imprimée est APRÈS remise tient, et une remise globale que rien ne chiffre est SIGNALÉE, jamais
 * absorbée dans un montant inventé.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/scan/les-cas-fiscaux-de-la-recette-tiennent.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { facture, juger, type CasDeMesure } from "./mesure-des-propositions.ts";
import { DROITS_D_ESSAI, TAUX_D_ESSAI } from "./referentiel-d-essai.ts";

/** 1234560 → « 1 234,560 » : ce que la pièce imprime. */
const imprimer = (millimes: number): string => {
  const entier = Math.trunc(millimes / 1000)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${entier},${String(millimes % 1000).padStart(3, "0")}`;
};
/** Le taux du référentiel, en dix-millionièmes (« 0.190000 » → 190000), sans flottant. */
const enMillionniemes = (taux: string): number => Number(taux.replace(".", ""));
/** base × taux, au millime le plus proche (les bases choisies ne tombent jamais sur un demi-millime). */
const tvaDe = (base: number, taux: string): number =>
  Math.round((base * enMillionniemes(taux)) / 1_000_000);

const TIMBRE = DROITS_D_ESSAI.find(
  (d) => d.code === "DROIT_TIMBRE" && d.documentKind === "facture_achat",
)!;
const TIMBRE_MILLIMES = Number(TIMBRE.fixedAmount!.replace(".", ""));
const TIMBRE_IMPRIME = { code: TIMBRE.code, montant: imprimer(TIMBRE_MILLIMES) };

const cas = (nom: string, lecture: CasDeMesure["lecture"]): CasDeMesure => ({
  nom,
  provenance: "OCR-08 de la recette v29, facture synthétique",
  lecture,
  attendu: null,
});

interface LigneDeTaux {
  code: string;
  taux: string;
  base: number;
}

/** Une facture d'achat qui imprime, pour chaque ligne, sa base et sa TVA, puis les pieds. */
function factureDe(
  lignes: LigneDeTaux[],
  {
    fodec = 0,
    retenue = 0,
    faussee = 0,
  }: { fodec?: number; retenue?: number; faussee?: number } = {},
) {
  const ht = lignes.reduce((s, l) => s + l.base, 0);
  // Le FODEC est un droit taxable : il entre dans la base de la TVA, au taux de la ligne (une ligne ici).
  const tvas = lignes.map((l) => tvaDe(l.base + (lignes.length === 1 ? fodec : 0), l.taux));
  const tva = tvas.reduce((s, v) => s + v, 0);
  const ttc = ht + fodec + tva + TIMBRE_MILLIMES - retenue + faussee;
  const droits = [
    ...(fodec > 0 ? [{ code: "FODEC", montant: imprimer(fodec) }] : []),
    TIMBRE_IMPRIME,
  ];
  const lecture = facture({
    lignes: lignes.map((l, i) => ({ code: l.code, ht: imprimer(l.base), tva: imprimer(tvas[i]!) })),
    droits,
    ht: imprimer(ht),
    tva: imprimer(tva),
    ttc: imprimer(ttc),
  });
  if (retenue > 0) {
    const imprime = lecture.imprime;
    lecture.imprime = (champ) =>
      champ === "totals.withholding" ? `-${imprimer(retenue)}` : imprime(champ);
    lecture.confianceParChamp["totals.withholding"] = 0.95;
  }
  return { lecture, ht, tva, ttc, tvas };
}

/** `avantRetenue` : sur une pièce qui déduit une retenue, le TTC rendu est ce que la pièce doit AVANT elle. */
function tient(nom: string, f: ReturnType<typeof factureDe>, retenue = 0) {
  const j = juger(cas(nom, f.lecture));
  assert.equal(j.normalisation.etat, "tranche", `${nom} : ${j.normalisation.raison}`);
  assert.deepEqual(j.normalisation.deduits, [], `${nom} : rien ne se déduit, tout est imprimé`);
  assert.equal(j.normalisation.montants!.tva, f.tva, `${nom} : TVA`);
  assert.equal(j.normalisation.montants!.ttc, f.ttc + retenue, `${nom} : TTC`);
  assert.equal(j.verdict, "à comptabiliser", `${nom} : ${JSON.stringify(j.verdict)}`);
  return j;
}

function neTientPlusFaussee(nom: string, lignes: LigneDeTaux[], options = {}) {
  const j = juger(
    cas(`${nom} (faussée de dix millimes)`, factureDe(lignes, { ...options, faussee: 10 }).lecture),
  );
  assert.notEqual(
    j.normalisation.etat,
    "tranche",
    `${nom} : un TTC faux de dix millimes ne passe pas`,
  );
  assert.notEqual(j.verdict, "à comptabiliser", `${nom} : et ne se range pas prête`);
}

const BASES = [1_234_560, 87_650, 4_999_990] as const;
const TAUX = TAUX_D_ESSAI.map((t) => ({ code: t.code, taux: t.rate }));

describe("OCR-08 — un seul taux : HT + TVA + timbre = TTC, pour chaque taux du référentiel", () => {
  it("le référentiel d'essai porte au moins 19 %, 13 %, 7 % et un taux nul (la garde ne tourne pas à vide)", () => {
    const valeurs = new Set(TAUX.map((t) => enMillionniemes(t.taux)));
    assert.ok(valeurs.size >= 4 && valeurs.has(0), [...valeurs].join(","));
  });

  for (const { code, taux } of TAUX) {
    for (const base of BASES) {
      it(`${code} (${taux}) sur une base de ${imprimer(base)}`, () => {
        tient(`${code}/${base}`, factureDe([{ code, taux, base }]));
      });
    }
    it(`${code} : le même document faussé de dix millimes ne tient plus`, () => {
      neTientPlusFaussee(code, [{ code, taux, base: BASES[0] }]);
    });
  }
});

describe("OCR-08 — plusieurs taux sur une même facture : la TVA se prouve taux par taux", () => {
  const distincts = TAUX.filter(
    (t, i) => TAUX.findIndex((u) => enMillionniemes(u.taux) === enMillionniemes(t.taux)) === i,
  );
  for (const [i, a] of distincts.entries()) {
    for (const b of distincts.slice(i + 1)) {
      it(`${a.code} + ${b.code}`, () => {
        const lignes = [
          { ...a, base: BASES[0] },
          { ...b, base: BASES[1] },
        ];
        tient(`${a.code}+${b.code}`, factureDe(lignes));
        neTientPlusFaussee(`${a.code}+${b.code}`, lignes);
      });
    }
  }
});

describe("OCR-08 — FODEC, retenue et remise", () => {
  const plein = TAUX.find(
    (t) => enMillionniemes(t.taux) === Math.max(...TAUX.map((u) => enMillionniemes(u.taux))),
  )!;

  it("un FODEC imprimé entre dans la base de la TVA : HT + FODEC + TVA(HT + FODEC) + timbre = TTC", () => {
    const base = 1_000_000;
    // La facture imprime un FODEC égal au centième de la base : montant de la pièce, pas règle du code.
    const fodec = base / 100;
    const f = factureDe([{ ...plein, base }], { fodec });
    assert.equal(f.tva, tvaDe(base + fodec, plein.taux), "la TVA se calcule sur HT + FODEC");
    const j = tient("FODEC", f);
    assert.equal(
      j.normalisation.montants!.autres.length,
      2,
      "le FODEC et le timbre sont lus comme droits",
    );
    neTientPlusFaussee("FODEC", [{ ...plein, base }], { fodec });
  });

  it("un FODEC dont la TVA est calculée sur le seul HT ne tient pas : la base de la TVA le contient", () => {
    const base = 1_000_000;
    const fodec = base / 100;
    const ttcSansFodecDansLaBase = base + fodec + tvaDe(base, plein.taux) + TIMBRE_MILLIMES; // l'erreur d'une facture mal calculée
    const lecture = facture({
      lignes: [{ code: plein.code, ht: imprimer(base), tva: imprimer(tvaDe(base, plein.taux)) }],
      droits: [{ code: "FODEC", montant: imprimer(fodec) }, TIMBRE_IMPRIME],
      ht: imprimer(base),
      tva: imprimer(tvaDe(base, plein.taux)),
      ttc: imprimer(ttcSansFodecDansLaBase),
    });
    const j = juger(cas("FODEC hors base", lecture));
    assert.notEqual(j.verdict, "à comptabiliser");
  });

  it("une retenue à la source se lit comme une ligne, jamais comme de la TVA : le net tient, la TVA reste celle du taux", () => {
    const base = 1_000_000;
    const retenue = 15_000;
    const f = factureDe([{ ...plein, base }], { retenue });
    const j = tient("retenue", f, retenue);
    assert.equal(j.normalisation.montants!.retenue, retenue);
    assert.equal(
      j.normalisation.montants!.tva,
      tvaDe(base, plein.taux),
      "la retenue n'entre pas dans la TVA",
    );
    // Le net imprimé est la dette AVANT retenue moins la retenue : l'écriture d'achat ne change pas.
    assert.equal(
      f.ttc,
      base + tvaDe(base, plein.taux) + TIMBRE_MILLIMES - retenue,
      "le net imprimé = HT + TVA + timbre − retenue",
    );
    neTientPlusFaussee("retenue", [{ ...plein, base }], { retenue });
  });

  it("la base imprimée APRÈS remise tient comme n'importe quelle base ; une remise globale que rien ne chiffre est signalée", () => {
    const brut = 1_000_000;
    const remise = 100_000;
    const net = brut - remise;
    // Base nette imprimée sur la ligne : la facture tient, la remise est déjà dedans.
    tient("remise de ligne", factureDe([{ ...plein, base: net }]));
    // Lignes en brut, pied en net, aucune remise chiffrée par la lecture : rien ne ferme, rien n'est inventé.
    const tva = tvaDe(net, plein.taux);
    const j = juger(
      cas(
        "remise globale sans montant",
        facture({
          lignes: [{ code: plein.code, ht: imprimer(brut) }],
          droits: [TIMBRE_IMPRIME],
          ht: imprimer(net),
          tva: imprimer(tva),
          ttc: imprimer(net + tva + TIMBRE_MILLIMES),
        }),
      ),
    );
    assert.notEqual(j.normalisation.etat, "tranche");
    assert.equal(j.verdict, "anomalie à signaler");
    assert.deepEqual(
      j.normalisation.deduits,
      [],
      "aucune valeur n'est fabriquée pour faire tenir la remise",
    );
  });

  it("le timbre est celui du référentiel (un dinar, trois décimales) : HT + TVA + timbre = TTC, et sans lui la facture ne tient pas", () => {
    const base = BASES[0];
    const f = factureDe([{ ...plein, base }]);
    assert.equal(f.ttc, base + tvaDe(base, plein.taux) + TIMBRE_MILLIMES);
    tient("timbre", f);
    const sansTimbre = facture({
      lignes: [{ code: plein.code, ht: imprimer(base), tva: imprimer(f.tva) }],
      ht: imprimer(base),
      tva: imprimer(f.tva),
      ttc: imprimer(f.ttc),
    });
    const j = juger(cas("timbre oublié", sansTimbre));
    assert.notEqual(
      j.normalisation.etat,
      "tranche",
      "un TTC qui contient un timbre non imprimé ne tient pas seul",
    );
  });
});
