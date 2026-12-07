/**
 * Les sociétés de la personne sur CET appareil : épinglées, récentes, et leur ordre unique.
 *
 * Le sélecteur de l'en-tête, l'étape « Pour qui ? » et la carte de TVA de l'accueil de toutes
 * les sociétés lisent les mêmes listes. Une société n'apparaît qu'UNE fois : épinglée, sinon
 * récente, sinon parmi les autres, de A à Z (dirigeant, 6 décembre 2026).
 */
const CLE_EPINGLEES = "malica.societes.epinglees";

export function epinglees(): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(CLE_EPINGLEES) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Épingle la société, ou retire son épingle ; rend la liste qui en résulte. */
export function basculerEpingle(id: string): string[] {
  const e = epinglees();
  const suivantes = e.includes(id) ? e.filter((x) => x !== id) : [id, ...e];
  try {
    window.localStorage.setItem(CLE_EPINGLEES, JSON.stringify(suivantes));
  } catch {
    /* stockage plein ou refusé : la commodité se perd, rien d'autre */
  }
  return suivantes;
}

const CLE_RECENTES = "malica.societes.recentes";
const RECENTES_MAX = 5;

/** Les dernières sociétés ouvertes sur CET appareil, la plus récente d'abord. */
export function recentes(): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(CLE_RECENTES) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Note une société comme ouverte à l'instant : le sélecteur de l'en-tête et
 * l'étape « Pour qui ? » lisent la même liste.
 */
export function noterRecente(id: string) {
  const r = [id, ...recentes().filter((x) => x !== id)].slice(0, RECENTES_MAX);
  try {
    window.localStorage.setItem(CLE_RECENTES, JSON.stringify(r));
  } catch {
    /* stockage plein ou refusé : la commodité se perd, rien d'autre */
  }
}

/** Deux initiales pour la pastille d'une société. */
export function initialesDe(nom: string) {
  const mots = nom
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return ((mots[0]?.[0] ?? "") + (mots[1]?.[0] ?? "")).toLocaleUpperCase() || "·";
}

export function plier(s: string) {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

export interface SocieteAOrdonner {
  id: string;
  name: string;
}

/**
 * Les sociétés en trois groupes disjoints : épinglées (dans l'ordre de l'épingle), récentes (la
 * plus récente d'abord), puis les autres de A à Z. Un identifiant inconnu est ignoré.
 */
export function ordreDesSocietes<T extends SocieteAOrdonner>(
  societes: readonly T[],
  epingle: readonly string[],
  recentesIci: readonly string[],
  locale: string,
): { epinglees: T[]; recentes: T[]; autres: T[] } {
  const parId = new Map(societes.map((s) => [s.id, s]));
  const vues = new Set<string>();
  const prendre = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const s = parId.get(id);
      if (!s || vues.has(id)) return [];
      vues.add(id);
      return [s];
    });
  const epinglees = prendre(epingle);
  const recentes = prendre(recentesIci);
  const autres = societes
    .filter((s) => !vues.has(s.id))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  return { epinglees, recentes, autres };
}

/**
 * Les sociétés que montre un écran qui suit l'en-tête : celle qu'il nomme, ou toutes quand il dit
 * « Toutes les sociétés » (`societeAffichee === null`). L'écran des échéances et la rangée de
 * l'accueil lisent la même liste : l'accueil d'UNE société ne montre que ses échéances.
 */
export function societesMontrees(pme: {
  societeAffichee: string | null;
  dossiers: ReadonlyArray<{ id: string }>;
  tenantId: string;
}): string[] {
  if (pme.societeAffichee !== null) return [pme.societeAffichee];
  return pme.dossiers.length > 0 ? pme.dossiers.map((d) => d.id) : [pme.tenantId];
}
