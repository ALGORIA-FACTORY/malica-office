/** L'outil `texte_ouvrir` : le texte entier, son état, ses changements — et rien d'inventé. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Sommaire, TexteOuvert } from "../../depots/corpus.ts";
import { enPassage, unFragment } from "../conseil/fournisseurs-simules.ts";
import { executerOutil, type ContexteDesOutils } from "./outils.ts";

const VIDE: Sommaire = { total: 0, articles: [], partie: 1, parties: 1 };

const contexte = (
  ouvert: TexteOuvert | null,
  demandes: unknown[] = [],
  sommaire: Sommaire = VIDE,
): ContexteDesOutils =>
  ({
    api: {
      rpc: async (depot: string, methode: string, args: unknown[]) => {
        if (`${depot}.${methode}` === "conseil.nomsDesCorpus") return {};
        if (methode === "sommaireDuTexte") return sommaire;
        demandes.push(args[0]);
        return ouvert;
      },
    },
    locale: "fr",
    aujourdhui: "2026-12-27",
    organisation: { jurisdiction: "TN", currency: "DEVISE-SIMULEE" },
  }) as unknown as ContexteDesOutils;

describe("ouvrir un texte du corpus", () => {
  it("rend le texte, son état prouvé, la loi à venir, et la partie qu'il ouvre", async () => {
    const demandes: unknown[] = [];
    const r = await executerOutil(
      contexte(
        {
          partie: 1,
          parties: 3,
          passage: {
            ...enPassage(unFragment({ extrait: "Texte officiel." })),
            entier: false,
            lecture: {
              etat: "en_vigueur",
              etatDepuis: null,
              preuve: "édition 2026",
              changements: [
                {
                  corpus: "LF-2027",
                  numero: "66",
                  type: "complete",
                  portee: "partiel",
                  effetLe: "2027-01-01",
                  aVenir: true,
                  phrase: "Phrase officielle.",
                },
              ],
              notes: [],
            },
          },
        },
        demandes,
      ),
      "texte_ouvrir",
      { corpus: "CTVA", numero: "7" },
    );
    assert.ok(r.ok);
    const texte = r.sources[0]!.texte;
    assert.match(texte, /partie 1 sur 3/);
    assert.match(texte, /Texte officiel\./);
    assert.match(texte, /Complété en partie ensuite par LF-2027 art\. 66.*À VENIR/);
    assert.deepEqual(demandes, [
      { jurisdiction: "TN", corpus: "CTVA", numero: "7", jour: "2026-12-27", partie: 1 },
    ]);
  });

  it("un texte long se cherche : les passages choisis le disent, une partie demandée passe avant", async () => {
    const demandes: Array<Record<string, unknown>> = [];
    const ctx = contexte(
      {
        partie: 1,
        parties: 7,
        choisis: true,
        passage: { ...enPassage(unFragment({ extrait: "Exemple 3." })), entier: false },
      },
      demandes,
    );
    const entree = { corpus: "NC-2015", numero: "2", cherche: "exemple de calcul" };
    const r = await executerOutil(ctx, "texte_ouvrir", entree);
    assert.ok(r.ok);
    assert.match(r.sources[0]!.texte, /les passages qui parlent de « exemple de calcul »/);
    await executerOutil(ctx, "texte_ouvrir", { ...entree, partie: 2 });
    assert.deepEqual(
      demandes.map((d) => d["cherche"]),
      ["exemple de calcul", undefined],
    );
  });

  it("un texte absent du corpus se dit, avec ce qu'il faut faire", async () => {
    const r = await executerOutil(contexte(null), "texte_ouvrir", {
      corpus: "CTVA",
      numero: "404",
    });
    assert.equal(r.ok, false);
    assert.match(JSON.stringify(r), /n'a aucun texte sous le code CTVA/);
  });

  it("un article absent d'un texte qui est au corpus ne fait pas dire que le texte manque", async () => {
    const r = await executerOutil(
      contexte(null, [], { ...VIDE, total: 12, articles: [] }),
      "texte_ouvrir",
      { corpus: "CTVA", numero: "404" },
    );
    assert.equal(r.ok, false);
    assert.match(JSON.stringify(r), /12/);
    assert.match(JSON.stringify(r), /sommaire/);
  });

  it("sans numéro, le texte s'ouvre sur son sommaire", async () => {
    const r = await executerOutil(
      contexte(null, [], {
        total: 2,
        articles: [
          { corpus: "ESSAI", numero: "1", debut: "Le champ de la loi." },
          { corpus: "ESSAI", numero: "2", debut: "L'autorisation d'exercer." },
        ],
        partie: 1,
        parties: 1,
      }),
      "texte_ouvrir",
      { corpus: "ESSAI" },
    );
    assert.ok(r.ok);
    assert.match(r.sources[0]!.texte, /1.*Le champ de la loi\./);
    assert.match(r.sources[0]!.texte, /2.*L'autorisation d'exercer\./);
  });
});
