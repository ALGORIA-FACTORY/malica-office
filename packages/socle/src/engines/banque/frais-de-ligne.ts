/**
 * Les frais bancaires qu'une ligne de relevé porte — désignation déterministe.
 *
 * Décision du dirigeant (14 décembre 2026) : Malica ne propose une écriture que pour peu de
 * pièces, pour ne pas faire d'erreurs ; les frais et agios du relevé en font partie. Ce moteur
 * dit, pour des lignes de relevé sans vis-à-vis, lesquelles sont des frais, et à quel code de
 * taxe. Il ne compose pas l'écriture : les comptes viennent des rôles du modèle d'écriture
 * (`ref.entry_templates`), au paramétrage du dossier (R4, R10). Aucun modèle ne décide (R3).
 *
 *   - le LIBELLÉ : une ligne est un frais quand son libellé répond à un motif du référentiel
 *     (`ref.libelles_de_frais_bancaires`), le premier par rang ; rien n'est écrit ici ;
 *   - le SENS : seule une sortie est un frais ; une entrée (un remboursement) ne l'est pas ;
 *   - la TVA SE PROUVE, elle ne se devine pas : une ligne de TVA (« TVA SUR COMMISSIONS ») se
 *     marie à UNE ligne de frais du même jour quand son montant est exactement celui des frais
 *     multipliés par UN taux du pack, arrondi à l'unité de la devise. Les deux lignes prennent
 *     alors ce code. Dans le doute (deux frais, deux taux, aucun), rien n'est marié ;
 *   - une TVA dont le libellé ne nomme aucune commission n'est un frais qu'à côté de commissions du
 *     même jour, et moindre qu'elles : sinon c'est peut-être celle que l'on doit à l'État, et la
 *     ligne reste une question ;
 *   - un frais sans TVA prouvée garde sa reconnaissance, sans code de taxe : le régime que la
 *     comptabilité a dit pour ce libellé (`regime`), sinon rien — c'est au comptable de choisir.
 *
 * Module pur : aucune base, aucun réseau.
 */
import { D } from "../../domain/decimal.ts";
import type { BankLine } from "../../contracts/rapprochement.v1.ts";

/** Un motif de libellé du référentiel : ce que la ligne est, et son régime de taxe s'il est dit. */
export interface LibelleDeFrais {
  code: string;
  /** Expression régulière, sans casse, sur le libellé sans accents. */
  motif: string;
  /** La grandeur du modèle d'écriture que la ligne porte : « tva », ou un frais. */
  grandeur: string;
  /** Le code de taxe d'un frais quand aucune TVA ne le prouve ; nul : il se prouve. */
  regime: string | null;
  /** Le libellé ne suffit pas : la ligne n'est un frais qu'à côté d'une commission du même jour. */
  avecUnFraisDuJour?: boolean;
}

/** Un taux de TVA du pack en vigueur à la date des lignes. */
export interface TauxDeTva {
  code: string;
  taux: string;
}

/** Ce que le moteur dit d'une ligne de frais. */
export interface FraisDeLigne {
  ligneId: string;
  /** Le motif reconnu (`ref.libelles_de_frais_bancaires.code`). */
  libelle: string;
  grandeur: string;
  /** Le montant de la sortie, positif. */
  montant: string;
  /** Le code de taxe : le taux prouvé, ou le régime dit par le cabinet ; nul : à choisir. */
  taxCode: string | null;
  /** La ligne mariée : la TVA d'un frais, ou le frais d'une TVA. */
  mariee: string | null;
  /** La ligne est la TVA de frais : elle s'inscrit avec eux. */
  estUneTva: boolean;
}

/** La grandeur qui, dans un modèle d'écriture, porte la TVA. */
export const GRANDEUR_TVA = "tva";

export const sansAccents = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "");

/** Le premier motif, par l'ordre reçu, auquel le libellé répond ; un motif nul ne reconnaît rien. */
export function reconnaitre<M extends { motif: string | null }>(
  ligne: Pick<BankLine, "label" | "reference">,
  motifs: readonly M[],
): M | undefined {
  const texte = sansAccents(`${ligne.label} ${ligne.reference ?? ""}`);
  return motifs.find((m) => m.motif !== null && new RegExp(m.motif, "iu").test(texte));
}

/**
 * Un libellé reconnu est-il bien un frais ? `fraisDuJour` : les montants des commissions et agios du
 * même jour. Un montant non lu ne contredit rien.
 */
