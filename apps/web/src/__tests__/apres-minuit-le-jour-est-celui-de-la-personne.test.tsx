// @vitest-environment jsdom
/**
 * À minuit et demi à Tunis, le temps universel est encore à la veille. « Aujourd'hui » est le jour de
 * la personne : dans les échéances, sur le règlement d'un lot et sur la date d'une pièce.
 */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  monterDansLaSociete,
  monterLEcran,
  ranger,
  REFERENTIEL,
  simulerLeServeur,
} from "./ecran-de-la-societe";
import { fr } from "@malica/socle/messages-fr";
import type { PieceLue } from "@malica/socle/ports/repositories";

import { ReglementDuLot } from "@/components/malica/reglement-du-lot";
import { Route as Echeances } from "@/routes/_authenticated/pme.echeances";
import { Route as Fiche } from "@/routes/_authenticated/pme.piece.$pieceId";

const MINUIT_TRENTE = "2026-12-28T23:30:00Z";
const LE_JOUR = "2026-12-29";
const ID = "00000000-0000-4000-8000-0000000000a1";

const fuseau = process.env["TZ"];
beforeEach(() => {
  process.env["TZ"] = "Africa/Tunis";
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(MINUIT_TRENTE) });
});
afterEach(() => {
  vi.useRealTimers();
  if (fuseau === undefined) delete process.env["TZ"];
  else process.env["TZ"] = fuseau;
  ranger();
});

const champDeDate = () => document.querySelector<HTMLInputElement>('input[type="date"]');

describe("à minuit et demi", () => {
  it("l'échéance du jour se dit « Aujourd'hui »", async () => {
    simulerLeServeur({
      ...REFERENTIEL,
      "collab.deriverEcheances": [{ tenantId: "alpha", raison: null }],
      "collab.echeances": [
        {
          id: "e1",
          tenantId: "alpha",
          kind: "tva_mensuelle",
          label: "Déclaration de TVA",
          period: "2026-11",
          dueDate: LE_JOUR,
          status: "a_venir",
          dateLegale: LE_JOUR,
          dateOrigine: "loi",
          reportMotif: null,
          reportSource: null,
        },
      ],
    });
    monterLEcran(Echeances);
    await waitFor(() =>
      expect(document.querySelector(".ec-liste .rw")?.textContent).toMatch(/aujourd['’]hui/i),
    );
  });

  it("un lot payé ce jour-là se date de ce jour", async () => {
    simulerLeServeur({
      "referentiel.moyensDePaiement": [
        { code: "especes", libelle: "Espèces", exigeJustificatif: false, exigeReference: false },
      ],
    });
    monterDansLaSociete(
      <ReglementDuLot
        pieces={[{ id: "a", total: "119.000", devise: null } as PieceLue]}
        total={1}
        onPasEncore={vi.fn()}
        onInscrit={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: fr["pme.capture.pay.oui"] }));
    fireEvent.click(await screen.findByRole("button", { name: "Espèces" }));
    await waitFor(() => expect(champDeDate()).not.toBeNull());
    expect([champDeDate()!.value, champDeDate()!.max]).toEqual([LE_JOUR, LE_JOUR]);
  });

  it("une pièce sans date lisible, scannée à l'instant, propose ce jour et l'accepte", async () => {
    simulerLeServeur({
      ...REFERENTIEL,
      "identite.monCabinet": { id: "cabinet", name: "Cabinet Orvane", tientLesLivres: false },
      "acces.monAcces": { role: "dirigeant", droits: ["envoi.cabinet", "piece.garder"] },
      "referentiel.fiscalCharges": [],
      "capture.piecesIssuesDe": [],
      "capture.piecesRattachees": [],
      "capture.paiementsDUnePiece": [],
      "capture.listAvecLecture": [],
      "collab.etatDesDemandes": [],
      "office.propositionDePiece": {
        ok: true,
        proposition: { pivot: { approvable: true } },
        champsAVerifier: [],
        champsCorriges: [],
      },
      "capture.dossier": {
        piece: {
          id: ID,
          tenantId: "alpha",
          status: "lue",
          vis: "entite",
          source: "photo",
          storagePath: "",
          documentKind: "facture_achat",
          documentKindStatut: "confirme",
          createdAt: MINUIT_TRENTE,
          versionCourante: ID,
        },
        extraction: {
          id: "x1",
          contract: "extract.v1",
          createdAt: MINUIT_TRENTE,
          flags: [],
          payload: {
            issuer: "ORVANE",
            document_date: null,
            document_kind: "facture_achat",
            currency: "TND",
            lines: [],
            articles: [],
            other_charges: [],
            totals: { base_ht: "100.000", vat: "19.000", ttc: "119.000" },
          },
        },
        citations: [],
        tokens: [],
      },
    });
    monterLEcran(Fiche, { params: { pieceId: ID } });
    await waitFor(() => expect(champDeDate()).not.toBeNull());
    expect([champDeDate()!.value, champDeDate()!.max]).toEqual([LE_JOUR, LE_JOUR]);
  });
});
