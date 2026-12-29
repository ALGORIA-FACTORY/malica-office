/** La retenue d'un règlement telle que la comptabilité la saisit. */
export interface SaisieDeRetenue {
  codes: string[];
  /** Rien tant que la personne n'a pas touché le champ : le montant proposé se montre. */
  base: string | null;
  tva: string;
  /** Rien tant que la personne n'a pas touché le champ : le montant proposé se montre. */
  assietteIR: string | null;
  convention: string;
  codeTva: string;
  justification: string;
  /**
   * Sous le seuil, rien n'est demandé ; le comptable peut quand même déclarer une retenue sans
   * seuil (honoraires, loyers, non-résidents).
   */
  declarer: boolean;
  /** La retenue reconnue a déjà rempli le formulaire : ce que la personne en a fait reste. */
  preremplie: boolean;
}

export const SAISIE_DE_RETENUE_VIDE: SaisieDeRetenue = {
  codes: [],
  base: null,
  tva: "",
  assietteIR: null,
  convention: "",
  codeTva: "",
  justification: "",
  declarer: false,
  preremplie: false,
};
