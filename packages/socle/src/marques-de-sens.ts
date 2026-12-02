/**
 * Les marques de sens d'écriture, que la couche de texte d'un document arabe glisse dans un nombre.
 *
 * Un PDF ou une photo lue en arabe (droite à gauche) porte des caractères INVISIBLES qui ne disent que le
 * sens d'un passage : la marque droite-gauche (U+200F), la marque gauche-droite (U+200E), la marque de lettre
 * arabe (U+061C), les encastrements et forçages (U+202A à U+202E) et les isolats (U+2066 à U+2069). Ils se
 * logent entre un chiffre et son séparateur (« ٢٠٢٦‏/‏٠٢ ») : un lecteur de date ou de montant qui ne les voit
 * pas ne reconnaît plus le nombre, et la pièce part en saisie à la main (recette OCR-37, v29).
 *
 * Une transcription, pas une interprétation : on retire ce qui ne s'imprime pas, rien d'autre. Écrits en
 * échappements, parce qu'une réécriture de fichier perd ces caractères sans qu'on les voie.
 */
const MARQUES_DE_SENS = /[‎‏؜‪-‮⁦-⁩]/gu;

export function sansMarquesDeSens(texte: string): string {
  return texte.replace(MARQUES_DE_SENS, "");
}
