/**
 * Ce que tout écran doit montrer quand une lecture échoue : une alerte, et « Réessayer » qui
 * relance la lecture. Partagé par les épreuves des écrans qui lisent le serveur.
 */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, type Mock } from "vitest";

/** Le bouton, en français ou par sa clé quand l'épreuve remplace le dictionnaire. */
export const REESSAYER = /réessayer|\.reessayer$|\.retry$/i;

/** Attend l'alerte de la lecture en échec, et rend son bouton. */
export async function boutonDeRelecture(): Promise<HTMLElement> {
  return waitFor(() => {
    const boutons = screen
      .queryAllByRole("alert")
      .flatMap((alerte) => within(alerte).queryAllByRole("button", { name: REESSAYER }));
    if (!boutons[0]) throw new Error("aucune alerte avec un bouton « Réessayer »");
    return boutons[0];
  });
}

/** Touche « Réessayer » et vérifie que la lecture est redemandée. */
export async function relireApresLEchec(lecture: Mock): Promise<void> {
  const bouton = await boutonDeRelecture();
  const avant = lecture.mock.calls.length;
  fireEvent.click(bouton);
  await waitFor(() => expect(lecture.mock.calls.length).toBeGreaterThan(avant));
}