export function estUnFrais(
  libelle: Pick<LibelleDeFrais, "avecUnFraisDuJour">,
  montant: string | null,
  fraisDuJour: readonly (string | null)[],
): boolean {
  if (!libelle.avecUnFraisDuJour) return true;
  if (fraisDuJour.length === 0) return false;
  const lus = fraisDuJour.filter((m) => m !== null);
  if (montant === null || lus.length < fraisDuJour.length) return true;
  return D(montant).lt(lus.reduce((somme, m) => somme.plus(D(m)), D(0)));
}

/**
 * Les codes des taux qui, appliqués aux frais, donnent la TVA imprimée à l'arrondi près : l'écart
 * ne dépasse pas une demi-unité de la devise. Le mode d'arrondi de la banque n'est pas supposé.
 */
function tauxQuiProuvent(
  frais: string,
  tva: string,
  taux: readonly TauxDeTva[],
  decimales: number,
): string[] {
  return taux
    .filter((t) => D(t.taux).gt(0))
    .filter((t) =>
      D(frais)
        .mul(D(t.taux))
        .minus(D(tva))
        .abs()
        .lte(D(5).mul(D(10).pow(-(decimales + 1)))),
    )
    .map((t) => t.code);
}

/**
 * Les frais que portent les lignes, mariés quand rien n'est ambigu. Les libellés vont par rang.
 * `releve` : toutes les lignes des mêmes jours, celles déjà inscrites comprises.
 */
export function fraisDesLignes(
  lignes: readonly BankLine[],
  libelles: readonly LibelleDeFrais[],
  taux: readonly TauxDeTva[],
  decimales: number,
  releve: readonly BankLine[] = lignes,
): FraisDeLigne[] {
  const sorties = (de: readonly BankLine[]) =>
    de.flatMap((l) => {
      if (!D(l.montant).isNegative()) return [];
      const lib = reconnaitre(l, libelles);
      return lib ? [{ ligne: l, lib, montant: D(l.montant).abs().toString() }] : [];
    });
  const temoins = sorties(releve).filter((r) => r.lib.grandeur !== GRANDEUR_TVA);
  const reconnues = sorties(lignes).filter((r) =>
    estUnFrais(
      r.lib,
      r.montant,
      temoins.filter((x) => x.ligne.at === r.ligne.at).map((x) => x.montant),
    ),
  );
  const frais = reconnues.filter((r) => r.lib.grandeur !== GRANDEUR_TVA);
  const tvas = reconnues.filter((r) => r.lib.grandeur === GRANDEUR_TVA);

  // Chaque TVA : les frais du même jour qu'un seul taux prouve.
  const candidats = new Map(
    tvas.map((t) => [
      t.ligne.id,
      frais.flatMap((f) => {
        if (f.ligne.at !== t.ligne.at) return [];
        const codes = tauxQuiProuvent(f.montant, t.montant, taux, decimales);
        return codes.length === 1 ? [{ frais: f.ligne.id, code: codes[0]! }] : [];
      }),
    ]),
  );
  // Un frais désigné par deux TVA n'est marié à aucune.
  const designations = new Map<string, number>();
  for (const c of candidats.values())
    for (const x of c) designations.set(x.frais, (designations.get(x.frais) ?? 0) + 1);
  const mariages = new Map<string, { tva: string; code: string }>();
  for (const [tva, c] of candidats)
    if (c.length === 1 && designations.get(c[0]!.frais) === 1)
      mariages.set(c[0]!.frais, { tva, code: c[0]!.code });
  const mariageDeLaTva = new Map(
    [...mariages].map(([f, m]) => [m.tva, { frais: f, code: m.code }]),
  );

  return reconnues.map((r): FraisDeLigne => {
    const base = {
      ligneId: r.ligne.id,
      libelle: r.lib.code,
      grandeur: r.lib.grandeur,
      montant: r.montant,
      estUneTva: r.lib.grandeur === GRANDEUR_TVA,
    };
    if (base.estUneTva) {
      const m = mariageDeLaTva.get(r.ligne.id);
      return { ...base, taxCode: m?.code ?? null, mariee: m?.frais ?? null };
    }
    const m = mariages.get(r.ligne.id);
    return { ...base, taxCode: m?.code ?? r.lib.regime, mariee: m?.tva ?? null };
  });
}
