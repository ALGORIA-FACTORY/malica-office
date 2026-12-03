/**
 * CARACTÉRISATION — ce que fait AUJOURD'HUI le motif d'une réponse et d'une demande transmise.
 *
 * Décision du CEO (point d'étape du 2 décembre 2026) :
 *
 *   1. Le motif d'une RÉPONSE suit la même règle de nettoyage que le motif d'une DEMANDE
 *      (`app.motif_d_une_demande`) : espaces, tabulations et retours à la ligne s'en retirent.
 *      Un refus dont le motif, ainsi nettoyé, est vide est REFUSÉ (`refus.piece.motif_requis`,
 *      le code déjà posé pour un refus sans motif) ; une ACCEPTATION n'a besoin d'aucun motif.
 *      Les refus d'accès et d'étape passent avant : un tiers n'apprend rien de la forme attendue.
 *   2. (Option A, rien ne change.) Quand le propriétaire accorde la demande d'un siège sur une pièce déjà chez le comptable,
 *      la demande part au cabinet SANS le motif du siège : le fait « demandee » du cabinet n'a pas
 *      de note, la file du cabinet n'a pas de `demandeMotif`.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

describe("le motif d'une réponse : l'existant, figé", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;

  before(async () => {
    s = await monterUneSociete(`motif-fige-${Date.now()}`);
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  const envoyeeParSami = async () => {
    const id = await s.deposer("sami", "entite");
    await s.lire("sami", id);
    await s.fait("sami", "collab.envoyer", id);
    return id;
  };

  type Fait = { fait: string; note: string | null; etape: string };

  const motifRequis = /refus\.piece\.motif_requis/;
  const nullePart = async (id: string) =>
    ((await s.fait("sami", "collab.demandesDUnePiece", id)) as Fait[]).filter(
      (d) => d.fait === "refusee" || d.fait === "accordee",
    );

  it("un refus fait d'espaces, de tabulations et de retours à la ligne est refusé, et rien n'est écrit", async () => {
    const id = await envoyeeParSami();
    await s.fait("sami", "collab.demanderSurPiece", id, "suppression", "Pièce en double.");
    for (const blanc of ["\n\t", "  \r\n \t ", "", "   ", null]) {
      await assert.rejects(
        s.fait("amel", "collab.repondreSurPiece", id, "suppression", false, blanc),
        motifRequis,
        `motif ${JSON.stringify(blanc)}`,
      );
    }
    assert.deepEqual(await nullePart(id), [], "aucune réponse n'a été inscrite");
    await s.fait("amel", "collab.repondreSurPiece", id, "suppression", false, "\n Gardons-la \t");
    const d = await nullePart(id);
    assert.equal(d[0]!.fait, "refusee");
    assert.equal(d[0]!.note, "Gardons-la", "un vrai motif se nettoie de ses blancs");
  });

  it("le cabinet suit la même règle : un refus fait de blancs est refusé", async () => {
    const id = await envoyeeParSami();
    await s.fait("amel", "collab.envoyer", id);
    await s.fait("sami", "collab.demanderSurPiece", id, "suppression", "Photo prise deux fois.");
    await s.fait("amel", "collab.repondreSurPiece", id, "suppression", true, null);
    await assert.rejects(
      s.fait("expert", "collab.repondreSurPiece", id, "suppression", false, "\n\t"),
      motifRequis,
    );
    await s.fait("expert", "collab.repondreSurPiece", id, "suppression", false, "Gardée.");
    const chezLeCabinet = (await s.fait("expert", "collab.demandesDUnePiece", id)) as Fait[];
    const refus = chezLeCabinet.find((d) => d.etape === "cabinet" && d.fait === "refusee");
    assert.equal(refus?.note, "Gardée.");
  });

  it("une acceptation n'a besoin d'aucun motif : des blancs ne s'inscrivent pas", async () => {
    const id = await envoyeeParSami();
    await s.fait("sami", "collab.demanderSurPiece", id, "rappel");
    await s.fait("amel", "collab.repondreSurPiece", id, "rappel", true, "\n\t");
    const d = (await s.fait("sami", "collab.demandesDUnePiece", id)) as Fait[];
    const accord = d.find((x) => x.fait === "accordee");
    assert.ok(accord, "l'accord est inscrit");
    assert.equal(accord.note, null, "des blancs ne font pas un motif");
  });

  it("l'accès et l'étape se refusent avant le motif : un tiers n'apprend rien de sa forme", async () => {
    const id = await envoyeeParSami();
    await s.fait("sami", "collab.demanderSurPiece", id, "suppression", "Pièce en double.");
    // Le demandeur ne tranche pas sa propre demande, même avec un motif vide.
    await assert.rejects(
      s.fait("sami", "collab.repondreSurPiece", id, "suppression", false, "\n\t"),
      (e: Error) => !motifRequis.test(e.message),
      "le demandeur n'apprend rien du motif",
    );
    // Aucune demande n'attend le cabinet : l'étape se refuse avant le motif.
    await assert.rejects(
      s.fait("expert", "collab.repondreSurPiece", id, "suppression", false, "\n\t"),
      (e: Error) => !motifRequis.test(e.message),
      "le cabinet n'apprend rien du motif d'une demande qui n'est pas la sienne",
    );
  });

  it("la demande d'un siège transmise au cabinet y arrive sans son motif", async () => {
    const id = await envoyeeParSami();
    await s.fait("amel", "collab.envoyer", id);
    await s.fait("sami", "collab.demanderSurPiece", id, "suppression", "Photo prise deux fois.");
    await s.fait("amel", "collab.repondreSurPiece", id, "suppression", true, null);

    const chezLeSiege = (await s.fait("sami", "collab.demandesDUnePiece", id)) as Fait[];
    const duSiege = chezLeSiege.find((d) => d.etape === "proprietaire" && d.fait === "demandee");
    assert.equal(duSiege?.note, "Photo prise deux fois.", "le siège a bien dit pourquoi");

    const chezLeCabinet = (await s.fait("expert", "collab.demandesDUnePiece", id)) as Fait[];
    const duCabinet = chezLeCabinet.find((d) => d.etape === "cabinet" && d.fait === "demandee");
    assert.ok(duCabinet, "la demande est bien partie au cabinet");
    assert.equal(duCabinet.note, null, "mais son motif ne la suit pas (décision produit à poser)");
  });
});
