/**
 * La langue d'une date ou d'un nombre à l'écran : celle du lecteur, en chiffres latins.
 *
 * `Intl` choisit les chiffres selon le navigateur. Pour l'arabe, Safari rend « ٢١‏/١٢ » là où
 * Chrome et Firefox rendent « 21/12 ». Le produit écrit partout les chiffres de la pièce : on les
 * demande donc, au lieu de les laisser au navigateur.
 */
export function langueDesNombres(locale: string): string {
  return `${locale}-u-nu-latn`;
}
