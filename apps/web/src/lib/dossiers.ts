/**
 * Les sept dossiers — UNE règle pour la capture, l'accueil, la page Dossier,
 * la bibliothèque et la fiche.
 *
 * 25 octobre 2026, maquette validée par Wissem : « Achats, Ventes, Banque,
 * Tickets et reçus, Gouvernance, Fiscal et social, Autres — cohérent lors du
 * parcours de lecture ». Avant, l'accueil montrait une carte par TYPE et
 * seulement s'il avait des pièces ; la capture proposait six types qui
 * n'étaient pas ceux de l'accueil ; la bibliothèque appelait « dossier » une
 * catégorie de dépense.
 *
 * Tout vient du référentiel (`ref.dossiers`, `ref.document_types.dossier`) :
 * ces fonctions ne connaissent aucun code de dossier.
 */
import type { PieceLue } from "@malica/socle/ports/repositories";

import { moisLocal } from "@/lib/lisible";

export interface Dossier {
  code: string;
  libelle: string;
  teinte: string;
  periode: "mois" | "annee";
  typeParDefaut: string;
  /** Le dossier où se range une pièce sans type (« Je ne sais pas », rien de reconnu). */
  recoitLInconnu?: boolean;
  /** Le cabinet peut y déposer un document (« Fiscal et social », « Gouvernance »). */
  recoitLesDepots?: boolean;
}

export interface TypeRange {
  code: string;
  dossier: string;
  dossierSiVente: string | null;
  /** Le signe de ses montants dans un total : -1 retranche (un avoir). */
  signe?: 1 | -1;
  /** Proposé à la photo (le type par défaut de son dossier). */
  proposeALaCapture?: boolean;
  /** Proposé au second niveau du crayon, sous son dossier. */
  proposeEnCorrection?: boolean;
}

/**
 * Les types qu'un cabinet peut déposer dans le dossier d'un client : ceux qui ne portent pas
 * d'écriture, rangés dans un dossier qui reçoit les dépôts. La porte tient la même règle
 * (`public.document_deposer`).
 */
export function typesDeDepot<
  T extends { dossier: string; porteEcriture: boolean; etabliParMalica?: boolean },
>(dossiers: readonly Dossier[], types: readonly T[]): T[] {
  const recoivent = new Set(dossiers.filter((d) => d.recoitLesDepots).map((d) => d.code));
  return types.filter((t) => !t.porteEcriture && !t.etabliParMalica && recoivent.has(t.dossier));
}

/**
 * Les types d'un justificatif d'« Écriture libre » : la famille comptable dont l'issue admet une
 * écriture, proposée ou libre (facture, avoir,
 * ticket, relevé, note de frais…), où une écriture se saisit. La porte tient la même règle.
 */
export function typesASaisir<
  T extends { famille: string; issue: string; etabliParMalica?: boolean },
>(types: readonly T[]): T[] {
  return types.filter(
    (t) =>
      t.famille === "comptable" &&
      !t.etabliParMalica &&
      (t.issue === "proposee" || t.issue === "libre"),
  );
}

/**
 * Le type de la note justificative, que Malica établit quand une écriture n'a pas de justificatif
 * externe (décision du 14 décembre 2026, choix « A ») ; `null` si le référentiel n'en a pas.
 */
export function typeDeNote<T extends { etabliParMalica?: boolean }>(types: readonly T[]): T | null {
  return types.find((t) => t.etabliParMalica) ?? null;
}

type PieceTypee = Pick<PieceLue, "typeDeDocument" | "kind">;

/**
 * Le dossier d'une pièce : celui de son type ; pour un type qui change de
 * dossier selon le sens (un avoir émis), celui de la vente quand la lecture a
 * lu une vente. Sans type, le dossier qui reçoit l'inconnu quand l'appelant le
 * donne (« Je ne sais pas » se range dans « Autres », décision du 9 décembre
 * 2026) ; sinon aucun — jamais deviné.
 */
export function dossierDeLaPiece(
  p: PieceTypee,
  types: readonly TypeRange[],
  dossierDeLInconnu: string | null = null,
): string | null {
  const t = types.find((x) => x.code === p.typeDeDocument);
  if (!t) return p.typeDeDocument ? null : dossierDeLInconnu;
  return p.kind === "facture_vente" && t.dossierSiVente ? t.dossierSiVente : t.dossier;
}

/**
 * Les types précis d'un dossier, au second niveau du crayon : ceux que le
 * référentiel propose à la photo ou en correction et que ce dossier range (un
 * avoir ou un bon de livraison, des deux côtés). L'ordre est celui du
 * référentiel ; rien n'est écrit ici (fin de la liste `SOUS_TYPES`).
 */
function typesPrecisDuDossier<T extends TypeRange>(d: Dossier, types: readonly T[]): T[] {
  return types.filter(
    (x) =>
      (x.proposeALaCapture || x.proposeEnCorrection) &&
      (x.dossier === d.code || x.dossierSiVente === d.code),
  );
}

/** Une grille que le crayon propose, sous le type de document qui la range (`type_au_crayon`). */
export interface GrilleAuCrayon {
  grille: string;
  type: string;
}

