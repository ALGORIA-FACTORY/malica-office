/**
 * Ce que la revue montre d'une pièce qui n'est pas une facture (maquette des chemises, approuvée le
 * 24 décembre 2026) : ses champs, ce qui reste à compléter, et son titre. Tout vient de la vue de la
 * lecture (`capture.vueDeLaLecture`) ; aucun type de document n'est nommé ici.
 */
import type { ValeurDeLaVue, VueDeLaLecture } from "@malica/socle/vue-de-la-lecture";

import {
  montantAVerifier,
  rendreLaValeur,
  teteDeLaFamille,
  type MiseEnForme,
} from "@/lib/ecran-de-la-famille";

/** Les groupes du résumé qui situent la pièce : pour un relevé, son compte. */
const GROUPES_DE_TETE: ReadonlySet<string> = new Set(["titre", "sous_titre"]);

/** Un relevé : la vue porte des soldes à fermer. */
export const estUnReleve = (vue: VueDeLaLecture): boolean => Boolean(vue.calcul);

/** Non lue, ou un montant que rien n'établit : la personne la regarde sur la pièce. */
export const resteACompleter = (x: ValeurDeLaVue): boolean =>
  x.valeur === null || montantAVerifier(x);

/** Un champ que deux groupes montrent (le quorum d'un PV) ne se dit qu'une fois. */
function sansRepetition(valeurs: readonly ValeurDeLaVue[]): ValeurDeLaVue[] {
  const vus = new Set<string>();
  return valeurs.filter((x) => {
    const cle = x.champ ?? x.role;
    if (vus.has(cle)) return false;
    vus.add(cle);
    return true;
  });
}

const tousLesChamps = (vue: VueDeLaLecture) =>
  sansRepetition(vue.groupes.flatMap((g) => g.valeurs));

export const valeurDuRole = (vue: VueDeLaLecture, role: string): ValeurDeLaVue | null =>
  tousLesChamps(vue).find((x) => x.role === role) ?? null;

/** Les cartes de champs, dans l'ordre de l'écran. */
export function cartesDeChamps(vue: VueDeLaLecture): {
  /** Le compte d'un relevé ; tous les champs d'une autre pièce. */
  tete: ValeurDeLaVue[];
  /** Les soldes d'un relevé, et ses totaux quand la pièce les imprime. */
  soldes: ValeurDeLaVue[];
  /** Les autres groupes d'un relevé (les frais), dès qu'une valeur y est lue. */
  autres: { code: string; valeurs: ValeurDeLaVue[] }[];
} {
  if (!estUnReleve(vue)) return { tete: tousLesChamps(vue), soldes: [], autres: [] };
  const deTete = vue.groupes.filter((g) => GROUPES_DE_TETE.has(g.code));
  const desSoldes = vue.groupes.filter((g) => g.valeurs.some((x) => x.role === "solde_final"));
  return {
    tete: sansRepetition(deTete.flatMap((g) => g.valeurs)),
    soldes: desSoldes
      .flatMap((g) => g.valeurs)
      .filter((x) => x.role.startsWith("solde_") || x.valeur !== null),
    autres: vue.groupes
      .filter((g) => !GROUPES_DE_TETE.has(g.code) && !desSoldes.includes(g))
      .map((g) => ({ code: g.code, valeurs: g.valeurs.filter((x) => x.valeur !== null) }))
      .filter((g) => g.valeurs.length > 0),
  };
}

/** Tout ce que la pièce devait dire est lu ; un relevé se juge à ses soldes, pas ici. */
export const toutEstRenseigne = (vue: VueDeLaLecture): boolean =>
  !tousLesChamps(vue).some(resteACompleter);

/**
 * Le titre de la revue : la banque et sa période pour un relevé, ce que la grille compose pour une
 * autre pièce (« Assemblée du… »), sinon le nom de son type. Jamais le nom du client ni un montant.
 */
export function titreDeLaChemise(
  vue: VueDeLaLecture,
  mise: MiseEnForme,
  type: string | null,
): { titre: string | null; suite: string | null } {
  const dire = (role: string) => {
    const x = valeurDuRole(vue, role);
    return x ? rendreLaValeur(x, mise) : null;
  };
  if (estUnReleve(vue)) {
    const banque = dire("banque");
    const [du, au] = [dire("du"), dire("au")];
    const suite = [
      banque ? type : null,
      du && au ? mise.t("cab.revue.periode", { du, au }) : (du ?? au),
    ].filter(Boolean);
    return { titre: banque ?? type, suite: suite.join(" · ") || null };
  }
  const tete = teteDeLaFamille(vue, mise);
  const suite = [tete.titre ? type : null, tete.sous].filter(Boolean);
  return { titre: tete.titre ?? type, suite: suite.join(" · ") || null };
}
