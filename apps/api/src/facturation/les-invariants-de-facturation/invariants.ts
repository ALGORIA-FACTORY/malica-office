/**
 * Les invariants de la facturation sous la RÈGLE SIMPLE, jugés sur ce que la base a produit
 * (`observer.ts`) face à ce qu'une licence doit (`reference.ts`, `simuler`). Chacun est vrai ou
 * faux pour UNE exécution ; la suite les compte par famille. Le jugement est PUR (aucune lecture
 * de base) : `invariants.test.ts` le rejoue sur des observations fabriquées, correctes puis
 * volontairement faussées.
 *
 * Les dix de la première suite, adaptés :
 *  I1  chaque jour de service payé par le titulaire est couvert par UNE période effective, jamais
 *      deux ; jamais deux factures nées du même paiement.
 *  I2  aucun jour de service sans période (hors jours déclarés non facturés).
 *  I3  le total facturé égale le total dû, période par période, au millime exact.
 *  I4  aucun avoir automatique, aucune facture ni encaissement négatif, aucun remboursement.
 *  I5  aucune facture avant le paiement : le robot n'en fait naître aucune, toute facture naît réglée.
 *  I6  la comptabilité, ligne de relevé par ligne : sa part, à partir d'une frontière.
 *  I7  jamais un reste dû ET un solde créditeur.
 *  I8  un paiement = UNE facture = une période, imputé au millime.
 *  I9  aucun service accordé sans paiement.
 *  I10 TVA, timbre et TTC recalculés à part, au taux du PREMIER JOUR de la période.
 *
 * Les nouveaux de la règle simple (spécification §5.2) :
 *  I23 une période repart à la montée : début le jour du devis, ancre ce jour, un mois ; la
 *      période remplacée finit ce jour-là.
 *  I24 une facture par paiement, un seul timbre ; la table des périodes porte une facture et un
 *      paiement uniques.
 *  I25 la déduction est la valeur non utilisée exacte : floor((2·P·r + n)/(2·n)) sur le prix BRUT,
 *      une seule ligne négative, HT = cycle − déduction, la facture précédente intacte.
 *  I26 taux et timbre à la date de début de période (jamais à l'émission), un seul taux par période.
 *  I27 la comptabilité ne prend effet qu'à une frontière de période, sans franchise ni garde.
 *  I28 facture figée : aucune facture, ligne ou encaissement ne change entre deux gestes, statut
 *      compris ; toute modification ou suppression est refusée.
 *  I29 aucune émission sans paiement, jugée sur la donnée : chaque facture a son paiement réel.
 *  I30 une descente n'a aucun effet financier : effet = fin effective, annulée par une montée.
 *  I31 la résiliation prend effet à la fin de la période ; une montée est refusée tant qu'elle court.
 *  I32 aucun taux de repli : sans prix, taux, timbre ni série, ni période ni facture, échec nommé.
 *  I33 associativité des montées d'un jour : k montées le même jour, somme des HT = prix cible
 *      moins la déduction de la première, à l'égalité stricte.
 *  I34 une société archivée ne compte plus (SOC-05) : après chaque arrivée, archivage ou
 *      rétablissement, les sociétés que la licence compte sont celles que le script dit vivantes ;
 *      archiver n'écrit aucune facture. Le prix qui en découle (archivée avant le début d'une
 *      période : non comptée ; archivée pendant une période déjà facturée : le facturé ne change
 *      pas ; rétablie : elle recompte) est jugé période par période par I3, I25 et I28.
 *
 * NON COUVERTS ICI : I11 à I22 (les silences : une porte de reprise par état bloqué), qui jugent
 * `plateforme.a_traiter()` et les portes de la tour, pas la facturation d'une licence.
 */
import type { Comptabilite } from "./decor.ts";
import type { Observation, PeriodeObservee } from "./observer.ts";
import {
  ajouterMois,
  jours,
  joursEntre,
  tvaDe,
  simuler,
  valeurNonUtilisee,
  type Attendu,
  type Jour,
  type Regles,
  type Scenario,
} from "./reference.ts";

