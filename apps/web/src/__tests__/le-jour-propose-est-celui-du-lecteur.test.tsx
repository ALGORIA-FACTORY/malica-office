// @vitest-environment jsdom
/**
 * Entre minuit et une heure, à Tunis, le jour universel est encore celui de la veille. Le jour
 * qu'un écran propose est celui du lecteur : l'encaissement d'une note, le mois des honoraires, la
 * date d'un règlement, la dernière date qu'une correction accepte.
 */
import type { FactureHonorairesDossier } from "@malica/socle/ports/repositories";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { CommentCEstPaye } from "@/components/malica/comment-c-est-paye";
import { FeuilleDeCorrection } from "@/components/malica/feuille-de-correction";
import { Route as Facture } from "@/routes/_authenticated/cabinet.facture.$factureId";
import { Route as Honoraires } from "@/routes/_authenticated/cabinet.honoraires";

import { ouvrirLEcran } from "./ecran-du-cabinet-d-essai";
import { monter, serveur } from "./ecran-et-serveur-simules";

const AUJOURD_HUI = "2027-01-01";
const fuseauDuPoste = process.env["TZ"];

beforeEach(() => {
  process.env["TZ"] = "Africa/Tunis";
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-31T23:30:00Z") });
  serveur.remettreAZero();
  serveur.repond({
    "honoraires.notesOuvertes": true,
    "honoraires.factures": [],
    "referential.activePack": null,
    "acces.monAcces": {
      role: "expert",
      plateforme: false,
      droits: ["honoraires.facturer", "honoraires.encaisser"],
    },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (fuseauDuPoste === undefined) delete process.env["TZ"];
  else process.env["TZ"] = fuseauDuPoste;
});

const jourPropose = () => document.querySelector<HTMLInputElement>('input[type="date"]');

describe("à minuit et demi, le premier de l'an", () => {
  it("l'encaissement d'une note se propose du jour", async () => {
    serveur.repond({
      "honoraires.facture": {
        id: "f1",
        numero: "H-2026-0003",
        periodeDu: "2026-12-01",
        periodeAu: "2026-12-31",
        statut: "emise",
        tauxTvaCode: "TVA_ESSAI",
        totalHt: "600.000",
        totalTva: "114.000",
        droitsFixes: "0.000",
        droitsLibelle: null,
        totalTtc: "714.000",
        encaisse: "0.000",
        reste: "714.000",
        aRendre: "0.000",
        devise: "TND",
        emiseLe: "2026-12-03",
        echeanceLe: "2099-01-02",
        avoirDe: null,
        cabinet: { name: "Cabinet d'essai", legalId: null },
        client: { name: "Atelier Samia", legalId: null },
        mandat: null,
        lignes: [],
        encaissements: [],
        remboursements: [],
        manques: [],
        mentions: [],
      } as unknown as FactureHonorairesDossier,
    });
    ouvrirLEcran(Facture, "/cabinet/facture/f1");
    fireEvent.click(await screen.findByRole("button", { name: fr["cab.hono.facture.encaisser"] }));
    expect(jourPropose()?.value).toBe(AUJOURD_HUI);
  });

  it("les honoraires s'ouvrent sur le mois qui commence", async () => {
    ouvrirLEcran(Honoraires, "/cabinet/honoraires?vue=facturation");
    await screen.findByRole("button", { name: fr["cab.hono.nouvelle"] });
    expect(document.querySelector<HTMLInputElement>('input[type="month"]')!.value).toBe("2027-01");
  });

  it("un règlement se propose du jour", async () => {
    serveur.repond({
      "capture.paiementsDUnePiece": [],
      "capture.soldeDUnePiece": null,
      "capture.piecesIssuesDe": [],
      "capture.motifsDAnnulation": [],
      "referential.typesDeDocument": [],
      "referential.moyensDePaiement": [
        { code: "especes", libelle: "Espèces", exigeJustificatif: false, exigeReference: false },
      ],
    });
    monter(
      <CommentCEstPaye
        pieceId="piece"
        visDeLaPiece="personnel"
        dateDeLaPiece={null}
        ttcMineur={119000}
        devise="TND"
        sens="depense"
        tiers="Fournisseur"
        reference="F1"
        decimales={3}
        ajoutOuvert
        onAjout={() => undefined}
      />,
    );
    await waitFor(() => expect(jourPropose()?.value).toBe(AUJOURD_HUI));
    expect(serveur.demandes("referential.moyensDePaiement")[0]!.at(-1)).toBe(AUJOURD_HUI);
  });

  it("une date corrigée peut être celle du jour", async () => {
    monter(
      <FeuilleDeCorrection
        genre="date"
        champ="Date"
        lu="2026-12-30"
        devise="TND"
        decimales={3}
        zone={null}
        enCours={false}
        faitLe={0}
        erreur={null}
        jugement={null}
        montantsRetenus={[]}
        champsAVerifier={[]}
        onEnregistrer={() => undefined}
        onFermer={() => undefined}
        onTermine={() => undefined}
      />,
    );
    await waitFor(() => expect(jourPropose()?.max).toBe(AUJOURD_HUI));
  });
});
