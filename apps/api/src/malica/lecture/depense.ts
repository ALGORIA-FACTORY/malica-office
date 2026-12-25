/**
 * Ce qu'une passe de lecture a PAYÉ, appel par appel.
 *
 * Le journal n'inscrivait que les appels de la lecture rendue. Un relevé tronqué puis relu en
 * bandes, une réponse coupée, un rattrapage écarté, une lecture tombée après deux pages : payés, et
 * absents du compte. Les plafonds lisent ce journal ; ils laissaient donc dépenser davantage.
 *
 * Un appel se note dès que le fournisseur dit sa consommation (`SurUsage`), que sa réponse serve
 * ou non. Il est PERDU si la tentative qui l'a payé échoue (`tenter`) ; la lecture rendue compte
 * les autres elle-même. Ce qu'un fournisseur ne dit pas — un délai dépassé, une connexion coupée —
 * ne peut pas être noté.
 *
 * Une seule suite d'appels par compte : les appels d'une passe se font l'un après l'autre.
 */

/** La consommation qu'une réponse déclare. */
export interface Usage {
  tokensIn: number | null;
  tokensOut: number | null;
  /** Le cache du prompt système (Claude), tarifé à part. */
  cache?: { lus: number | null; ecrits: number | null };
}

/** Appelé une fois par réponse reçue, avant de savoir si elle se lit. */
export type SurUsage = (usage: Usage) => void;

/** Quel organe, et le couple (modèle, rôle) sous lequel il est tarifé. */
interface Payeur {
  organe: "releve" | "designation";
  modele: string;
  role: string;
}

export interface AppelPaye extends Payeur, Usage {
  latencyMs: number;
  /** Pourquoi il est perdu ; `null` tant que la lecture rendue le compte. */
  perdu: string | null;
}

export class Depense {
  readonly #appels: AppelPaye[] = [];

  /** Un appel, chronométré, et noté si le fournisseur dit sa consommation. */
  async payer<T>(qui: Payeur, appel: (surUsage: SurUsage) => Promise<T>): Promise<T> {
    const debut = Date.now();
    return this.tenter(() =>
      appel((usage) =>
        this.#appels.push({ ...qui, ...usage, latencyMs: Date.now() - debut, perdu: null }),
      ),
    );
  }

  /** Ce que `f` paie est perdu si `f` échoue. */
  async tenter<T>(f: () => Promise<T>): Promise<T> {
    const depuis = this.nombre;
    try {
      return await f();
    } catch (e) {
      this.perdre(depuis, e instanceof Error ? e.name : "erreur");
      throw e;
    }
  }

  /** Les appels notés de `depuis` à `avant` ne servent finalement pas. Le premier motif reste. */
  perdre(depuis: number, motif: string, avant: number = this.nombre): void {
    for (const a of this.#appels.slice(depuis, avant)) a.perdu ??= motif;
  }

  get nombre(): number {
    return this.#appels.length;
  }

  get perdus(): readonly AppelPaye[] {
    return this.#appels.filter((a) => a.perdu !== null);
  }

  get tous(): readonly AppelPaye[] {
    return this.#appels;
  }
}
