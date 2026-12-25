/**
 * La file du cabinet — classer les pièces reçues en piles de travail.
 *
 * Garantit le nombre de jours d'attente (jamais négatif), la couleur de chaque statut
 * (à traiter, chez le client, pris en charge), le décompte des prises en charge dans
 * une fenêtre et le filtre par statut ou par doublon. Il garantit surtout les piles :
 * « prête » est une promesse, donc une pièce sans sens connu, en doublon ou en anomalie
 * est à compléter ; une demande de la société passe avant tout ; une pièce non lue
 * attend ; une pièce prise en charge sort du travail.
 */
import { describe, expect, it } from "vitest";

import type { SuiviDEnvoi } from "@malica/socle/statut-d-envoi";

import {
  dansLeFiltre,
  feuDuStatut,
  joursDAttente,
  montantDeLaPiece,
  montantDuTitre,
  prisesEnChargeDepuis,
  totalDesPieces,
  groupesDeLaPile,
  pileDe,
  prioriteDe,
  arriveeLeJour,
} from "../file-cabinet";

describe("joursDAttente", () => {
  const maintenant = Date.parse("2026-09-04T10:00:00Z");

  it("compte des jours entiers depuis le dépôt", () => {
    expect(joursDAttente("2026-09-04T08:00:00Z", maintenant)).toBe(0);
    expect(joursDAttente("2026-09-03T09:59:00Z", maintenant)).toBe(1);
    expect(joursDAttente("2026-08-25T10:00:00Z", maintenant)).toBe(10);
  });

  it("n'est jamais négative, ni absurde sur une date illisible", () => {
    expect(joursDAttente("2026-09-05T10:00:00Z", maintenant)).toBe(0);
    expect(joursDAttente("pas une date", maintenant)).toBe(0);
  });
});

describe("feuDuStatut", () => {
  it("ambre à vous, bleu chez le client, vert pris en charge", () => {
    expect(feuDuStatut("recue")).toBe("warn");
    expect(feuDuStatut("corrigee")).toBe("warn");
    expect(feuDuStatut("retournee")).toBe("info");
    expect(feuDuStatut("validee")).toBe("ok");
    expect(feuDuStatut("forcee")).toBe("ok");
  });
});

describe("prisesEnChargeDepuis", () => {
  const depuis = Date.parse("2026-09-03T10:00:00Z");
  const suivi = (s: Partial<SuiviDEnvoi>): SuiviDEnvoi => ({
    envoyeeLe: "2026-09-01T08:00:00Z",
    vueLe: null,
    vuePar: null,
    corrigeeLe: null,
    priseLe: null,
    prise: null,
    prisePar: null,
    ...s,
  });

  it("compte les validées et les forcées à la date de la prise en charge", () => {
    const pieces = [
      // Reçue il y a trois jours, validée ce matin : elle compte.
      { suivi: suivi({ prise: "validee", priseLe: "2026-09-04T08:00:00Z" }) },
      { suivi: suivi({ prise: "forcee", priseLe: "2026-09-03T11:00:00Z" }) },
      // Prise en charge avant la fenêtre : elle ne compte pas.
      { suivi: suivi({ prise: "validee", priseLe: "2026-09-02T08:00:00Z" }) },
    ];
    expect(prisesEnChargeDepuis(pieces, depuis)).toBe(2);
  });

  it("ne compte ni une pièce vue, ni une pièce sans suivi", () => {
    const pieces = [{ suivi: suivi({ vueLe: "2026-09-04T08:00:00Z" }) }, { suivi: null }];
    expect(prisesEnChargeDepuis(pieces, depuis)).toBe(0);
  });
});

describe("dansLeFiltre", () => {
  const piece = (statut: "recue" | "retournee" | "validee", doublonDe: string | null = null) => ({
    statut,
    doublonDe,
  });

  it("range une pièce par son statut, et « tout » les prend toutes", () => {
    expect(dansLeFiltre(piece("recue"), "a_traiter")).toBe(true);
    expect(dansLeFiltre(piece("recue"), "prise")).toBe(false);
    expect(dansLeFiltre(piece("retournee"), "retournee")).toBe(true);
    expect(dansLeFiltre(piece("validee"), "prise")).toBe(true);
    expect(dansLeFiltre(piece("validee"), "tout")).toBe(true);
  });

  it("« doublons » ne garde que les pièces qui en répètent une autre, quel que soit leur statut", () => {
    expect(dansLeFiltre(piece("recue", "p0"), "doublons")).toBe(true);
    expect(dansLeFiltre(piece("validee", "p0"), "doublons")).toBe(true);
    expect(dansLeFiltre(piece("recue"), "doublons")).toBe(false);
  });
});

