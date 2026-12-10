/**
 * Une note tapée et pas encore enregistrée part AVANT le geste du circuit : sinon elle serait
 * perdue, ou refusée par la base qui la fige à la transmission. Données fictives.
 */
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

const ecrireLaNote = vi.hoisted(() => vi.fn(async () => undefined));
let client: QueryClient;
vi.mock("@tanstack/react-query", async (orig) => {
  const vrai = await orig<typeof import("@tanstack/react-query")>();
  return { ...vrai, useQueryClient: () => client };
});
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ capture: { ecrireLaNote } }),
}));

import { useNoteAvantLeGeste } from "@/hooks/use-note-de-la-piece";

const ID = "p-fictive";

describe("la note avant le geste", () => {
  it("enregistre le brouillon qui diffère de la note enregistrée, puis l'oublie", async () => {
    client = new QueryClient();
    client.setQueryData(["note-de-la-piece", ID], { texte: "ancienne" });
    client.setQueryData(["note-de-la-piece", ID, "brouillon"], "Bail renouvelé");
    ecrireLaNote.mockClear();
    await useNoteAvantLeGeste(ID)();
    expect(ecrireLaNote).toHaveBeenCalledWith(ID, "Bail renouvelé");
    expect(client.getQueryData(["note-de-la-piece", ID, "brouillon"])).toBeNull();
  });

  it("n'écrit rien sans brouillon, ni quand le brouillon égale la note", async () => {
    client = new QueryClient();
    client.setQueryData(["note-de-la-piece", ID], { texte: "même" });
    ecrireLaNote.mockClear();
    await useNoteAvantLeGeste(ID)();
    client.setQueryData(["note-de-la-piece", ID, "brouillon"], "même");
    await useNoteAvantLeGeste(ID)();
    expect(ecrireLaNote).not.toHaveBeenCalled();
  });
});
