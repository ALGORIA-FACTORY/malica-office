/**
 * Les propositions d'accès sans réponse (audit des silences S26) : rappelées, puis périmées.
 * Toute la règle est en base (`facturation.propositions_traiter`, délais datés en table) ; ce
 * module ne décide que QUAND elle passe, avec le tour des relances (`demarrer.ts`).
 */
import type { Requete } from "../db.ts";

export interface BilanDesPropositions {
  actives: boolean;
  rappelees: number;
  perimees: number;
}

type Executer = <T>(travail: (db: Requete) => Promise<T>) => Promise<T>;

export async function tourDesPropositions(executer: Executer): Promise<BilanDesPropositions> {
  return executer(async (db) => {
    const { rows } = await db.query<{ r: BilanDesPropositions }>(
      "select facturation.propositions_traiter() as r",
    );
    return rows[0]!.r;
  });
}
