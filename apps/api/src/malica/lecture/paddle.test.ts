/**
 * Le second lecteur : ce qu'il rend, et ce qu'il refuse de casser.
 *
 * Les réponses du service sont celles qu'il a réellement rendues sur la
 * facture du 11 octobre, relevées le 13 — texte et boîtes compris.
 *
 *   node --experimental-strip-types --test src/malica/lecture/paddle.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, it } from "node:test";

import { codeDeLecture } from "@malica/socle/issue-de-lecture";

import { PanneFournisseur, qualifierEchec } from "../../fabrique/travaux-execution.ts";

import {
  SecondLecteurOccupe,
  geometrieDeLaPage,
  lecteursDuSecondLecteur,
  lireAvecPaddle,
  moteurDuSecondLecteur,
  relireDesCellules,
  secondLecteurDisponible,
} from "./paddle.ts";
import { relever, type PageLue } from "./vision.ts";

/** La borne de lecture des épreuves : celle du pack de test (`lecture.cote_de_lecture`). */
const COTE = 1600;

const vraiFetch = globalThis.fetch;
const ancienneUrl = process.env["OCR_URL"];

/**
 * Un service qui répond ce qu'on lui dit, sans réseau : `/lire` en deux temps
 * (une ligne JSON chacun), `corps` étant la lecture complète ; `/sante` en JSON.
 */
function serviceQuiRend(corps: object, ok = true, status = ok ? 200 : 500) {
  globalThis.fetch = (async (url: string) =>
    new Response(
      new URL(String(url)).pathname === "/lire"
        ? `${JSON.stringify({ vague: 1, lignes: [] })}\n${JSON.stringify({ vague: 2, ...corps })}\n`
        : JSON.stringify(corps),
      { status },
    )) as typeof fetch;
}

/** Un service qui rend ces lignes JSON, telles quelles. */
function serviceQuiDit(...lignes: object[]) {
  globalThis.fetch = (async () =>
    new Response(lignes.map((l) => JSON.stringify(l)).join("\n") + "\n")) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = vraiFetch;
  if (ancienneUrl === undefined) delete process.env["OCR_URL"];
  else process.env["OCR_URL"] = ancienneUrl;
});

