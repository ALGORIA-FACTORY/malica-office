/**
 * Chaque appel au modèle de vision se paie : la page tronquée, puis les bandes, utiles ou
 * abandonnées. La lecture rendue compte celles qui lui servent ; les autres se notent à part (`depense.ts`).
 */
import { createCanvas } from "@napi-rs/canvas";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { Depense } from "./depense.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { relever } from "./vision.ts";

const CLES = { QWEN_API_KEY: "cle-d-essai", QWEN_BASE_URL: "http://vision.invalid" };

describe("un relevé tronqué se compte", () => {
  const vraiFetch = globalThis.fetch;
  const avant = new Map(["OCR_URL", ...Object.keys(CLES)].map((c) => [c, process.env[c]]));
  afterEach(() => {
    globalThis.fetch = vraiFetch;
    for (const [c, v] of avant)
      if (v === undefined) delete process.env[c];
      else process.env[c] = v;
  });

  /** Le n-ième appel est payé n jetons ; `issues` dit s'il est tronqué, lu ou en panne. */
  async function lire(issues: ReadonlyArray<"tronque" | "lu" | "refus">) {
    delete process.env["OCR_URL"];
    Object.assign(process.env, CLES);
    let n = 0;
    globalThis.fetch = (async () => {
      const issue = issues[n++];
      if (!issue) throw new Error("appel imprévu");
      if (issue === "refus") return new Response("", { status: 400 });
      const mot = [{ text: `mot${n}`, rotate_rect: [500, 500, 100, 20, 0] }];
      return Response.json({
        output: {
          choices: [
            {
              finish_reason: issue === "tronque" ? "length" : "stop",
              message: { content: [{ text: JSON.stringify(mot) }] },
            },
          ],
        },
        usage: { input_tokens: n, output_tokens: 1 },
      });
    }) as typeof fetch;
    const depense = new Depense();
    const toile = createCanvas(40, 400);
    const releve = await relever({
      dataUrl: `data:image/png;base64,${toile.toBuffer("image/png").toString("base64")}`,
      mime: "image/png",
      cote: 1600,
      envoi: porteDEnvoi("texte_et_image"),
      depense,
    }).catch(() => null);
    return {
      rendus: releve?.tokensIn ?? null,
      perdus: depense.perdus.map((a) => a.tokensIn),
      tous: depense.tous.map((a) => a.tokensIn),
    };
  }

  it("la page tronquée est notée à part, les bandes lues sont celles du relevé rendu", async () => {
    const r = await lire(["tronque", "lu", "lu"]);
    assert.equal(r.rendus, 2 + 3);
    assert.deepEqual(r.perdus, [1]);
  });

  it("des bandes trop denses : la page ne se lit pas, et ses trois appels sont comptés", async () => {
    const r = await lire(["tronque", "lu", "tronque"]);
    assert.equal(r.rendus, null);
    assert.deepEqual(r.perdus, [1, 2, 3]);
  });

  it("un relevé qui échoue en route garde la trace de tout ce qu'il a payé", async () => {
    const r = await lire(["tronque", "lu", "refus"]);
    assert.equal(r.rendus, null);
    assert.deepEqual(r.tous, [1, 2]);
  });
});
