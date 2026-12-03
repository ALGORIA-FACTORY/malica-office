/**
 * Ce que l'écran de la TVA dit sous son titre — qui dépose, et si c'est une estimation.
 *
 * Garantit que sans cabinet la phrase dit que la société dépose elle-même sans répéter la
 * mention d'estimation, qu'avec un cabinet (ou tant qu'on ne le sait pas) la phrase du
 * cabinet reste, et que sous « Toutes les sociétés » la phrase du groupe garde l'estimation.
 */
import { describe, expect, it } from "vitest";

import { mentionsDeLaTva } from "./mentions-de-la-tva";

describe("mentionsDeLaTva", () => {
  it("sans cabinet, dit que la société dépose elle-même, sans répéter l'estimation", () => {
    expect(mentionsDeLaTva({ parSociete: false, sansCabinet: true, estimation: true })).toEqual({
      sous: "pme.tva.sousSansCabinet",
      estimation: false,
    });
  });

  it("avec un cabinet, ou tant qu'on ne le sait pas, garde la phrase du cabinet", () => {
    expect(mentionsDeLaTva({ parSociete: false, sansCabinet: false, estimation: false })).toEqual({
      sous: "pme.tva.sous",
      estimation: false,
    });
  });

  it("sous « Toutes les sociétés », garde la phrase du groupe et la mention d'estimation", () => {
    expect(mentionsDeLaTva({ parSociete: true, sansCabinet: true, estimation: true })).toEqual({
      sous: "pme.tva.sousGroupe",
      estimation: true,
    });
  });
});
