/**
 * Chacun règle ses alertes depuis son profil (13 décembre 2026).
 *
 * La personne lit ses alertes (posées à leur défaut livré si elles manquent), les règle, et
 * ne touche que les siennes. La base refuse un fuseau qu'elle ne connaît pas et une cadence
 * hors des trois choix.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/chacun-regle-ses-alertes.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { MesAlertes } from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

describe("chacun règle ses alertes", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;

  before(async () => {
    s = await monterUneSociete(`alertes-${Date.now()}`);
  });
  after(async () => {
    await s.fermer();
    await fermerLePool();
  });

  it("lit ses alertes, les règle, et ne change que les siennes", async () => {
    const avant = (await s.fait("sami", "identite.mesAlertes")) as MesAlertes;
    assert.match(avant.silenceDe, /^\d{2}:\d{2}$/);
    const autre = (await s.fait("expert", "identite.mesAlertes")) as MesAlertes;

    const voulu: MesAlertes = {
      cadence: "matin",
      push: false,
      email: true,
      silenceDe: "22:30",
      silenceA: "06:15",
      fuseau: "Africa/Dakar",
    };
    assert.deepEqual(await s.fait("sami", "identite.reglerMesAlertes", voulu), voulu);
    assert.deepEqual(await s.fait("sami", "identite.mesAlertes"), voulu);
    assert.deepEqual(await s.fait("expert", "identite.mesAlertes"), autre);
  });

  it("refuse un fuseau inconnu et une cadence hors des trois choix", async () => {
    const base = (await s.fait("sonia", "identite.mesAlertes")) as MesAlertes;
    await assert.rejects(
      s.fait("sonia", "identite.reglerMesAlertes", { ...base, fuseau: "Mars/Olympe" }),
      /refus\.alertes\.fuseau_inconnu/,
    );
    await assert.rejects(
      s.fait("sonia", "identite.reglerMesAlertes", { ...base, cadence: "toujours" }),
    );
    assert.deepEqual(await s.fait("sonia", "identite.mesAlertes"), base);
  });
});
