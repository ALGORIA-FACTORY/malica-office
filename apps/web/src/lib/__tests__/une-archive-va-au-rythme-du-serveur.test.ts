/**
 * Une limite atteinte au milieu d'une archive la ralentit et ne la perd pas : chaque appel refusé
 * attend le délai demandé par le serveur puis repart. Les autres refus, eux, l'arrêtent toujours.
 */
import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ErreurApi } from "@/lib/transport/erreurs";

const appeler = vi.hoisted(() => vi.fn());
const supervision = vi.hoisted(() => ({
  documentsLies: vi.fn(),
  inscrireTelechargement: vi.fn(),
}));
vi.mock("@/lib/transport", () => ({ transport: () => ({ appeler }) }));
vi.mock("@/verticals/malica-office/composition", () => ({ office: () => ({ supervision }) }));

import { archiverUnClient } from "../archive-d-un-client";

const FENETRE_MS = 60_000;
const PIECES = 300;
const documents = Array.from({ length: PIECES }, (_, i) => ({
  id: `p${i}`,
  type: "facture_achat",
}));
const attendre = () => new Response("{}", { status: 429, headers: { "Retry-After": "60" } });

/** Un serveur à fenêtre fixe, comme celui de l'API : au-delà de la borne, 429 jusqu'à la suivante. */
function serveurLimite(borne: number) {
  let debut = Date.now();
  let vus = 0;
  let refuses = 0;
  const lire = async (chemin: string) => {
    if (chemin === "/impressions") return new Response("null", { status: 200 });
    if (Date.now() - debut >= FENETRE_MS) {
      debut = Date.now();
      vus = 0;
    }
    if (++vus > borne) {
      refuses++;
      return attendre();
    }
    return new Response(`original ${chemin.split("/")[2]}`, {
      headers: { "content-type": "application/pdf" },
    });
  };
  return { lire, refuses: () => refuses };
}

/**
 * L'heure simulée n'avance que lorsque l'archive attend. Lire un corps de réponse prend de vrais tours
 * de boucle, plus ou moins nombreux selon la version de Node : avancer l'heure pendant ce temps
 * rouvrirait la fenêtre du serveur avant que sa limite soit atteinte.
 */
async function jusquA(fini: () => boolean) {
  while (!fini()) {
    if (vi.getTimerCount() > 0) await vi.advanceTimersToNextTimerAsync();
    else await new Promise((suite) => setImmediate(suite));
  }
}

const archiver = (signal = new AbortController().signal) =>
  archiverUnClient("cabinet", "client", ["p0"], "fr", () => undefined, signal);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  supervision.documentsLies.mockResolvedValue({ documents, ecritures: [] });
  supervision.inscrireTelechargement.mockResolvedValue({ reference: "S-1" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("une archive va au rythme du serveur", () => {
  it("la limite atteinte plusieurs fois, l'archive reste entière, sans pièce en double", async () => {
    const serveur = serveurLimite(100);
    appeler.mockImplementation(serveur.lire);
    const debut = Date.now();
    const promesse = archiver();
    await jusquA(() => supervision.inscrireTelechargement.mock.calls.length > 0);
    const { archive, reference } = await promesse;
    const fichiers = unzipSync(new Uint8Array(await archive.arrayBuffer()));
    const originaux = Object.entries(fichiers).filter(([nom]) => nom.startsWith("Originaux/"));
    expect(new Set(originaux.map(([, octets]) => strFromU8(octets))).size).toBe(PIECES);
    expect(originaux).toHaveLength(PIECES);
    expect(reference).toBe("S-1");
    expect(serveur.refuses()).toBeGreaterThan(0);
    expect(serveur.refuses()).toBeLessThanOrEqual(8);
    expect(Date.now() - debut).toBeGreaterThanOrEqual(2 * FENETRE_MS);
  });

  it("ses autres appels attendent aussi : la liste, les copies, l'inscription de la sortie", async () => {
    supervision.documentsLies.mockRejectedValueOnce(new ErreurApi("trop", 429, null, 5));
    supervision.inscrireTelechargement.mockRejectedValueOnce(new ErreurApi("trop", 429, null, 5));
    const { lire } = serveurLimite(1000);
    appeler.mockResolvedValueOnce(attendre()).mockImplementation(lire);
    const promesse = archiver();
    await jusquA(() => supervision.inscrireTelechargement.mock.calls.length >= 2);
    expect((await promesse).reference).toBe("S-1");
    expect(supervision.documentsLies).toHaveBeenCalledTimes(2);
    expect(appeler.mock.calls.filter(([c]) => c === "/impressions")).toHaveLength(2);
  });

  it("la personne arrête l'attente ; un refus d'une autre nature remonte aussitôt", async () => {
    const arret = new AbortController();
    appeler.mockImplementation(async (c: string) =>
      c === "/impressions" ? new Response("null") : attendre(),
    );
    const issue = archiver(arret.signal).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    arret.abort();
    expect((await issue) as Error).toMatchObject({ name: "AbortError" });

    supervision.documentsLies.mockRejectedValueOnce(new ErreurApi("refus.x", 403));
    await expect(archiver()).rejects.toThrow("refus.x");
  });
});
