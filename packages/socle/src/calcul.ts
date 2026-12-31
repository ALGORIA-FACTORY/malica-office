/**
 * Le calcul de Malica — une opération arithmétique, évaluée exactement.
 *
 * R3 : la couche agentique ne calcule pas. Quand la personne demande « combien
 * font 17 % de 2 450 », le modèle écrit l'opération et c'est ce moteur qui
 * rend le résultat, en décimal exact (jamais en flottant : 0,1 + 0,2 vaut 0,3).
 *
 * Ce qu'il lit : des nombres (virgule ou point décimal, espaces de milliers),
 * `+ - * / ( )`, les signes « × » et « ÷ », et « % » après un nombre ou une
 * parenthèse (« 17 % » vaut 0,17). Un plancher, un plafond, un seuil s'écrivent avec trois
 * fonctions, aux arguments séparés par « ; » (la virgule est décimale) : `min(a ; b)`,
 * `max(a ; b)`, `si(a >= b ; alors ; sinon)`. Rien d'autre. Un nom n'est lu que si l'appelant en a
 * donné la valeur (`variables`) : c'est la simulation qui s'en sert.
 *
 * Pur : aucune dépendance au monde.
 */
import { Decimal } from "decimal.js";

/** Le résultat, et les nombres que l'opération employait (pour dire d'où ils viennent). */
export interface CalculRendu {
  /** Le résultat, point décimal, au plus `decimales` décimales, sans zéro final. */
  valeur: string;
  /** Les nombres écrits dans l'opération, point décimal, sans zéro inutile. */
  operandes: string[];
  /**
   * Chaque opération élémentaire, dans l'ordre où le moteur l'a faite, avec son
   * résultat exact. Une étape se dit à la personne (« 1,25 % × 3 = 3,75 % ») sans
   * être recalculée de tête.
   */
  etapes: string[];
  /**
   * L'opération telle qu'une personne l'écrirait : la branche retenue d'un seuil, d'un plancher ou
   * d'un plafond, sans le nom des fonctions. « si(1200 > 1000 ; 1200 * 1 % ; 0) » se lit « 1200 × 1 % ».
   */
  lecture: string;
  /** Les comparaisons qui ont décidé, écrites comme elles sont vraies : « 1200 > 1000 ». */
  conditions: string[];
}

/** Une valeur et sa lecture ; `somme` : elle prend des parenthèses dans un produit. */
interface Terme {
  v: Decimal;
  lu: string;
  somme?: boolean;
}

/** Chaque comparaison, et celle qui est vraie quand elle ne l'est pas. */
const COMPARAISONS: Record<string, readonly [vraie: string, sinon: string]> = {
  ">=": ["≥", "<"],
  "<=": ["≤", ">"],
  ">": [">", "≤"],
  "<": ["<", "≥"],
  "=": ["=", "≠"],
};

const LONGUEUR_MAX = 300;