/** Un choix du second niveau : un type, ou une grille précise de ce type. */
export interface ChoixPrecis<T extends TypeRange> {
  type: T;
  /** La grille précise (un chèque sous « Justificatif de paiement ») ; `null` : le type seul. */
  grille: string | null;
}

/**
 * Le second niveau du crayon, au plus précis (9 décembre 2026) : les types précis du dossier, et
 * un type que plusieurs grilles lisent s'ouvre sur elles — « Justificatif de paiement » devient
 * chèque, virement, lettre de change… ; « Contrat », CDI, CDD, bail… Un chèque ou une déclaration
 * en douane n'impriment pas de titre qui les distingue : c'est ici que la personne les désigne.
 */
export function choixPrecisDuDossier<T extends TypeRange>(
  d: Dossier,
  types: readonly T[],
  grilles: readonly GrilleAuCrayon[],
): ChoixPrecis<T>[] {
  return typesPrecisDuDossier(d, types).flatMap((type): ChoixPrecis<T>[] => {
    const siennes = grilles.filter((g) => g.type === type.code);
    return siennes.length > 1
      ? siennes.map((g) => ({ type, grille: g.grille }))
      : [{ type, grille: null }];
  });
}

/**
 * Le type qu'écrit le choix d'un dossier. À la capture : son type par défaut.
 * En correction : le type actuel s'il est déjà dans ce dossier — choisir le
 * dossier où la pièce se trouve ne doit pas effacer ce que la lecture a
 * précisé (un reçu de paiement reste un reçu de paiement).
 */
export function typePourLeDossier(
  d: Dossier,
  actuel: PieceTypee | null,
  types: readonly TypeRange[],
): string {
  const t = types.find((x) => x.code === actuel?.typeDeDocument);
  /*
   * Un type rangé selon le sens (un avoir) GARDE son type entre ses deux
   * dossiers : réécrire un avoir en « facture de vente » le ferait compter
   * comme une vente (revue du 25 octobre). Le sens se corrige à part.
   */
  if (t && (t.dossier === d.code || t.dossierSiVente === d.code)) return t.code;
  return d.typeParDefaut;
}

/**
 * Le mois d'une pièce (`AAAA-MM`) : celui de sa date quand la lecture en a
 * rendu une LISIBLE, sinon celui de la photo. Une date d'une autre forme ne
 * fait pas disparaître la pièce de toutes les cartes.
 */
export function moisDeLaPiece(p: Pick<PieceLue, "dateDocument" | "createdAt">): string {
  const lue = p.dateDocument && /^\d{4}-\d{2}-\d{2}/.test(p.dateDocument) ? p.dateDocument : null;
  // La photo est un instant : son mois se lit à l'heure du lecteur, comme le mois en cours.
  return lue ? lue.slice(0, 7) : moisLocal(new Date(p.createdAt));
}

/**
 * La période qu'une carte de dossier MONTRE : la plus récente qui a des
 * pièces, sans dépasser la période en cours ; la période en cours quand le
 * dossier est vide.
 *
 * 1er novembre 2026, Wissem : « Achats, Ventes dans la bibliothèque sont
 * vides, pourquoi ? ». La carte comptait le mois CALENDAIRE en cours, à la
 * date de la facture : le 1er du mois, et tant que les factures du mois
 * précédent arrivent, Achats et Ventes disaient « Aucune pièce » sur un
 * dossier plein. La carte et sa page lisent cette même règle.
 */
export function periodeMontree(
  pieces: ReadonlyArray<Pick<PieceLue, "dateDocument" | "createdAt">>,
  periode: Dossier["periode"],
  moisCourant: string,
): string {
  const cle = (mois: string) => (periode === "mois" ? mois : mois.slice(0, 4));
  const courante = cle(moisCourant);
  const passees = pieces.map((p) => cle(moisDeLaPiece(p))).filter((m) => m <= courante);
  return passees.length === 0 ? courante : passees.reduce((a, b) => (b > a ? b : a));
}

/**
 * Ce que l'en-tête d'un dossier dit de ses périodes (21 novembre 2026) : toute leur
 * étendue, pas la seule période déroulée — « Octobre » au-dessus d'un dossier qui tient
 * aussi novembre se lisait faux. L'année est nommée quand les deux bouts n'en partagent
 * pas une. `periodes` : les clés `AAAA-MM` (ou `AAAA`), dans n'importe quel ordre.
 */
export function etendueDesPeriodes(
  periodes: readonly string[],
  annuel: boolean,
  nom: (cle: string, avecAnnee: boolean) => string,
): string {
  if (periodes.length === 0) return "";
  const triees = [...periodes].sort();
  const ancienne = triees[0]!;
  const recente = triees[triees.length - 1]!;
  if (ancienne === recente) return nom(recente, false);
  const avecAnnee = !annuel && ancienne.slice(0, 4) !== recente.slice(0, 4);
  return `${nom(ancienne, avecAnnee)} – ${nom(recente, avecAnnee)}`;
}

/** La pièce tombe-t-elle dans la période montrée (`AAAA-MM` ou `AAAA`) ? */
export function dansLaPeriodeMontree(
  p: Pick<PieceLue, "dateDocument" | "createdAt">,
  montree: string,
): boolean {
  return moisDeLaPiece(p).startsWith(montree);
}
