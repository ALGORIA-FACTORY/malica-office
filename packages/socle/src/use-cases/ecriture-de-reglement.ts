/**
 * L'écriture d'un règlement : ce que le moyen de paiement engage vraiment.
 *
 * ================================================= LE DÉFAUT QUI L'A FAIT NAÎTRE
 *
 * 13 octobre 2026. Le dirigeant : « l'écriture comptable et le rapprochement
 * dépendent énormément du moyen de paiement ». Il a raison deux fois, et le
 * produit ne tenait ni l'une ni l'autre.
 *
 * Le référentiel portait pourtant déjà le compte de trésorerie de chaque
 * moyen — 54 Caisse pour les espèces, 532 Banques pour le chèque, la carte et
 * le virement, 403 Effets à payer pour la traite, chacun avec sa référence au
 * Système Comptable des Entreprises. Vérifié le 13 octobre :
 * `tresorerie_account` n'était lu par AUCUN code de production. L'expert
 * lisait le moyen à l'écran et choisissait le compte à la main.
 *
 * C'est le motif récurrent de ce dépôt — l'outil construit, le consommateur
 * absent — et il tombait ici sur la moitié de la promesse faite au cabinet.
 *
 * ================================================= CE QUE CETTE ÉCRITURE DIT
 *
 * La facture constate une dette ; le règlement l'éteint. Ce sont DEUX faits,
 * à deux dates, et les confondre est l'erreur qui empêche tout rapprochement
 * bancaire — une facture de septembre payée en octobre touche la trésorerie
 * en octobre, pas en septembre.
 *
 *   Achat   : débit 401 fournisseur   / crédit trésorerie (54, 532, 403)
 *   Vente   : débit trésorerie        / crédit 411 client
 *
 * Le compte du tiers vient de `counterparty_account`, celui de la trésorerie
 * de `tresorerie_account`, et le journal de `journal_code` — tous trois du
 * pack, datés, surchargeables. R4 : aucun numéro de compte n'est écrit ici.
 *
 * ========================================================= CE QU'ELLE REFUSE
 *
 * Un règlement sans montant, sans date, ou dont le moyen n'ouvre aucun compte
 * de trésorerie — « pas encore payé » en est un, et c'est précisément pour
 * cela qu'il n'a pas de compte. Refuser est la seule réponse juste : une
 * écriture déséquilibrée ou posée sur un compte deviné est pire qu'une
 * écriture absente.
 *
 * R1 : ce module ne connaît ni la base, ni le réseau, ni le modèle. Il reçoit
 * des valeurs et rend des valeurs.
 */
import { D } from "../domain/decimal.ts";
import { enUnitesExactes, sommeDecimale } from "../somme-decimale.ts";

/** Le sens que le moteur sait traiter. Le reste n'y entre pas. */
export type SensDuReglement = "facture_achat" | "facture_vente";

export interface EntreeReglement {
  /** Le sens de la pièce réglée. */
  sens: SensDuReglement;
  /** Le montant réglé, tel que le Socle le rend — jamais recalculé ici. */
  montant: string;
  devise: string;
  decimales: number;
  /** La date du règlement, déclarée. C'est elle qui date l'écriture. */
  payeLe: string;
  /** Le libellé du moyen, tel que le pack le traduit : « Chèque », « Espèces ». */
  moyenLibelle: string;
  /** Le compte de trésorerie du moyen, du pack. */
  tresorerieAccount: string;
  /** Le journal du moyen, du pack : caisse, banque, effets. */
  journalCode: string;
  /** Le compte du tiers, du pack : 401 à l'achat, 411 à la vente. */
  counterpartyAccount: string;
  /** Le tiers, pour le libellé — jamais pour un compte. */
  tiers: string | null;
  /** La référence du règlement : numéro de chèque, de traite, du virement. */
  reference: string | null;
  /** La référence de la pièce réglée, pour relier les deux écritures. */
  referencePiece: string | null;
  /**
   * La retenue à la source CONSTATÉE (`constaterLaRetenue`), quand il y en a
   * une. Le montant réglé reste le net ; la dette du tiers s'éteint pour net
   * plus retenue, et la retenue va au compte que le pack lie au rôle — opérée
   * à l'achat (432 au paramétrage tunisien), subie à la vente.
   */
  retenue?: { montant: string; compte: string; libelle: string } | null;
  /**
   * Les retenues constatées, quand il y en a plusieurs : un payeur public
   * retient l'impôt ET une part de la TVA (20 octobre 2026). Prime sur
   * `retenue` quand les deux sont donnés.
   */
  retenues?: Array<{ montant: string; compte: string; libelle: string }>;
  /**
   * Un règlement en devise, dans les livres du dossier (25 décembre 2026) : `montant` est l'argent
   * au cours du règlement, `dette` ce qu'il éteint au cours de la facture. L'écart est une perte
   * ou un gain de change, au compte que le référentiel lie à chacun. Aucune retenue ne s'y mêle.
   */
  change?: {
    dette: string;
    comptePerte: string;
    compteGain: string;
    libellePerte: string;
    libelleGain: string;
    /** Ce que la ligne de trésorerie garde de sa conversion. */
    origine: OrigineEnDevise;
  } | null;
}