describe("les piles de la file", () => {
  const base = { status: "lue", ecritureId: null, doublonDe: null, verdict: null };
  it("une pièce jugée comptabilisable est prête ; un doublon reste à compléter", () => {
    expect(pileDe({ ...base, statut: "recue", verdict: "à comptabiliser" })).toBe("pretes");
    expect(pileDe({ ...base, statut: "recue", verdict: "à rapprocher" })).toBe("a_completer");
    expect(pileDe({ ...base, statut: "recue", verdict: "à comptabiliser", doublonDe: "x" })).toBe(
      "a_completer",
    );
  });
  it("une pièce dont la lecture a une alerte n'est jamais prête, même jugée comptabilisable (CAB-42)", () => {
    const jugee = { ...base, statut: "recue", verdict: "à comptabiliser avec réserve" } as const;
    expect(pileDe({ ...jugee, sensEtabli: true })).toBe("pretes");
    // Un achat à la nature inconnue : `valider` le refuse, il n'est donc pas prêt.
    expect(pileDe({ ...jugee, sensEtabli: true, natureAChoisir: true })).toBe("a_completer");
    expect(pileDe({ ...jugee, sensEtabli: true, deviseAConfirmer: true })).toBe("a_completer");
    for (const code of [
      "total_absent",
      "total_en_ecart",
      "total_non_verifie",
      "avoir",
      "non_lue",
    ] as const) {
      expect(pileDe({ ...jugee, sensEtabli: true, alerte: { code, niveau: "confirmer" } })).toBe(
        "a_completer",
      );
    }
    // Une écriture déjà proposée sur une pièce que sa lecture met en alerte se revoit aussi.
    expect(
      pileDe({
        ...jugee,
        ecritureId: "e1",
        alerte: { code: "avoir", niveau: "confirmer" },
      }),
    ).toBe("a_completer");
  });
  it("prête est une promesse : sans sens connu ou en anomalie, la pièce est à compléter", () => {
    const vue = { statut: "vue", status: "lue", doublonDe: null } as const;
    const reserve = { ...vue, verdict: "à comptabiliser avec réserve", ecritureId: null };
    expect(pileDe({ ...reserve, sensEtabli: false })).toBe("a_completer");
    expect(pileDe({ ...reserve, sensEtabli: true })).toBe("pretes");
    expect(pileDe({ ...vue, verdict: "anomalie à signaler", ecritureId: "e1" })).toBe(
      "a_completer",
    );
    expect(pileDe({ ...vue, verdict: null, ecritureId: "e1" })).toBe("pretes");
  });

  it("une demande de la société passe avant tout, même sur une pièce prise en charge", () => {
    expect(pileDe({ ...base, statut: "validee", demandeEnAttente: "rappel" })).toBe("demandes");
    expect(pileDe({ ...base, statut: "recue", demandeEnAttente: "suppression" })).toBe("demandes");
  });
  it("une pièce non lue attend ; une pièce prise en charge sort du travail", () => {
    expect(pileDe({ ...base, statut: "recue", status: "capturee" })).toBe("lecture");
    // Un relevé non lu que la comptabilité a rempli au crayon n'est plus « en lecture ».
    const releve = { ...base, statut: "recue" as const, status: "capturee" };
    expect(pileDe({ ...releve, revue: "a_completer" })).toBe("lecture");
    expect(pileDe({ ...releve, revue: "a_rapprocher" })).toBe("a_completer");
    expect(pileDe({ ...base, statut: "validee" })).toBe("prises");
    expect(pileDe({ ...base, statut: "retournee" })).toBe("retournees");
  });
  it("une pile se groupe par client et fournisseur, sans distinguer la casse", () => {
    const p = (tenantId: string, tiers: string | null) => ({
      tenantId,
      clientName: tenantId,
      tiers,
    });
    const g = groupesDeLaPile([p("a", "Soft"), p("a", "SOFT "), p("b", "Soft"), p("a", null)]);
    expect(g.map((x) => x.pieces.length)).toEqual([2, 1, 1]);
  });
});

