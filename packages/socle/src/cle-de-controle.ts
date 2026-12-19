/**
 * La clé de contrôle d'un identifiant bancaire : l'IBAN (ISO 13616, MOD 97-10 de l'ISO 7064) et
 * la clé d'un RIB à deux chiffres. Un calcul public, déterministe : il ne juge rien, il dit si la
 * clé imprimée tient la règle que le pack porte (`ref.identifiant_controles.algorithme`).
 *
 * L'effet d'une clé discordante (`avertit`, `bloque`) est celui du pack : l'IBAN bloque (un IBAN
 * qui ne passe pas n'est pas un IBAN), la clé du RIB avertit (sa règle n'est sourcée que par une
 * page non officielle : arbitrage 5 du 19 décembre 2026).
 */

export type AlgorithmeDeCle = "iso7064_mod97_10" | "cle_rib_mod97";

export interface ControleDeCle {
  /** Le format d'identifiant contrôlé (`ref.identifiant_controles.kind` : `iban`, `rib`). */
  readonly kind: string;
  readonly algorithme: AlgorithmeDeCle;
  readonly modulo: number;
  readonly effet: "avertit" | "bloque";
}

/** Le reste d'un grand nombre écrit en chiffres, sans flottant. */
function reste(chiffres: string, modulo: number): number {
  let r = 0;
  for (const c of chiffres) r = (r * 10 + Number(c)) % modulo;
  return r;
}

/**
 * La clé tient-elle sa règle ? `null` quand l'identifiant n'a pas la forme que l'algorithme lit
 * (rien à dire : ce n'est pas à la clé d'en juger).
 */
export function cleDeControle(
  valeur: string,
  controle: Pick<ControleDeCle, "algorithme" | "modulo">,
): "conforme" | "discordante" | null {
  const brut = valeur.replace(/[\s.-]/gu, "").toUpperCase();
  if (controle.algorithme === "iso7064_mod97_10") {
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{1,30}$/u.test(brut)) return null;
    const tourne = brut.slice(4) + brut.slice(0, 4);
    const chiffres = [...tourne]
      .map((c) => (/\d/u.test(c) ? c : String(c.charCodeAt(0) - 55)))
      .join("");
    return reste(chiffres, controle.modulo) === 1 ? "conforme" : "discordante";
  }
  if (!/^\d{3,}$/u.test(brut)) return null;
  const corps = brut.slice(0, -2);
  const cle = Number(brut.slice(-2));
  const attendue = controle.modulo - ((reste(corps, controle.modulo) * 100) % controle.modulo);
  return cle === attendue ? "conforme" : "discordante";
}