/** D'où vient un montant converti : la devise, le montant, et le cours appliqué. */
export interface OrigineEnDevise {
  devise_origine: string;
  montant_origine: string;
  taux_de_change: string;
  cours_id: string;
}

export interface LigneDeReglement extends Partial<OrigineEnDevise> {
  account_code: string;
  libelle: string;
  debit: string;
  credit: string;
}

export interface EcritureDeReglement {
  journal: string;
  dateEcriture: string;
  devise: string;
  libelle: string;
  lignes: LigneDeReglement[];
}

/** Ce qui manque pour qu'un règlement s'écrive. Jamais un message seul. */
export class ReglementIncomplet extends Error {
  /**
   * Ce qui manque, nommé.
   *
   * Déclaré ici et non en propriété de paramètre : `--experimental-strip-types`
   * retire les types sans les compiler, et ne sait pas construire le champ
   * qu'une propriété de paramètre sous-entend.
   */
  readonly manque: string;

  constructor(manque: string) {
    super(`Le règlement ne peut pas s'écrire : ${manque}.`);
    this.name = "ReglementIncomplet";
    this.manque = manque;
  }
}

function montantPositif(montant: string): boolean {
  return /^\d+(\.\d+)?$/.test(montant) && D(montant).isFinite() && D(montant).gt(0);
}

/**
 * Composer le libellé d'un règlement.
 *
 * Il porte la nature, le tiers, le moyen et la référence — ce qu'un
 * rapprochement bancaire cherche, et dans cet ordre. Deux règlements du même
 * fournisseur le même mois doivent rester discernables en balance.
 */
function composerLibelle(e: EntreeReglement): string {
  const nature = e.sens === "facture_achat" ? "Règlement fournisseur" : "Encaissement client";
  const morceaux = [nature];
  if (e.tiers !== null && e.tiers.trim() !== "") morceaux.push(e.tiers.trim());
  morceaux.push(e.moyenLibelle);
  if (e.reference !== null && e.reference.trim() !== "") morceaux.push(`n° ${e.reference.trim()}`);
  if (e.referencePiece !== null && e.referencePiece.trim() !== "")
    morceaux.push(`sur ${e.referencePiece.trim()}`);
  return morceaux.join(" · ");
}

/**
 * L'écriture du règlement, ou un refus motivé.
 *
 * Deux lignes, trois quand une retenue à la source a été CONSTATÉE : un
 * règlement éteint une dette, il ne la ventile pas. La TVA a été traitée par
 * l'écriture de la facture, et la reprendre ici la compterait deux fois. La
 * retenue n'est pas une ventilation : c'est la part du prix payée à l'État au
 * lieu du tiers (19 octobre 2026).
 */