describe("montantDeLaPiece et totalDesPieces (CAB-41)", () => {
  const piece = (montant: string | null, montantLu: string | null) => ({ montant, montantLu });

  it("l'écriture d'abord ; sinon le TTC lu ; sinon rien", () => {
    expect(montantDeLaPiece(piece("100.000", "999.000"))).toBe("100.000");
    expect(montantDeLaPiece(piece(null, "1375.668"))).toBe("1375.668");
    expect(montantDeLaPiece(piece(null, null))).toBeNull();
  });

  it("le total d'un lot compte le TTC lu des pièces sans écriture, comme la file", () => {
    // Le lot de la recette : « Total — » alors que la pièce portait 1 375,668.
    expect(totalDesPieces([piece(null, "1375.668")])).toBe("1375.668");
    expect(totalDesPieces([piece("100.000", null), piece(null, "50.250")])).toBe("150.250");
  });

  it("un lot sans aucun montant connu n'a pas de total (« — » à l'écran)", () => {
    expect(totalDesPieces([piece(null, null), piece(null, null)])).toBeNull();
    expect(totalDesPieces([])).toBeNull();
  });

  it("sans écriture ni TTC lu, l'écriture proposée du lot ouvert donne le montant", () => {
    const sansRien = piece(null, null);
    expect(montantDeLaPiece(sansRien, "1375.668")).toBe("1375.668");
    // Le repli ne passe jamais devant ce que la file sait déjà.
    expect(montantDeLaPiece(piece("100.000", null), "1375.668")).toBe("100.000");
    expect(montantDeLaPiece(piece(null, "50.000"), "1375.668")).toBe("50.000");
    expect(totalDesPieces([sansRien, piece("10.000", null)], () => "1375.668")).toBe("1385.668");
    expect(totalDesPieces([sansRien], () => null)).toBeNull();
  });

  it("le total ne compte pas deux fois une pièce qui porte les deux montants", () => {
    expect(totalDesPieces([piece("100.000", "100.000")])).toBe("100.000");
  });
});

describe("montantDuTitre (CAB-44)", () => {
  const dansLaFile = (montant: string | null, montantLu: string | null) => ({ montant, montantLu });

  it("la file connaît la pièce : son montant, jamais le brut de la lecture", () => {
    // La pièce arabe de la recette : la file disait « — » et le bandeau 8 741,284.
    expect(montantDuTitre(dansLaFile(null, null), "8741.284")).toBeNull();
    expect(montantDuTitre(dansLaFile(null, "1375.668"), "8741.284")).toBe("1375.668");
    expect(montantDuTitre(dansLaFile("100.000", "999.000"), "8741.284")).toBe("100.000");
  });

  it("la file ne connaît pas la pièce : le total tel que lu, comme avant", () => {
    expect(montantDuTitre(null, "8741.284")).toBe("8741.284");
    expect(montantDuTitre(null, null)).toBeNull();
    expect(montantDuTitre(null, "")).toBeNull();
  });
});

describe("la priorité d'une pièce sur Aujourd'hui", () => {
  const base = { status: "lue", ecritureId: null, doublonDe: null, verdict: null } as const;
  it("se lit de la pile : rien d'autre ne la décide", () => {
    expect(prioriteDe({ ...base, statut: "recue", verdict: "à comptabiliser" })).toBe("nouvelle");
    expect(prioriteDe({ ...base, statut: "recue", status: "capturee" })).toBe("nouvelle");
    expect(prioriteDe({ ...base, statut: "recue", verdict: "à rapprocher" })).toBe("doute");
    expect(prioriteDe({ ...base, statut: "recue", doublonDe: "p0" })).toBe("doublon");
    expect(prioriteDe({ ...base, statut: "retournee" })).toBe("complement");
    expect(prioriteDe({ ...base, statut: "recue", demandeEnAttente: "suppression" })).toBe(
      "demande",
    );
  });
  it("une pièce prise en charge n'attend plus rien", () => {
    expect(prioriteDe({ ...base, statut: "validee" })).toBeNull();
    expect(prioriteDe({ ...base, statut: "forcee" })).toBeNull();
  });
  it("le jour d'arrivée se lit à l'heure du poste", () => {
    const jour = new Date(2026, 11, 14, 10, 0);
    expect(arriveeLeJour(new Date(2026, 11, 14, 0, 5).toISOString(), jour)).toBe(true);
    expect(arriveeLeJour(new Date(2026, 11, 13, 23, 55).toISOString(), jour)).toBe(false);
  });
});
