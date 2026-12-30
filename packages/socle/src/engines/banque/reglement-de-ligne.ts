/**
 * Le règlement qu'une ligne de relevé éteint — désignation déterministe.
 *
 * Recette du 11 novembre 2026 : « VIR PAPETERIE EL AMEN FA-2026-1111
 * −358,000 » ne proposait qu'« Ignorer », alors que la facture d'achat de
 * 358,000 attendait son règlement. Le rapprochement ne regardait que les
 * écritures déjà passées au compte de banque : un paiement pas encore inscrit
 * n'avait aucun vis-à-vis.
 *
 * Ce moteur désigne, pour une ligne sans vis-à-vis, la FACTURE OUVERTE qu'elle
 * règle. Il ne compose pas l'écriture : le règlement s'inscrit par le chemin
 * qui existe déjà (`construireReglement`, comptes lus au rôle et au
 * paramétrage de la comptabilité — R4, R10). Aucun modèle ne décide (R3).
 *
 *   - le SENS : une sortie règle une facture d'achat, une entrée une facture
 *     de vente ; l'argent d'un avoir va à l'inverse, et son sens est déjà dit ;
 *   - le MONTANT : exactement le reste dû, sans tolérance — un écart est une
 *     autre opération (escompte, frais) que l'expert inscrit lui-même ;
 *   - la RÉFÉRENCE : le numéro de la facture lu dans le libellé ou la
 *     référence de la ligne départage ;
 *   - aucune facture n'est proposée à deux lignes, aucune ligne ne reçoit une
 *     proposition ambiguë : dans le doute, rien n'est proposé.
 */
import { D, toFixedStr } from "../../domain/decimal.ts";
import type { BankLine } from "../../contracts/rapprochement.v1.ts";
import type { SensDeLaPiece } from "../../sens-de-la-piece.ts";

/** Une facture à régler, ou un avoir à rembourser, dont le règlement n'est pas entièrement inscrit. */
export interface FactureOuverte {
  pieceId: string;
  /** Le règlement que la société a déclaré et que personne n'a inscrit ; `null` : la dette nue. */
  paiementId: string | null;
  /** Où va l'argent : il sort comme pour un achat, ou entre comme pour une vente. */
  sens: SensDeLaPiece;
  /** Vrai : un avoir, que l'autre partie rembourse ou que la société rend. */
  avoir?: boolean;
  /** Ce qui reste dû, dans la devise du dossier. */
  reste: string;
  /** Ce qui reste dû dans la devise de la facture, quand elle n'est pas celle du dossier. */
  resteEnDevise?: string;
  /** La devise de la facture : une autre que celle du compte se règle depuis la pièce. */
  devise: string;
  /**
   * Le compte du tiers que l'écriture de la facture porte, et que son
   * règlement solde. `null` quand il n'est pas univoque : rien ne se propose.
   */
  compteTiers: string | null;
  /** Le numéro de la facture, tel que lu. */
  reference: string | null;
  tiers: string | null;
  date: string;
  /**
   * La facture atteint un seuil de retenue à la source : son règlement attend que la comptabilité
   * dise si une retenue a été opérée.
   */
  retenueAConfirmer: boolean;
  /** Les comptes que l'écriture de la facture porte en face du tiers : sa charge, ou son produit. */
  comptes: readonly string[];
}

/**
 * Les factures telles qu'un compte bancaire les règle : un compte en devise ne paie que les factures
 * de sa devise, au reste dû dans cette devise.
 */
export function facturesDuCompte(
  factures: readonly FactureOuverte[],
  devise: string,
  deviseDuDossier: string,
): readonly FactureOuverte[] {
  if (devise === deviseDuDossier) return factures;
  return factures
    .filter((f) => f.devise === devise)
    .map((f) => ({ ...f, reste: f.resteEnDevise ?? f.reste }));
}

/** Ce qu'une ligne éteint une seule fois : un règlement déclaré, ou le reste d'une facture. */
export const cleDeLaFacture = (f: Pick<FactureOuverte, "pieceId" | "paiementId">): string =>
  f.paiementId ?? f.pieceId;

export interface ReglementPropose {
  ligneId: string;
  facture: FactureOuverte;
  /** Le numéro de la facture figure sur la ligne. */
  referenceExacte: boolean;
}

