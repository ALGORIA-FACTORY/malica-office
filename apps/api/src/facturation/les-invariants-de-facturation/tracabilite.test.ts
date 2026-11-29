/**
 * La matrice de traçabilité (tracabilite.md) relie chaque cas, chaque trou et chaque scénario de
 * l'inventaire des cas de facturation à la suite des invariants : un cas rejoué, ou une règle ou
 * une décision du CEO qui le rend sans objet, ou une absence dite et justifiée. Ce test la vérifie
 * sans base : rien n'y est cru sur parole.
 *
 * Le jour du balayage est une FIXTURE nommée (la suite lit le jour de la plateforme, ce test non),
 * pour que le résultat ne dépende ni de la date du jour ni de l'ordre ni de la charge.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { construireLesCas } from "./cas.ts";

/** Le jour de plateforme fixé pour compter les cas (une fixture, pas la date du jour). */
const JOUR_DE_LA_FIXTURE = "2026-11-29";

const STATUTS = ["COUVERT", "ÉCARTÉ", "NON COUVERT"] as const;
type Statut = (typeof STATUTS)[number];

interface Ligne {
  id: string;
  statut: Statut;
  expression: RegExp | null;
  justification: string;
}

/** Les éléments de l'inventaire : 70 cas, 23 trous, 74 scénarios. */
function identifiantsAttendus(): string[] {
  const numerotes = (lettre: string, de: number, a: number): string[] =>
    Array.from({ length: a - de + 1 }, (_, i) => `${lettre}${String(de + i).padStart(2, "0")}`);
  return [...numerotes("C", 1, 70), ...numerotes("T", 1, 22), "T17bis", ...numerotes("S", 1, 74)];
}

/**
 * Les éléments que la suite ne joue pas, aucun écarté par une règle : une règle silencieuse
 * (décision manquante du CEO) ou un moyen de jeu absent (horloge, fuseau, geste de relevé).
 * La liste est figée : l'allonger exige de relire la justification dans tracabilite.md.
 */
const NON_COUVERTS_CONNUS: string[] = [];

function lireLaMatrice(): Ligne[] {
  const dossier = dirname(fileURLToPath(import.meta.url));
  const texte = readFileSync(join(dossier, "tracabilite.md"), "utf8");
  const lignes: Ligne[] = [];
  for (const brute of texte.split("\n")) {
    if (!/^\|\s*(C\d\d|T\d\d|T17bis|S\d\d)\s*\|/.test(brute)) continue;
    // Une barre verticale dans une expression est écrite « \| » : elle ne sépare pas les cellules.
    const cellules = brute
      .split(/(?<!\\)\|/)
      .slice(1, -1)
      .map((c) => c.trim());
    assert.equal(cellules.length, 4, `ligne mal formée : ${brute.slice(0, 60)}`);
    const [id, statut, expression, justification] = cellules as [string, string, string, string];
    assert.ok(
      (STATUTS as readonly string[]).includes(statut),
      `${id} : statut inconnu « ${statut} »`,
    );
    const nue = expression.replace(/^`|`$/g, "").replace(/\\\|/g, "|");
    lignes.push({
      id,
      statut: statut as Statut,
      expression: nue === "" ? null : new RegExp(nue),
      justification,
    });
  }
  return lignes;
}

/** Les règles par défaut proposées au CEO : leurs cas d'origine et leurs cas croisés. */
function lireLesRegles(): Array<{ id: string; origine: RegExp; croises: RegExp }> {
  const dossier = dirname(fileURLToPath(import.meta.url));
  const texte = readFileSync(join(dossier, "tracabilite.md"), "utf8");
  return texte
    .split("\n")
    .filter((l) => /^\|\s*R-C\d\d\s*\|/.test(l))
    .map((brute) => {
      const c = brute
        .split(/(?<!\\)\|/)
        .slice(1, -1)
        .map((x) => x.trim().replace(/^`|`$/g, "").replace(/\\\|/g, "|"));
      assert.equal(c.length, 4, `règle mal formée : ${brute.slice(0, 40)}`);
      return { id: c[0]!, origine: new RegExp(c[2]!), croises: new RegExp(c[3]!) };
    });
}

