/**
 * Les échéances de l'accueil, une ligne par jour.
 *
 * Le dirigeant, 22 novembre 2026 : « l'échéance doit être groupée par jour, je ne veux
 * pas la composition ». Le 20 novembre portait quatre lignes (TVA, timbre, TCL,
 * retenues) qui disaient la même chose : ce jour-là, il y a des déclarations à faire.
 * L'accueil, les alertes et l'écran des échéances disent le jour et le nombre, jamais
 * la liste (l'écran des échéances suit, même jour : « grouper aussi »).
 *
 * Pur : ni réseau ni écran. Plusieurs sociétés : un jour par société, chacune ses
 * échéances.
 */
import { trancheDEcheance } from "@/lib/portefeuille-actif";

export interface EcheanceAPlat {
  id: string;
  dueDate: string;
  enRetardApres: string;
  label: string;
  status: string;
  tenantId: string;
}

export interface JourDEcheances {
  /** Une clé stable pour la liste. */
  cle: string;
  dueDate: string;
  tenantId: string;
  /** Le nombre d'échéances non faites ce jour-là. */
  n: number;
  /** Le libellé quand il n'y en a qu'une ; sinon le nombre suffit. */
  seule: string | null;
  /** Jours restants : négatif en retard, 0 aujourd'hui. */
  jours: number;
  /** Constaté en base, à la dérivation : l'écran le lit. */
  enRetard: boolean;
}

/**
 * Le jour jusqu'auquel compter : la date retenue ou, une fois passée sans retard (une date
 * prudente), le dernier jour où l'échéance n'est pas en retard.
 */
export const jourACompter = (
  e: Pick<EcheanceAPlat, "dueDate" | "enRetardApres" | "status">,
  aujourdhui: string,
): string => (e.status === "a_venir" && e.dueDate < aujourdhui ? e.enRetardApres : e.dueDate);

/** Un jour d'échéances, avec ce que l'écran des échéances en montre. */
export interface JourDEcheancesLu<E extends EcheanceAPlat> extends JourDEcheances {
  /** Toutes déposées ce jour-là : elles forment leur propre jour, « déposées ». */
  faites: boolean;
  /** La première du jour : sa date légale et son report valent pour le jour. */
  premiere: E;
}

/**
 * Toutes les échéances, une ligne par jour et par société, le plus proche d'abord.
 * Celles déjà faites forment leur propre ligne du jour, à part de celles qui restent.
 */
export function regrouperParJour<E extends EcheanceAPlat>(
  echeances: readonly E[],
  aujourdhui: string,
): Array<JourDEcheancesLu<E>> {
  const origine = Date.parse(`${aujourdhui}T00:00:00Z`);
  const jours = new Map<string, JourDEcheancesLu<E>>();
  for (const e of echeances) {
    const faites = e.status === "fait";
    const enRetard = e.status === "en_retard";
    const cle = `${e.dueDate}|${e.tenantId}|${faites ? "faites" : enRetard ? "en_retard" : "a_faire"}`;
    const deja = jours.get(cle);
    if (deja) {
      deja.n += 1;
      deja.seule = null;
      continue;
    }
    jours.set(cle, {
      cle,
      dueDate: e.dueDate,
      tenantId: e.tenantId,
      n: 1,
      seule: e.label,
      jours: Math.round(
        (Date.parse(`${jourACompter(e, aujourdhui)}T00:00:00Z`) - origine) / 86_400_000,
      ),
      enRetard,
      faites,
      premiere: e,
    });
  }
  return [...jours.values()].sort(
    (x, y) =>
      x.dueDate.localeCompare(y.dueDate) ||
      x.tenantId.localeCompare(y.tenantId) ||
      Number(x.faites) - Number(y.faites),
  );
}

/** Les jours d'échéances non faites, le plus proche d'abord, au plus `combien`. */
export function echeancesParJour(
  echeances: readonly EcheanceAPlat[],
  aujourdhui: string,
  combien: number,
): JourDEcheances[] {
  return regrouperParJour(
    echeances.filter((e) => e.status !== "fait"),
    aujourdhui,
  ).slice(0, combien);
}

/**
 * Les tranches de l'écran des échéances. Une échéance déposée n'est plus à faire : ni « en
 * retard » (local, 24 novembre 2026 : la « Déclaration TCL — Déposée par votre comptable »
 * sous « En retard », et le compteur à 3 quand l'en-tête et l'accueil disaient 2), ni « dans
 * les 7 jours ». Elle va sous `deposees`, qui ne compte dans aucun compteur — comme l'accueil,
 * dont la prochaine échéance ignore les déposées. Les autres tranches suivent la date.
 */
export function tranchesDesEcheances<E extends EcheanceAPlat>(
  jours: ReadonlyArray<JourDEcheancesLu<E>>,
  aujourdhui: string,
): Record<"retard" | "semaine" | "mois" | "suite" | "deposees", Array<JourDEcheancesLu<E>>> {
  const t = { retard: [], semaine: [], mois: [], suite: [], deposees: [] } as Record<
    "retard" | "semaine" | "mois" | "suite" | "deposees",
    Array<JourDEcheancesLu<E>>
  >;
  for (const j of jours) {
    t[
      j.faites ? "deposees" : trancheDEcheance(jourACompter(j.premiere, aujourdhui), aujourdhui)
    ].push(j);
  }
  return t;
}
