/**
 * Joue un cas dans une transaction qu'on annule, le juge, et range le résultat face à la liste
 * des échecs connus.
 *
 * La référence ne lit que de la donnée (la grille, la fiscalité, les réglages). Comme elle est
 * synchrone et que la base ne l'est pas, on la joue d'abord à blanc pour apprendre ce qu'elle a
 * besoin de lire, on lit, puis on la rejoue pour de bon : la lecture ne dépend jamais d'un choix
 * de la référence qui dépendrait d'un prix.
 */
import { aBlanc } from "../decor-d-avance.ts";

import { NonJouable, type Cas } from "./cas.ts";
import type { Db } from "./decor.ts";
import {
  INVARIANTS,
  juger,
  type Attributs,
  type Execution,
  type Invariant,
  type Verdict,
} from "./invariants.ts";
import {
  lireLaFiscalite,
  lireLeDelaiDeFermeture,
  lireLesMoisOfferts,
  lireLesPlaces,
  lirePrix,
  observer,
} from "./observer.ts";
import { simuler, type Jour, type Regles } from "./reference.ts";
import { classer, type Echec, type EntreeConnue, type Statut } from "./echecs.ts";

export interface Resultat {
  id: string;
  famille: string;
  attributs: Attributs;
  etat: "juge" | "erreur" | "non_jouable";
  verdict?: Verdict;
  message?: string;
  echecs: Echec[];
  statut: Statut;
  /** La durée de l'exécution, en millisecondes. */
  ms: number;
}

interface Lectures {
  prix: Map<string, number>;
  places: Map<
    string,
    { inclus: number; prixSiege: number; societesIncluses: number; prixSociete: number }
  >;
  fiscalite: Map<Jour, { taux: number; timbre: number }>;
}

/** Les règles de la référence, lues dans la base du cas (la grille a pu être changée par le cas). */
async function chargerLesRegles(db: Db, exec: Execution, unite: number): Promise<Regles> {
  const moisOfferts = await lireLesMoisOfferts(db);
  const delaiDeFermeture = await lireLeDelaiDeFermeture(db);
  const lectures: Lectures = { prix: new Map(), places: new Map(), fiscalite: new Map() };
  const manques = new Set<string>();
  const regles = (collecte: boolean): Regles => ({
    moisOfferts,
    delaiDeFermeture,
    prix: (offre, jour) => {
      const cle = `${offre}|${jour}`;
      const v = lectures.prix.get(cle);
      if (v === undefined) {
        if (!collecte) throw new Error(`prix non chargé : ${cle}`);
        manques.add(`prix|${cle}`);
        return 1_000;
      }
      return v;
    },
    siegesInclus: (offre, jour) => {
      const v = lectures.places.get(`${offre}|${jour}`);
      if (v === undefined) {
        if (!collecte) throw new Error(`places non chargées : ${offre} le ${jour}`);
        manques.add(`places|${offre}|${jour}`);
        return 1;
      }
      return v.inclus;
    },
    prixSiege: (offre, jour) => {
      const v = lectures.places.get(`${offre}|${jour}`);
      if (v === undefined) {
        if (!collecte) throw new Error(`places non chargées : ${offre} le ${jour}`);
        manques.add(`places|${offre}|${jour}`);
        return 0;
      }
      return v.prixSiege;
    },
    organisationsIncluses: (offre, jour) => {
      const v = lectures.places.get(`${offre}|${jour}`);
      if (v === undefined) {
        if (!collecte) throw new Error(`places non chargées : ${offre} le ${jour}`);
        manques.add(`places|${offre}|${jour}`);
        return 1_000;
      }
      return v.societesIncluses;
    },
    prixOrganisation: (offre, jour) => {
      const v = lectures.places.get(`${offre}|${jour}`);
      if (v === undefined) {
        if (!collecte) throw new Error(`places non chargées : ${offre} le ${jour}`);
        manques.add(`places|${offre}|${jour}`);
        return 0;
      }
      return v.prixSociete;
    },
    fiscalite: (jour) => {
      const v = lectures.fiscalite.get(jour);
      if (v === undefined) {
        if (!collecte) throw new Error(`fiscalité non chargée le ${jour}`);
        manques.add(`fiscalite|${jour}`);
        return { taux: 190_000, timbre: 1_000 };
      }
      return v;
    },
  });
  for (let tour = 0; tour < 6; tour++) {
    manques.clear();
    // Pendant la collecte, des valeurs provisoires peuvent rendre le scénario incohérent : tant que
    // des lectures manquent, on les charge ; une incohérence sans lecture manquante est une vraie.
    try {
      simuler(exec.scenario, regles(true));
    } catch (erreur) {
      if (manques.size === 0) throw erreur;
    }
    // Le jugement lit aussi la fiscalité au premier jour de chaque facture : la fenêtre des périodes.
    if (manques.size === 0) break;
    for (const m of manques) {
      const [sorte, a, b] = m.split("|") as [string, string, string | undefined];
      if (sorte === "prix") lectures.prix.set(`${a}|${b}`, await lirePrix(db, a, b!, unite));
      else if (sorte === "places")
        lectures.places.set(`${a}|${b}`, await lireLesPlaces(db, a, b!, unite));
      else {
        const f = await lireLaFiscalite(db, a, unite);
        if (f.taux.length !== 1 || f.timbres.length !== 1)
          throw new Error(`référentiel fiscal ambigu ou absent le ${a}`);
        lectures.fiscalite.set(a, { taux: f.taux[0]!, timbre: f.timbres[0]! });
      }
    }
  }
  return regles(false);
}

