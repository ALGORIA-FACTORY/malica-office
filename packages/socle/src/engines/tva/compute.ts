import { D, sum, toFixedStr } from "../../domain/decimal.ts";
import { resolveTaxRate } from "../../domain/tax-rates.ts";
import type { CurrencyDef, TaxRateRow } from "../../domain/types.ts";
import type { ExtractV1 } from "../../contracts/extract.v1.ts";
import type { SensDeTva, SensDUneLigneDeTva, TvaV1 } from "../../contracts/tva.v1.ts";

/**
 * Les lignes de la déclaration, telles que le référentiel les définit
 * (`ref.tva_declaration_lignes`) : le moteur les remplit, il n'en invente
 * aucune. `nature_par_defaut` reçoit une ligne d'extrait sans nature.
 */
export interface DeclarationInput {
  nature_par_defaut: string;
  /** La ligne qui reçoit chaque (sens, nature) : la seule règle de rangement (R10). */
  affectations: ReadonlyArray<{ sens: SensDeTva; nature: string; ligne: string | null }>;
  lignes: ReadonlyArray<{
    code: string;
    label: string;
    sens: SensDUneLigneDeTva;
    nature: string | null;
    /** Une ligne d'information reçoit les achats de ce code de taxe, hors TVA. */
    tax_code?: string | null | undefined;
    /** Ce code couvre une TVA payée et non déduite : une pièce qui ne la dit pas est à compléter. */
    taxe_supportee?: boolean | undefined;
    ordinal: number;
    incertain: boolean;
  }>;
}

export interface TvaInput {
  period: string; // "YYYY-MM"
  currency: CurrencyDef;
  tax_rates: readonly TaxRateRow[];
  declaration: DeclarationInput;
  achats: ReadonlyArray<{ item_id: string | null; extract: ExtractV1 }>;
  ventes: ReadonlyArray<{ item_id: string | null; extract: ExtractV1 }>;
}

type Seau = {
  tax_code: string;
  nature: string;
  rate: string;
  base: string;
  vat: string;
  ligne: string | null;
};

/**
 * Un seau par taux ET par nature. La nature d'une ligne est la sienne, ou la
 * nature par défaut du référentiel pour un extrait d'avant la nature ; une
 * nature que le serveur n'a pas pu attribuer est comptée à part (`par_defaut`).
 */
function bucketize(
  items: ReadonlyArray<{ item_id: string | null; extract: ExtractV1 }>,
  rates: readonly TaxRateRow[],
  natureParDefaut: string,
  refused: TvaV1["refused"],
  parDefaut: TvaV1["par_defaut"],
): Seau[] {
  const map = new Map<string, Seau>();
  for (const { item_id, extract } of items) {
    for (const line of extract.lines) {
      const rate = resolveTaxRate(rates, line.tax_code, extract.document_date);
      if (!rate) {
        refused.push({
          reason: `MISSING_TAX_RATE:${line.tax_code}@${extract.document_date}`,
          item_id,
        });
        continue;
      }
      const nature = line.nature ?? natureParDefaut;
      if (line.nature_attribuee === false)
        parDefaut.push({ reason: "NATURE_NON_ATTRIBUEE", item_id, tax_code: line.tax_code });
      const cle = `${line.tax_code}\u0000${nature}`;
      const cur = map.get(cle) ?? {
        tax_code: line.tax_code,
        nature,
        rate: rate.rate,
        base: "0",
        vat: "0",
        ligne: null,
      };
      cur.base = D(cur.base).plus(line.base_ht).toString();
      cur.vat = D(cur.vat).plus(line.vat_amount).toString();
      map.set(cle, cur);
    }
  }
  return Array.from(map.values());
}

/**
 * Chaque seau sur la ligne du référentiel de son sens : celle de sa nature,
 * sinon celle qui reçoit toutes les natures. Un seau dont la nature n'a pas de
 * ligne passe sur celle de la nature par défaut, et il est COMPTÉ : la somme
 * des lignes d'un sens est toujours le total de ce sens.
 */
