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
import { refusAvecValeurs } from "../refus-a-dire.ts";
import { enUnitesExactes, sommeDecimale } from "../somme-decimale.ts";

/** Le sens que le moteur sait traiter. Le reste n'y entre pas. */
export type SensDuReglement = "facture_achat" | "facture_vente";

export interface EntreeReglement {
  /** Le sens de l'argent : il sort (achat) ou il entre (vente). */
  sens: SensDuReglement;
  /** L'argent d'un avoir : il va à l'inverse du côté de la pièce. */
  remboursement?: boolean;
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
  retenues?: RetenueDuReglement[];
  /**
   * Un règlement en devise, dans les livres du dossier (25 décembre 2026) : `montant` est l'argent
   * au cours du règlement, `dette` ce qu'il éteint au cours de la facture. L'écart est une perte
   * ou un gain de change, au compte que le référentiel lie à chacun. Les retenues y sont au cours du règlement.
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

/** Une retenue, dans la devise des livres. */
export interface RetenueDuReglement {
  montant: string;
  compte: string;
  libelle: string;
  /**
   * La TVA d'un fournisseur non établi, due à l'État : ce compte la porte au débit, et la dette du
   * fournisseur n'en change pas.
   */
  compteDeTva?: string;
  /**
   * L'assujetti partiel : la part de cette TVA qui ne se déduit pas, et le compte de charge qui la
   * porte. `compteDeTva` garde le reste.
   */
  tvaAuCout?: { compte: string; montant: string; origine?: OrigineEnDevise };
  /** Ce que la ligne garde de sa conversion, pour un règlement en devise. */
  origine?: OrigineEnDevise;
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

/**
 * Ce qui manque pour qu'un règlement s'écrive : le message est une clé du dictionnaire, que l'écran
 * dit dans la langue de la personne.
 */
export class ReglementIncomplet extends Error {}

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
  const nature = e.remboursement
    ? // L'argent d'un avoir revient : du fournisseur chez nous, ou de chez nous au client.
      e.sens === "facture_vente"
      ? "Remboursement fournisseur"
      : "Remboursement client"
    : e.sens === "facture_achat"
      ? "Règlement fournisseur"
      : "Encaissement client";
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
    throw new ReglementIncomplet("refus.ecriture.reglement_decimales");
  const exact = (valeur: string): string => {
    try {
      enUnitesExactes(valeur, e.decimales);
    } catch {
      throw new ReglementIncomplet("refus.ecriture.reglement_precision");
    }
    return sommeDecimale([valeur], e.decimales);
  };
  const zero = D(0).toFixed(e.decimales);
  if (!montantPositif(e.montant))
    throw new ReglementIncomplet("refus.ecriture.reglement_rien_a_ecrire");
  if (e.payeLe.trim() === "") throw new ReglementIncomplet("refus.ecriture.reglement_sans_date");
  if (e.tresorerieAccount.trim() === "")
    throw new ReglementIncomplet("refus.ecriture.reglement_moyen_sans_compte");
  if (e.journalCode.trim() === "")
    throw new ReglementIncomplet("refus.ecriture.reglement_moyen_sans_journal");
  if (e.counterpartyAccount.trim() === "")
    throw new ReglementIncomplet("refus.ecriture.reglement_tiers_sans_compte");

  // Le montant tel qu'il est rendu, normalisé une seule fois — et jamais
  // recalculé : il vient du Socle, qui l'a déjà tranché.
  const montant = exact(e.montant);
  const libelle = composerLibelle(e);

