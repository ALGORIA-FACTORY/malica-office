/**
 * Le verrou du banc de lecture : une faute nouvelle ou une pièce perdue bloque, un gain se constate.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ecartsAuVerrou, etatDuBanc } from "./verrou-du-banc.ts";

const piece = (id: string, issue: string, erreur?: string) => ({
  corpus: "algoria",
  id,
  issue,
  erreur,
});
const MESURES = [piece("001", "prouvee"), piece("002", "aucune")];
const FAUTE = "algoria 002 nom_client : faux";
const VERROU = etatDuBanc(MESURES, [FAUTE]);

describe("le verrou du banc de lecture", () => {
  it("rien n'a bougé : aucun écart", () => {
    assert.deepEqual(ecartsAuVerrou(VERROU, MESURES, [FAUTE]), []);
  });

  it("une faute de plus, même répétée sur le même champ, bloque", () => {
    assert.match(ecartsAuVerrou(VERROU, MESURES, [FAUTE, FAUTE]).join(), /FAUTE NOUVELLE.*1 → 2/);
    assert.match(
      ecartsAuVerrou(VERROU, MESURES, [FAUTE, "algoria 001 total_ht : faux"]).join(),
      /FAUTE NOUVELLE algoria 001 total_ht/,
    );
  });

  it("une preuve perdue ou une panne bloque", () => {
    const perdue = [piece("001", "panne", "service OCR absent"), MESURES[1]!];
    const ecarts = ecartsAuVerrou(VERROU, perdue, [FAUTE]);
    assert.deepEqual(ecarts, [
      "PANNE algoria 001 : service OCR absent",
      "PREUVE PERDUE algoria 001",
    ]);
  });

  it("un gain s'inscrit aussi", () => {
    const gagnee = [MESURES[0]!, piece("002", "prouvee")];
    assert.equal(ecartsAuVerrou(VERROU, gagnee, []).length, 2);
  });
});