function remplirLaDeclaration(
  declaration: DeclarationInput,
  seaux: Record<SensDeTva, Seau[]>,
  items: Record<SensDeTva, ReadonlyArray<{ item_id: string | null; extract: ExtractV1 }>>,
  rates: TvaInput["tax_rates"],
  parDefaut: TvaV1["par_defaut"],
  sansLigne: TvaV1["sans_ligne"],
  dec: number,
): TvaV1["declaration"] {
  const lignes = [...declaration.lignes].sort((a, b) => a.ordinal - b.ordinal);
  // L'affectation du référentiel (dossier, cabinet, pack) : jamais devinée ici.
  const ligneDe = (sens: SensDeTva, nature: string) => {
    const code = declaration.affectations.find(
      (a) => a.sens === sens && a.nature === nature,
    )?.ligne;
    return lignes.find((l) => l.code === code && l.sens === sens);
  };
  const cumul = new Map(lignes.map((l) => [l.code, { base: D(0), vat: D(0) }]));
  const aCompleter = new Map<string, number>();
  /*
   * Un achat dont le code a sa ligne d'information n'a rien à déduire : il s'y range hors TVA, et
   * ne gonfle plus la base de la TVA déductible.
   */
  const informationDe = (code: string) =>
    lignes.find((l) => l.sens === "information" && l.tax_code === code);
  for (const ligne of lignes.filter((l) => l.sens === "information")) {
    // Une ligne refusée faute de taux à sa date n'a pas de base ici : sa taxe ne s'en retranche pas.
    const siens = items.deductible.filter(
      ({ extract }) =>
        extract.lines.some((l) => l.tax_code === ligne.tax_code) &&
        resolveTaxRate(rates, ligne.tax_code!, extract.document_date),
    );
    const c = cumul.get(ligne.code)!;
    for (const { extract } of siens) {
      const taxe = extract.vat_non_deductible?.[ligne.tax_code!];
      if (taxe) c.base = c.base.minus(taxe);
      else if (ligne.taxe_supportee)
        aCompleter.set(ligne.code, (aCompleter.get(ligne.code) ?? 0) + 1);
    }
  }
  for (const sens of ["collectee", "deductible"] as const) {
    for (const seau of seaux[sens]) {
      const information = sens === "deductible" ? informationDe(seau.tax_code) : undefined;
      if (information) {
        seau.ligne = information.code;
        const c = cumul.get(information.code)!;
        c.base = c.base.plus(seau.base);
        continue;
      }
      let ligne = ligneDe(sens, seau.nature);
      if (!ligne) {
        // Le référentiel n'a pas de ligne pour cette nature : chaque pièce qui
        // la porte est nommée, et sa TVA rejoint la nature par défaut.
        for (const { item_id, extract } of items[sens])
          for (const l of extract.lines)
            if (
              l.tax_code === seau.tax_code &&
              (l.nature ?? declaration.nature_par_defaut) === seau.nature
            )
              parDefaut.push({
                reason: `NATURE_SANS_LIGNE:${seau.nature}`,
                item_id,
                tax_code: l.tax_code,
              });
        ligne = ligneDe(sens, declaration.nature_par_defaut);
      }
      if (!ligne) {
        // Aucune ligne pour ce sens : le référentiel est incomplet. Le seau
        // compte dans les totaux, aucune ligne ne le porte, et il est NOMMÉ à
        // part — ce n'est pas une ligne « sans taux » (revue de #145).
        sansLigne.push({
          sens,
          tax_code: seau.tax_code,
          nature: seau.nature,
          vat: toFixedStr(D(seau.vat), dec),
        });
        continue;
      }
      seau.ligne = ligne.code;
      const c = cumul.get(ligne.code)!;
      c.base = c.base.plus(seau.base);
      c.vat = c.vat.plus(seau.vat);
    }
  }
  return lignes.map((l) => ({
    code: l.code,
    label: l.label,
    sens: l.sens,
    nature: l.nature,
    base: toFixedStr(cumul.get(l.code)!.base, dec),
    vat: toFixedStr(cumul.get(l.code)!.vat, dec),
    incertain: l.incertain,
    ...(aCompleter.has(l.code) ? { a_completer: aCompleter.get(l.code)! } : {}),
  }));
}

export function computeTva(input: TvaInput): TvaV1 {
  const refused: TvaV1["refused"] = [];
  const parDefaut: TvaV1["par_defaut"] = [];
  const sansLigne: TvaV1["sans_ligne"] = [];
  const natureParDefaut = input.declaration.nature_par_defaut;
  const collectee = bucketize(input.ventes, input.tax_rates, natureParDefaut, refused, parDefaut);
  const deductible = bucketize(input.achats, input.tax_rates, natureParDefaut, refused, parDefaut);
  const dec = input.currency.decimals;
  const totCol = sum(collectee.map((b) => b.vat));
  const totDed = sum(deductible.map((b) => b.vat));
  const solde = totCol.minus(totDed);
  const declaration = remplirLaDeclaration(
    input.declaration,
    { collectee, deductible },
    { collectee: input.ventes, deductible: input.achats },
    input.tax_rates,
    parDefaut,
    sansLigne,
    dec,
  );
  const arrondi = (b: Seau) => ({
    ...b,
    base: toFixedStr(D(b.base), dec),
    vat: toFixedStr(D(b.vat), dec),
  });
  return {
    contract: "tva.v1",
    period: input.period,
    currency: input.currency.code,
    collectee: collectee.map(arrondi),
    deductible: deductible.map(arrondi),
    totals: {
      collectee: toFixedStr(totCol, dec),
      deductible: toFixedStr(totDed, dec),
      solde: toFixedStr(solde, dec),
    },
    declaration,
    par_defaut: parDefaut,
    sans_ligne: sansLigne,
    refused,
  };
}
