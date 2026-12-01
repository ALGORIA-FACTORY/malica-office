/**
 * Un taux de TVA se SAISIT et se LIT en pourcentage, la base le garde en fraction décimale (« 0.07 » est
 * « 7 % »). Le passage de l'un à l'autre déplace la virgule de deux rangs dans la CHAÎNE : aucune
 * arithmétique sur des nombres flottants, aucun arrondi, aucune valeur écrite ici.
 */

/** Un pourcentage tapé (« 7,25 ») vers la fraction de la base (« 0.0725 »), ou `null` s'il ne se lit pas. */
export function pourcentVersFraction(canonique: string): string | null {
  const m = /^(\d{1,3})(?:\.(\d{1,4}))?$/.exec(canonique);
  if (!m) return null;
  const decimales = m[2] ?? "";
  const echelle = decimales.length + 2;
  const n = (m[1]! + decimales).replace(/^0+(?=\d)/, "");
  const brut = n.padStart(echelle + 1, "0");
  const entier = brut.slice(0, brut.length - echelle);
  const fraction = brut.slice(brut.length - echelle).replace(/0+$/, "");
  // Une fraction au-delà de 1 n'est pas un taux : la base le refuserait de toute façon.
  if (entier !== "0" && !(entier === "1" && fraction === "")) return null;
  return fraction === "" ? entier : `${entier}.${fraction}`;
}

/** La fraction de la base (« 0.070000 ») vers le pourcentage lisible (« 7 »), sans arrondi ni zéro inutile. */
export function fractionVersPourcent(fraction: string): string {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(fraction.trim());
  if (!m) return fraction;
  const decimales = (m[2] ?? "").replace(/0+$/, "");
  const n = (m[1]! + decimales).replace(/^0+(?=\d)/, "");
  if (decimales.length <= 2)
    return `${n}${"0".repeat(2 - decimales.length)}`.replace(/^0+(?=\d)/, "");
  const echelle = decimales.length - 2;
  const brut = n.padStart(echelle + 1, "0");
  return `${brut.slice(0, brut.length - echelle)}.${brut.slice(brut.length - echelle)}`;
}

/** Les décimales d'une chaîne décimale sans ses zéros de queue : « 1.500 » en porte une. */
export function nombreDeDecimales(canonique: string): number {
  return (canonique.split(".")[1] ?? "").replace(/0+$/, "").length;
}

/** Les zéros de queue d'une valeur de la base retirés (« 1.000000 » devient « 1 », « 0.5 » reste) : une quantité, pas un montant. */
export function sansZerosDeQueue(valeur: string): string {
  return valeur.includes(".") ? valeur.replace(/0+$/, "").replace(/\.$/, "") : valeur;
}

/** Les lignes d'un défaut, par leur cause nommée : un trou, un chevauchement, ou autre chose. */
export function genreDeDefaut(refus: string): "trou" | "chevauchement" | "autre" {
  if (refus === "refus.referentiel.manquant") return "trou";
  if (refus === "refus.referentiel.ambigu") return "chevauchement";
  return "autre";
}
