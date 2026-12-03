/**
 * Le seul endroit où une épreuve lève une garde de la table des factures, le temps d'écrire UNE
 * fixture que le flux ordinaire ne peut pas produire (vieillir une facture émise, dater une
 * facture avant tout pack fiscal, poser une valeur historique).
 *
 * Trois règles, tenues ici et nulle part ailleurs :
 *   1. contenue : refuse de s'exécuter hors d'une transaction (la garde levée ne survivrait pas
 *      à l'annulation, elle ne peut donc jamais rester levée pour les autres épreuves) ;
 *   2. courte : la garde est relevée dès que le geste est fini, succès ou échec, avant toute
 *      assertion de l'épreuve : ce que l'épreuve juge ensuite l'est sous la garde ;
 *   3. nommée : la liste des gardes qu'on peut lever est fermée, un nom inconnu ne compile pas.
 */
import type pg from "pg";

export type GardeDesFactures =
  "une_facture_emise_ne_change_jamais" | "une_facture_nait_a_la_fiscalite_de_sa_periode";

export async function sansLaGarde<T>(
  db: pg.PoolClient,
  garde: GardeDesFactures,
  geste: () => Promise<T>,
): Promise<T> {
  // `savepoint` n'existe que dans un bloc de transaction : hors de lui, la base le refuse.
  await db.query("savepoint garde_levee").catch(() => {
    throw new Error(`sansLaGarde(${garde}) exige une transaction annulée par l'épreuve`);
  });
  await db.query("release savepoint garde_levee");
  await db.query(`alter table facturation.factures disable trigger ${garde}`);
  let abouti = false;
  try {
    const rendu = await geste();
    abouti = true;
    return rendu;
  } finally {
    // Si le geste a échoué, la transaction est avortée : la relever n'est ni possible ni utile
    // (elle sera annulée) et ne doit pas masquer l'erreur d'origine.
    if (abouti) await db.query(`alter table facturation.factures enable trigger ${garde}`);
  }
}
