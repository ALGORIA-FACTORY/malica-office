/**
 * Une connexion ne parle qu'à une voix : ses requêtes partent l'une après l'autre.
 *
 * Les dépôts lancent des lectures ensemble (`Promise.all`) sur la connexion de
 * leur transaction. `pg` les mettait lui-même en file ; il retire cette file en
 * version 9 et demande qu'on la tienne. Elle est tenue ici, une fois, pour tous
 * les dépôts : même ordre d'envoi, et l'échec d'une requête n'arrête pas les
 * suivantes (la base les refuse elle-même si la transaction est rompue).
 */
import pg from "pg";

type Lancer = (...args: unknown[]) => Promise<unknown>;

export class ClientEnFile extends pg.Client {
  #derniere: Promise<unknown> | null = null;

  constructor(config?: string | pg.ClientConfig) {
    super(config);
    const envoyer = super.query.bind(this) as unknown as Lancer;
    const enFile: Lancer = (...args) => {
      // Un rappel (le pool, pour ses requêtes seules) : la connexion n'est qu'à lui.
      if (typeof args.at(-1) === "function") return envoyer(...args);
      const partir = () => envoyer(...args);
      const reponse = this.#derniere ? this.#derniere.then(partir, partir) : partir();
      this.#derniere = reponse;
      const finir = () => {
        if (this.#derniere === reponse) this.#derniere = null;
      };
      reponse.then(finir, finir);
      return reponse;
    };
    this.query = enFile as unknown as typeof this.query;
  }
}