export const INVARIANTS = [
  "I1",
  "I2",
  "I3",
  "I4",
  "I5",
  "I6",
  "I7",
  "I8",
  "I9",
  "I10",
  "I23",
  "I24",
  "I25",
  "I26",
  "I27",
  "I28",
  "I29",
  "I30",
  "I31",
  "I32",
  "I33",
  "I34",
] as const;
export type Invariant = (typeof INVARIANTS)[number];

/**
 * Un constat fait pendant le scénario, que le jugement final ne peut pas relire : quelle offre
 * était ouverte avant le paiement (I9), si un double clic a rendu la même demande (I8), combien de
 * factures la programmation d'une descente a fait naître (I30), le refus d'un taux manquant (I32),
 * les sociétés que la licence compte après un archivage (I34).
 */
export interface Point {
  invariant: "I5" | "I8" | "I9" | "I30" | "I32" | "I34";
  etape: string;
  attendu: string;
  observe: string;
}

/** Ce qu'un scénario rend : de quoi juger, sans rien conclure. */
export interface Execution {
  licence: string;
  /** Le script rejoué par la base ET par la référence. */
  scenario: Scenario;
  comptabilite?: Comptabilite;
  /** Faux si le robot a fait naître une facture. */
  robotSansFacture: boolean;
  points?: Point[];
  /** Les empreintes des factures après chaque geste : aucune ne doit changer ensuite (I28). */
  photos?: Array<Map<string, string>>;
  /** Les rangs des étapes que la base a refusées. */
  etapesRefusees?: number[];
  /** Ce que l'exécution a appris sur son propre cas (ancre avant la grille, jours écoulés…). */
  attributs?: Attributs;
  /**
   * Les remboursements que le script a demandés lui-même à la tour (C58) : un remboursement manuel
   * n'est pas un remboursement automatique ; tout autre reste interdit.
   */
  remboursementsVoulus?: number;
  /** Aucun prix ne couvre la licence : ni période ni facture, et la tour la voit. */
  sansTarifAttendu?: boolean;
  /** La naissance n'est pas chiffrable par la grille : la licence doit être DÉCLARÉE sans tarif (R8). */
  sansTarifDeclare?: boolean;
}

export type Attributs = Record<string, string | number | boolean>;

export interface Verdict {
  invariants: Record<Invariant, boolean>;
  details: Partial<Record<Invariant, string>>;
  mesures: {
    /** facturé − dû sur les périodes, en millimes. */
    ecart: number;
    periodes: number;
    periodesAttendues: number;
  };
}

const joursDe = (du: Jour, au: Jour): Jour[] => (du < au ? jours(du, au) : []);

/** La fin effective d'une période observée : sa fin payée, ou le début de celle qui la remplace. */
function finsEffectives(periodes: PeriodeObservee[]): Jour[] {
  return periodes.map((p, k) => {
    let fin = p.au;
    for (let j = k + 1; j < periodes.length; j++) {
      const q = periodes[j]!;
      if (q.du >= p.du && q.du < fin) fin = q.du;
    }
    return fin;
  });
}

const montee = (p: { deduction: number }): boolean => p.deduction > 0;

