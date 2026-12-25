// @vitest-environment jsdom
/** Un justificatif ouvert avant la fin de son envoi : « contenu absent » ne se garde pas. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ apercu: vi.fn() }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ capture: { apercu: api.apercu } }),
}));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle }) }));
vi.mock("@/components/malica/document-view", () => ({
  DocumentView: ({ label }: { label: string }) => <figure aria-label={label} />,
}));

import { DocumentDUnePiece } from "@/components/malica/document-d-une-piece";
import { rafraichirLApercu } from "@/lib/rafraichir-l-apercu";

const octets = { arrayBuffer: async () => new ArrayBuffer(4) };
let client: QueryClient;
const monter = () =>
  render(
    <QueryClientProvider client={client}>
      <DocumentDUnePiece pieceId="j1" label="Justificatif" />
    </QueryClientProvider>,
  );

beforeEach(() => {
  client = new QueryClient();
  api.apercu.mockReset();
});
afterEach(cleanup);

it("la fin de l'envoi montre le document sans refermer la feuille", async () => {
  api.apercu.mockResolvedValueOnce(null).mockResolvedValue(octets);
  monter();
  await screen.findByRole("alert");
  await act(() => rafraichirLApercu(client, "j1"));
  await waitFor(() => expect(screen.getByRole("figure")).toBeTruthy());
});

it("rouvrir relit un contenu qui était absent, et garde celui qui est venu", async () => {
  api.apercu.mockResolvedValueOnce(null).mockResolvedValue(octets);
  monter();
  await screen.findByRole("alert");
  cleanup();
  monter();
  await screen.findByRole("figure");
  cleanup();
  monter();
  await screen.findByRole("figure");
  expect(api.apercu).toHaveBeenCalledTimes(2);
});