describe("le second lecteur", () => {
  it("dit son moteur à la sonde de santé, sans rien d'autre", async () => {
    delete process.env["OCR_URL"];
    assert.equal(await moteurDuSecondLecteur(), "absent");
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiRend({ ok: true, moteur: "onnx", empreintes: { x: "y" } });
    assert.equal(await moteurDuSecondLecteur(), "onnx");
    serviceQuiRend({ ok: true, moteur: "<script>" });
    assert.equal(await moteurDuSecondLecteur(), "inconnu");
    serviceQuiRend({}, false);
    assert.equal(await moteurDuSecondLecteur(), "hs");
  });

  it("dit combien de pages il lit à la fois ; un, s'il ne le dit pas", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiRend({ ok: true, moteur: "onnx", lecteurs: 2 });
    assert.equal(await lecteursDuSecondLecteur(), 2);
    serviceQuiRend({ ok: true, moteur: "onnx" });
    assert.equal(await lecteursDuSecondLecteur(), 1);
    serviceQuiRend({ ok: true, lecteurs: 0 });
    assert.equal(await lecteursDuSecondLecteur(), 1);
    serviceQuiRend({}, false);
    assert.equal(await lecteursDuSecondLecteur(), 1);
  });

  it("sans OCR_URL, il n'existe pas — et ce n'est pas une panne", async () => {
    /*
     * Le jour où le service n'est pas déployé, ou tombe, la chaîne doit se
     * comporter exactement comme avant. Une lecture partielle reste une
     * lecture partielle ; elle ne devient pas une erreur.
     */
    delete process.env["OCR_URL"];
    assert.equal(secondLecteurDisponible(), false);
    assert.equal(await lireAvecPaddle(new Uint8Array([1, 2, 3]), 1, COTE), null);
  });

  it("une ligne devient des MOTS, situés dans la page", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiRend({
      lignes: [
        { texte: "NET À PAYER (DT)", boite: [0.52, 0.71, 0.78, 0.74], confiance: 1 },
        { texte: "4 135,183", boite: [0.8, 0.71, 0.93, 0.74], confiance: 1 },
      ],
      modele: "PP-OCRv5_mobile_det+latin_PP-OCRv5_mobile_rec",
      millisecondes: 21300,
    });

    const r = await lireAvecPaddle(new Uint8Array([1]), 1, COTE);
    assert.ok(r);
    // Quatre mots pour la première ligne, deux pour la seconde.
    assert.deepEqual(
      r.tokens.map((t) => t.text),
      ["NET", "À", "PAYER", "(DT)", "4", "135,183"],
    );
    // Les ordinaux se suivent sans trou : c'est par eux que la désignation
    // pointe un montant, et un trou ferait pointer à côté.
    assert.deepEqual(
      r.tokens.map((t) => t.ordinal),
      [0, 1, 2, 3, 4, 5],
    );
    assert.equal(
      r.tokens.every((t) => t.page === 1),
      true,
    );
  });

  it("le « 4 » que l'ancienne chaîne lisait « + » est bien là", async () => {
    // Le défaut qui a tout déclenché, réduit à une assertion.
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiRend({
      lignes: [{ texte: "4 135,183", boite: [0.8, 0.71, 0.93, 0.74], confiance: 1 }],
    });
    const r = await lireAvecPaddle(new Uint8Array([1]), 1, COTE);
    assert.deepEqual(
      r!.tokens.map((t) => t.text),
      ["4", "135,183"],
    );
  });

  it("la confiance de la ligne se pose sur chacun de ses mots", async () => {
    /*
     * Aucun producteur ne remplissait `confidence` : `confiance.ts` lisait
     * donc toujours 1, et la confiance par champ se réduisait à celle de la
     * désignation. Le second lecteur est le premier à faire vivre cette
     * branche.
     */
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiRend({
      lignes: [{ texte: "Total HT", boite: [0.1, 0.2, 0.3, 0.22], confiance: 0.93 }],
    });
    const r = await lireAvecPaddle(new Uint8Array([1]), 1, COTE);
    assert.equal(
      r!.tokens.every((t) => t.confidence === 0.93),
      true,
    );
  });

  it("chaque mot garde son caractère le moins sûr, que la moyenne de la ligne noie", async () => {
    // « sans fil » sous une tache, lu « sans fi » : la ligne à 0,98, le i à 0,69
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiRend({
      lignes: [
        {
          texte: " sans fi",
          boite: [0.1, 0.2, 0.3, 0.22],
          confiance: 0.98,
          caracteres: [0.99, 0.995, 0.99, 0.98, 0.97, 0.99, 0.99, 0.69],
        },
        // sans probabilité par caractère (une relecture arabe), ou une de moins que le texte
        { texte: "Total HT", boite: [0.1, 0.3, 0.3, 0.32], confiance: 0.97 },
        { texte: "TVA", boite: [0.1, 0.4, 0.3, 0.42], confiance: 0.97, caracteres: [0.9, 0.9] },
      ],
    });
    const r = await lireAvecPaddle(new Uint8Array([1]), 1, COTE);
    assert.deepEqual(
      r!.tokens.map((t) => [t.text, t.faible]),
      [
        ["sans", 0.97],
        ["fi", 0.69],
        ["Total", undefined],
        ["HT", undefined],
        ["TVA", undefined],
      ],
    );
    assert.equal(r!.tokens[1]!.confidence, 0.98);
  });

  it("chaque mot garde son plus fort manque, entre ses caractères seulement", async () => {
    // « Claver » pour « Clavier » : le i, perdu, à 0,33 dans le blanc après le v
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiRend({
      lignes: [
        {
          texte: "Claver USB",
          boite: [0.1, 0.2, 0.3, 0.22],
          confiance: 0.98,
          caracteres: [0.99, 0.99, 0.99, 0.99, 0.99, 0.99, 0.99, 0.99, 0.99, 0.99],
          manques: [0, 0, 0, 0.33, 0, 0.4, 0, 0.01, 0, 0],
        },
      ],
    });
    const r = await lireAvecPaddle(new Uint8Array([1]), 1, COTE);
    // le manque après le dernier caractère d'un mot (le blanc entre deux mots) ne compte pas
    assert.deepEqual(
      r!.tokens.map((t) => [t.text, t.manque]),
      [
        ["Claver", 0.33],
        ["USB", 0.01],
      ],
    );
  });

  it("les coordonnées restent dans la page, même si le service déborde", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiRend({ lignes: [{ texte: "Total", boite: [-0.5, -1, 2, 3], confiance: 1 }] });
    const r = await lireAvecPaddle(new Uint8Array([1]), 1, COTE);
    const t = r!.tokens[0]!;
    assert.ok(t.x0 >= 0 && t.x1 <= 1 && t.y0 >= 0 && t.y1 <= 1);
  });

  it("une boîte absurde est ignorée, pas devinée", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiRend({
      lignes: [
        { texte: "illisible", boite: [NaN, 0, 1, 1], confiance: 1 },
        { texte: "Total", boite: [0.1, 0.2, 0.3, 0.22], confiance: 1 },
      ],
    });
    const r = await lireAvecPaddle(new Uint8Array([1]), 1, COTE);
    assert.deepEqual(
      r!.tokens.map((t) => t.text),
      ["Total"],
    );
  });

  /*
   * ======================= CE QUE CETTE ÉPREUVE DISAIT, ET POURQUOI ELLE A CHANGÉ
   *
   * Elle exigeait « un service en panne rend `null`, jamais une exception ».
   * C'était juste tant que PaddleOCR était un RATTRAPAGE : un second échec
   * n'avait pas à transformer une lecture partielle en erreur.
   *
   * Depuis le 14 octobre 2026 il passe DEVANT, et la même réponse a changé de
   * sens. Mesurable, et dans cet ordre : une panne de notre propre machine
   * repartait en appels payants au modèle de vision, puis le rattrapage
   * rappelait ce modèle une SECONDE fois — alors que `read-flow.ts` promet en
   * toutes lettres « on ne relit pas deux fois avec le même ». Et la file
   * durable, qui ne rejoue QUE ce qui se nomme panne de fournisseur, fermait
   * le travail sans jamais le reprendre.
   *
   * Un service ABSENT reste `null` : c'est le chemin nominal du jour où il
   * n'est pas déployé, et il n'a pas bougé d'un pouce.
   */
  it("un service configuré qui ne répond pas est une PANNE, pas un silence", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    globalThis.fetch = (async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;
    const echec = await lireAvecPaddle(new Uint8Array([1]), 1, COTE).then(
      () => null,
      (e: unknown) => e,
    );
    assert.ok(echec instanceof PanneFournisseur, "la classe doit être PanneFournisseur");
    assert.equal(
      qualifierEchec(echec),
      "panne_fournisseur",
      "la file doit la rejouer, pas la fermer",
    );
  });

  it("la premiere couche n'est pas la premiere pour un PDF qui porte son texte", async () => {
    /*
     * 14 octobre 2026 : « Paddle en premiere couche ». Oui — mais apres la
     * couche de texte d'un PDF, qui reste intouchable.
     *
     * Un PDF emis par un logiciel porte son texte EXACT. Aucune
     * reconnaissance d'image, si bonne soit-elle, ne peut faire mieux que de
     * recopier ce qui est deja ecrit ; elle peut seulement faire moins bien.
     * Cette epreuve lit le code pour que l'ordre ne s'inverse pas par
     * distraction.
     */
    const source = readFileSync(resolve(process.cwd(), "src/malica/lecture/vision.ts"), "utf8");
    const coucheTexte = source.indexOf("readPdfTextLayer(params.bytes");
    const premierPaddle = source.search(/await releverDesPages\(\s*pages,/u);
    assert.ok(coucheTexte > 0 && premierPaddle > 0);
    assert.ok(
      coucheTexte < premierPaddle,
      "la couche de texte du PDF doit etre tentee AVANT le second lecteur",
    );
  });

  it("un service qui refuse est une panne ; un service MUET ne l'est pas", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiRend({ lignes: [] }, false);
    await assert.rejects(() => lireAvecPaddle(new Uint8Array([1]), 1, COTE), PanneFournisseur);
    // Aucune ligne reconnue : la pièce est illisible POUR LUI, et la chaîne
    // la relit avec l'autre lecteur. Ce n'est pas une panne, et le rejouer
    // rendrait exactement la même chose.
    serviceQuiRend({ lignes: [] });
    assert.equal(await lireAvecPaddle(new Uint8Array([1]), 1, COTE), null);
  });

  it("un service OCCUPÉ est une panne d'un instant, nommée à part", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiDit({ occupe: true });
    const echec = await lireAvecPaddle(new Uint8Array([1]), 1, COTE).catch((e: unknown) => e);
    assert.ok(echec instanceof SecondLecteurOccupe);
    // Sans autre lecteur, la file durable doit pouvoir la rejouer.
    assert.ok(echec instanceof PanneFournisseur);
  });

  it("le tableau arrive d'abord ; la lecture rendue est la complète", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    const ligne = (texte: string, y: number) => ({
      texte,
      boite: [0.1, y, 0.5, y + 0.02],
      confiance: 0.99,
    });
    serviceQuiDit(
      { vague: 1, lignes: [ligne("TOTAL 1,000", 0.5)] },
      { vague: 2, lignes: [ligne("TOTAL 1,000", 0.5), ligne("Conditions", 0.9)], modele: "m" },
    );
    const tableaux: string[][] = [];
    const r = await lireAvecPaddle(new Uint8Array([1]), 1, COTE, undefined, (t) =>
      tableaux.push(t.map((j) => j.text)),
    );
    assert.deepEqual(tableaux, [["TOTAL", "1,000"]]);
    assert.deepEqual(
      r?.tokens.map((j) => j.text),
      ["TOTAL", "1,000", "Conditions"],
    );
  });

  it("un flux coupé avant la lecture complète est une panne, pas une lecture", async () => {
    process.env["OCR_URL"] = "http://ocr:8000";
    serviceQuiDit({ vague: 1, lignes: [{ texte: "TOTAL", boite: [0, 0, 1, 1], confiance: 1 }] });
    await assert.rejects(() => lireAvecPaddle(new Uint8Array([1]), 1, COTE), PanneFournisseur);
  });

  /*
   * Pilote du 8 décembre 2026 : une panne de PaddleOCR sans autre lecteur s'inscrivait avec un
   * motif nu, et l'écran — qui ne lit que les codes — disait « la lecture n'a pas abouti » en
   * proposant de reprendre la photo. Chaque panne porte désormais son code, et reste une panne.
   */
  describe("chaque panne du second lecteur porte son code", () => {
    const codeDe = async () => {
      const echec = await lireAvecPaddle(new Uint8Array([1]), 1, COTE).catch((e: unknown) => e);
      assert.ok(echec instanceof PanneFournisseur, "la file doit pouvoir la rejouer");
      return codeDeLecture(echec.message);
    };

    it("injoignable : lecteur indisponible", async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      globalThis.fetch = (async () => {
        throw new Error("ECONNREFUSED");
      }) as typeof fetch;
      assert.equal(await codeDe(), "lecture.lecteur_indisponible");
    });

    it("délai dépassé : lecture trop longue", async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      globalThis.fetch = (async () => {
        throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      }) as typeof fetch;
      assert.equal(await codeDe(), "lecture.trop_longue");
    });

    it("en erreur, occupé, ou coupé : lecteur indisponible", async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      serviceQuiRend({ lignes: [] }, false);
      assert.equal(await codeDe(), "lecture.lecteur_indisponible");
      serviceQuiDit({ occupe: true });
      assert.equal(await codeDe(), "lecture.lecteur_indisponible");
      serviceQuiDit({ vague: 1, lignes: [] });
      assert.equal(await codeDe(), "lecture.lecteur_indisponible");
    });
  });

  /*
   * Lot 1 de la lecture (11 décembre 2026) : la borne vient de la base, part avec la requête,
   * et la réponse dit celle appliquée ; la relecture reprend la géométrie de la lecture. Un
   * service d'avant n'en dit rien : la lecture se lit comme avant.
   */
  describe("la borne de lecture et la relecture en grand", () => {
    const appels: { url: string; corps: unknown }[] = [];
    const serviceQuiNote = (corpsRendu: (url: URL) => string) => {
      appels.length = 0;
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        const u = new URL(String(url));
        appels.push({
          url: String(url),
          corps: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null,
        });
        return new Response(corpsRendu(u));
      }) as typeof fetch;
    };
    const ligne = { texte: "TOTAL 1,000", boite: [0.1, 0.5, 0.5, 0.52], confiance: 0.99 };

    it("la borne part avec la requête, et la borne appliquée se lit", async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      serviceQuiNote(
        () =>
          `${JSON.stringify({ vague: 1, lignes: [] })}\n${JSON.stringify({ vague: 2, lignes: [ligne], cote: 2339 })}\n`,
      );
      const r = await lireAvecPaddle(new Uint8Array([1]), 1, 2339);
      assert.equal(new URL(appels[0]!.url).searchParams.get("cote"), "2339");
      assert.equal(r?.cote, 2339);
    });

    it("un service d'avant ne dit pas sa borne : rien n'est inventé", async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      serviceQuiRend({ lignes: [ligne] });
      const r = await lireAvecPaddle(new Uint8Array([1]), 1, COTE);
      assert.ok(r);
      assert.equal("cote" in r, false);
    });

    it("la relecture envoie les deux bornes et lit les probabilités de chaque caractère", async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      serviceQuiNote(() =>
        JSON.stringify({
          lectures: [
            {
              texte: "73.950",
              confiance: 0.97,
              caracteres: [0.99, 0.4, 0.99, 0.99, 0.99, 0.99],
              manques: [0, 0, 0, 0, 0, 0],
            },
            { texte: "12", confiance: 0.9, caracteres: [0.9] },
          ],
          cote: 3200,
        }),
      );
      const lues = await relireDesCellules(new Uint8Array([1]), [[0.1, 0.1, 0.2, 0.12]], {
        coteLue: 1600,
        cote: 3200,
      });
      const corps = appels[0]!.corps as Record<string, unknown>;
      assert.equal(corps["cote_lue"], 1600);
      assert.equal(corps["cote"], 3200);
      assert.deepEqual(lues?.[0]?.caracteres, [0.99, 0.4, 0.99, 0.99, 0.99, 0.99]);
      // une liste qui ne compte pas un nombre par caractère n'est pas lue
      assert.deepEqual(lues?.[1], { texte: "12", confiance: 0.9 });
    });

    it("une page remise droite garde ses quarts de tour, et sa relecture les refait", async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      delete process.env["QWEN_API_KEY"];
      // une image reçue couchée : la page lue est droite, l'homographie la ramène dans l'image
      const versLaPhoto = [0, -1, 1, 1, 0, 0, 0, 0, 1];
      serviceQuiNote(
        () =>
          `${JSON.stringify({ vague: 2, lignes: [ligne], cote: 1600, quart: 1, vers_la_photo: versLaPhoto })}\n`,
      );
      const releve = await relever({
        dataUrl: "data:image/png;base64,AA==",
        mime: "image/png",
        cote: COTE,
      });
      const page = releve.pages?.[0];
      assert.equal(page?.quart, 1);
      assert.deepEqual(releve.tokens[0]?.versLaPhoto, versLaPhoto);

      serviceQuiNote(() => JSON.stringify({ lectures: [{ texte: "1", confiance: 0.9 }] }));
      const relire = (p: PageLue) =>
        relireDesCellules(new Uint8Array([1]), [[0, 0, 1, 1]], {
          ...geometrieDeLaPage(p),
          cote: 3200,
        });
      await relire({ ...page!, cadrer: true });
      const corps = appels.at(-1)!.corps as Record<string, unknown>;
      assert.deepEqual([corps["quart"], corps["cadrer"], corps["cote_lue"]], [1, true, 1600]);
      // une page lue telle quelle n'en dit rien : un service d'avant reçoit ce qu'il recevait
      await relire({ dataUrl: "", page: 1, cote: 1600 });
      assert.equal("quart" in (appels.at(-1)!.corps as Record<string, unknown>), false);
    });

    it("une image tronquée ou trop lourde est la faute de la pièce, jamais une panne", async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      for (const statut of [413, 415]) {
        serviceQuiRend({ illisible: true }, false, statut);
        await assert.rejects(
          lireAvecPaddle(new Uint8Array([1]), 1, COTE),
          (e: unknown) => !(e instanceof PanneFournisseur) && /format_illisible/.test(String(e)),
        );
      }
    });

    it("une boîte arabe se relit avec le modèle arabe, et la réponse dit s'il a servi", async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      serviceQuiNote(() =>
        JSON.stringify({ lectures: [{ texte: "٢٠٢٦", confiance: 0.95 }], arabe: true }),
      );
      const lues = await relireDesCellules(new Uint8Array([1]), [[0, 0, 1, 1]], {
        coteLue: 1600,
        cote: 3200,
        arabe: true,
      });
      assert.equal((appels[0]!.corps as Record<string, unknown>)["arabe"], true);
      assert.equal(lues?.arabe, true);
      // sans modèle arabe, le service le dit : rien n'est relu en arabe
      serviceQuiNote(() =>
        JSON.stringify({ lectures: [{ texte: "x", confiance: 0.2 }], arabe: false }),
      );
      const sans = await relireDesCellules(new Uint8Array([1]), [[0, 0, 1, 1]], {
        coteLue: 1600,
        cote: 3200,
        arabe: true,
      });
      assert.equal(sans?.arabe, false);
      // une boîte latine ne demande pas l'arabe
      await relireDesCellules(new Uint8Array([1]), [[0, 0, 1, 1]], { coteLue: 1600, cote: 3200 });
      assert.equal("arabe" in (appels.at(-1)!.corps as Record<string, unknown>), false);
    });

    it("un service d'avant rend texte et confiance : ils se lisent comme avant", async () => {
      process.env["OCR_URL"] = "http://ocr:8000";
      serviceQuiNote(() => JSON.stringify({ lectures: [{ texte: "1", confiance: 0.94 }] }));
      const lues = await relireDesCellules(new Uint8Array([1]), [[0, 0, 1, 1]], {
        coteLue: 1600,
        cote: 3200,
      });
      assert.deepEqual(lues, [{ texte: "1", confiance: 0.94 }]);
    });
  });
});
