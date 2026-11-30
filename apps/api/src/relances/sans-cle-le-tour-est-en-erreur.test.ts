/**
 * Un tour de relances qui ne remet rien se dit (lot S1b, audit des silences S17 et S18, R8).
 *
 * Avant : le tour ne jugeait « erreur » que sur les échecs d'envoi. Sans clé du transporteur il rendait
 * `sansCle` et finissait « ok » (un seul avertissement du journal, une fois) ; les erreurs de
 * l'ordonnanceur de la base (`decision.erreurs`) n'étaient jamais jugées. Après : l'un et l'autre font
 * un tour en erreur, chaque fois, pas une seule.
 *
 * Le jugement est une fonction pure : l'épreuve passe sans base ni réseau.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Requete } from "../db.ts";

import { jugerLeTourDeRelances } from "./demarrer.ts";
import { tourDeRelances } from "./travailleur.ts";

const sansEnvoi = { decision: {}, remis: 0, echecs: 0, sansCle: false };

describe("le jugement d'un tour de relances", () => {
  it("un tour qui a remis ce qu'il devait est ok", () => {
    assert.deepEqual(jugerLeTourDeRelances({ ...sansEnvoi, remis: 3 }), {
      issue: "ok",
      resultat: "remis_3_echecs_0",
    });
  });

  it("sans clé du transporteur, le tour est en erreur et le dit", () => {
    const j = jugerLeTourDeRelances({ ...sansEnvoi, sansCle: true });
    assert.equal(j.issue, "erreur");
    assert.equal(j.resultat, "sans_cle");
  });

  it("un échec d'envoi est en erreur", () => {
    assert.equal(jugerLeTourDeRelances({ ...sansEnvoi, echecs: 1 }).issue, "erreur");
  });

  it("une erreur de l'ordonnanceur de la base est jugée aussi, elle n'est plus seulement comptée", () => {
    const j = jugerLeTourDeRelances({ ...sansEnvoi, decision: { erreurs: 2 } });
    assert.equal(j.issue, "erreur");
    assert.match(j.resultat, /erreurs_ordonnanceur_2/);
  });

  it("de bout en bout : un tour réel sans clé Brevo rend sansCle, et son jugement est « erreur »", async () => {
    const db = {
      query: async (sql: string) => {
        if (sql.includes("relancer_les_impayes")) return { rows: [{ r: { actives: true } }] };
        if (sql.includes("prevenir_les_abonnements")) return { rows: [{ n: 0 }] };
        return { rows: [] };
      },
    } as unknown as Requete;
    const bilan = await tourDeRelances({
      executer: async (t) => t(db),
      env: {},
    });
    assert.equal(bilan.sansCle, true);
    assert.equal(jugerLeTourDeRelances(bilan).issue, "erreur");
  });
});
