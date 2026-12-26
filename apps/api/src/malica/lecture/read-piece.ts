/**
 * Le filtre — traduit une désignation de tokens en extract.v1.
 *
 * Aucune valeur ne provient de la réponse du modèle : chaque champ est relu
 * depuis le plan de tokens. Un TTC absent de la pièce est calculé par les
 * primitives du Socle (jamais par le modèle) et explicitement drapeauté.
 *
 * ====================================================== LES DEUX PASSES
 *
 * Les montants se lisent en deux temps, et l'ordre compte.
 *
 * 1. On relève TOUS les montants de la pièce sous forme de treillis : chaque
 *    token rend les lectures que son texte admet, jamais une seule choisie
 *    d'autorité (« 2.800 » vaut 2,800 ou 2 800 — le papier ne dit pas lequel).
 *
 * 2. On pose les équations de la facture — quantité × prix unitaire, somme des
 *    lignes, HT + TVA = TTC — et on laisse le solveur trancher. Ce qui reste
 *    ambigu après ça est demandé à l'écran, et n'entre pas dans l'écriture.
 *
 * L'inverse — assembler d'abord, corriger ensuite — ne marche pas : une ligne
 * dont un montant est ambigu tombe du filtre, et son équation avec elle. Le
 * solveur doit voir la facture entière avant qu'on en jette la moindre part.
 */

import { ExtractV1 } from "@malica/socle/contracts/extract.v1";
import { CLE_CONFIANCE_GLOBALE } from "@malica/socle/contracts/extract.v1";
import { empruntAuVocabulaireReserve, lireLeSens } from "@malica/socle/sens-de-la-piece";
import { D, toFixedStr } from "@malica/socle/domain/decimal";
import { deviseDeLaPiece, type DeviseLue } from "@malica/socle/montant-imprime";
import { lireLeMontantEnLettres } from "@malica/socle/montant-en-lettres";
import { depuisUniteMineure } from "@malica/socle/somme-decimale";

import { REFERENCES_QUI_TRANCHENT_LE_SENS } from "../../fabrique/recette.ts";
import { enFrancais } from "../../scan/dire-le-jugement.ts";

import { resoudreFacture, type Contrainte } from "./montants.ts";
import { nomSousUnRepereDuClient } from "./repere-du-client.ts";
import type { ReglesDeLecture } from "./regles-de-lecture.ts";
import {
  lireMontantDuPlan,
  resolveFromTokenPlan,
  texteDuMontantCite,
  type FieldCitation,
  type PageToken,
  type ReadFlag,
  type TokenRef,
} from "./token-plan.ts";
import type { Lecteur, VisionSelection } from "./vision.ts";

export interface BuiltRead {
  contract: string;
  extract: Record<string, unknown>;
  citations: FieldCitation[];
  flags: ReadFlag[];
  valid: boolean;
}

/**
 * Une désignation de token, telle que le modèle la rend.
 *
 * Elle était déclarée `{ page, ordinal }`, sans la fin de plage. Le type
 * mentait sans rien casser : la structure passait, `ordinalEnd` arrivait bien
 * à la relecture, et personne ne pouvait le savoir en lisant ce fichier. Le
 * jour où il a fallu comprendre pourquoi « 2 800,000 » se lisait « 2,000 »,
 * ce type a fait partie des raisons de chercher ailleurs.
 */
type Ref = TokenRef | null | undefined;

