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
 * `max(a ; b)`, `si(a >= b ; alors ; sinon)`. Rien d'autre : ni variable, ni autre fonction.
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
}

const LONGUEUR_MAX = 300;

/** Refus : `calcul.invalide`, `calcul.division_par_zero`, `calcul.trop_long`. */
export function evaluerLeCalcul(expression: string, decimales = 6): CalculRendu {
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
  let i = 0;
  const blancs = () => {
    while (i < texte.length && /\s/.test(texte[i]!)) i += 1;
  };
  const pourcent = (v: Decimal): Decimal => {
    blancs();
    if (texte[i] !== "%") return v;
    i += 1;
    return pourcent(v.div(100));
  };
  const attendre = (signe: string) => {
    blancs();
    if (!texte.startsWith(signe, i)) throw new Error("calcul.invalide");
    i += signe.length;
  };
  /** `min`, `max` et `si`, après leur parenthèse ouvrante. */
  const fonction = (nom: string): Decimal => {
    if (nom === "si") {
      const a = somme();
      blancs();
      const signe = /^(?:>=|<=|>|<|=)/.exec(texte.slice(i))?.[0];
      if (!signe) throw new Error("calcul.invalide");
      i += signe.length;
      const ordre = a.cmp(somme());
      attendre(";");
      const avantAlors = etapes.length;
      const alors = somme();
      attendre(";");
      const avantSinon = etapes.length;
      const sinon = somme();
      attendre(")");
      const vrai =
        (ordre === 0 && signe.includes("=")) ||
        (ordre > 0 && signe.startsWith(">")) ||
        (ordre < 0 && signe.startsWith("<"));
      // La branche écartée ne laisse aucune étape : ce qu'elle a calculé ne s'applique pas.
      if (vrai) etapes.splice(avantSinon);
      else etapes.splice(avantAlors, avantSinon - avantAlors);
      return vrai ? alors : sinon;
    }
    const valeurs = [somme()];
    for (blancs(); texte[i] === ";"; blancs()) {
      i += 1;
      valeurs.push(somme());
    }
    attendre(")");
    if (valeurs.length < 2) throw new Error("calcul.invalide");
    return nom === "min" ? D.min(...valeurs) : D.max(...valeurs);
  };
  const facteur = (): Decimal => {
    blancs();
    const appel = /^(min|max|si)\s*\(/i.exec(texte.slice(i));
    if (appel) {
      i += appel[0].length;
      return pourcent(fonction(appel[1]!.toLowerCase()));
    }
    const c = texte[i];
    if (c === "-" || c === "+") {
      i += 1;
      const v = facteur();
      return c === "-" ? v.neg() : v;
    }
    if (c === "(") {
      i += 1;
      const v = somme();
      blancs();
      if (texte[i] !== ")") throw new Error("calcul.invalide");
      i += 1;
      return pourcent(v);
    }
    const m = /^\d+(?:[.,]\d+)?/.exec(texte.slice(i));
    if (!m) throw new Error("calcul.invalide");
    i += m[0].length;
    const v = new D(m[0].replace(",", "."));
    operandes.push(v.toString());
    return pourcent(v);
  };
  const produit = (): Decimal => {
    let v = facteur();
    for (;;) {
      blancs();
      const c = texte[i];
      if (c !== "*" && c !== "/") return v;
      i += 1;
      const d = facteur();
      if (c === "/" && d.isZero()) throw new Error("calcul.division_par_zero");
      v = c === "*" ? v.mul(d) : v.div(d);
      etapes.push(v.toDecimalPlaces(decimales).toString());
    }
  };
  const somme = (): Decimal => {
    let v = produit();
    for (;;) {
      blancs();
      const c = texte[i];
      if (c !== "+" && c !== "-") return v;
      i += 1;
      const d = produit();
      v = c === "+" ? v.add(d) : v.sub(d);
      etapes.push(v.toDecimalPlaces(decimales).toString());
    }
  };
  const resultat = somme();
  blancs();
  if (i !== texte.length || operandes.length === 0) throw new Error("calcul.invalide");
  return {
    valeur: resultat.toDecimalPlaces(decimales).toString(),
    operandes: [...new Set(operandes)],
    etapes: [...new Set(etapes)],
  };
}
