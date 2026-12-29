/**
 * Which rule of law applies to an activity, on a given day. Deterministic: the model explains
 * the outcome, it never decides it (R3).
 *
 * Rules of one group exclude each other (the rates of one tax): the lowest rank that is met is
 * retained. A rule that would come first but waits for a fact is reported with that fact, so the
 * person is asked instead of being answered by assumption (R4).
 *
 * A criterion of level C only resembles the text of the law: it decides nothing by itself, a
 * fact settles it.
 */
import { D } from "../domain/decimal.ts";

/** A: the law refers to the nomenclature. B: it names the activity. C: resemblance only. */
export type NiveauDeCorrespondance = "A" | "B" | "C";

export interface CritereDActivite {
  readonly activite: string;
  readonly sens: "inclus" | "exclu";
  readonly niveau: NiveauDeCorrespondance;
  /** The fact that settles the criterion, and the value under which it holds. */
  readonly fait: string | null;
  readonly attendu: string | null;
}

export interface ConditionDeRegle {
  readonly fait: string;
  readonly operateur: "egal" | "superieur" | "au_plus" | "du" | "au";
  readonly valeur: string;
}

export interface RegleDActivite {
  readonly code: string;
  readonly groupe: string;
  readonly rang: number;
  /** What an activity no criterion names receives. */
  readonly toutesActivites: boolean;
  readonly criteres: readonly CritereDActivite[];
  readonly conditions: readonly ConditionDeRegle[];
  readonly validFrom: string;
  readonly validTo: string | null;
}

export interface Conclusion {
  readonly groupe: string;
  readonly retenue: string | null;
  readonly enAttente: readonly { readonly regle: string; readonly faits: readonly string[] }[];
  /** Present when nothing is met or pending because the text itself excludes the activity. */
  readonly exclusion?: { readonly regle: string; readonly activite: string };
}

/** Known facts; an absent key is an unknown fact, never a "no". */
export type Faits = Readonly<Record<string, string>>;

type Verdict = "remplie" | "ecartee" | { readonly attend: readonly string[] };

function conditionTenue(c: ConditionDeRegle, valeur: string): boolean {
  switch (c.operateur) {
    case "egal":
      return valeur === c.valeur;
    case "superieur":
      return D(valeur).gt(D(c.valeur));
    case "au_plus":
      return D(valeur).lte(D(c.valeur));
    // ISO dates compare as text.
    case "du":
      return valeur >= c.valeur;
    case "au":
      return valeur <= c.valeur;
  }
}

/** The criteria that touch the activity, the most precise code first. */
const touchesDe = (r: RegleDActivite, chaine: readonly string[]): CritereDActivite[] =>
  r.criteres
    .filter((c) => chaine.includes(c.activite))
    .sort(
      (a, b) =>
        chaine.indexOf(a.activite) - chaine.indexOf(b.activite) ||
        Number(a.sens === "inclus") - Number(b.sens === "inclus"),
    );

function selonLActivite(r: RegleDActivite, chaine: readonly string[], faits: Faits): Verdict {
  const attend: string[] = [];
  const possibles = new Set<boolean>();
  for (const c of touchesDe(r, chaine)) {
    if (c.fait === null) {
      if (c.niveau === "C") {
        throw new Error(`activite.ressemblance_sans_fait: ${r.code}, ${c.activite}`);
      }
      possibles.add(c.sens === "inclus");
      return trancher(possibles, attend);
    }
    const valeur = faits[c.fait];
    if (valeur === undefined) {
      attend.push(c.fait);
      possibles.add(c.sens === "inclus");
    } else if (valeur === c.attendu) {
      possibles.add(c.sens === "inclus");
      return trancher(possibles, attend);
    }
  }
  possibles.add(r.toutesActivites);
  return trancher(possibles, attend);
}

/** An unknown fact matters only when it can change the outcome. */
function trancher(possibles: ReadonlySet<boolean>, attend: readonly string[]): Verdict {
  if (possibles.size > 1) return { attend };
  return possibles.has(true) ? "remplie" : "ecartee";
}

function verdictDe(r: RegleDActivite, chaine: readonly string[], faits: Faits): Verdict {
  const activite = selonLActivite(r, chaine, faits);
  if (activite === "ecartee") return "ecartee";
  const attend = activite === "remplie" ? [] : [...activite.attend];
  for (const c of r.conditions) {
    const valeur = faits[c.fait];
    if (valeur === undefined) attend.push(c.fait);
    else if (!conditionTenue(c, valeur)) return "ecartee";
  }
  return attend.length === 0 ? "remplie" : { attend: [...new Set(attend)] };
}

/** The rule and the code by which the text excludes the activity, once every fact it needs is known. */
function exclusionDe(
  regles: readonly RegleDActivite[],
  chaine: readonly string[],
  faits: Faits,
): Conclusion["exclusion"] {
  for (const r of regles) {
    const decisif = touchesDe(r, chaine).find(
      (c) => c.fait === null || faits[c.fait] === c.attendu,
    );
    if (decisif?.sens === "exclu") return { regle: r.code, activite: decisif.activite };
  }
  return undefined;
}

/**
 * @param chaine the activity's code, then its parents up to the section.
 * @param jour the day of the operation, never the day of the question by default.
 */
export function reglesApplicables(entree: {
  readonly regles: readonly RegleDActivite[];
  readonly chaine: readonly string[];
  readonly faits: Faits;
  readonly jour: string;
}): Conclusion[] {
  const { chaine, faits, jour } = entree;
  const groupes = new Map<string, RegleDActivite[]>();
  for (const r of entree.regles) {
    if (r.validFrom > jour || (r.validTo !== null && r.validTo <= jour)) continue;
    groupes.set(r.groupe, [...(groupes.get(r.groupe) ?? []), r]);
  }
  return [...groupes].map(([groupe, regles]) => {
    const jugees = regles
      .sort((a, b) => a.rang - b.rang)
      .map((r) => ({ r, verdict: verdictDe(r, chaine, faits) }));
    const premiere = jugees.find((j) => j.verdict === "remplie")?.r;
    const egales = jugees.filter((j) => j.verdict === "remplie" && j.r.rang === premiere?.rang);
    if (egales.length > 1) {
      throw new Error(`activite.regles_en_conflit: ${egales.map((j) => j.r.code).join(", ")}`);
    }
    const enAttente = jugees.flatMap((j) =>
      typeof j.verdict === "object" && (!premiere || j.r.rang < premiere.rang)
        ? [{ regle: j.r.code, faits: j.verdict.attend }]
        : [],
    );
    const exclusion =
      premiere || enAttente.length > 0 ? undefined : exclusionDe(regles, chaine, faits);
    return {
      groupe,
      retenue: premiere?.code ?? null,
      enAttente,
      ...(exclusion ? { exclusion } : {}),
    };
  });
}
