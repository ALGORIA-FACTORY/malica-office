/**
 * Un nom imprimé sous le repère du client est celui du client — fonction pure.
 *
 * ================================================================= POURQUOI
 *
 * Recette du 27 novembre 2026, OCR-43 : sur un achat arabe manuscrit dont le
 * fournisseur n'a pas été lu, le nom de la société — imprimé sur la ligne du
 * CLIENT, après « السيد » — a été désigné comme émetteur, et la pièce est sortie
 * « vente ». Émetteur = le dossier, sens = vente : cohérent dans son inversion,
 * donc invisible à tout contrôle qui ne regarde que les valeurs.
 *
 * Ce qui le trahit est la PAGE : le nom suit le repère du client, sur sa ligne.
 * Les repères sont ceux de la grille `facture` en base (`ref.grille_champs`,
 * champs du client) — rien n'en est écrit ici (R4). Une ligne se lit dans les
 * deux sens : le repère arabe est à DROITE du nom, le repère français à gauche.
 *
 * La règle est volontairement étroite : même ligne imprimée, repère complet
 * (« Clientèle » n'est pas « Client »), le nom désigné jamais lui-même le
 * repère. Quand elle se déclenche, le sens est DEMANDÉ ; elle ne retourne
 * jamais une pièce d'un côté à l'autre, ce serait un second jugement au jugé.
 */
import { TOLERANCE_DE_LIGNE } from "./recoller-les-milliers.ts";
import type { PageToken, TokenRef } from "./token-plan.ts";

/** Les plus longs repères du pack tiennent en trois mots (« Bon pour accord »). */
const MOTS_D_UN_REPERE_MAX = 3;

const normaliser = (texte: string): string =>
  texte
    .normalize("NFKC")
    .toLocaleLowerCase("fr")
    .replace(/[\s:：،;.]+$/u, "")
    .replace(/^[\s:：،;.]+/u, "")
    .replace(/\s+/gu, " ");

/**
 * Le repère du client qui précède le nom cité, sur sa ligne imprimée ; null s'il
 * n'y en a pas.
 */
export function nomSousUnRepereDuClient(
  tokens: readonly PageToken[],
  nom: TokenRef,
  reperes: readonly string[],
): string | null {
  const fin = typeof nom.ordinalEnd === "number" ? nom.ordinalEnd : nom.ordinal;
  const cites = tokens.filter(
    (t) => t.page === nom.page && t.ordinal >= nom.ordinal && t.ordinal <= fin,
  );
  const premier = cites[0];
  if (!premier) return null;
  const connus = new Map(reperes.map((r) => [normaliser(r), r] as const).filter(([k]) => k !== ""));
  if (connus.size === 0) return null;

  const ligne = tokens
    .filter(
      (t) =>
        t.page === nom.page &&
        !cites.includes(t) &&
        Math.abs(t.y0 - premier.y0) <= TOLERANCE_DE_LIGNE,
    )
    .sort((a, b) => a.x0 - b.x0);

  // Chaque fenêtre de mots contigus de la ligne, lue dans un sens puis dans l'autre.
  for (const sens of [ligne, [...ligne].reverse()]) {
    for (let i = 0; i < sens.length; i++) {
      for (let n = 1; n <= MOTS_D_UN_REPERE_MAX && i + n <= sens.length; n++) {
        const lu = normaliser(
          sens
            .slice(i, i + n)
            .map((t) => t.text)
            .join(" "),
        );
        const repere = connus.get(lu);
        if (repere !== undefined) return repere;
      }
    }
  }
  return null;
}

/** Un champ de la grille, tel que le contexte du sudoku le porte. */
interface ChampDeGrille {
  readonly role?: string | null;
  readonly reperes_fr: readonly string[];
  readonly reperes_ar: readonly string[];
}

/** Les deux camps d'une pièce, tels que la grille `facture` les nomme (`ref.grille_champs.role`). */
const CAMP_DU_CLIENT = "client";
const CAMP_DU_FOURNISSEUR = "fournisseur";

/**
 * Les repères qui NOMMENT le client sans ambiguïté : ceux des champs du camp du
 * client, moins ceux que les champs du fournisseur emploient aussi (« Société »,
 * « Matricule fiscal », « Adresse » s'impriment des deux côtés). Lus de la
 * grille en base : une grille qui change, et ils changent avec elle.
 */
export function reperesQuiNommentLeClient(champs: readonly ChampDeGrille[]): string[] {
  const reperes = (c: ChampDeGrille) => [...c.reperes_fr, ...c.reperes_ar];
  const duFournisseur = new Set(
    champs
      .filter((c) => c.role === CAMP_DU_FOURNISSEUR)
      .flatMap(reperes)
      .map(normaliser),
  );
  const vus = new Set<string>();
  const sortie: string[] = [];
  for (const repere of champs.filter((c) => c.role === CAMP_DU_CLIENT).flatMap(reperes)) {
    const cle = normaliser(repere);
    if (cle === "" || duFournisseur.has(cle) || vus.has(cle)) continue;
    vus.add(cle);
    sortie.push(repere);
  }
  return sortie;
}