export async function lancer(cas: Cas, liste: EntreeConnue[]): Promise<Resultat> {
  const debut = Date.now();
  const de = { id: cas.id, famille: cas.famille };
  const ms = (): number => Date.now() - debut;
  try {
    return await aBlanc(async (db) => {
      const exec = await cas.executer(db);
      const obs = await observer(db, exec.licence, exec.comptabilite?.cabinet);
      const regles = await chargerLesRegles(db, exec, obs.unite);
      // Le jugement relit la fiscalité au premier jour de chaque facture, en plus de la simulation.
      const reglesLarges = await avecLesFactures(
        db,
        regles,
        obs.factures.map((f) => f.couvreDu),
        obs.unite,
      );
      const verdict = juger(exec, obs, reglesLarges);
      const attributs: Attributs = { famille: cas.famille, ...cas.attributs, ...exec.attributs };
      const echecs: Echec[] = INVARIANTS.filter((i: Invariant) => !verdict.invariants[i]);
      return {
        ...de,
        ms: ms(),
        attributs,
        etat: "juge" as const,
        verdict,
        echecs,
        statut: classer(echecs, attributs, liste),
      };
    });
  } catch (e) {
    const message = (e as Error).message.split("\n")[0]!;
    const attributs: Attributs = { famille: cas.famille, ...cas.attributs };
    if (e instanceof NonJouable) {
      return {
        ...de,
        ms: ms(),
        attributs,
        etat: "non_jouable",
        message,
        echecs: [],
        statut: { sorte: "ok" },
      };
    }
    const echecs: Echec[] = ["ERR"];
    return {
      ...de,
      ms: ms(),
      attributs,
      etat: "erreur",
      message,
      echecs,
      statut: classer(echecs, attributs, liste),
    };
  }
}

/** Complète les règles avec la fiscalité des jours que le jugement lira (les factures observées). */
async function avecLesFactures(
  db: Db,
  regles: Regles,
  jours: Jour[],
  unite: number,
): Promise<Regles> {
  const lues = new Map<Jour, { taux: number; timbre: number }>();
  for (const jour of new Set(jours)) {
    const f = await lireLaFiscalite(db, jour, unite);
    if (f.taux.length === 1 && f.timbres.length === 1)
      lues.set(jour, { taux: f.taux[0]!, timbre: f.timbres[0]! });
  }
  return {
    ...regles,
    fiscalite: (jour) => {
      const v = lues.get(jour);
      if (v) return v;
      return regles.fiscalite(jour);
    },
  };
}
