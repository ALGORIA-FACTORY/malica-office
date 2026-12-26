/**
 * Le SEUL point de passage de ce que la lecture envoie hors de nos machines.
 *
 * La lecture d'une pièce peut appeler des modèles hébergés à l'étranger : la page chez le modèle de
 * vision (Qwen, ou Google quand la tour l'a mis en marche), des zones découpées chez les lecteurs de zones, le plan de mots relevé chez le
 * désignateur (Claude, puis DeepSeek), celui d'une carte fiscale chez DeepSeek. Chacun de ces
 * appels passe par `envoyer()`, qui refuse AVANT que le réseau soit touché ce que le réglage de
 * l'organisation n'autorise pas (`plateforme.reglages_envoi_lecture`, résolu en base).
 *
 *   aucun           rien ne part ;
 *   texte           le texte relevé peut partir, jamais une image ;
 *   texte_et_image  les deux.
 *
 * Sans envoi permis, la lecture continue avec les lecteurs locaux et le moteur seuls, et
 * s'abstient de ce qu'elle ne prouve pas. Les appelants demandent `permet()` pour choisir leur
 * chemin ; c'est `envoyer()` qui garantit. PaddleOCR n'est pas un envoi : il tourne chez nous.
 *
 * Une porte absente ne laisse rien partir : un appelant qui oublie de la passer se tait, il
 * n'envoie pas.
 */

/** Ce que le réglage autorise. */
type NiveauDEnvoi = "aucun" | "texte" | "texte_et_image";
/** Ce qu'un appel envoie : du texte relevé, ou des pixels de la pièce. */
type NatureDEnvoi = "texte" | "image";

const PERMIS: Readonly<Record<NiveauDEnvoi, readonly NatureDEnvoi[]>> = {
  aucun: [],
  texte: ["texte"],
  texte_et_image: ["texte", "image"],
};

/** L'envoi que le réglage de l'organisation interdit : ni une panne, ni un défaut de la pièce. */
export class EnvoiNonAutorise extends Error {
  constructor(nature: NatureDEnvoi) {
    super(`envoi.non_autorise : ${nature}`);
    this.name = "EnvoiNonAutorise";
  }
}

export interface PorteDEnvoi {
  permet(nature: NatureDEnvoi): boolean;
  /** Exécute l'appel s'il est permis ; sinon lève sans l'exécuter. */
  envoyer<T>(nature: NatureDEnvoi, appel: () => Promise<T>): Promise<T>;
}

const estUnNiveau = (n: unknown): n is NiveauDEnvoi =>
  typeof n === "string" && Object.hasOwn(PERMIS, n);

/** La porte d'un niveau rendu par la base. Un niveau inconnu est une erreur, jamais une devinette. */
export function porteDEnvoi(niveau: unknown): PorteDEnvoi {
  if (!estUnNiveau(niveau)) throw new Error("envoi : niveau inconnu");
  const permet = (nature: NatureDEnvoi) => PERMIS[niveau].includes(nature);
  return {
    permet,
    envoyer: async (nature, appel) => {
      if (!permet(nature)) throw new EnvoiNonAutorise(nature);
      return appel();
    },
  };
}

/** Rien ne part : la porte de qui n'en a pas reçu, et de ce qui se rejoue par le moteur seul. */
export const RIEN_NE_PART: PorteDEnvoi = porteDEnvoi("aucun");
