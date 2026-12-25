/**
 * Le verrou du banc de lecture : ce que le moteur prouve, et ce qu'il affirme à tort, sur le jeu
 * fictif d'ALGORIA (`outils/jeu-algoria`), relevés OCR gardés dans le dépôt.
 *
 * L'état est exact dans les deux sens. Une valeur fausse de plus, une pièce qui ne se prouve plus
 * ou une panne bloquent la fusion. Une faute corrigée ou une pièce nouvellement prouvée doivent
 * s'inscrire aussi (`--ecrire-verrou`) : un gain qui n'est pas verrouillé se reperd sans bruit.
 */
export interface MesureAuVerrou {
  readonly corpus: string;
  readonly id: string;
  readonly issue: string;
  readonly erreur?: string | undefined;
}

export interface VerrouDuBanc {
  readonly regle: string;
  /** Les pièces dont la lecture est prouvée. */
  readonly prouvees: readonly string[];
  /** Les fautes connues, à corriger : jamais une permission d'en ajouter. */
  readonly fautes: Readonly<Record<string, number>>;
}

export const REGLE_DU_VERROU =
  "État exact du banc de lecture (outils/jeu-algoria, pièces fictives, relevés OCR gardés). Une faute de plus, une pièce qui ne se prouve plus ou une panne font échouer la CI. Une faute de moins ou une preuve de plus se verrouille : relancer le banc avec --ecrire-verrou. Ajouter une faute à cette liste demande de dire pourquoi dans la PR.";

const compter = (cles: readonly string[]): Record<string, number> => {
  const n: Record<string, number> = {};
  for (const cle of [...cles].sort()) n[cle] = (n[cle] ?? 0) + 1;
  return n;
};

export function etatDuBanc(
  mesures: readonly MesureAuVerrou[],
  fautes: readonly string[],
): VerrouDuBanc {
  return {
    regle: REGLE_DU_VERROU,
    prouvees: mesures
      .filter((m) => m.issue === "prouvee")
      .map((m) => `${m.corpus} ${m.id}`)
      .sort(),
    fautes: compter(fautes),
  };
}

/** Les écarts entre le banc et son verrou, une phrase chacun ; vide : rien n'a bougé. */
export function ecartsAuVerrou(
  verrou: VerrouDuBanc,
  mesures: readonly MesureAuVerrou[],
  fautes: readonly string[],
): string[] {
  const etat = etatDuBanc(mesures, fautes);
  const avant = new Set(verrou.prouvees);
  const apres = new Set(etat.prouvees);
  const cles = new Set([...Object.keys(verrou.fautes), ...Object.keys(etat.fautes)]);
  return [
    ...mesures.filter((m) => m.erreur).map((m) => `PANNE ${m.corpus} ${m.id} : ${m.erreur}`),
    ...[...cles].sort().flatMap((cle) => {
      const [n, v] = [etat.fautes[cle] ?? 0, verrou.fautes[cle] ?? 0];
      if (n === v) return [];
      return [`${n > v ? "FAUTE NOUVELLE" : "faute corrigée, à verrouiller"} ${cle} (${v} → ${n})`];
    }),
    ...[...avant].filter((p) => !apres.has(p)).map((p) => `PREUVE PERDUE ${p}`),
    ...[...apres].filter((p) => !avant.has(p)).map((p) => `preuve gagnée, à verrouiller ${p}`),
  ];
}
