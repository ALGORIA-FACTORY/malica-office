/**
 * Attendre que le journal d'observabilité ait écrit : il écrit par lots, après coup.
 *
 * La limite ne fait pas partie de ce que l'épreuve établit : elle borne seulement l'attente d'un
 * journal qui n'écrirait jamais. Dix secondes tenaient sur un poste libre ; une machine chargée
 * par d'autres suites a bloqué un fil plus longtemps encore (11 à 14 s de calcul d'affilée, le
 * 29 novembre 2026). Elle est large, et l'attente s'arrête dès que le journal a écrit : un test
 * qui réussit ne l'attend jamais.
 */
import assert from "node:assert/strict";

const LIMITE_MS = 60_000;
const PAS_MS = 100;

export async function attendreLeJournal<T>(
  lire: () => Promise<T | null | undefined | false>,
  quoi: string,
): Promise<T> {
  const limite = performance.now() + LIMITE_MS;
  for (;;) {
    const valeur = await lire();
    if (valeur) return valeur;
    if (performance.now() > limite) assert.fail(`le journal n'a pas écrit : ${quoi}`);
    await new Promise((r) => setTimeout(r, PAS_MS));
  }
}
