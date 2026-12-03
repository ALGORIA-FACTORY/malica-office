/**
 * Chaque trou de la revue « comptabilité par matricule » est fermé par une
 * épreuve qui existe, ou marqué ouvert dans le registre.
 *
 * ================================================================= POURQUOI
 *
 * SOC-05 (matrice de recette v28) : « chaque trou fermé ou marqué ouvert dans
 * le registre ». Le registre est le § « Lot 0 de la revue », tenu comme
 * donnée de test dans `registre-de-la-revue-par-matricule.donnees.md`, à côté
 * de cette épreuve. Un trou y est :
 *
 *   — barré (`~~T1 …~~`) : fermé, et alors l'épreuve qui le garde est nommée
 *     ci-dessous, existe, et porte le repère du trou dans son texte ;
 *   — cité sous « Restent » : ouvert, dit tel quel ;
 *   — cité sous « passent au lot … » : déplacé, dit tel quel.
 *
 * Ce qui est interdit : un trou barré sans épreuve (une fermeture qu'aucune
 * épreuve ne tient), un trou absent du registre (oublié), un trou à la fois
 * fermé et ouvert sans le dire (« en partie » le dit).
 *
 * Statique, sans base : elle tourne partout.
 *
 *   node --experimental-strip-types --test src/le-registre-de-la-revue-par-matricule-dit-vrai.test.ts
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ICI = dirname(fileURLToPath(import.meta.url));
const REGISTRE = join(ICI, "registre-de-la-revue-par-matricule.donnees.md");

/** Les trous que la revue a numérotés. */
const TROUS = ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9", "T10"] as const;

/**
 * Pour chaque trou fermé : l'épreuve qui le garde, et un fragment de son
 * texte qui prouve qu'elle parle bien de CE trou. Un trou fermé qui n'est pas
 * ici est un trou fermé sur parole.
 */
const GARDES: Record<string, Array<{ fichier: string; fragment: string }>> = {
  T1: [
    {
      fichier: "facturation/la-societe-facturee-se-fige.test.ts",
      fragment: "une facture émise ne change pas quand la société modifie sa fiche",
    },
  ],
  T4: [
    {
      fichier: "facturation/la-societe-facturee-se-fige.test.ts",
      fragment: "la première rattachée qui n'est pas archivée",
    },
  ],
  T5: [
    {
      fichier: "facturation/la-societe-facturee-se-fige.test.ts",
      fragment: "aucune autre fonction ne désigne la société de la licence à sa façon",
    },
  ],
  T6: [
    {
      fichier: "facturation/le-titulaire-tient-ses-regles.test.ts",
      fragment: "une descente que l'échéance refuse se dit au titulaire (T6)",
    },
  ],
  T8: [
    {
      fichier: "facturation/le-titulaire-tient-ses-regles.test.ts",
      fragment: "il dit laquelle : jamais la première au hasard (T8)",
    },
  ],
  T10: [
    {
      fichier: "facturation/le-titulaire-tient-ses-regles.test.ts",
      fragment: "un titulaire qui n'est plus dirigeant ne décide plus rien",
    },
    {
      fichier: "facturation/le-titulaire-tient-ses-regles.test.ts",
      fragment: "aucun client ne détache une société de sa licence",
    },
    {
      fichier: "facturation/le-titulaire-tient-ses-regles.test.ts",
      fragment: "une société ne se rattache qu'à la licence de son dirigeant",
    },
  ],
};

/** Le § du registre, normalisé : les retours à la ligne d'une puce deviennent des espaces. */
function sectionDuRegistre(): string {
  const md = readFileSync(REGISTRE, "utf8");
  const debut = md.indexOf("### Lot 0 de la revue");
  assert.ok(debut >= 0, "le § « Lot 0 de la revue » a disparu du registre");
  const fin = md.indexOf("\n### ", debut + 5);
  return md.slice(debut, fin < 0 ? undefined : fin).replace(/\s*\n\s*/g, " ");
}

