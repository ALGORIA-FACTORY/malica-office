/**
 * Ouvrir plusieurs PDF avec le vrai pdf.js et un seul worker partagé : la visionneuse et les
 * vignettes ouvrent et ferment leurs documents chacune à son rythme, sans s'attendre.
 */
import { expect, it, vi } from "vitest";

vi.mock("@/lib/journal-atelier", () => ({ noterAuJournal: vi.fn() }));
// pdf.js refuse un port qui n'est pas un `Worker` : ici, c'est le bout du canal.
vi.stubGlobal("Worker", MessagePort);
/** Le worker de pdf.js, au bout d'un canal de messages : Node n'a pas de `Worker` de navigateur. */
vi.mock("pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker", async () => {
  const { WorkerMessageHandler } = (await import(
    // @ts-expect-error pdf.js ne décrit pas les types de son worker.
    "pdfjs-dist/legacy/build/pdf.worker.mjs"
  )) as { WorkerMessageHandler: { initializeFromPort: (port: MessagePort) => void } };
  return {
    default: class {
      constructor() {
        const { port1, port2 } = new MessageChannel();
        WorkerMessageHandler.initializeFromPort(port2);
        port2.start();
        port1.start();
        return port1;
      }
    },
  };
});

import { ouvrirUnPdf } from "../ouvrir-un-pdf";
import { factureEnPdf } from "@/components/malica/__tests__/pdf-d-essai";

it("un document s'ouvre pendant que le précédent se ferme encore", async () => {
  const contenu = factureEnPdf();
  const premier = await ouvrirUnPdf(contenu);
  const fermeture = premier.destroy();
  const second = await ouvrirUnPdf(contenu);
  expect((await second.promise).numPages).toBe(1);
  await fermeture;
  await second.destroy();
});

it("fermer un document n'interrompt pas celui qui s'ouvre à côté", async () => {
  const contenu = factureEnPdf();
  const vignette = await ouvrirUnPdf(contenu);
  await vignette.promise;
  const visionneuse = await ouvrirUnPdf(contenu);
  await vignette.destroy();
  const doc = await visionneuse.promise;
  expect((await doc.getPage(1)).pageNumber).toBe(1);
  await visionneuse.destroy();
});