export function juger(exec: Execution, obs: Observation, regles: Regles): Verdict {
  const details: Partial<Record<Invariant, string>> = {};
  const attendu: Attendu = simuler(exec.scenario, regles);
  const pe = attendu.periodes;
  const po = obs.periodes;
  const fins = finsEffectives(po);
  const manque = (i: Invariant, texte: string): false => {
    details[i] = texte;
    return false;
  };

  // ---- I1 et I2 : la couverture, jour par jour, des périodes effectives.
  const couvertureObservee = new Map<Jour, number>();
  po.forEach((p, k) => {
    for (const j of joursDe(p.du, fins[k]!))
      couvertureObservee.set(j, (couvertureObservee.get(j) ?? 0) + 1);
  });
  const couvertureAttendue = new Set<Jour>();
  pe.forEach((p, k) => {
    for (const j of joursDe(p.du, attendu.finsEffectives[k]!)) couvertureAttendue.add(j);
  });
  const doubles = [...couvertureObservee].filter(([, n]) => n > 1).map(([j]) => j);
  const doublesDUnPaiement = obs.paiements.filter((p) => p.factures > 1 && p.objet !== "releve");
  const i1 = doubles.length === 0 && doublesDUnPaiement.length === 0;
  if (!i1)
    manque(
      "I1",
      `${doubles.length} jour(s) couvert(s) par deux périodes effectives` +
        (doublesDUnPaiement.length
          ? `, ${doublesDUnPaiement.length} paiement(s) à plusieurs factures`
          : ""),
    );
  const sansPeriode = [...couvertureAttendue].filter((j) => !couvertureObservee.has(j)).sort();
  const i2 = sansPeriode.length === 0;
  if (!i2)
    manque(
      "I2",
      `${sansPeriode.length} jour(s) de service sans période (dès le ${sansPeriode[0]})`,
    );

  // ---- I3 : le total facturé égale le total dû, période par période, au millime exact.
  // Aucune tolérance : l'égalité de chaque période (premierEcart) entraîne celle de la somme, et la
  // déduction est un entier exact (floor((2·P·r + n) / (2·n))), sans reste à absorber.
  const htObserve = po.reduce((s, p) => s + p.facture.ht, 0);
  const htAttendu = pe.reduce((s, p) => s + p.ht, 0);
  const ecart = htObserve - htAttendu;
  const premierEcart = (() => {
    for (let k = 0; k < Math.min(po.length, pe.length); k++) {
      const [o, a] = [po[k]!, pe[k]!];
      if (o.du !== a.du || o.au !== a.au || o.facture.ht !== a.ht)
        return `période ${k + 1} : ${o.du}→${o.au} HT ${o.facture.ht} au lieu de ${a.du}→${a.au} HT ${a.ht}`;
    }
    return "";
  })();
  // Le second paiement (décision du CEO du 25/11) : aucune facture de plus ; son montant est REÇU,
  // IMPUTÉ à la période suivante (qui naît réglée) ou RENDU par la tour ; rien ne se perd.
  const fautesDuSolde: string[] = [];
  const [oS, aS] = [obs.solde, attendu.solde];
  if (oS.recu !== aS.recu)
    fautesDuSolde.push(`second paiement reçu ${oS.recu} au lieu de ${aS.recu}`);
  if (oS.impute !== aS.impute)
    fautesDuSolde.push(`solde imputé à la période suivante ${oS.impute} au lieu de ${aS.impute}`);
  if (oS.rendu !== aS.rendu) fautesDuSolde.push(`solde rendu ${oS.rendu} au lieu de ${aS.rendu}`);
  if (obs.soldeCrediteur !== aS.restant)
    fautesDuSolde.push(`solde créditeur restant ${obs.soldeCrediteur} au lieu de ${aS.restant}`);
  const i3 =
    po.length === pe.length &&
    obs.tropPercu === 0 &&
    premierEcart === "" &&
    fautesDuSolde.length === 0;
  if (!i3)
    manque(
      "I3",
      `${po.length} période(s) facturée(s) au lieu de ${pe.length}, écart ${ecart} millimes` +
        (premierEcart ? ` ; ${premierEcart}` : "") +
        (obs.tropPercu ? `, ${obs.tropPercu} millimes reçus sans facture` : "") +
        (fautesDuSolde.length ? ` ; ${fautesDuSolde.join(" ; ")}` : ""),
    );

  // ---- I4 : aucun avoir automatique, aucune écriture négative.
  const i4 =
    obs.avoirsOuAnnulations === 0 &&
    obs.remboursements === (exec.remboursementsVoulus ?? 0) &&
    obs.encaissementsNegatifs === 0 &&
    obs.factures.every((f) => f.ht >= 0 && f.ttc >= 0);
  if (!i4)
    manque(
      "I4",
      `avoirs/annulations ${obs.avoirsOuAnnulations}, remboursements ${obs.remboursements}, encaissements négatifs ${obs.encaissementsNegatifs}`,
    );

  // ---- I5 : aucune facture avant le paiement.
  const impayees = obs.factures.filter(
    (f) => f.etat !== "payee" || f.resteDu !== 0 || f.paiements.length === 0,
  );
  // Un passage dont rien n'est payé (C51 : relevé impayé) ne fait naître aucune facture : le
  // nombre de factures avant et après ce passage est le même.
  const faux5: string[] = (exec.points ?? [])
    .filter((x) => x.invariant === "I5" && x.attendu !== x.observe)
    .map((x) => `${x.etape} : ${x.observe} facture(s) au lieu de ${x.attendu}`);
  const i5 = exec.robotSansFacture && impayees.length === 0 && faux5.length === 0;
  if (!i5)
    manque(
      "I5",
      !exec.robotSansFacture
        ? "le robot a fait naître une facture avant tout paiement"
        : faux5.length > 0
          ? faux5.slice(0, 3).join(" ; ")
          : `${impayees.length} facture(s) non réglée(s) à la naissance : ${impayees.map((f) => `${f.numero} reste ${f.resteDu}`).join(", ")}`,
    );

  // ---- I6 : la comptabilité, ligne de relevé par ligne.
  const fautes6: string[] = [];
  const lignes = obs.lignesDeReleve;
  for (const a of attendu.releves) {
    const o = lignes.find((l) => l.du === a.du && l.au === a.au);
    if (!o) fautes6.push(`ligne ${a.du}→${a.au} manquante (attendu ${a.ht})`);
    else if (o.ht !== a.ht) fautes6.push(`ligne ${a.du}→${a.au} : ${o.ht} au lieu de ${a.ht}`);
  }
  for (const o of lignes)
    if (!attendu.releves.some((a) => a.du === o.du && a.au === o.au))
      fautes6.push(`ligne ${o.du}→${o.au} (${o.ht}) que rien ne justifie`);
  const i6 = fautes6.length === 0;
  if (!i6) manque("I6", fautes6.slice(0, 3).join(" ; "));

  // ---- I7
  const reste = obs.factures.filter((f) => f.resteDu > 0);
  const i7 = !(obs.soldeCrediteur > 0 && reste.length > 0);
  if (!i7)
    manque(
      "I7",
      `reste dû ${reste.reduce((s, f) => s + f.resteDu, 0)} ET solde créditeur ${obs.soldeCrediteur}`,
    );

  // ---- I8 : un paiement = une facture, imputé au millime.
  const faux8: string[] = (exec.points ?? [])
    .filter((x) => x.invariant === "I8" && x.attendu !== x.observe)
    .map((x) => `${x.etape} : ${x.observe} au lieu de ${x.attendu}`);
  for (const p of obs.paiements.filter((x) => x.paye)) {
    if (p.impute !== p.ttc) faux8.push(`${p.objet} payé ${p.ttc}, imputé ${p.impute}`);
    else if (p.factures !== 1)
      faux8.push(`${p.objet} payé ${p.ttc} a réglé ${p.factures} facture(s)`);
  }
  const i8 = faux8.length === 0;
  if (!i8) manque("I8", faux8.slice(0, 3).join(" ; "));

  // ---- I9
  const faux9 = (exec.points ?? []).filter((x) => x.invariant === "I9" && x.attendu !== x.observe);
  const i9 = faux9.length === 0;
  if (!i9)
    manque("I9", faux9.map((x) => `${x.etape} : ${x.observe} au lieu de ${x.attendu}`).join(" ; "));

  // ---- I10 : TVA, timbre, TTC, lignes, au taux du premier jour de la période.
  const faux10: string[] = [];
  for (const f of obs.factures) {
    // La même règle pour toute facture, du titulaire ou du cabinet (relevé facturé après coup) :
    // le taux et le timbre sont ceux du premier jour couvert, jamais ceux du jour du paiement.
    const jour = f.couvreDu;
    const ref = regles.fiscalite(jour);
    if (f.tauxMillionnieme !== ref.taux)
      faux10.push(`${f.numero} taux ${f.tauxMillionnieme} au lieu de ${ref.taux} (le ${jour})`);
    if (f.tva !== tvaDe(f.ht, f.tauxMillionnieme))
      faux10.push(`${f.numero} TVA ${f.tva} au lieu de ${tvaDe(f.ht, f.tauxMillionnieme)}`);
    if (f.timbre !== ref.timbre)
      faux10.push(`${f.numero} timbre ${f.timbre} au lieu de ${ref.timbre}`);
    if (f.ttc !== f.ht + f.tva + f.timbre)
      faux10.push(`${f.numero} TTC ${f.ttc} ≠ HT + TVA + timbre`);
    if (f.sommeDesLignes !== 0 && f.sommeDesLignes !== f.ht)
      faux10.push(`${f.numero} lignes ${f.sommeDesLignes} ≠ HT ${f.ht}`);
  }
  const i10 = faux10.length === 0;
  if (!i10) manque("I10", faux10.slice(0, 3).join(" ; "));

  // ---- I23 : une période repart à la montée.
  const faux23: string[] = [];
  pe.forEach((a, k) => {
    if (a.cause !== "montee" || a.remplace < 0) return;
    const o = po[k];
    if (!o) {
      faux23.push(`montée ${a.du} sans facture`);
      return;
    }
    const duree = a.annuelle ? 12 : 1;
    if (o.du !== a.du)
      faux23.push(`la période démarre le ${o.du} au lieu du ${a.du} (jour du devis)`);
    if (o.ancre !== null && o.ancre !== a.du)
      faux23.push(`l'ancre est ${o.ancre} au lieu de ${a.du}`);
    if (o.au !== ajouterMois(a.du, duree))
      faux23.push(`la période finit le ${o.au} au lieu du ${ajouterMois(a.du, duree)}`);
    const remplacee = po.findIndex((x, j) => j < k && x.du <= a.du && a.du < x.au);
    if (remplacee >= 0 && fins[remplacee] !== a.du)
      faux23.push(`la période remplacée finit le ${fins[remplacee]} au lieu du ${a.du}`);
    if (obs.table) {
      const t = obs.table.find((x) => x.factureId === o.facture.id);
      if (!t || t.cause !== "montee") faux23.push(`la table ne porte pas la cause « montee »`);
      else if (t.remplaceId === null)
        faux23.push(`la période de montée ne désigne pas celle qu'elle remplace`);
    }
  });
  const i23 = faux23.length === 0;
  if (!i23) manque("I23", faux23.slice(0, 3).join(" ; "));

  // ---- I24 : une facture par paiement, un seul timbre, la table cohérente.
  const faux24: string[] = [];
  const paiementsDePeriode = obs.paiements.filter((p) => p.paye && p.objet !== "releve");
  if (paiementsDePeriode.length !== po.length)
    faux24.push(`${paiementsDePeriode.length} paiement(s) pour ${po.length} facture(s) de période`);
  for (const p of po) {
    if (p.facture.paiements.length !== 1)
      faux24.push(`${p.facture.numero} réglée par ${p.facture.paiements.length} paiement(s)`);
    if (p.facture.timbre !== regles.fiscalite(p.du).timbre)
      faux24.push(`${p.facture.numero} : plus d'un timbre ou timbre faux (${p.facture.timbre})`);
  }
  if (obs.table === null) {
    faux24.push("la table facturation.periodes_payees n'existe pas (lot P1)");
  } else {
    const ids = new Set(obs.table.map((t) => t.factureId));
    const pays = new Set(obs.table.map((t) => t.paiementId));
    if (
      obs.table.some((t) => t.factureId === null || t.paiementId === null) ||
      ids.size !== obs.table.length ||
      pays.size !== obs.table.length
    )
      faux24.push("facture_id et paiement_id ne sont pas uniques et non nuls dans la table");
    if (obs.table.length !== po.length)
      faux24.push(`${obs.table.length} période(s) dans la table pour ${po.length} facture(s)`);
  }
  const i24 = faux24.length === 0;
  if (!i24) manque("I24", faux24.slice(0, 3).join(" ; "));

  // ---- I25 : la déduction est la valeur non utilisée exacte.
  const faux25: string[] = [];
  pe.forEach((a, k) => {
    const o = po[k];
    if (!o) return;
    if (a.deduction > 0 || o.deduction > 0) {
      if (o.deduction !== a.deduction)
        faux25.push(
          `déduction ${o.deduction} au lieu de ${a.deduction} (r=${a.joursRestants}, n=${a.joursDuCycle})`,
        );
      if (o.lignesNegatives !== 1)
        faux25.push(`${o.lignesNegatives} ligne(s) négative(s) au lieu d'une`);
      if (o.prixCycle !== a.prixCycle)
        faux25.push(`cycle ${o.prixCycle} au lieu de ${a.prixCycle}`);
      if (o.facture.ht !== o.prixCycle - o.deduction)
        faux25.push(`HT ${o.facture.ht} ≠ cycle − déduction`);
    }
  });
  // La déduction relue sur l'OBSERVÉ : le prix brut de la période remplacée, ses jours, les jours
  // restants, recalculés ici avec la formule exacte, sans passer par la référence.
  po.forEach((o, k) => {
    if (o.deduction <= 0) return;
    let r = -1;
    for (let j = k - 1; j >= 0; j--)
      if (po[j]!.du <= o.du && o.du < po[j]!.au) {
        r = j;
        break;
      }
    if (r < 0) {
      faux25.push(`${o.facture.numero} déduit une valeur sans période remplacée`);
      return;
    }
    const prec = po[r]!;
    const exacte = valeurNonUtilisee(
      prec.prixCycle,
      joursEntre(o.du, prec.au),
      joursEntre(prec.du, prec.au),
    );
    if (o.deduction !== exacte)
      faux25.push(
        `${o.facture.numero} déduit ${o.deduction} au lieu de ${exacte} (prix brut ${prec.prixCycle})`,
      );
  });
  for (const photo of exec.photos ?? [])
    for (const [id, h] of photo) {
      const finale = obs.empreintes.get(id);
      if (finale !== undefined && finale !== h)
        faux25.push(`une facture déjà émise a changé (${id.slice(0, 8)})`);
    }
  const i25 = faux25.length === 0;
  if (!i25) manque("I25", faux25.slice(0, 3).join(" ; "));

  // ---- I26 : taux et timbre à la date de début de période.
  const faux26: string[] = [];
  pe.forEach((a, k) => {
    const o = po[k];
    if (!o) return;
    if (o.facture.tauxMillionnieme !== a.taux)
      faux26.push(
        `${o.facture.numero} taux ${o.facture.tauxMillionnieme} au lieu de ${a.taux} (premier jour ${a.du})`,
      );
    if (o.facture.timbre !== a.timbre)
      faux26.push(`${o.facture.numero} timbre ${o.facture.timbre} au lieu de ${a.timbre}`);
    if (o.facture.tva !== a.tva && o.facture.ht === a.ht)
      faux26.push(`${o.facture.numero} TVA ${o.facture.tva} au lieu de ${a.tva}`);
  });
  const i26 = faux26.length === 0;
  if (!i26) manque("I26", faux26.slice(0, 3).join(" ; "));

  // ---- I27 : la comptabilité ne prend effet qu'à une frontière de période.
  const faux27: string[] = [];
  const frontieres = new Set<Jour>(
    po.map((p, k) => (fins[k] === p.au ? p.au : "")).filter(Boolean),
  );
  const effets = obs.acces.map((a) => a.effetDu).filter((d): d is Jour => d !== null);
  for (const effet of effets) {
    const couvert = po.some((p, k) => p.du < effet && effet < fins[k]!);
    const debut = po.length > 0 && po[0]!.du === effet;
    if (
      couvert ||
      (!frontieres.has(effet) && !debut && po.some((p, k) => p.du <= effet && effet < fins[k]!))
    )
      faux27.push(`la comptabilité prend effet le ${effet}, au milieu d'une période payée`);
  }
  for (const a of obs.acces)
    if (a.franchiseHt !== 0 || a.franchiseJusquAu !== null)
      faux27.push(`franchise créée : ${a.franchiseHt} jusqu'au ${a.franchiseJusquAu}`);
  if (obs.gardesDeForfait > 0) faux27.push(`${obs.gardesDeForfait} garde(s) de forfait créée(s)`);
  const effetsAttendus = [...attendu.effetsDeLaComptabilite].sort();
  if (effetsAttendus.join() !== [...effets].sort().join())
    faux27.push(
      `effets ${[...effets].sort().join(",") || "aucun"} au lieu de ${effetsAttendus.join(",") || "aucun"}`,
    );
  const i27 = faux27.length === 0;
  if (!i27) manque("I27", faux27.slice(0, 3).join(" ; "));

  // ---- I28 : facture figée, statut compris.
  const faux28: string[] = [];
  for (const photo of exec.photos ?? [])
    for (const [id, h] of photo) {
      const finale = obs.empreintes.get(id);
      if (finale !== undefined && finale !== h)
        faux28.push(`la facture ${id.slice(0, 8)} a changé après son émission`);
    }
  if (obs.mutations) {
    if (!obs.mutations.statut) faux28.push("le statut d'une facture émise se modifie");
    if (!obs.mutations.montant) faux28.push("le montant d'une facture émise se modifie");
    if (!obs.mutations.effacement) faux28.push("une facture émise s'efface");
  }
  const i28 = faux28.length === 0;
  if (!i28) manque("I28", [...new Set(faux28)].slice(0, 3).join(" ; "));

  // ---- I29 : aucune émission sans paiement, jugée sur la donnée.
  const sansPaiement = obs.factures.filter(
    (f) => !obs.paiements.some((p) => p.paye && f.paiements.includes(p.id)),
  );
  const i29 = exec.robotSansFacture && sansPaiement.length === 0;
  if (!i29)
    manque(
      "I29",
      !exec.robotSansFacture
        ? "le robot a fait naître une facture"
        : `${sansPaiement.length} facture(s) sans paiement réel : ${sansPaiement.map((f) => f.numero).join(", ")}`,
    );

  // ---- I30 : une descente n'a aucun effet financier.
  const faux30: string[] = (exec.points ?? [])
    .filter((x) => x.invariant === "I30" && x.attendu !== x.observe)
    .map((x) => `${x.etape} : ${x.observe} au lieu de ${x.attendu}`);
  if (obs.descentes.length !== attendu.descentes.length)
    faux30.push(
      `${obs.descentes.length} descente(s) programmée(s) au lieu de ${attendu.descentes.length}`,
    );
  attendu.descentes.forEach((d, k) => {
    const o = obs.descentes[k];
    if (!o) return;
    if (o.effetLe !== d.effet)
      faux30.push(`descente le ${o.effetLe} au lieu de la fin effective ${d.effet}`);
    const attenduStatut = {
      programmee: "programmee",
      annulee: "annulee",
      appliquee: "appliquee",
      refusee: "refusee",
    }[d.statut];
    if (o.statut !== attenduStatut)
      faux30.push(`descente « ${o.statut} » au lieu de « ${attenduStatut} »`);
  });
  const i30 = faux30.length === 0;
  if (!i30) manque("I30", faux30.slice(0, 3).join(" ; "));

  // ---- I31 : la résiliation prend effet à la fin de la période, sans remboursement.
  const faux31: string[] = [];
  if (obs.resiliations.length !== attendu.resiliations.length)
    faux31.push(
      `${obs.resiliations.length} résiliation(s) au lieu de ${attendu.resiliations.length}`,
    );
  attendu.resiliations.forEach((r, k) => {
    const o = obs.resiliations[k];
    if (o && o.effetLe !== r.effet)
      faux31.push(`résiliation le ${o.effetLe} au lieu de la fin effective ${r.effet}`);
  });
  const refusAttendus = attendu.refus.map((r) => r.indexEtape).sort((a, b) => a - b);
  const refusObserves = [...(exec.etapesRefusees ?? [])].sort((a, b) => a - b);
  if (refusAttendus.join() !== refusObserves.join())
    faux31.push(
      `étapes refusées ${refusObserves.join(",") || "aucune"} au lieu de ${refusAttendus.join(",") || "aucune"}`,
    );
  if (obs.remboursements > (exec.remboursementsVoulus ?? 0) || obs.encaissementsNegatifs > 0)
    faux31.push("une écriture négative ou un remboursement");
  const i31 = faux31.length === 0;
  if (!i31) manque("I31", faux31.slice(0, 3).join(" ; "));

  // ---- I32 : aucun taux de repli.
  const faux32: string[] = (exec.points ?? [])
    .filter((x) => x.invariant === "I32" && x.attendu !== x.observe)
    .map((x) => `${x.etape} : ${x.observe} au lieu de ${x.attendu}`);
  if (exec.sansTarifAttendu) {
    if (po.length > 0 || obs.factures.length > 0)
      faux32.push(
        `${obs.factures.length} facture(s) pour une licence que la grille ne sait pas chiffrer`,
      );
    if (!obs.sansTarif) faux32.push("la licence sans prix n'est pas visible (licences_sans_tarif)");
  } else if (exec.sansTarifDeclare) {
    if (!obs.sansTarif)
      faux32.push(
        "la licence née avant la grille n'est pas déclarée sans tarif (licences_sans_tarif)",
      );
  } else if (obs.sansTarif) {
    faux32.push("la licence est déclarée sans tarif alors que la grille la couvre");
  }
  const i32 = faux32.length === 0;
  if (!i32) manque("I32", faux32.slice(0, 3).join(" ; "));

  // ---- I33 : associativité des montées d'un jour.
  const faux33: string[] = [];
  const parJour = new Map<Jour, number[]>();
  po.forEach((p, k) => {
    if (montee(p)) parJour.set(p.du, [...(parJour.get(p.du) ?? []), k]);
  });
  for (const [jour, rangs] of parJour) {
    if (rangs.length < 2) continue;
    const somme = rangs.reduce((s, k) => s + po[k]!.facture.ht, 0);
    const derniere = po[rangs[rangs.length - 1]!]!;
    const premiere = po[rangs[0]!]!;
    const cible = derniere.prixCycle - premiere.deduction;
    if (somme !== cible)
      faux33.push(`${rangs.length} montées le ${jour} : somme des HT ${somme} au lieu de ${cible}`);
  }
  const i33 = faux33.length === 0;
  if (!i33) manque("I33", faux33.slice(0, 3).join(" ; "));

  // ---- I34 : une société archivée ne compte plus, et l'archivage n'écrit rien.
  const faux34: string[] = (exec.points ?? [])
    .filter((x) => x.invariant === "I34" && x.attendu !== x.observe)
    .map((x) => `${x.etape} : ${x.observe} au lieu de ${x.attendu}`);
  const i34 = faux34.length === 0;
  if (!i34) manque("I34", faux34.slice(0, 3).join(" ; "));

  return {
    invariants: {
      I1: i1,
      I2: i2,
      I3: i3,
      I4: i4,
      I5: i5,
      I6: i6,
      I7: i7,
      I8: i8,
      I9: i9,
      I10: i10,
      I23: i23,
      I24: i24,
      I25: i25,
      I26: i26,
      I27: i27,
      I28: i28,
      I29: i29,
      I30: i30,
      I31: i31,
      I32: i32,
      I33: i33,
      I34: i34,
    },
    details,
    mesures: { ecart, periodes: po.length, periodesAttendues: pe.length },
  };
}
