/**
 * La présentation d'un téléphone saisi (`champ-du-telephone.tsx`) : regrouper les chiffres comme
 * le pays les écrit, reconnaître un numéro collé au format international. Rien ici ne dit si un
 * numéro est valable : la règle est en base (`telephone_examiner`).
 */
import type { IndicatifTelephonique } from "@malica/socle/ports/repositories";

/** Les chiffres d'une saisie, regroupés comme le pays les écrit ; le préfixe national à part. */
export function chiffresRegroupes(chiffres: string, ligne: IndicatifTelephonique | undefined) {
  if (!ligne || chiffres === "") return chiffres;
  const prefixe = ligne.prefixeNational;
  const tete = prefixe && chiffres.startsWith(prefixe) ? prefixe : "";
  let reste = chiffres.slice(tete.length);
  const blocs: string[] = tete ? [tete] : [];
  ligne.groupes.forEach((n, i) => {
    if (reste === "") return;
    const pris = i === ligne.groupes.length - 1 ? reste.length : n;
    blocs.push(reste.slice(0, pris));
    reste = reste.slice(pris);
  });
  if (reste) blocs.push(reste);
  return blocs.join(" ");
}

/** Un numéro collé au format international : le pays de son indicatif (le plus long qui va). */
export function paysDeLIndicatif(brut: string, liste: readonly IndicatifTelephonique[]) {
  const t = brut.trim();
  if (!/^(\+|00)/.test(t)) return null;
  const chiffres = t.replace(/\D/g, "").slice(t.startsWith("00") ? 2 : 0);
  const trouve = [...liste]
    .filter((l) => chiffres.startsWith(l.indicatif))
    .sort((a, b) => b.indicatif.length - a.indicatif.length)[0];
  return trouve ? { pays: trouve.pays, saisie: chiffres.slice(trouve.indicatif.length) } : null;
}
