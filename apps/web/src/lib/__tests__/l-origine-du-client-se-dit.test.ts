/**
 * La page Clients dit l'origine exacte du client (recette D du 3 décembre 2026, D-01, D-03).
 *
 * D-01 — Un cabinet au mandat seulement demandé lisait « Cette société s'est inscrite seule » ;
 *   l'état vient de la base (`clients_du_cabinet_etat.origine`) et chaque état a son message.
 * D-03 — Le comptable interne comptait sa société « sans honoraires fixés » et « sans abonnement
 *   couvert » : ces filtres ne le concernent pas.
 */
import { describe, expect, it } from "vitest";

import type { EtatDuClient, OrigineDuClient } from "@malica/socle/ports/repositories";

import {
  correspond,
  filtresDe,
  messageDeLOrigine,
  payeeParLaSociete,
  peutAttribuer,
  type LigneClient,
} from "@/lib/etat-des-clients";

function ligne(origine: OrigineDuClient): LigneClient {
  const etat: EtatDuClient = {
    tenantId: "pme",
    adresse: null,
    dirigeantPresent: true,
    invitationEmail: null,
    invitationEnvoyee: null,
    invitationExpiree: false,
    accesId: null,
    accesStatut: null,
    accesOffre: null,
    descenteOffre: null,
    licenceId: "l-1",
    titulaireNom: "Samia Ben Salah",
    forfaitOffre: "basic",
    organisations: 1,
    organisationsIncluses: 1,
    siegesOccupes: 0,
    siegesInclus: 0,
    placesEnAttente: 0,
    origine,
    frontiere: null,
    relaiOffre: null,
    relaiLe: null,
  };
  return {
    client: { tenantId: "pme" } as LigneClient["client"],
    etat,
    fiche: null,
    mandat: undefined,
  };
}

describe("l'origine du client se dit", () => {
  it("la comptabilité qui tient le mandat accepté propose de payer, même d'une société venue seule", () => {
    expect(peutAttribuer(ligne("invitee_par_nous").etat)).toBe(true);
    expect(peutAttribuer(ligne("reprise").etat)).toBe(true);
    // Décision du 13 décembre 2026 : la société venue seule accepte ou refuse (20261231670400).
    expect(peutAttribuer(ligne("inscrite_seule").etat)).toBe(true);
    expect(payeeParLaSociete(ligne("inscrite_seule").etat)).toBe(true);
    for (const o of ["sans_mandat_accepte", "mandat_non_accepte", "interne"] as const)
      expect(peutAttribuer(ligne(o).etat)).toBe(false);
  });

  it("D-01 : chaque état a son message, jamais « inscrite seule » à tort", () => {
    expect(messageDeLOrigine(ligne("inscrite_seule").etat)).toBeNull();
    expect(messageDeLOrigine(ligne("sans_mandat_accepte").etat)).toBe(
      "refus.abonnement.sans_mandat_accepte",
    );
    expect(messageDeLOrigine(ligne("mandat_non_accepte").etat)).toBe(
      "cab.cli.abo.mandatNonAccepte",
    );
    expect(messageDeLOrigine(ligne("invitee_par_nous").etat)).toBeNull();
    expect(messageDeLOrigine(ligne("reprise").etat)).toBeNull();
  });

  it("D-01 : une société dont l'abonnement n'est pas à nous ne compte pas « sans abonnement couvert »", () => {
    expect(correspond(ligne("inscrite_seule"), "sansabo")).toBe(false);
    expect(correspond(ligne("sans_mandat_accepte"), "sansabo")).toBe(false);
    expect(correspond(ligne("invitee_par_nous"), "sansabo")).toBe(true);
  });

  it("D-03 : la comptabilité interne ne voit ni filtre d'honoraires ni filtre d'abonnement", () => {
    expect(filtresDe(true)).toEqual(["tous", "fiche", "relancer", "sanscollab"]);
    expect(filtresDe(false)).toEqual(["tous", "fiche", "relancer", "sanscollab", "sansabo"]);
    expect(correspond(ligne("interne"), "sansabo")).toBe(false);
  });

  // Un mandat seulement demandé n'attend pas encore de collaborateur.
  it("un mandat seulement demandé ne compte pas « sans collaborateur »", () => {
    const demande = { ...ligne("mandat_non_accepte"), collaborateur: null };
    demande.client = { tenantId: "pme", engagementStatus: "propose" } as LigneClient["client"];
    expect(correspond(demande, "sanscollab")).toBe(false);
    const actif = { ...ligne("invitee_par_nous"), collaborateur: null };
    actif.client = { tenantId: "pme", engagementStatus: "actif" } as LigneClient["client"];
    expect(correspond(actif, "sanscollab")).toBe(true);
    expect(correspond({ ...actif, collaborateur: "Nour" }, "sanscollab")).toBe(false);
  });
});