function normaliser(texte: string | null): string {
  return (texte ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Le texte cite-t-il la référence ENTIÈRE ? La ponctuation entre ses signes
 * est libre (« FA-2026-1111 », « FA 2026 1111 »), mais elle ne se prolonge ni
 * avant ni après par une lettre ou un chiffre : « FA-10 » ne cite pas « FA-1 »
 * (revue de #361 — par sous-chaîne, deux factures étaient reconnues, et rien
 * n'était proposé).
 */
export function citeLaReference(texte: string, reference: string | null): boolean {
  const signes = [...normaliser(reference)];
  if (signes.length === 0) return false;
  const motif = new RegExp(`(?<![A-Z0-9])${signes.join("[^A-Z0-9]*")}(?![A-Z0-9])`);
  return motif.test(texte.toUpperCase());
}

/** La facture que chaque ligne règle, quand une seule le peut. */
export function reglementsDesLignes(
  lignes: readonly BankLine[],
  factures: readonly FactureOuverte[],
): ReglementPropose[] {
  const candidates = (l: BankLine) => {
    const montant = D(l.montant);
    if (montant.isZero()) return [];
    const sens: SensDeLaPiece = montant.isNegative() ? "facture_achat" : "facture_vente";
    return factures.filter(
      (f) => f.compteTiers !== null && f.sens === sens && D(f.reste).eq(montant.abs()),
    );
  };
  const citee = (l: BankLine, f: FactureOuverte) =>
    citeLaReference(`${l.label} ${l.reference ?? ""}`, f.reference);

  const parLigne = new Map<string, ReglementPropose>();
  const prises = new Map<string, number>();
  const retenir = (l: BankLine, f: FactureOuverte, referenceExacte: boolean) => {
    parLigne.set(l.id, { ligneId: l.id, facture: f, referenceExacte });
    prises.set(cleDeLaFacture(f), (prises.get(cleDeLaFacture(f)) ?? 0) + 1);
  };

  // D'abord la référence : la facture que la ligne nomme.
  for (const l of lignes) {
    const nommees = candidates(l).filter((f) => citee(l, f));
    if (nommees.length === 1) retenir(l, nommees[0]!, true);
  }
  // Puis le montant seul, quand une seule facture non nommée le porte.
  const nommees = new Set(prises.keys());
  for (const l of lignes) {
    if (parLigne.has(l.id)) continue;
    const libres = candidates(l).filter((f) => !nommees.has(cleDeLaFacture(f)));
    if (libres.length === 1) retenir(l, libres[0]!, false);
  }
  // Une facture désignée par deux lignes n'est proposée à aucune.
  return lignes.flatMap((l) => {
    const p = parLigne.get(l.id);
    return p && prises.get(cleDeLaFacture(p.facture)) === 1 ? [p] : [];
  });
}

/**
 * Les factures ouvertes que l'écriture d'une ligne inscrirait une seconde fois. Une ligne qui sort
 * pour un loyer, une facture d'électricité ou une prime déjà inscrits ne va pas en charge : la
 * facture attend son règlement, au net de sa retenue ou pour un montant arrondi.
 *
 * Une facture du même sens compte quand elle porte le même compte de charge, ou un de ses
 * sous-comptes ; quand la ligne nomme son tiers ou son numéro ; quand elle a le montant de la ligne.
 */
export function facturesQueLaLigneRegle(
  ligne: Pick<BankLine, "montant" | "label" | "reference">,
  comptes: readonly string[],
  factures: readonly FactureOuverte[],
): FactureOuverte[] {
  const montant = D(ligne.montant);
  const sens: SensDeLaPiece = montant.isNegative() ? "facture_achat" : "facture_vente";
  const texte = `${ligne.label} ${ligne.reference ?? ""}`;
  const parent = (a: string, b: string) =>
    a !== "" && b !== "" && (a.startsWith(b) || b.startsWith(a));
  return factures.filter(
    (f) =>
      f.sens === sens &&
      (f.comptes.some((x) => comptes.some((c) => parent(c, x))) ||
        citeLaReference(texte, f.tiers) ||
        citeLaReference(texte, f.reference) ||
        D(f.reste).eq(montant.abs())),
  );
}

/** Un règlement à inscrire depuis une ligne : sa facture, et ce qu'elle en reçoit. */
export interface PartDeLaLigne {
  pieceId: string;
  paiementId: string | null;
  montant: string;
}

/**
 * Le montant d'une ligne réparti sur les factures cochées, dans leur ordre : chacune reçoit son
 * reste dû, la dernière ce qui reste de la ligne. `reste` non nul : les factures ne font pas la
 * ligne, et rien ne s'inscrit (un trop-payé se refuse). `null` : une facture de trop, ou un
 * règlement déclaré que la ligne ne couvre pas entier.
 */
export function repartirSurFactures(
  montant: string,
  factures: ReadonlyArray<Pick<FactureOuverte, "pieceId" | "paiementId" | "reste">>,
  decimales: number,
): { reglements: PartDeLaLigne[]; reste: string } | null {
  let reste = D(montant).abs();
  const reglements: PartDeLaLigne[] = [];
  for (const { pieceId, paiementId, reste: du } of factures) {
    const part = D(du).lt(reste) ? D(du) : reste;
    if (part.isZero() || (paiementId && part.lt(D(du)))) return null;
    reglements.push({ pieceId, paiementId, montant: toFixedStr(part, decimales) });
    reste = reste.minus(part);
  }
  return { reglements, reste: toFixedStr(reste, decimales) };
}
