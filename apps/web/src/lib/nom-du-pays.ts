/** Le nom du pays d'un code de juridiction, dans la langue de la personne, ou le code s'il n'en a pas. */
export function nomDuPays(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
