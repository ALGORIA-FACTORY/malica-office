/**
 * Module de capacité « cadrage » — trouver les quatre coins de la feuille.
 *
 * ============================================== LE DÉFAUT QUI L'A FAIT NAÎTRE
 *
 * « La tasse de café est dans la photo. »
 *
 * C'est tout le problème, dit en une phrase. Le détecteur écrit à la main dans
 * `scanner.ts` cherche la plus grande zone claire qui ressemble à une feuille.
 * Sur un bureau réel — bois clair, sous-main, tasse, stylo, lumière de côté —
 * il ne trouve rien. Et quand il ne trouve rien, `preparePage` gardait la
 * photo ENTIÈRE sans rien dire : le bureau, la tasse, et la facture au milieu.
 *
 * L'utilisateur ne voyait aucune erreur. Il voyait une mauvaise photo, et
 * concluait que le produit ne savait pas scanner. Il avait raison.
 *
 * ===================================================== POURQUOI UNE CASCADE
 *
 * Aucun détecteur ne réussit partout : fond encombré, contraste faible, feuille
 * tenue à la main. On essaie donc, dans l'ordre :
 *
 *   1. l'ALGORITHME de scanic (Canny en WebAssembly) — meilleur que le mien ;
 *   2. mon détecteur — le dernier recours, sans rien à charger.
 *
 * Tous deux sont livrés AVEC l'application. Jusqu'au 25 décembre 2026, un modèle
 * entraîné (DocCornerNet, par scanic) passait le premier, mais scanic allait le
 * chercher, lui et son moteur d'exécution, sur un CDN tiers : l'application
 * exécutait du code servi par autrui, et sur le web la politique de sécurité
 * le refusait à chaque analyse. Un modèle ne revient ici que livré dans
 * l'application. Le scanner natif d'Android, lui, garde le sien.
 *
 * ====================================================== ET SI TOUS ÉCHOUENT ?
 *
 * On ne rend PAS la photo entière en silence. C'est exactement le défaut
 * d'origine. On le DIT, et l'écran propose d'ajuster les coins au doigt. Une
 * photo mal cadrée qu'on peut corriger vaut mieux qu'une photo mal cadrée
 * qu'on croit bonne.
 */
/*
 * Import de TYPE seulement, et l'implémentation en différé plus bas.
 *
 * `scanner.ts` appelle `cadrer`, et le détecteur de secours appelle
 * `detectQuad` : un import statique dans les deux sens formerait un cycle. Un
 * import de type est effacé à la compilation, et l'import différé n'a lieu
 * qu'à l'appel — il ne reste aucun cycle à l'exécution.
 */
import type { Point } from "./scanner";

/** Le résultat d'un cadrage, avec sa provenance — qui a trouvé, et à quel point. */
export interface Cadrage {
  /** Les quatre coins, ordonnés haut-gauche → bas-gauche. `null` : rien trouvé. */
  coins: Point[] | null;
  origine: "appareil" | "algorithme" | "maison" | "aucune";
}

/** Ce que la cascade attend d'un détecteur, quel qu'il soit. */
export interface Detecteur {
  nom: Cadrage["origine"];
  trouver(image: ImageData): Promise<Point[] | null>;
}

const RIEN: Cadrage = { coins: null, origine: "aucune" };

/**
 * Le temps qu'un détecteur a pour répondre. Son module se charge au premier
 * usage : sur un réseau lent, il peut ne jamais rendre la main. Passé ce délai,
 * il est traité comme indisponible, et la photo continue sans lui.
 */
const DELAI_DU_DETECTEUR = 8_000;

/** La promesse, ou une erreur si elle ne tient pas dans `ms`. */
function bornerDans<T>(promesse: Promise<T>, ms: number): Promise<T> {
  let minuteur: ReturnType<typeof setTimeout> | undefined;
  const delai = new Promise<never>((_, rejeter) => {
    minuteur = setTimeout(() => rejeter(new Error("détecteur muet")), ms);
  });
  return Promise.race([promesse, delai]).finally(() => clearTimeout(minuteur));
}

/**
 * Le premier détecteur qui trouve gagne.
 *
 * Un détecteur qui échoue ne doit jamais faire échouer la cascade : son
 * module peut ne pas se charger — réseau coupé, appareil ancien —, et l'on
 * doit quand même pouvoir cadrer.
 */
export async function cadrerAvec(
  image: ImageData,
  detecteurs: readonly Detecteur[],
  options: { delaiMs?: number } = {},
): Promise<Cadrage> {
  const delai = options.delaiMs ?? DELAI_DU_DETECTEUR;
  for (const d of detecteurs) {
    try {
      const coins = await bornerDans(d.trouver(image), delai);
      if (coins) return { coins, origine: d.nom };
    } catch {
      // Un détecteur indisponible passe la main au suivant, en silence :
      // l'utilisateur n'a pas à savoir lequel a répondu.
    }
  }
  return RIEN;
}

/** Les coins de scanic, dans l'ordre de la maison. */
function ordonner(c: {
  topLeft: Point;
  topRight: Point;
  bottomRight: Point;
  bottomLeft: Point;
}): Point[] {
  return [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft];
}

/** L'algorithme de scanic : Canny en WebAssembly, chargé à la demande. */
function detecteurAlgorithme(): Detecteur {
  return {
    nom: "algorithme",
    async trouver(image) {
      const { scanDocument } = await import("scanic");
      const r = await scanDocument(image, { mode: "detect", detector: "classical" });
      if (!r.success || !r.corners) return null;
      return ordonner(r.corners);
    },
  };
}

/** Le détecteur de la maison — hors ligne, sans rien à charger. */
function detecteurMaison(): Detecteur {
  return {
    nom: "maison",
    async trouver(image) {
      const { detectQuad, grayOf } = await import("./scanner");
      return detectQuad(grayOf(image), image.width, image.height);
    },
  };
}

/** La cascade complète, dans l'ordre du plus robuste au plus disponible. */
export function cadrer(image: ImageData): Promise<Cadrage> {
  return cadrerAvec(image, [detecteurAlgorithme(), detecteurMaison()]);
}
