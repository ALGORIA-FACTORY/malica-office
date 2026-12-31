// @vitest-environment jsdom
/**
 * Le fil de Malica : ce qu'il fait d'un échec, et ce qu'il garde d'une réponse relue.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageDuFil } from "@malica/socle/ports/repositories";

const converser = vi.fn();
const ouvrir = vi.fn();

vi.mock("@/i18n", () => ({ useI18n: () => ({ locale: "fr", t: (cle: string) => cle }) }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ malica: { converser }, conversations: { ouvrir } }),
}));

const { useConversationMalica } = await import("@/hooks/use-conversation-malica");

const messageDuFil = (m: Pick<MessageDuFil, "id" | "role" | "contenu">): MessageDuFil => ({
  raisonnement: null,
  model: null,
  tokensIn: null,
  tokensOut: null,
  latencyMs: null,
  createdAt: "2026-12-30T10:00:00Z",
  ...m,
});

const monter = () => {
  const client = new QueryClient();
  return renderHook(() => useConversationMalica("societe"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
};

type SurEvenement = (ev: Record<string, unknown>) => void;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("le fil de Malica", () => {
  it("le serveur dit qu'il a échoué : l'erreur se montre aussitôt, sans relire le fil", async () => {
    converser.mockImplementation(async (_q: unknown, on: SurEvenement) => {
      on({ type: "debut", conversationId: "fil" });
      on({ type: "erreur", erreur: "assistant.indisponible" });
      throw new Error("assistant.indisponible");
    });
    const { result } = monter();
    await act(async () => {
      await result.current.envoyer("Question");
    });
    expect(ouvrir).not.toHaveBeenCalled();
    expect(result.current.enCours).toBe(false);
    expect(result.current.tours.at(-1)?.erreur).toBeInstanceOf(Error);
  });

  it("la connexion coupée sans un mot du serveur : la réponse rangée est encore cherchée", async () => {
    converser.mockImplementation(async (_q: unknown, on: SurEvenement) => {
      on({ type: "debut", conversationId: "fil" });
      throw new Error("réseau");
    });
    ouvrir.mockResolvedValue([
      { id: "q", role: "user", contenu: "Question" },
      { id: "r", role: "assistant", contenu: "Réponse." },
    ]);
    const { result } = monter();
    await act(async () => {
      const envoi = result.current.envoyer("Question");
      await vi.advanceTimersByTimeAsync(2_000);
      await envoi;
    });
    expect(result.current.tours.at(-1)).toMatchObject({ contenu: "Réponse.", messageId: "r" });
  });

  it("un fil rouvert garde l'identifiant de chaque réponse : elle peut encore se juger", () => {
    const { result } = monter();
    act(() =>
      result.current.reprendre("fil", [
        messageDuFil({ id: "q", role: "user", contenu: "Question" }),
        messageDuFil({ id: "r", role: "assistant", contenu: "Réponse." }),
      ]),
    );
    expect(result.current.tours.map((t) => t.messageId)).toEqual([undefined, "r"]);
  });
});