describe("la matrice de traçabilité de l'inventaire", () => {
  const matrice = lireLaMatrice();
  const cas = construireLesCas({ aujourdhui: JOUR_DE_LA_FIXTURE, plein: true });
  const ids = cas.map((c) => c.id);

  it("porte exactement les 167 éléments de l'inventaire, sans doublon", () => {
    const vus = matrice.map((l) => l.id);
    assert.equal(new Set(vus).size, vus.length, "un identifiant figure deux fois");
    assert.deepEqual([...vus].sort(), [...identifiantsAttendus()].sort());
  });

  it("vise, pour chaque ligne COUVERT, au moins un cas du balayage complet", () => {
    const sansCas = matrice
      .filter((l) => l.statut === "COUVERT")
      .filter((l) => l.expression === null || !ids.some((id) => l.expression!.test(id)))
      .map((l) => l.id);
    assert.deepEqual(sansCas, [], "ligne COUVERT sans aucun cas qui la joue");
  });

  it("cite, pour chaque ligne ÉCARTÉ, la règle R1 à R8 ou la décision D1 à D13 qui l'écarte", () => {
    const sansRegle = matrice
      .filter((l) => l.statut === "ÉCARTÉ")
      .filter((l) => !/\b(R[1-8]|D(1[0-3]|[1-9]))\b/.test(l.justification))
      .map((l) => l.id);
    assert.deepEqual(sansRegle, [], "ligne ÉCARTÉ sans règle ni décision citée");
    const sansCasVise = matrice
      .filter((l) => l.statut === "ÉCARTÉ" && l.expression !== null)
      .filter((l) => !ids.some((id) => l.expression!.test(id)))
      .map((l) => l.id);
    assert.deepEqual(sansCasVise, [], "ligne ÉCARTÉ dont l'expression ne vise aucun cas");
  });

  it("n'admet comme NON COUVERT que la liste figée, chacun avec sa raison", () => {
    const non = matrice.filter((l) => l.statut === "NON COUVERT");
    assert.deepEqual(non.map((l) => l.id).sort(), [...NON_COUVERTS_CONNUS].sort());
    for (const l of non) {
      assert.ok(l.justification.length > 15, `${l.id} : la raison manque`);
      assert.equal(l.expression, null, `${l.id} : un élément non couvert ne vise aucun cas`);
    }
  });

  it("joue chaque règle par défaut du CEO en base, d'origine ET croisée avec une autre dimension", () => {
    const regles = lireLesRegles();
    assert.deepEqual(
      regles.map((r) => r.id),
      ["C21", "C22", "C24", "C33", "C36", "C51", "C54", "C57", "C60", "C68"].map((x) => `R-${x}`),
    );
    for (const r of regles) {
      assert.ok(
        ids.some((id) => r.origine.test(id)),
        `${r.id} : aucun cas d'origine`,
      );
      assert.ok(
        ids.some((id) => r.croises.test(id)),
        `${r.id} : aucun cas croisé avec une autre dimension`,
      );
      // Le cas croisé n'est pas un cas d'origine : une autre famille ou une autre variante.
      const croise = ids.filter((id) => r.croises.test(id));
      assert.ok(
        croise.some((id) => !r.origine.test(id)),
        `${r.id} : le cas croisé est un cas d'origine`,
      );
    }
  });

  it("ne laisse aucun cas du balayage sans ligne qui le nomme (hors lignes « tous les cas »)", () => {
    const precises = matrice.filter((l) => l.expression !== null && l.expression.source !== ".");
    const orphelins = ids.filter((id) => !precises.some((l) => l.expression!.test(id)));
    assert.deepEqual(orphelins, [], "cas du balayage que la matrice ne mentionne pas");
  });

  it("garde les sweeps au moins aussi larges que l'ancienne suite sur chaque dimension", () => {
    // Les dimensions de l'ancienne suite (3 572 cas) : chaque valeur doit rester jouée.
    const valeurs = (cle: string): Set<unknown> =>
      new Set(cas.map((c) => (c.attributs as Record<string, unknown>)[cle]));
    const ancre = valeurs("ancre");
    for (const a of [
      "1er-avril",
      "1er-decembre",
      "1er-fevrier",
      "1er-fevrier-bissextile",
      "20-decembre",
      "29-fevrier",
      "ancre-29",
      "ancre-30",
      "ancre-31",
      "ancre-31-bissextile",
      "2026-10-10",
      "2026-10-16",
    ]) {
      assert.ok(ancre.has(a), `ancre ${a} absente du balayage complet`);
    }
    const n = valeurs("n");
    for (let k = 0; k < 96; k++) assert.ok(n.has(k), `héritée de ${k} jours absente`);
    const jours = valeurs("k");
    for (let k = 0; k <= 30; k++) assert.ok(jours.has(k), `jour d'événement ${k} absent`);
    const longueurs = valeurs("longueur");
    for (const l of [28, 29, 30, 31])
      assert.ok(longueurs.has(l) || longueurs.has(String(l)), `mois de ${l} jours absent`);
    const offres = valeurs("offre");
    for (const o of ["solo", "team", "premium"]) assert.ok(offres.has(o), `offre ${o} absente`);
    const payeurs = valeurs("payeur");
    for (const p of ["titulaire", "cabinet", "hybride"])
      assert.ok(payeurs.has(p), `payeur ${p} absent`);
    const ages = valeurs("age");
    for (let m = 0; m <= 25; m++) assert.ok(ages.has(m), `essai de ${m} jours absent`);
    assert.ok(valeurs("rattrapage").size >= 2, "un seul réglage de rattrapage joué");
    assert.ok(cas.length >= 1200, `${cas.length} cas seulement`);
  });
});