export function construireReglement(e: EntreeReglement): EcritureDeReglement {
  if (!Number.isInteger(e.decimales) || e.decimales < 0)
    throw new ReglementIncomplet("la précision de la devise manque au paramétrage");
  const exact = (valeur: string): string => {
    try {
      enUnitesExactes(valeur, e.decimales);
    } catch {
      throw new ReglementIncomplet("un montant dépasse la précision de la devise");
    }
    return sommeDecimale([valeur], e.decimales);
  };
  const zero = D(0).toFixed(e.decimales);
  if (!montantPositif(e.montant)) throw new ReglementIncomplet("aucun montant n'a été réglé");
  if (e.payeLe.trim() === "")
    throw new ReglementIncomplet("la date du règlement n'est pas renseignée");
  if (e.tresorerieAccount.trim() === "")
    throw new ReglementIncomplet("ce moyen de paiement n'ouvre aucun compte de trésorerie");
  if (e.journalCode.trim() === "")
    throw new ReglementIncomplet("ce moyen de paiement n'a pas de journal au paramétrage");
  if (e.counterpartyAccount.trim() === "")
    throw new ReglementIncomplet("le compte du tiers n'est pas au paramétrage");

  // Le montant tel qu'il est rendu, normalisé une seule fois — et jamais
  // recalculé : il vient du Socle, qui l'a déjà tranché.
  const montant = exact(e.montant);
  const libelle = composerLibelle(e);

  // Une retenue (19 octobre) ou plusieurs (20 octobre : impôt ET TVA retenus
  // par un payeur public).
  const rs = e.retenues ?? (e.retenue ? [e.retenue] : []);
  for (const r of rs) {
    if (!montantPositif(r.montant))
      throw new ReglementIncomplet("le montant de retenue est invalide");
    if (r.compte.trim() === "")
      throw new ReglementIncomplet(
        `le compte de la retenue « ${r.libelle} » n'est pas au paramétrage`,
      );
  }
  // La dette éteinte : le net réglé, plus les retenues.
  const eteint = sommeDecimale([e.montant, ...rs.map((r) => exact(r.montant))], e.decimales);

  if (e.change) return ecritureEnDevise(e, e.change, { exact, zero, montant, libelle });

  const tresorerie: LigneDeReglement = {
    account_code: e.tresorerieAccount,
    libelle: e.moyenLibelle,
    debit: e.sens === "facture_vente" ? montant : zero,
    credit: e.sens === "facture_vente" ? zero : montant,
  };
  const tiers: LigneDeReglement = {
    account_code: e.counterpartyAccount,
    libelle: e.tiers ?? e.moyenLibelle,
    debit: e.sens === "facture_achat" ? eteint : zero,
    credit: e.sens === "facture_achat" ? zero : eteint,
  };

  if (rs.length > 0) {
    const retenues: LigneDeReglement[] = rs.map((r) => ({
      account_code: r.compte,
      libelle: r.libelle,
      // À l'achat, on la doit à l'État : crédit. À la vente, le client l'a
      // versée pour nous : c'est une créance sur l'État, au débit.
      debit: e.sens === "facture_vente" ? exact(r.montant) : zero,
      credit: e.sens === "facture_vente" ? zero : exact(r.montant),
    }));
    return {
      journal: e.journalCode,
      dateEcriture: e.payeLe,
      devise: e.devise,
      libelle,
      lignes:
        e.sens === "facture_achat"
          ? [tiers, tresorerie, ...retenues]
          : [tresorerie, ...retenues, tiers],
    };
  }

  return {
    journal: e.journalCode,
    // La date du RÈGLEMENT, pas celle de la facture. Une facture de septembre
    // payée en octobre touche la trésorerie en octobre : les confondre rend
    // tout rapprochement bancaire impossible.
    dateEcriture: e.payeLe,
    devise: e.devise,
    libelle,
    // À l'achat, la dette s'éteint d'abord ; à la vente, la trésorerie entre
    // d'abord. L'ordre suit la lecture, et le débit précède toujours.
    lignes: e.sens === "facture_achat" ? [tiers, tresorerie] : [tresorerie, tiers],
  };
}

/**
 * Le règlement d'une facture en devise : la dette s'éteint au cours où elle a été inscrite, l'argent
 * bouge au cours du jour payé, et la différence est une perte ou un gain de change. Le tiers se
 * solde ainsi au dernier chiffre, et la trésorerie dit ce que la banque a compté.
 */
function ecritureEnDevise(
  e: EntreeReglement,
  c: NonNullable<EntreeReglement["change"]>,
  p: { exact: (v: string) => string; zero: string; montant: string; libelle: string },
): EcritureDeReglement {
  if ((e.retenues?.length ?? 0) > 0 || e.retenue)
    throw new ReglementIncomplet("une retenue ne se compose pas avec un écart de change");
  if (!montantPositif(c.dette))
    throw new ReglementIncomplet("la dette de la facture est déjà soldée dans les livres");
  const achat = e.sens === "facture_achat";
  const dette = p.exact(c.dette);
  // Positif : une perte (payé plus, ou encaissé moins, que la dette inscrite).
  const ecart = achat ? D(p.montant).minus(dette) : D(dette).minus(p.montant);
  const perte = ecart.gt(0);
  const compte = perte ? c.comptePerte : c.compteGain;
  if (!ecart.isZero() && compte.trim() === "")
    throw new ReglementIncomplet(
      `le compte de ${perte ? "perte" : "gain"} de change n'est pas au paramétrage`,
    );
  const au = (debit: boolean, montant: string) => ({
    debit: debit ? montant : p.zero,
    credit: debit ? p.zero : montant,
  });
  const tiers: LigneDeReglement = {
    account_code: e.counterpartyAccount,
    libelle: e.tiers ?? e.moyenLibelle,
    ...au(achat, dette),
  };
  const tresorerie: LigneDeReglement = {
    account_code: e.tresorerieAccount,
    libelle: e.moyenLibelle,
    ...au(!achat, p.montant),
    ...c.origine,
  };
  const change: LigneDeReglement[] = ecart.isZero()
    ? []
    : [
        {
          account_code: compte,
          libelle: perte ? c.libellePerte : c.libelleGain,
          ...au(perte, ecart.abs().toFixed(e.decimales)),
        },
      ];
  const lignes = [...(achat ? [tiers, tresorerie] : [tresorerie, tiers]), ...change];
  return {
    journal: e.journalCode,
    dateEcriture: e.payeLe,
    devise: e.devise,
    libelle: p.libelle,
    // Les débits d'abord, comme toute écriture proposée.
    lignes: [...lignes.filter((l) => D(l.debit).gt(0)), ...lignes.filter((l) => !D(l.debit).gt(0))],
  };
}