/** Les trous barrés (`~~T1 facture non figée~~`), y compris groupés. */
function trousFermes(section: string): Set<string> {
  const ferme = new Set<string>();
  for (const m of section.matchAll(/~~(T\d+)\b[^~]*~~/g)) ferme.add(m[1]!);
  return ferme;
}

/** Les trous cités après « Restent » (ouverts). */
function trousOuverts(section: string): Set<string> {
  const ouvert = new Set<string>();
  const i = section.indexOf("Restent");
  if (i < 0) return ouvert;
  const suite = section.slice(i);
  const fin = suite.search(/\.\s+T\d+ \(/); // la phrase suivante parle d'autres trous
  const bloc = fin < 0 ? suite : suite.slice(0, fin + 1);
  for (const m of bloc.matchAll(/\b(T\d+)\b/g)) ouvert.add(m[1]!);
  return ouvert;
}

/** Les trous dits déplacés (« T7 (…) et T9 (…) passent au lot … »). */
function trousDeplaces(section: string): Set<string> {
  const deplace = new Set<string>();
  const m = section.match(/((?:T\d+ \([^)]*\)(?:,| et)? ?)+)passent? au lot/);
  if (m) for (const t of m[1]!.matchAll(/\b(T\d+)\b/g)) deplace.add(t[1]!);
  return deplace;
}

describe("le registre de la revue par matricule dit vrai", () => {
  const section = sectionDuRegistre();
  const fermes = trousFermes(section);
  const ouverts = trousOuverts(section);
  const deplaces = trousDeplaces(section);

  it("le registre est lu (l'épreuve ne garde pas du vide)", () => {
    assert.ok(fermes.size >= 5, `trous fermés lus : ${[...fermes].join(",")}`);
    assert.ok(ouverts.size >= 3, `trous ouverts lus : ${[...ouverts].join(",")}`);
    assert.ok(deplaces.size >= 2, `trous déplacés lus : ${[...deplaces].join(",")}`);
  });

  it("aucun trou n'est oublié : chacun est fermé, ouvert ou déplacé", () => {
    const oublies = TROUS.filter((t) => !fermes.has(t) && !ouverts.has(t) && !deplaces.has(t));
    assert.deepEqual(oublies, [], "des trous de la revue ne sont nulle part dans le registre");
  });

  it("un trou à la fois fermé et ouvert le dit (« en partie »)", () => {
    for (const t of TROUS.filter((t) => fermes.has(t) && ouverts.has(t))) {
      assert.match(
        section,
        new RegExp(`${t}[^.]{0,40}en partie`),
        `${t} est fermé ET ouvert sans le dire`,
      );
    }
  });

  it("T4, fermé en partie, le dit, et sa partie fermée a son épreuve", () => {
    assert.match(section, /T4 en partie/);
    assert.ok(ouverts.has("T4"), "le reste de T4 doit être sous « Restent »");
    assert.ok((GARDES["T4"] ?? []).length > 0);
  });

  it("un trou barré est gardé par une épreuve qui existe et qui en parle", () => {
    for (const t of [...fermes].sort()) {
      const gardes = GARDES[t];
      assert.ok(gardes && gardes.length > 0, `${t} est barré sans épreuve nommée`);
      for (const g of gardes) {
        const chemin = join(ICI, g.fichier);
        assert.ok(existsSync(chemin), `${t} : ${g.fichier} n'existe pas`);
        assert.ok(
          readFileSync(chemin, "utf8").includes(g.fragment),
          `${t} : « ${g.fragment} » n'est plus dans ${g.fichier}`,
        );
      }
    }
  });

  it("une épreuve nommée ici garde un trou que le registre dit fermé", () => {
    for (const t of Object.keys(GARDES)) {
      assert.ok(
        fermes.has(t) || ouverts.has(t),
        `${t} a une épreuve mais le registre n'en dit rien`,
      );
    }
  });
});