/** Refus : `calcul.invalide`, `calcul.division_par_zero`, `calcul.trop_long`. */
export function evaluerLeCalcul(
  expression: string,
  decimales = 6,
  variables: Readonly<Record<string, string>> = {},
): CalculRendu {
  if (expression.length > LONGUEUR_MAX) throw new Error("calcul.trop_long");
  const texte = expression
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/(\d) (?=\d{3}(?!\d))/g, "$1")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=");
  const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
  const operandes: string[] = [];
  const etapes: string[] = [];
  const conditions: string[] = [];
  let i = 0;
  const blancs = () => {
    while (i < texte.length && /\s/.test(texte[i]!)) i += 1;
  };
  const groupe = (t: Terme) => (t.somme ? `(${t.lu})` : t.lu);
  const pourcent = (t: Terme): Terme => {
    blancs();
    if (texte[i] !== "%") return t;
    i += 1;
    return pourcent({ v: t.v.div(100), lu: `${groupe(t)} %` });
  };
  const attendre = (signe: string) => {
    blancs();
    if (!texte.startsWith(signe, i)) throw new Error("calcul.invalide");
    i += signe.length;
  };
  /** Une branche, avec ce qu'elle a ajouté aux étapes et aux conditions, retiré d'elles. */
  const branche = () => {
    const [e, c] = [etapes.length, conditions.length];
    const terme = somme();
    return { terme, etapes: etapes.splice(e), conditions: conditions.splice(c) };
  };
  /** `min`, `max` et `si`, après leur parenthèse ouvrante. */
  const fonction = (nom: string): Terme => {
    if (nom === "si") {
      const a = somme();
      blancs();
      const signe = /^(?:>=|<=|>|<|=)/.exec(texte.slice(i))?.[0];
      if (!signe) throw new Error("calcul.invalide");
      i += signe.length;
      const b = somme();
      const ordre = a.v.cmp(b.v);
      attendre(";");
      const alors = branche();
      attendre(";");
      const sinon = branche();
      attendre(")");
      const vrai =
        (ordre === 0 && signe.includes("=")) ||
        (ordre > 0 && signe.startsWith(">")) ||
        (ordre < 0 && signe.startsWith("<"));
      // La branche écartée ne laisse aucune trace : ce qu'elle a calculé ne s'applique pas.
      const retenue = vrai ? alors : sinon;
      conditions.push(`${a.lu} ${COMPARAISONS[signe]![vrai ? 0 : 1]} ${b.lu}`);
      conditions.push(...retenue.conditions);
      etapes.push(...retenue.etapes);
      return retenue.terme;
    }
    const valeurs = [somme()];
    for (blancs(); texte[i] === ";"; blancs()) {
      i += 1;
      valeurs.push(somme());
    }
    attendre(")");
    if (valeurs.length < 2) throw new Error("calcul.invalide");
    const borne =
      nom === "min" ? D.min(...valeurs.map((t) => t.v)) : D.max(...valeurs.map((t) => t.v));
    const retenue = valeurs.find((t) => t.v.eq(borne))!;
    for (const t of valeurs)
      if (t !== retenue) conditions.push(`${retenue.lu} ${nom === "min" ? "≤" : "≥"} ${t.lu}`);
    return retenue;
  };
  const facteur = (): Terme => {
    blancs();
    const appel = /^(min|max|si)\s*\(/i.exec(texte.slice(i));
    if (appel) {
      i += appel[0].length;
      return pourcent(fonction(appel[1]!.toLowerCase()));
    }
    const c = texte[i];
    if (c === "-" || c === "+") {
      i += 1;
      const t = facteur();
      return c === "-" ? { v: t.v.neg(), lu: `−${groupe(t)}` } : t;
    }
    if (c === "(") {
      i += 1;
      const t = somme();
      blancs();
      if (texte[i] !== ")") throw new Error("calcul.invalide");
      i += 1;
      return pourcent(t);
    }
    const nom = /^[a-z][a-z0-9_]*/.exec(texte.slice(i))?.[0];
    if (nom && Object.hasOwn(variables, nom)) {
      i += nom.length;
      return pourcent({ v: new D(variables[nom]!), lu: variables[nom]!.replace(".", ",") });
    }
    const m = /^\d+(?:[.,]\d+)?/.exec(texte.slice(i));
    if (!m) throw new Error("calcul.invalide");
    i += m[0].length;
    const v = new D(m[0].replace(",", "."));
    operandes.push(v.toString());
    return pourcent({ v, lu: m[0].replace(".", ",") });
  };
  const produit = (): Terme => {
    let t = facteur();
    for (;;) {
      blancs();
      const c = texte[i];
      if (c !== "*" && c !== "/") return t;
      i += 1;
      const d = facteur();
      if (c === "/" && d.v.isZero()) throw new Error("calcul.division_par_zero");
      t = {
        v: c === "*" ? t.v.mul(d.v) : t.v.div(d.v),
        lu: `${groupe(t)} ${c === "*" ? "×" : "÷"} ${/[×÷]/.test(d.lu) ? `(${d.lu})` : groupe(d)}`,
      };
      etapes.push(t.v.toDecimalPlaces(decimales).toString());
    }
  };
  const somme = (): Terme => {
    let t = produit();
    for (;;) {
      blancs();
      const c = texte[i];
      if (c !== "+" && c !== "-") return t;
      i += 1;
      const d = produit();
      t = {
        v: c === "+" ? t.v.add(d.v) : t.v.sub(d.v),
        lu: `${t.lu} ${c === "+" ? "+" : "−"} ${groupe(d)}`,
        somme: true,
      };
      etapes.push(t.v.toDecimalPlaces(decimales).toString());
    }
  };
  const resultat = somme();
  blancs();
  if (i !== texte.length) throw new Error("calcul.invalide");
  return {
    valeur: resultat.v.toDecimalPlaces(decimales).toString(),
    operandes: [...new Set(operandes)],
    etapes: [...new Set(etapes)],
    lecture: resultat.lu,
    conditions: [...new Set(conditions)],
  };
}
