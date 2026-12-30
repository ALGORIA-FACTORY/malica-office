/**
 * « Vos factures », rangées : filtrer, compter, grouper par année puis par mois (6 décembre 2026).
 *
 * Le CEO : une liste « bien rangée, classée et intuitive ». La plus récente devant ; une année
 * se titre avec son total TTC, un mois par un intertitre ; deux rangées de pilules filtrent :
 * l'état du paiement (toutes, à payer, payées) et la lecture (pas encore lues, envoyées).
 *
 * Rien n'est calculé qui ne soit déjà en base : l'état vient de `facturation.encours_v`, la
 * lecture de `piece_id`. Le total de l'année est une somme décimale EXACTE, à l'échelle des
 * montants eux-mêmes (aucune décimale de devise supposée, R4), et par devise : deux devises ne
 * s'additionnent jamais. Il est net des avoirs : un avoir est une ligne négative, qui suit la
 * facture qu'il corrige dans tous les filtres de paiement.
 */
import type { EtatDeFacture, FactureDuTitulaire } from "@malica/socle/ports/repositories";
import { sommeDecimale } from "@malica/socle/somme-decimale";

export type FiltreDePaiement = "toutes" | "a_payer" | "payees";
export type FiltreDeLecture = "non_lues" | "envoyees";

/** Ce qui reste à payer : la même règle que le bouton « Payer » de la ligne. */
const DUES: ReadonlySet<EtatDeFacture> = new Set(["a_echoir", "en_retard", "partielle"]);

export const estAPayer = (f: Pick<FactureDuTitulaire, "etat">): boolean =>
  f.etat !== null && DUES.has(f.etat);

/** Un avoir n'a pas d'état à lui : il se range avec la facture qu'il corrige. */
function facturesParPaiement(
  factures: readonly FactureDuTitulaire[],
  filtre: FiltreDePaiement,
): FactureDuTitulaire[] {
  if (filtre === "toutes") return [...factures];
  const garde = (f: FactureDuTitulaire) =>
    filtre === "a_payer" ? estAPayer(f) : f.etat === "payee";
  const retenues = new Set(factures.filter(garde).map((f) => f.facture_id));
  return factures.filter((f) => retenues.has(f.avoir_de ?? f.facture_id));
}

function retenueParLecture(f: FactureDuTitulaire, filtre: FiltreDeLecture | null): boolean {
  if (filtre === "envoyees") return f.piece_id !== null;
  if (filtre === "non_lues") return f.piece_id === null;
  return true;
}

/** Les compteurs des pilules : chaque rangée compte dans ce que l'autre rangée retient. */
export function compterLesFactures(
  factures: readonly FactureDuTitulaire[],
  paiement: FiltreDePaiement,
  lecture: FiltreDeLecture | null,
): Record<FiltreDePaiement | FiltreDeLecture, number> {
  const parLecture = factures.filter((f) => retenueParLecture(f, lecture));
  const compterParPaiement = (filtre: FiltreDePaiement) =>
    facturesParPaiement(factures, filtre).filter((f) => retenueParLecture(f, lecture)).length;
  const parPaiement = facturesParPaiement(factures, paiement);
  return {
    toutes: parLecture.length,
    a_payer: compterParPaiement("a_payer"),
    payees: compterParPaiement("payees"),
    non_lues: parPaiement.filter((f) => f.piece_id === null).length,
    envoyees: parPaiement.filter((f) => f.piece_id !== null).length,
  };
}

interface TotalParDevise {
  devise: string;
  total: string;
}

interface MoisDeFactures {
  /** `AAAA-MM`. */
  mois: string;
  factures: FactureDuTitulaire[];
}

export interface AnneeDeFactures {
  /** `AAAA`. */
  annee: string;
  totaux: TotalParDevise[];
  mois: MoisDeFactures[];
}

/** Les décimales que portent les montants eux-mêmes : la somme ne perd ni n'invente rien. */
function echelle(valeurs: readonly string[]): number {
  return Math.max(0, ...valeurs.map((v) => v.split(".")[1]?.length ?? 0));
}

function totauxParDevise(factures: readonly FactureDuTitulaire[]): TotalParDevise[] {
  const parDevise = new Map<string, string[]>();
  for (const f of factures)
    parDevise.set(f.devise, [...(parDevise.get(f.devise) ?? []), f.montant_ttc]);
  return [...parDevise].map(([devise, valeurs]) => ({
    devise,
    total: sommeDecimale(valeurs, echelle(valeurs)),
  }));
}

/** Les factures retenues, de la plus récente à la plus ancienne, par année puis par mois. */
export function rangerLesFactures(
  factures: readonly FactureDuTitulaire[],
  paiement: FiltreDePaiement,
  lecture: FiltreDeLecture | null,
): AnneeDeFactures[] {
  const retenues = facturesParPaiement(factures, paiement)
    .filter((f) => retenueParLecture(f, lecture))
    .sort((a, b) =>
      a.periode === b.periode
        ? b.emise_le.localeCompare(a.emise_le) || b.numero.localeCompare(a.numero)
        : b.periode.localeCompare(a.periode),
    );
  const annees: AnneeDeFactures[] = [];
  for (const f of retenues) {
    const annee = f.periode.slice(0, 4);
    const mois = f.periode.slice(0, 7);
    let a = annees.at(-1);
    if (a?.annee !== annee) {
      a = { annee, totaux: [], mois: [] };
      annees.push(a);
    }
    let m = a.mois.at(-1);
    if (m?.mois !== mois) {
      m = { mois, factures: [] };
      a.mois.push(m);
    }
    m.factures.push(f);
  }
  for (const a of annees) a.totaux = totauxParDevise(a.mois.flatMap((m) => m.factures));
  return annees;
}