export function buildExtractFromTokenPlan(params: {
  tokens: readonly PageToken[];
  selection: VisionSelection;
  /**
   * Toutes les devises du référentiel (`lireLesDevises`) : exposant,
   * séparateur décimal, marques. Celle de la PIÈCE se décide ici, par
   * `deviseDeLaPiece` — la règle même du jugement —, et jamais par le dossier
   * seul (revue de la PR 144).
   */
  devises: readonly DeviseLue[];
  /** La devise du dossier : celle de la pièce quand rien d'autre ne la dit. */
  deviseDuDossier: string;
  /*
   * Le matricule de la fiche du dossier. OBLIGATOIRE, et null quand la fiche
   * n'en porte pas — jamais absent du paramètre.
   *
   * C'est lui qui permet de DÉDUIRE le sens de la pièce au lieu de le croire :
   * le dossier connaît son propre matricule, donc sa position sur le document
   * dit si la pièce est un achat ou une vente. Le rendre facultatif aurait
   * permis à un appelant de perdre cette garantie sans s'en apercevoir.
   */
  matriculeDossier: string | null;
  /**
   * Les règles de lecture du pack (`lireLesReglesDeLecture`) : la convention de
   * date et la forme du matricule. Rien n'en est écrit dans la chaîne (R4).
   */
  regles: Pick<ReglesDeLecture, "dates" | "matricule"> & Partial<Pick<ReglesDeLecture, "lettres">>;
  /**
   * Le lecteur qui a relevé le plan (`VisionRead.lecteur`). Il décide si les
   * montants en chiffres arabes orientaux se lisent (`litLesChiffresOrientaux`) ;
   * absent, ils ne se lisent pas.
   */
  lecteur?: Lecteur;
  /**
   * Les repères imprimés qui nomment le CLIENT d'une facture (« السيد », « Client »,
   * « Livré à ») : ceux de la grille `facture` en base, les champs du client à
   * l'exclusion de ceux que le fournisseur emploie aussi. Absents, la lecture est
   * celle d'avant (`nomSousUnRepereDuClient`).
   */
  reperesDuClient?: readonly string[];
}): BuiltRead {
  const { tokens, selection, devises, deviseDuDossier, lecteur, regles } = params;
  const citations: FieldCitation[] = [];
  const flags: ReadFlag[] = [];

  /* ------------------------------------ 0. la devise de la pièce */

  const refsDesMontants: Ref[] = [
    ...selection.lines.flatMap((l) => [l.base_ht, l.vat_amount, l.ttc]),
    selection.totals.base_ht,
    selection.totals.vat,
    selection.totals.ttc,
    selection.totals.withholding,
    ...selection.articles.flatMap((a) => [
      a.quantity,
      a.unit_price_ht,
      a.unit_price_ttc,
      a.total_ht,
    ]),
    ...selection.other_charges.map((c) => c.amount),
  ];
  const decidee = deviseDeLaPiece(
    selection.currency,
    refsDesMontants.map((r) => (r ? texteDuMontantCite(tokens, r) : null)),
    devises[0]?.marques ?? [],
    deviseDuDossier,
  );
  if (decidee.code === null)
    flags.push({
      field: "currency",
      code: "DEVISE_INCOHERENTE",
      detail: enFrancais([decidee.pourquoi]),
    });
  // Le contrat veut une devise : celle du dossier s'y écrit, et le drapeau dit qu'elle n'est pas lue.
  else if (decidee.source === "dossier")
    flags.push({ field: "currency", code: "DEVISE_PAR_DEFAUT" });
  // La devise qui LIT les montants : celle de la pièce ; quand elle ne se
  // décide pas, ou que le référentiel ne la connaît pas, celle du dossier —
  // et le jugement, qui relit les mêmes textes, refuse.
  const codeLu = decidee.code ?? selection.currency?.toUpperCase() ?? deviseDuDossier;
  const trouvee =
    devises.find((d) => d.code === codeLu) ?? devises.find((d) => d.code === deviseDuDossier);
  if (!trouvee) throw new Error(`devise du dossier « ${deviseDuDossier} » absente du référentiel`);
  const devise: DeviseLue = trouvee;
  const decimals = devise.decimales;

  /* ------------------------------------ 1. le relevé et ses équations */

  const treillis = new Map<string, { ref: Ref; hypotheses: ReturnType<typeof lireHypotheses> }>();
  function lireHypotheses(field: string, ref: Ref) {
    return lireMontantDuPlan(tokens, field, ref ?? null, devise, null, undefined, lecteur)
      .hypotheses;
  }
  const relever = (field: string, ref: Ref): void => {
    treillis.set(field, { ref, hypotheses: lireHypotheses(field, ref) });
  };

  selection.lines.forEach((l, i) => {
    relever(`lines[${i}].base_ht`, l.base_ht);
    relever(`lines[${i}].vat_amount`, l.vat_amount);
    relever(`lines[${i}].ttc`, l.ttc);
  });
  relever("totals.base_ht", selection.totals.base_ht);
  relever("totals.vat", selection.totals.vat);
  relever("totals.ttc", selection.totals.ttc);
  // La retenue déduite sur la facture : le total désigné est alors le net à
  // payer, et elle entre dans son équation avec le sens que la grille lui a donné
  // (`withholding_sign`) : retranchée quand la variante la lit imprimée sans signe,
  // additionnée avec son signe quand elle est imprimée en négatif. Sans sens, le
  // signe imprimé décide — le moteur ne devine pas le sens d'un montant.
  const retenueRetranchee = selection.withholding_sign === "deducted";
  const retenue = selection.totals.withholding ? ["totals.withholding"] : [];
  const retenueEnPlus = retenueRetranchee ? [] : retenue;
  const retenueEnMoins = retenueRetranchee ? retenue : [];
  if (selection.totals.withholding) relever("totals.withholding", selection.totals.withholding);
  selection.articles.forEach((a, j) => {
    relever(`articles[${j}].quantity`, a.quantity);
    relever(`articles[${j}].unit_price_ht`, a.unit_price_ht);
    relever(`articles[${j}].unit_price_ttc`, a.unit_price_ttc);
    relever(`articles[${j}].total_ht`, a.total_ht);
  });
  selection.other_charges.forEach((c, k) => relever(`other_charges[${k}].amount`, c.amount));

  /*
   * ============================ UNE TVA NE DÉPASSE JAMAIS SA BASE (29 octobre 2026)
   *
   * Staging : une TVA de ligne lue 5 460 301,150 sur une base de 1 585,000 —
   * deux cellules jointes en un nombre — et le solveur l'a additionnée :
   * « donne 5460306.610 ». La lecture est corrigée à la racine
   * (`treillisMontant`), mais une plage mal désignée peut encore pointer un
   * montant lisible et absurde : la base voisine, le total du pied.
   *
   * Aucun taux n'est lu ici (R4) : l'invariant est qu'une taxe sur la valeur
   * ne dépasse pas la valeur. Une TVA de ligne dont TOUTES les lectures
   * dépassent TOUTES celles de sa base n'en est pas une : elle sort sans
   * valeur, avec un drapeau, et le solveur ne la voit pas — sans quoi il
   * l'additionnerait dans la TVA du pied. Une base illisible ne juge rien ;
   * une base ambiguë ne juge qu'avec sa plus grande lecture.
   *
   * Les TOTAUX du pied n'y passent pas, délibérément : leur TVA et leur base
   * entrent dans l'équation du TTC, qui juge déjà la facture ET dit quel
   * nombre ne tient pas. Le loyer du 4 octobre (HT lu « 3 » au lieu de
   * 3 020,000, TVA 573,800 juste) le montre : c'est la base qui était fausse,
   * et retirer la TVA aurait éteint le seul drapeau qui le disait.
   */
  const invraisemblables = new Map<string, string>();
  for (const [i] of selection.lines.entries()) {
    const tva = `lines[${i}].vat_amount`;
    const base = `lines[${i}].base_ht`;
    const lue = treillis.get(tva)!;
    const bases = treillis.get(base)!.hypotheses.map((h) => Math.abs(h.millimes));
    if (bases.length === 0 || lue.hypotheses.length === 0) continue;
    const plafond = Math.max(...bases);
    if (lue.hypotheses.every((h) => Math.abs(h.millimes) > plafond)) {
      invraisemblables.set(
        tva,
        `TVA lue ${lue.hypotheses.map((h) => depuisUniteMineure(h.millimes, decimals)).join(" ou ")}, ` +
          `plus grande que la base de sa ligne ${depuisUniteMineure(plafond, decimals)} : l'une des deux est mal lue`,
      );
      treillis.set(tva, { ...lue, hypotheses: [] });
    }
  }

  // Les équations. Aucune ne connaît de taux : un taux vit dans le paramétrage
  // daté (R4), et la TVA n'entre ici que comme un montant lu, additionné.
  //
  // Les DROITS HORS TVA en font partie, et c'est une correction du 5 octobre
  // 2026 : l'équation était « TTC = HT + TVA », sans eux. Sur la facture de
  // loyer du 4 octobre — 3 020,000 + 573,800 + 1,000 de timbre = 3 594,800 —
  // elle tombait à 3 593,800. Presque toute facture tunisienne porte un droit
  // de timbre, donc presque toute facture tunisienne violait cette contrainte.
  const droits = selection.other_charges.map((_, k) => `other_charges[${k}].amount`);
  const contraintes: Contrainte[] = [
    {
      type: "somme",
      total: "totals.ttc",
      parties: ["totals.base_ht", "totals.vat", ...droits, ...retenueEnPlus],
      moins: retenueEnMoins,
    },
  ];
  selection.lines.forEach((_, i) =>
    contraintes.push({
      type: "somme",
      total: `lines[${i}].ttc`,
      parties: [`lines[${i}].base_ht`, `lines[${i}].vat_amount`],
    }),
  );
  if (selection.lines.length > 0) {
    for (const [total, champ] of [
      ["totals.base_ht", "base_ht"],
      ["totals.vat", "vat_amount"],
      ["totals.ttc", "ttc"],
    ] as const) {
      contraintes.push({
        type: "somme",
        total,
        parties: [
          ...selection.lines.map((_, i) => `lines[${i}].${champ}`),
          // Même raison que ci-dessus : le TTC du pied porte les droits hors
          // TVA, que les lignes par taux, elles, ne portent pas — et, quand la
          // facture la déduit, la retenue (le total désigné est alors le net).
          ...(champ === "ttc" ? [...droits, ...retenueEnPlus] : []),
        ],
        moins: champ === "ttc" ? retenueEnMoins : [],
      });
    }
  }
  selection.articles.forEach((_, j) =>
    contraintes.push({
      type: "produit",
      total: `articles[${j}].total_ht`,
      quantite: `articles[${j}].quantity`,
      unitaire: `articles[${j}].unit_price_ht`,
    }),
  );
  if (selection.articles.length > 0) {
    contraintes.push({
      type: "somme",
      total: "totals.base_ht",
      parties: selection.articles.map((_, j) => `articles[${j}].total_ht`),
    });
  }

  const resolution = resoudreFacture(
    [...treillis.entries()].map(([champ, t]) => ({ champ, hypotheses: t.hypotheses })),
    contraintes,
    { decimales: decimals },
  );

  /* --------------------------------- 2. l'assemblage de l'extrait */

  const take = (
    field: string,
    ref: Ref,
    kind: "date" | "text",
    zone?: string,
    uiField?: string,
  ): string | null => {
    const genre = kind === "date" ? { date: regles.dates } : "text";
    const r = resolveFromTokenPlan(tokens, field, ref ?? null, genre, zone ?? null, {
      zone: zone ?? null,
      // Le champ confié à l'UI est nommé explicitement : la relecture d'audit
      // sait quel libellé d'écran portait ce token surligné.
      uiField: uiField ?? field,
    });
    if (r.citation) citations.push(r.citation);
    if (r.flag) flags.push(r.flag);
    return r.value;
  };

  /**
   * Un montant : la lecture quand elle est unique, la décision du solveur
   * quand l'arithmétique a tranché, et sinon rien — avec le drapeau qui dit
   * quelles lectures restaient en lice, pour que l'écran pose la question.
   */
  const montant = (field: string, ref: Ref, zone?: string, uiField?: string): string | null => {
    const m = lireMontantDuPlan(
      tokens,
      field,
      ref ?? null,
      devise,
      zone ?? null,
      { zone: zone ?? null, uiField: uiField ?? field },
      lecteur,
    );
    if (m.citation) citations.push(m.citation);

    const invraisemblable = invraisemblables.get(field);
    if (invraisemblable !== undefined) {
      flags.push({ field, code: "MONTANT_INVRAISEMBLABLE", detail: invraisemblable });
      return null;
    }

    const decide = resolution.valeurs.get(field);
    if (m.hypotheses.length > 1 && decide?.decidePar === "arithmetique") {
      const valeur = depuisUniteMineure(decide.millimes, decimals);
      flags.push({
        field,
        code: "DECIDE_PAR_ARITHMETIQUE",
        detail: `${m.flag?.detail ?? ""} — la facture ne boucle qu'avec ${valeur}`,
      });
      return valeur;
    }
    if (m.flag) flags.push(m.flag);
    return m.value;
  };

  /** Cite un token déjà lu sous un second nom de champ, sans le relire. */
  const citerAussi = (field: string, ref: Ref, zone?: string): void => {
    const m = lireMontantDuPlan(
      tokens,
      field,
      ref ?? null,
      devise,
      zone ?? null,
      { zone: zone ?? null, uiField: field },
      lecteur,
    );
    if (m.citation) citations.push(m.citation);
  };

  /*
   * LE NOM SOUS LE REPÈRE DU CLIENT N'EST PAS UN ÉMETTEUR (OCR-43, 27 nov. 2026).
   *
   * Imprimé après « السيد » ou « Client », sur la ligne du client, le nom
   * désigné comme émetteur est celui du client : le retenir faisait d'un achat
   * une vente, cohérente dans son inversion. Il n'est pas retenu, et le sens se
   * demande (`repere-du-client.ts`).
   */
  const repereDuNom =
    selection.issuer && params.reperesDuClient?.length
      ? nomSousUnRepereDuClient(tokens, selection.issuer, params.reperesDuClient)
      : null;
  const issuer =
    repereDuNom === null
      ? take("issuer", selection.issuer, "text", "entete", "piece.emetteur")
      : null;
  const documentDate = take(
    "document_date",
    selection.document_date,
    "date",
    "entete",
    "piece.date",
  );

  const lines: Array<Record<string, string>> = [];
  // Les citations de chaque ligne choisie, et si la ligne est gardée (voir après la boucle).
  const citationsDesLignes: Array<{ debut: number; fin: number; gardee: boolean }> = [];
  selection.lines.forEach((line, i) => {
    const debut = citations.length;
    const base = montant(`lines[${i}].base_ht`, line.base_ht, "totaux", "ligne.base.ht");
    const vat = montant(`lines[${i}].vat_amount`, line.vat_amount, "totaux", "ligne.tva");
    let ttc = montant(`lines[${i}].ttc`, line.ttc, "totaux", "ligne.ttc");
    if (ttc === null && base !== null && vat !== null) {
      ttc = toFixedStr(D(base).plus(vat), decimals);
      flags.push({
        field: `lines[${i}].ttc`,
        code: "DERIVED_BY_SOCLE",
        detail: "TTC = base HT + TVA (primitives du Socle)",
      });
    }
    citationsDesLignes.push({
      debut,
      fin: citations.length,
      gardee: base !== null && vat !== null && ttc !== null,
    });
    if (base === null || vat === null || ttc === null) return;
    lines.push({
      label: line.label,
      tax_code: line.tax_code,
      base_ht: base,
      vat_amount: vat,
      ttc,
    });
  });
  /*
   * LA CITATION SUIT SA LIGNE (revue de la PR 627, 23 décembre 2026). Les lignes gardées se
   * compactent (`lines.push`) : une ligne choisie au rang 1, derrière une ligne 0 écartée, est la
   * ligne 0 du payload. Ses citations prennent ce rang ; celles des lignes écartées se numérotent
   * APRÈS les lignes gardées, où aucun champ du payload ne les lit (le jugement les écarte,
   * `surLesLignesLues`). Sans ligne gardée, la première écartée reste au rang 0 : le jugement y
   * lit la base de la facture à un seul taux.
   */
  let garde = 0;
  let ecartee = lines.length;
  const rangs = citationsDesLignes.map((l) => (l.gardee ? garde++ : ecartee++));
  const auRang = (champ: string) =>
    champ.replace(/^lines\[(\d+)\]/, (_, i: string) => `lines[${rangs[Number(i)] ?? i}]`);
  for (const { debut, fin } of citationsDesLignes)
    for (let k = debut; k < fin; k++)
      citations[k] = { ...citations[k]!, field: auRang(citations[k]!.field) };
  for (const f of flags) if (f.field) f.field = auRang(f.field);

  const totalBase = montant("totals.base_ht", selection.totals.base_ht, "totaux", "piece.total.ht");
  let totalVat = montant("totals.vat", selection.totals.vat, "totaux", "piece.total.tva");
  const totalDesigne = montant("totals.ttc", selection.totals.ttc, "totaux", "piece.total.ttc");
  const totalRetenue = selection.totals.withholding
    ? montant("totals.withholding", selection.totals.withholding, "totaux", "piece.total.retenue")
    : null;

  /*
   * UN NET DONT LA RETENUE N'EST PAS LUE N'EST PAS UN TTC (rejeu OCR réel, 2 décembre 2026).
   *
   * Quand une retenue est désignée, le total désigné est le NET qu'elle laisse. Si la retenue ne
   * se lit pas — illisible, ou « 145.882 » à deux lectures sans que l'arithmétique ferme —, ce net
   * sortait quand même en `totals.ttc` : 9 579,617 posé comme TTC là où HT + TVA + timbre font
   * 9 725,499. Une valeur fausse portée comme TTC, d'où une TVA « TTC − HT » fausse en aval.
   *
   * Le net n'est donc pas porté ; la citation reste (le jugement relit les textes imprimés cités et
   * décide seul), et le drapeau dit pourquoi. Le moteur n'ajoute rien : il ne devine pas la retenue.
   */
  const netSansRetenue =
    selection.totals.withholding != null && totalRetenue === null && totalDesigne !== null;
  const totalTtc = netSansRetenue ? null : totalDesigne;
  if (netSansRetenue)
    flags.push({
      field: "totals.ttc",
      code: "ARITHMETIQUE_INCOHERENTE",
      detail:
        "le total désigné est un net à payer et sa retenue n'est pas lue : " +
        "il n'est pas porté comme TTC, qu'aucune équation ne vérifie sans elle",
    });

  /*
   * ======================== LA TVA D'UNE FACTURE À PLUSIEURS TAUX (recette du 11 novembre 2026)
   *
   * Une facture à 7 % et 19 % imprime une TVA PAR TAUX, et souvent aucun total de TVA.
   * Rien ne désigne alors `totals.vat` — ni le modèle, qui ne trouve aucun jeton, ni le
   * Sudoku, dont la grille prouve les instances par taux et non leur somme
   * (`selectionParLeSudoku`) — et la pièce sortait « TVA — », le HT, le timbre et le TTC
   * justes à côté. La TVA de la pièce est la SOMME de ses lignes par taux, chacune relue
   * dans le plan et citée : le Socle l'additionne, et le drapeau le dit.
   *
   * Seulement quand AUCUN total de TVA n'est désigné et que CHAQUE ligne a rendu sa TVA :
   * une ligne écartée (illisible, invraisemblable) ferait une somme partielle, donc fausse.
   * La somme n'est pas citée : elle n'est imprimée nulle part, et le jugement ne relit que
   * l'imprimé — il recalcule la TVA par ses taux et la confronte au TTC, comme avant.
   */
  if (
    totalVat === null &&
    !selection.totals.vat &&
    selection.lines.length > 0 &&
    lines.length === selection.lines.length
  ) {
    totalVat = toFixedStr(
      lines.reduce((s, l) => s.plus(D(l["vat_amount"]!)), D(0)),
      decimals,
    );
    flags.push({
      field: "totals.vat",
      code: "DERIVED_BY_SOCLE",
      detail: "TVA = somme des TVA par taux, chacune lue sur la pièce (primitives du Socle)",
    });
  }

  // Beaucoup de factures ne ventilent la TVA qu'au pied : aucune ligne ne survit
  // alors au filtre. On reconstitue une ligne unique à partir des totaux —
  // valeurs relues dans le plan de tokens, arithmétique confiée au Socle.
  if (lines.length === 0 && totalBase !== null) {
    const taxCode = selection.lines[0]?.tax_code ?? null;
    let vat = totalVat;
    if (vat === null && totalTtc !== null) {
      vat = toFixedStr(D(totalTtc).minus(D(totalBase)), decimals);
      flags.push({
        field: "lines[0].vat_amount",
        code: "DERIVED_BY_SOCLE",
        detail: "TVA = TTC − base HT (primitives du Socle)",
      });
    }
    // Le TTC de la ligne est HT + TVA, jamais le TTC imprimé : celui-ci peut
    // contenir un droit hors TVA. L'écart éventuel est traité par le Socle au
    // moment de l'écriture (résidu attribué au pack ou blocage).
    const ttc = vat !== null ? toFixedStr(D(totalBase).plus(D(vat)), decimals) : null;

    if (taxCode && vat !== null && ttc !== null) {
      lines.push({
        label: selection.lines[0]?.label ?? "Ligne",
        tax_code: taxCode,
        base_ht: totalBase,
        vat_amount: vat,
        ttc,
      });
      citerAussi("lines[0].base_ht", selection.totals.base_ht, "totaux");
      citerAussi("lines[0].vat_amount", selection.totals.vat, "totaux");
      flags.push({
        field: "lines[0].ttc",
        code: "DERIVED_BY_SOCLE",
        detail: "TTC de ligne = base HT + TVA (le TTC imprimé peut porter un droit hors TVA)",
      });

      flags.push({
        field: "lines[0]",
        code: "DERIVED_BY_SOCLE",
        detail: "ligne unique reconstituée depuis les totaux du pied de facture",
      });
    }
  }

  // Articles : la désignation et les quantités servent l'analyse. Aucun de ces
  // champs n'entre dans l'équilibre ; tous restent adossés à un token cité.
  const articles: Array<Record<string, string | null>> = [];
  selection.articles.forEach((a, i) => {
    const designation = take(
      `articles[${i}].designation`,
      a.designation,
      "text",
      "corps",
      "article.designation",
    );
    if (!designation) return;
    articles.push({
      designation,
      quantity: montant(`articles[${i}].quantity`, a.quantity, "corps", "article.quantite"),
      unit_price_ht: montant(
        `articles[${i}].unit_price_ht`,
        a.unit_price_ht,
        "corps",
        "article.pu.ht",
      ),
      unit_price_ttc: montant(
        `articles[${i}].unit_price_ttc`,
        a.unit_price_ttc,
        "corps",
        "article.pu.ttc",
      ),
      total_ht: montant(`articles[${i}].total_ht`, a.total_ht, "corps", "article.total.ht"),
      tax_code: a.tax_code ?? null,
    });
  });

  // Droits hors TVA : le montant est lu au plan de tokens, le compte viendra du
  // pack au moment de la proposition d'écriture.
  const otherCharges: Array<Record<string, string>> = [];
  selection.other_charges.forEach((c, i) => {
    const amount = montant(`other_charges[${i}].amount`, c.amount, "totaux", "piece.droit");
    if (amount === null) return;
    otherCharges.push({ code: c.code, label: "", amount });
  });

  /*
   * ================================ LES RÉFÉRENCES, ET LES DEUX QUI TRANCHENT
   *
   * Deux de ces noms ne sont pas des références comme les autres : ce sont
   * eux que `lireLeSens` lit juste en dessous pour décider si la pièce est un
   * achat ou une vente. Ils ne sont plus écrits ici en littéral — ils
   * viennent de `REFERENCES_QUI_TRANCHENT_LE_SENS`, la liste que le
   * validateur de recettes réserve déjà. Un renommage d'un seul côté n'est
   * plus possible : il n'y a plus qu'un côté.
   *
   * Et un nom qui RESSEMBLE à l'un d'eux sans en être un ne passe plus en
   * silence. L'invite impose « matricule_fiscal » au modèle et ne le vérifie
   * pas : un modèle qui rendait « mf » désignait le bon jeton, la lecture
   * était juste, la citation pointait le bon endroit — et la déduction du
   * sens recevait `null` des deux côtés. Pire que « à confirmer » : elle
   * retombait alors sur le sens que le MODÈLE avait proposé, celui-là même
   * qu'elle a été écrite pour cesser de croire (5 octobre 2026, « vente »
   * sur un achat, les deux matricules inversés).
   *
   * Ce qu'on ne fait PAS ici, et c'est délibéré : renommer la clé à la place
   * du modèle, deviner ce qu'il voulait dire, ou retenir la désignation
   * « puisqu'elle pointe le bon jeton ». Le produit a un langage pour le
   * doute, et un drapeau qui dit « ce nom ressemble à celui qui tranche le
   * sens, je ne l'ai pas pris » vaut mieux qu'une déduction au jugé.
   */
  const [NOM_MATRICULE_EMETTEUR, NOM_MATRICULE_CLIENT] = REFERENCES_QUI_TRANCHENT_LE_SENS;
  const nomsQuiTranchent = new Set<string>(REFERENCES_QUI_TRANCHENT_LE_SENS);

  const references: Record<string, string> = {};
  const referencesEmpruntees: string[] = [];
  for (const [key, ref] of Object.entries(selection.references)) {
    if (
      !nomsQuiTranchent.has(key) &&
      empruntAuVocabulaireReserve(key, REFERENCES_QUI_TRANCHENT_LE_SENS)
    ) {
      flags.push({
        field: `references.${key}`,
        code: "SENS_A_CONFIRMER",
        detail:
          `La référence « ${key} » emprunte au vocabulaire qui tranche le sens de la pièce ` +
          `sans être l'un des deux noms attendus (${REFERENCES_QUI_TRANCHENT_LE_SENS.join(", ")}) : ` +
          `elle n'a pas été retenue, et le sens n'a pas pu en être déduit.`,
      });
      referencesEmpruntees.push(key);
      continue;
    }
    const v = take(`references.${key}`, ref, "text", "entete", `piece.reference.${key}`);
    if (v !== null) references[key] = v;
  }

  /*
   * Le sens de la pièce, déduit des matricules relus au plan.
   *
   * Placé ICI et pas plus haut : il a besoin des références, qui viennent
   * d'être relues. Et placé dans le filtre et non dans les contrôles, parce
   * qu'un contrôle en aval ne fait que signaler — il ne rend pas le sens juste,
   * et c'est `document_kind` qui décide du journal dans lequel la pièce part.
   */
  const sens = lireLeSens({
    matriculeDossier: params.matriculeDossier,
    matriculeEmetteur: references[NOM_MATRICULE_EMETTEUR] ?? null,
    matriculeClient: references[NOM_MATRICULE_CLIENT] ?? null,
    sensDuModele: selection.document_kind,
    format: regles.matricule,
  });
  if (sens.signalement) {
    flags.push({
      field: "document_kind",
      code: "SENS_A_CONFIRMER",
      detail: sens.signalement,
    });
  }

  if (repereDuNom !== null) {
    flags.push({
      field: "document_kind",
      code: "SENS_A_CONFIRMER",
      detail:
        `Le nom désigné comme émetteur est imprimé sous le repère « ${repereDuNom} », celui du client : ` +
        `il n'a pas été retenu comme émetteur, et le sens de la pièce n'a pas été déduit. ` +
        `Indiquez s'il s'agit d'un achat ou d'une vente.`,
    });
  }

  /*
   * UN NOM EMPRUNTÉ NE LAISSE PAS LE MODÈLE DÉCIDER À SA PLACE.
   *
   * C'est la moitié silencieuse du défaut, et la plus mauvaise. Quand les deux
   * matricules arrivent sous des noms refusés, `lireLeSens` n'en voit AUCUN —
   * et son dernier recours, prévu pour la pièce qui n'en imprime pas, est de
   * suivre le modèle. La pièce sortait donc avec le sens que le modèle avait
   * proposé, sans drapeau, alors qu'un matricule était sur le papier, désigné,
   * et lisible : exactement la confiance que cette déduction a remplacée.
   *
   * Un seul nom emprunté suffit à retirer la décision, y compris quand l'autre
   * côté se compare : le matricule perdu est peut-être celui qui aurait dit
   * « des deux côtés ». On refuse large, comme la règle de vocabulaire.
   */
  if (referencesEmpruntees.length > 0) {
    flags.push({
      field: "document_kind",
      code: "SENS_A_CONFIRMER",
      detail:
        `Le sens de la pièce n'a pas été déduit : ` +
        `${referencesEmpruntees.map((k) => `« ${k} »`).join(", ")} ` +
        `${referencesEmpruntees.length > 1 ? "désignent" : "désigne"} peut-être un matricule, ` +
        `sous un nom que la lecture ne peut pas reconnaître. Indiquez s'il s'agit d'un achat ou d'une vente.`,
    });
  }

  /*
   * ======================================= LE TOTAL ÉCRIT EN LETTRES (2 novembre 2026)
   *
   * Une photo MyTek : « 510,000 » relevé « 810,000 », et « Cinq Cent Dix Dinars »
   * écrit sous les totaux. Le sudoku a fermé la pièce par le montant en lettres et
   * cite cette phrase comme total (`par_lettres`). Ces mots ne se lisent pas en
   * chiffres : sans rien de plus, le TTC sortait vide et la lecture « partielle ».
   *
   * Il se recompose ici, par le Socle, à une condition stricte : la phrase citée
   * se lit en lettres avec le lexique du pack, dans la devise de la pièce, et sa
   * valeur ÉGALE HT + TVA + droits lus. Sinon il reste vide. Le jugement relit
   * la même phrase et le dit (« le total en chiffres ne se lit pas »).
   */
  let ttcRetenu = totalTtc;
  if (
    ttcRetenu === null &&
    !netSansRetenue &&
    totalBase !== null &&
    totalVat !== null &&
    selection.totals.ttc &&
    regles.lettres
  ) {
    const texte = texteDuMontantCite(tokens, selection.totals.ttc);
    const mots = texte ? texte.split(/\s+/u).filter((m) => m.length > 0) : [];
    const lu = mots.length > 0 ? lireLeMontantEnLettres(mots, regles.lettres) : null;
    // La retenue lue y entre avec le sens de la grille : retranchée quand elle est imprimée
    // sans signe, additionnée avec son signe sinon (imprimée en négatif, elle retranche).
    const retenueLue = D(totalRetenue ?? 0);
    const somme = otherCharges.reduce(
      (s, c) => s.plus(D(c["amount"]!)),
      D(totalBase)
        .plus(D(totalVat))
        .plus(retenueRetranchee ? retenueLue.neg() : retenueLue),
    );
    if (lu && lu.devise === devise.code && lu.mots > 0) {
      const unite = 10 ** decimals;
      const enLettres = D(lu.majeures).plus(D(lu.mineures ?? 0).div(unite));
      if (enLettres.eq(somme)) {
        ttcRetenu = toFixedStr(somme, decimals);
        flags.push({
          field: "totals.ttc",
          code: "DERIVED_BY_SOCLE",
          detail: `TTC = HT + TVA + droits, égal au montant écrit en lettres « ${mots.join(" ")} »`,
        });
      }
    }
  }

  const candidate = {
    contract: "extract.v1",
    // Illisible, un champ reste VIDE : jamais « » ni « 0 », qui passaient la
    // validation du contrat et pouvaient finir dans une écriture (3B, 18 sept.).
    issuer: issuer ?? null,
    document_date: documentDate ?? null,
    currency: codeLu,
    lines,
    articles,
    other_charges: otherCharges,
    totals: {
      base_ht: totalBase ?? null,
      vat: totalVat ?? null,
      ttc: ttcRetenu ?? null,
      ...(totalRetenue !== null ? { withholding: totalRetenue } : {}),
    },
    references,
    // La confiance globale du désignateur, sous une clé stable : c'est
    // elle qui groupe les propositions du cabinet par confiance.
    field_confidence: { [CLE_CONFIANCE_GLOBALE]: selection.overall_confidence },
    /*
     * LE SENS EST DÉDUIT, PAS CRU.
     *
     * Le dossier connaît son matricule : la position de celui-ci sur la pièce
     * dit si elle est un achat ou une vente, sans appeler personne. Le modèle
     * n'est consulté que là où aucun matricule n'est lisible, et confronté
     * partout ailleurs.
     *
     * Quand la déduction refuse de trancher — matricule du dossier des deux
     * côtés, d'aucun des deux, ou incomplet — `document_kind` reste null. Le
     * contrat l'exige non nul, donc la lecture se dit PARTIELLE et l'écran pose
     * la question. C'est exactement ce qu'on veut : pas de choix silencieux sur
     * le sens d'une pièce.
     */
    document_kind: referencesEmpruntees.length > 0 || repereDuNom !== null ? null : sens.sens,
  };

  /*
   * Les équations qui ne tiennent pas, dites une fois chacune.
   *
   * Posé le 5 octobre 2026. Jusque-là le solveur évaluait ses contraintes pour
   * CHOISIR entre des lectures, et ne disait jamais rien quand il n'avait rien
   * à choisir : une facture dont tous les montants sont nets mais faux passait
   * en silence. C'est ce qui est arrivé au loyer du 4 octobre.
   *
   * Le détail porte les deux nombres, délibérément : « la facture ne tient
   * pas » n'apprend rien à qui doit la corriger, alors que l'écart entre ce
   * que l'équation donne et ce que la pièce imprime désigne le montant à
   * relire. Ici, 576,800 contre 3,000 — l'ordre de grandeur suffit à voir
   * qu'un montant a été amputé.
   */
  for (const v of resolution.violations) {
    flags.push({
      field: v.champ,
      code: "ARITHMETIQUE_INCOHERENTE",
      detail:
        `${v.parties.join(v.operation === "produit" ? " × " : " + ")}${(v.moins ?? []).map((m) => ` − ${m}`).join("")} donne ${depuisUniteMineure(v.calcule, decimals)}, ` +
        `la pièce porte ${depuisUniteMineure(v.lu, decimals)}`,
    });
  }

  flags.push(...drapeauxLusParIa(citations, tokens));

  const parsed = ExtractV1.safeParse(candidate);
  return {
    contract: parsed.success ? "extract.v1" : "extract.v1.partiel",
    extract: candidate,
    citations,
    flags,
    valid: parsed.success,
  };
}

/**
 * Un drapeau `LU_PAR_IA` par champ dont un jeton cité a été lu par un modèle de vision
 * (`PageToken.luPar`, `zones-par-ia.ts`) : il dit d'où vient le texte, au journal et au cabinet,
 * et l'état du champ en tient compte (`lecture-par-champ.ts`). Il ne refuse rien.
 */
export function drapeauxLusParIa(
  citations: readonly FieldCitation[],
  tokens: readonly PageToken[],
): ReadFlag[] {
  const parPlace = new Map(tokens.map((t) => [`${t.page}:${t.ordinal}`, t]));
  const vus = new Set<string>();
  const drapeaux: ReadFlag[] = [];
  for (const c of citations) {
    if (vus.has(c.field)) continue;
    for (let o = c.ordinal; o <= (c.ordinalEnd ?? c.ordinal); o++) {
      const modele = parPlace.get(`${c.page}:${o}`)?.luPar;
      if (!modele) continue;
      vus.add(c.field);
      drapeaux.push({ field: c.field, code: "LU_PAR_IA", detail: modele });
      break;
    }
  }
  return drapeaux;
}
