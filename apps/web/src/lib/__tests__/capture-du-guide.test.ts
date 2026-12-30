/** Une capture pas encore déposée laisse l'étape en texte : le serveur le dit sans erreur (204). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const appeler = vi.hoisted(() => vi.fn());
vi.mock("@/lib/transport", () => ({ transport: () => ({ appeler }) }));

import { lireUneCapture } from "../capture-du-guide";

beforeEach(() => appeler.mockReset());

describe("la capture d'une étape du guide", () => {
  it("pas encore déposée, ou logiciel sans guide : rien à montrer", async () => {
    for (const status of [204, 404]) {
      appeler.mockResolvedValue(new Response(null, { status }));
      expect(await lireUneCapture("odoo", "etape-1.jpg")).toBeNull();
    }
  });

  it("déposée : ses octets", async () => {
    appeler.mockResolvedValue(new Response("image", { status: 200 }));
    expect(await (await lireUneCapture("odoo", "etape-1.jpg"))?.text()).toBe("image");
  });
});