  // Une retenue (19 octobre) ou plusieurs (20 octobre : impôt ET TVA retenus
  // par un payeur public).
  const rs: RetenueDuReglement[] = e.retenues ?? (e.retenue ? [e.retenue] : []);
  for (const r of rs) {
    if (!montantPositif(r.montant))
      throw new ReglementIncomplet("refus.ecriture.reglement_retenue_invalide");
    if (r.compte.trim() === "" || r.compteDeTva?.trim() === "" || r.tvaAuCout?.compte.trim() === "")
      throw new ReglementIncomplet(
        refusAvecValeurs("refus.ecriture.reglement_retenue_sans_compte", { libelle: r.libelle }),
      );
  }
  // Ce qui éteint la dette : le net réglé, plus les retenues ; pas la TVA due à l'État.
  const eteint = sommeDecimale(
    [e.montant, ...rs.filter((r) => r.compteDeTva === undefined).map((r) => exact(r.montant))],
    e.decimales,
  );
  // À l'achat, on la doit à l'État : crédit. À la vente, le client l'a versée pour nous : c'est une
  // créance sur l'État, au débit.
  const retenues: LigneDeReglement[] = rs.map((r) => ({
    account_code: r.compte,
    libelle: r.libelle,
    debit: e.sens === "facture_vente" ? exact(r.montant) : zero,
    credit: e.sens === "facture_vente" ? zero : exact(r.montant),
    ...r.origine,
  }));
  const tvaDue: LigneDeReglement[] = rs.flatMap((r) => {
    if (r.compteDeTva === undefined) return [];
    const auDebit = (account_code: string, montant: string, origine?: OrigineEnDevise) => ({
      account_code,
      libelle: r.libelle,
      debit: exact(montant),
      credit: zero,
      ...origine,
    });
    if (!r.tvaAuCout) return [auDebit(r.compteDeTva, r.montant, r.origine)];
    const { compte, montant, origine } = r.tvaAuCout;
    const deduite = (total: string, reste: string) =>
      D(total)
        .minus(reste)
        .toFixed(Math.max(D(total).dp(), D(reste).dp()));
    return [
      auDebit(
        r.compteDeTva,
        deduite(r.montant, montant),
        r.origine && {
          ...r.origine,
          montant_origine: deduite(r.origine.montant_origine, origine?.montant_origine ?? "0"),
        },
      ),
      auDebit(compte, montant, origine),
    ].filter((l) => D(l.debit).gt(0));
  });

  if (e.change)
    return ecritureEnDevise(e, e.change, {
      exact,
      zero,
      montant,
      eteint,
      libelle,
      autres: [...tvaDue, ...retenues],
    });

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
    return {
      journal: e.journalCode,
      dateEcriture: e.payeLe,
      devise: e.devise,
      libelle,
      lignes:
        e.sens === "facture_achat"
          ? [tiers, ...tvaDue, tresorerie, ...retenues]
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
  p: {
    exact: (v: string) => string;
    zero: string;
    montant: string;
    /** L'argent et l'impôt retenu, au cours du règlement. */
    eteint: string;
    libelle: string;
    autres: LigneDeReglement[];
  },
): EcritureDeReglement {
  if (!montantPositif(c.dette))
    throw new ReglementIncomplet("refus.ecriture.reglement_dette_soldee");
  const achat = e.sens === "facture_achat";
  const dette = p.exact(c.dette);
  // Positif : une perte (payé plus, ou encaissé moins, que la dette inscrite).
  const ecart = achat ? D(p.eteint).minus(dette) : D(dette).minus(p.eteint);
  const perte = ecart.gt(0);
  const compte = perte ? c.comptePerte : c.compteGain;
  if (!ecart.isZero() && compte.trim() === "")
    throw new ReglementIncomplet(
      perte
        ? "refus.ecriture.reglement_sans_compte_de_perte"
        : "refus.ecriture.reglement_sans_compte_de_gain",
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
  const lignes = [...(achat ? [tiers, tresorerie] : [tresorerie, tiers]), ...p.autres, ...change];
  return {
    journal: e.journalCode,
    dateEcriture: e.payeLe,
    devise: e.devise,
    libelle: p.libelle,
    // Les débits d'abord, comme toute écriture proposée.
    lignes: [...lignes.filter((l) => D(l.debit).gt(0)), ...lignes.filter((l) => !D(l.debit).gt(0))],
  };
}
