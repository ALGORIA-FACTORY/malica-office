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

/** L'écart horizontal entre deux boîtes : 0 quand elles se recouvrent. */
const ecart = (
  a: { readonly x0: number; readonly x1: number },
  b: { readonly x0: number; readonly x1: number },
): number => Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1));

/**
 * Le repère du client qui étiquette le nom cité, sur sa ligne imprimée ; null s'il
 * n'y en a pas.
 *
 * UN REPÈRE NOMME LE TEXTE LE PLUS PROCHE DE LUI, PAS TOUT TEXTE DE LA LIGNE
 * (rejeu OCR réel, 2 décembre 2026, norvaline/014). Une facture à deux colonnes
 * imprime sur une même ligne le fournisseur à gauche, puis « Client: » et son
 * jumeau arabe collés au nom du client, à droite. Le premier jet cherchait un
 * repère n'importe où sur la ligne : le nom du fournisseur, à gauche, en était
 * « étiqueté » et perdait son rôle d'émetteur — et la pièce, son sens.
 *
 * Un repère trouvé étiquette le nom cité quand celui-ci est, de tous les textes
 * de la ligne qui ne sont pas eux-mêmes des repères, le plus proche de lui. À
 * égalité de distance le nom reste refusé : la règle ne relâche rien dans le doute.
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
  const boiteDuNom = {
    x0: Math.min(...cites.map((t) => t.x0)),
    x1: Math.max(...cites.map((t) => t.x1)),
  };

  // Chaque fenêtre de mots contigus de la ligne, lue dans un sens puis dans l'autre.
  const fenetres: Array<{ repere: string; jetons: readonly PageToken[] }> = [];
  for (const sens of [ligne, [...ligne].reverse()]) {
    for (let i = 0; i < sens.length; i++) {
      for (let n = 1; n <= MOTS_D_UN_REPERE_MAX && i + n <= sens.length; n++) {
        const jetons = sens.slice(i, i + n);
        const repere = connus.get(normaliser(jetons.map((t) => t.text).join(" ")));
        if (repere !== undefined) fenetres.push({ repere, jetons });
      }
    }
  }
  if (fenetres.length === 0) return null;

  // Les textes de la ligne qui ne sont pas des repères : ce que les repères étiquettent.
  const dansUnRepere = new Set(fenetres.flatMap((f) => f.jetons));
  const valeurs = ligne.filter((t) => !dansUnRepere.has(t));
  for (const { repere, jetons } of fenetres) {
    const boite = {
      x0: Math.min(...jetons.map((t) => t.x0)),
      x1: Math.max(...jetons.map((t) => t.x1)),
    };
    const duNom = ecart(boite, boiteDuNom);
    const desAutres = Math.min(Infinity, ...valeurs.map((t) => ecart(boite, t)));
    if (duNom <= desAutres) return repere;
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
