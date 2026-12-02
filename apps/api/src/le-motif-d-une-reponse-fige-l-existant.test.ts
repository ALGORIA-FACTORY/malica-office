/**
 * CARACTÉRISATION — ce que fait AUJOURD'HUI le motif d'une réponse et d'une demande transmise.
 *
 * Ces épreuves ne disent pas ce qui est souhaitable : elles FIGENT le comportement actuel pour
 * qu'une décision de produit (à poser au CEO) soit prise en connaissance de cause, et qu'un
 * changement futur casse ici, visiblement, plutôt qu'en silence. Si la décision est prise,
 * on change l'épreuve avec elle.
 *
 *   1. `app.motif_d_une_reponse` nettoie avec `btrim` seul : un refus fait uniquement de retours
 *      à la ligne ou de tabulations est ACCEPTÉ et conservé tel quel (alors que le motif d'une
 *      DEMANDE, lui, retire aussi tabulations et retours : `app.motif_d_une_demande`).
 *   2. Quand le propriétaire accorde la demande d'un siège sur une pièce déjà chez le comptable,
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

  it("un refus fait de retours à la ligne et de tabulations est accepté et conservé tel quel", async () => {
    const id = await envoyeeParSami();
    await s.fait("sami", "collab.demanderSurPiece", id, "suppression", "Pièce en double.");
    await s.fait("amel", "collab.repondreSurPiece", id, "suppression", false, "\n\t");
    const d = (await s.fait("sami", "collab.demandesDUnePiece", id)) as Fait[];
    assert.equal(d[0]!.fait, "refusee");
    assert.equal(
      d[0]!.note,
      "\n\t",
      "le motif d'une réponse ne retire pas les blancs autres que l'espace",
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
