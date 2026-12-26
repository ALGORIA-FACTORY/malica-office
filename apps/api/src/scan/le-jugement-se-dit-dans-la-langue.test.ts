/**
 * Ce que le jugement d'une pièce dit au cabinet se lit dans la langue de la personne.
 *
 * Les constats, les motifs des contrôles et les raisons d'une proposition arrivaient à l'écran en
 * français, quelle que soit la langue. Chaque cas de la mesure passe ici par la vraie chaîne ; tout
 * ce qu'elle dit doit se rendre en anglais et en arabe, sans trou ni mot français resté là.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { texte } from "@malica/socle/conseil";
import { frJugement } from "@malica/socle/messages-jugement";
import { arJugement } from "@malica/socle/messages-jugement-ar";
import { enJugement } from "@malica/socle/messages-jugement-en";
import type { Locale } from "@malica/socle/messages-langues";
import { direLesPhrases, type Dit } from "@malica/socle/phrase";

import { enFrancais } from "./dire-le-jugement.ts";
import { CAS_DE_MESURE, proposer } from "./mesure-des-propositions.ts";

const dire = (dites: readonly Dit[], langue: Locale) =>
  direLesPhrases(dites, {
    langue,
    dire: (cle, valeurs) => texte(langue, cle, valeurs),
    champ: (chemin) => chemin,
  });

/** Tout ce que la chaîne dit d'un cas : chaque contrôle, les montants, la proposition refusée. */
function toutCeQuiSeDit() {
  return CAS_DE_MESURE.flatMap((cas) => {
    const { jugement, proposition } = proposer(cas);
    const dits: Array<{ ou: string; fr: string; dites: readonly Dit[] | undefined }> = [
      ...jugement.controles.map((c) => ({ ou: c.code, fr: c.motif, dites: c.dites })),
      ...(proposition.ok
        ? []
        : [{ ou: "proposition", fr: proposition.raison, dites: proposition.dites }]),
    ];
    return dits.map((d) => ({ ...d, ou: `${cas.nom} / ${d.ou}` }));
  });
}

const FRANCAIS =
  /(?:^|[\s(])(?:est|sont|pas|une|des|les|dans|avec|à|n'|d'une|pièce|facture|montant|taux|saisir)(?=[\s,.;:)]|$)/iu;
/** Ce que la pièce imprime se cite dans sa langue : entre guillemets, ou un nom de partie. */
const sansLesCitations = (s: string) => s.replace(/[«“][^»”]*[»”]/gu, "");

describe("le jugement se dit dans la langue de la personne", () => {
  const dits = toutCeQuiSeDit();

  it("la phrase française rangée est celle de ses clés", () => {
    assert.ok(dits.length > 500);
    for (const d of dits) {
      assert.ok(d.dites, `${d.ou} : sans clés`);
      assert.equal(enFrancais(d.dites), d.fr, d.ou);
    }
  });

  for (const langue of ["fr", "en", "ar"] as const)
    it(`${langue} : aucune clé nue, aucun trou`, () => {
      for (const d of dits) {
        const s = dire(d.dites!, langue);
        assert.doesNotMatch(s, /jugement\.|\{\w+\}|undefined|\[object/u, `${d.ou} : ${s}`);
      }
    });

  for (const langue of ["en", "ar"] as const)
    it(`${langue} : aucun mot français resté dans la phrase`, () => {
      const restes = dits
        .map((d) => sansLesCitations(dire(d.dites!, langue)))
        .filter((s) => FRANCAIS.test(s));
      assert.deepEqual([...new Set(restes)], []);
    });

  it("chaque texte cite les mêmes valeurs dans les trois langues", () => {
    const valeurs = (s: string) => [...new Set(s.match(/\{\w+\}/gu) ?? [])].sort();
    for (const [cle, fr] of Object.entries(frJugement) as Array<[keyof typeof frJugement, string]>)
      for (const autre of [enJugement, arJugement])
        assert.deepEqual(valeurs(autre[cle]), valeurs(fr), cle);
  });
});
