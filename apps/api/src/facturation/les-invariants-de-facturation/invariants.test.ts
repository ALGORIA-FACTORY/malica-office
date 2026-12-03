/**
 * Les invariants se jugent sans base : une observation PARFAITE, construite depuis la référence,
 * les satisfait tous ; chaque MUTATION de cette observation (un jour compté deux fois, un arrondi
 * décalé, un taux lu à la mauvaise date…) en fait tomber au moins un, nommé. C'est la preuve que
 * la suite n'est pas complaisante : un juge qui ne tombe sur aucune faute ne vaut rien.
 *
 * L'observation parfaite vient de `simuler` : ce test ne dit donc rien de l'exactitude de la
 * référence (elle a son propre test, aux chiffres recalculés à part), seulement de la capacité des
 * invariants à voir un écart. La grille et la loi de finances sont des FIXTURES nommées.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { INVARIANTS, juger, type Execution, type Invariant, type Point } from "./invariants.ts";
import type {
  Facture,
  LigneDeLaTable,
  Observation,
  Paiement,
  PeriodeObservee,
} from "./observer.ts";
import {
  ajouterJours,
  simuler,
  tvaDe,
  type Etape,
  type Regles,
  type Scenario,
} from "./reference.ts";

const PRIX_DE_TEST: Record<string, number> = {
  basic: 9_000,
  solo: 19_000,
  team: 34_000,
  premium: 59_000,
};
/** La loi de finances de test : un taux et un timbre qui changent au 1er janvier 2027. */
const LOI_DE_TEST = {
  effet: "2027-01-01",
  avant: { taux: 190_000, timbre: 1_000 },
  apres: { taux: 210_000, timbre: 1_500 },
};
const UNITE = 1_000;

const regles: Regles = {
  prix: (offre) => PRIX_DE_TEST[offre]!,
  siegesInclus: (offre) => (offre === "solo" ? 0 : 2),
  prixSiege: () => 5_000,
  // SOC-05 : deux sociétés incluses, la troisième paie 29 000 (fixture, pas la grille de production).
  organisationsIncluses: () => 2,
  prixOrganisation: () => 29_000,
  moisOfferts: 2,
  fiscalite: (jour) => (jour >= LOI_DE_TEST.effet ? LOI_DE_TEST.apres : LOI_DE_TEST.avant),
  delaiDeFermeture: 14,
};

const passage = (jour: string): Etape => ({ jour, quoi: "passage" });

/** Les scénarios de l'épreuve : chacun appelle un invariant que les autres ne touchent pas. */
const SCENARIOS: Record<string, Scenario> = {
  renouvellements: {
    ancre: "2026-12-01",
    offre: "solo",
    etapes: [passage("2026-12-01"), passage("2027-01-01"), passage("2027-02-01")],
  },
  montee: {
    ancre: "2026-12-01",
    offre: "basic",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-10", quoi: "monter", offre: "team" },
      passage("2027-01-10"),
    ],
  },
  deuxMontees: {
    ancre: "2026-12-01",
    offre: "basic",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-10", quoi: "monter", offre: "solo" },
      { jour: "2026-12-10", quoi: "monter", offre: "premium" },
    ],
  },
  descente: {
    ancre: "2026-12-01",
    offre: "team",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-10", quoi: "descendre", offre: "solo" },
      passage("2027-01-01"),
    ],
  },
  resiliation: {
    ancre: "2026-12-01",
    offre: "solo",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-10", quoi: "resilier" },
      { jour: "2026-12-12", quoi: "monter", offre: "team" },
    ],
  },
  cabinet: {
    ancre: "2026-12-01",
    offre: "solo",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-10", quoi: "cabinet_arrive", offre: "solo" },
      passage("2027-01-01"),
      passage("2027-02-01"),
    ],
  },
  // C21 : refusée à la demande (une place occupée, Solo n'en inclut aucune).
  descenteRefusee: {
    ancre: "2026-12-01",
    offre: "team",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-02", quoi: "place" },
      { jour: "2026-12-05", quoi: "descendre", offre: "solo" },
    ],
  },
  // C21 : acceptée, puis refusée à la frontière quand la place arrive entre-temps.
  descenteRefuseeALaFrontiere: {
    ancre: "2026-12-01",
    offre: "team",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-05", quoi: "descendre", offre: "solo" },
      { jour: "2026-12-10", quoi: "place" },
      passage("2027-01-01"),
    ],
  },
  // C22 et T21 : sans période payée en cours, la descente vaut tout de suite.
  descenteImmediate: {
    ancre: "2026-12-01",
    offre: "team",
    etapes: [{ jour: "2026-12-05", quoi: "descendre", offre: "solo" }, passage("2026-12-06")],
  },
  // C36 : périmètre PME coupé, montée refusée.
  perimetreCoupe: {
    ancre: "2026-12-01",
    offre: "solo",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-05", quoi: "perimetre_coupe", perimetre: "pme" },
      { jour: "2026-12-10", quoi: "monter", offre: "team" },
      passage("2027-01-01"),
    ],
  },
  // C54 : essai, la première période naît à sa fin.
  essai: {
    ancre: "2026-12-01",
    offre: "basic",
    essaiJusqua: "2026-12-15",
    etapes: [passage("2026-12-10"), passage("2026-12-15"), passage("2027-01-15")],
  },
  // R8 : née avant la grille, la licence n'a pas de période de naissance ; elle est DÉCLARÉE.
  avantLaGrille: {
    ancre: "2026-10-10",
    offre: "solo",
    sansTarifALaNaissance: true,
    etapes: [passage("2026-10-10"), passage("2026-11-10")],
  },
  // C57 : un paiement en double, imputé à la période suivante, qui naît réglée.
  surplusImpute: {
    ancre: "2026-12-01",
    offre: "basic",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-10", quoi: "monter", offre: "solo" },
      { jour: "2026-12-10", quoi: "paiement_en_double" },
      passage("2027-01-10"),
    ],
  },
  // C57 : un paiement en double, solde en attente (aucune période ne suit encore).
  surplusEnAttente: {
    ancre: "2026-12-01",
    offre: "basic",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-10", quoi: "monter", offre: "solo" },
      { jour: "2026-12-10", quoi: "paiement_en_double" },
    ],
  },
  // Décision du CEO du 29/11 (R3, R4, D2) : une descente programmée survit à la résiliation effective ;
  // la réactivation ouvre une période d'ancre neuve, à l'offre basse.
  descenteResilieeReactivee: {
    ancre: "2026-12-01",
    offre: "team",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-01", quoi: "descendre", offre: "basic" },
      { jour: "2026-12-01", quoi: "resilier" },
      passage("2027-01-01"),
      { jour: "2027-04-01", quoi: "reactiver" },
    ],
  },
  resilieeReactiveeSansDescente: {
    ancre: "2026-12-01",
    offre: "team",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-01", quoi: "resilier" },
      passage("2027-01-01"),
      { jour: "2027-04-01", quoi: "reactiver" },
    ],
  },
  // SOC-05 : une société archivée pendant la période facturée sort du prix à la période suivante.
  societeArchivee: {
    ancre: "2026-12-01",
    offre: "premium",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-10", quoi: "societe" },
      { jour: "2026-12-10", quoi: "societe" },
      { jour: "2026-12-10", quoi: "societe_archivee" },
      passage("2027-01-10"),
    ],
  },
  // SOC-05 : archivée puis rétablie dans la période, elle ne relance rien.
  societeRetablie: {
    ancre: "2026-12-01",
    offre: "premium",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-10", quoi: "societe" },
      { jour: "2026-12-10", quoi: "societe" },
      { jour: "2026-12-10", quoi: "societe_archivee" },
      { jour: "2026-12-10", quoi: "societe_retablie" },
      passage("2027-01-10"),
    ],
  },
  // C58 : un paiement en double, rendu par la plateforme.
  surplusRembourse: {
    ancre: "2026-12-01",
    offre: "basic",
    etapes: [
      passage("2026-12-01"),
      { jour: "2026-12-10", quoi: "monter", offre: "solo" },
      { jour: "2026-12-10", quoi: "paiement_en_double" },
      { jour: "2026-12-10", quoi: "solde_rembourse" },
    ],
  },
};

const execution = (scenario: Scenario, surcharges: Partial<Execution> = {}): Execution => ({
  licence: "licence-de-test",
  scenario,
  robotSansFacture: true,
  ...surcharges,
});

/** Ce que la base devrait avoir produit, écrit à la main depuis `simuler` : l'observation parfaite. */
function observationParfaite(scenario: Scenario): { exec: Execution; obs: Observation } {
  const attendu = simuler(scenario, regles);
  const factures: Facture[] = [];
  const periodes: PeriodeObservee[] = [];
  const paiements: Paiement[] = [];
  const table: LigneDeLaTable[] = [];
  attendu.periodes.forEach((p, k) => {
    const id = `facture-${k}`;
    const lignes = [{ libelle: `${p.offre} ${p.du}`, ht: p.prixCycle }];
    if (p.deduction > 0) lignes.push({ libelle: "valeur non utilisée", ht: -p.deduction });
    const f: Facture = {
      id,
      numero: `F-${k + 1}`,
      payeur: "titulaire",
      nature: p.cause === "montee" ? "montee" : p.annuelle ? "annuel" : "base",
      emiseLe: p.du,
      couvreDu: p.du,
      couvreAu: p.au,
      ancre: p.ancre,
      ht: p.ht,
      tva: p.tva,
      timbre: p.timbre,
      ttc: p.ttc,
      tauxMillionnieme: p.taux,
      resteDu: 0,
      etat: "payee",
      statut: "emise",
      avoirDe: null,
      lignes,
      sommeDesLignes: p.ht,
      paiements: [`paiement-${k}`],
      empreinte: `h-${k}`,
    };
    factures.push(f);
    periodes.push({
      facture: f,
      du: p.du,
      au: p.au,
      ancre: p.ancre,
      annuelle: p.annuelle,
      prixCycle: p.prixCycle,
      deduction: p.deduction,
      lignesNegatives: p.deduction > 0 ? 1 : 0,
    });
    paiements.push({
      id: `paiement-${k}`,
      objet: p.cause,
      ttc: p.ttc,
      paye: true,
      impute: p.ttc,
      factures: 1,
    });
    table.push({
      id: `ligne-${k}`,
      cause: p.cause,
      du: p.du,
      auExclu: p.au,
      ancre: p.ancre,
      prixCycleHt: p.prixCycle,
      remplaceId: p.remplace >= 0 ? `ligne-${p.remplace}` : null,
      deductionHt: p.deduction,
      factureId: id,
      paiementId: `paiement-${k}`,
    });
  });
  const releve: Facture = {
    ...factures[0]!,
    id: "facture-releve",
    numero: "R-1",
    payeur: "cabinet",
    nature: "releve",
    paiements: [],
  };
  const obs: Observation = {
    unite: UNITE,
    factures,
    periodes,
    lignesDeReleve: attendu.releves.map((r) => ({ facture: releve, du: r.du, au: r.au, ht: r.ht })),
    table,
    paiements,
    soldeCrediteur: attendu.solde.restant,
    tropPercu: 0,
    solde: {
      recu: attendu.solde.recu,
      impute: attendu.solde.impute,
      rendu: attendu.solde.rendu,
    },
    remboursements: attendu.solde.rendu > 0 ? 1 : 0,
    encaissementsNegatifs: 0,
    avoirsOuAnnulations: 0,
    acces: attendu.effetsDeLaComptabilite.map((effet) => ({
      statut: "accepte",
      offre: "solo",
      effetDu: effet,
      effetAu: null,
      franchiseHt: 0,
      franchiseJusquAu: null,
    })),
    gardesDeForfait: 0,
    descentes: attendu.descentes.map((d) => ({
      offre: d.offre,
      effetLe: d.effet,
      statut: d.statut,
    })),
    resiliations: attendu.resiliations.map((r) => ({ effetLe: r.effet, statut: "programmee" })),
    sansTarif: !!scenario.sansTarifALaNaissance,
    mutations: { statut: true, montant: true, effacement: true },
    empreintes: new Map(factures.map((f) => [f.id, f.empreinte])),
  };
  // Les constats de l'épreuve des sociétés (I34) : ce que la base dit après chaque geste, ici parfait.
  const points: Point[] = [];
  let vivantes = 1;
  for (const e of scenario.etapes) {
    if (e.quoi === "societe" || e.quoi === "societe_retablie") vivantes += 1;
    else if (e.quoi === "societe_archivee") vivantes -= 1;
    else continue;
    points.push({
      invariant: "I34",
      etape: `${e.quoi} le ${e.jour}`,
      attendu: String(vivantes),
      observe: String(vivantes),
    });
    if (e.quoi === "societe_archivee")
      points.push({
        invariant: "I34",
        etape: "aucune facture à l'archivage",
        attendu: "2",
        observe: "2",
      });
  }
  return {
    exec: execution(scenario, {
      ...(points.length ? { points } : {}),
      etapesRefusees: attendu.refus.map((r) => r.indexEtape),
      ...(attendu.solde.rendu > 0 ? { remboursementsVoulus: 1 } : {}),
      ...(scenario.sansTarifALaNaissance ? { sansTarifDeclare: true } : {}),
    }),
    obs,
  };
}

/** Les invariants qui tombent, nommés. */
const tombes = (exec: Execution, obs: Observation): Invariant[] => {
  const v = juger(exec, obs, regles);
  return INVARIANTS.filter((i) => !v.invariants[i]);
};

/** Remplace la période k (observée) et sa facture, sans toucher à l'attendu. */
function avecLaFacture(
  obs: Observation,
  k: number,
  f: Partial<Facture>,
  p: Partial<PeriodeObservee> = {},
): Observation {
  const facture = { ...obs.factures[k]!, ...f };
  return {
    ...obs,
    factures: obs.factures.map((x, i) => (i === k ? facture : x)),
    periodes: obs.periodes.map((x, i) => (i === k ? { ...x, ...p, facture } : x)),
  };
}

/** Ajoute à l'observation une facture de relevé du cabinet (payée), avec ses écarts éventuels. */
function avecUneFactureDeReleve(obs: Observation, f: Partial<Facture>): Observation {
  const releve: Facture = {
    ...obs.factures[0]!,
    id: "facture-releve-test",
    numero: "R-9",
    payeur: "cabinet",
    nature: "releve",
    paiements: ["paiement-releve-test"],
    empreinte: "h-releve-test",
    ...f,
  };
  return {
    ...obs,
    factures: [...obs.factures, releve],
    paiements: [
      ...obs.paiements,
      {
        id: "paiement-releve-test",
        objet: "releve",
        ttc: releve.ttc,
        paye: true,
        impute: releve.ttc,
        factures: 1,
      },
    ],
    empreintes: new Map([...obs.empreintes, [releve.id, releve.empreinte]]),
  };
}

/** Le HT d'une facture de relevé d'essai et sa TVA au taux donné. */
function unReleveAuTaux(taux: number, timbre: number): Partial<Facture> {
  const ht = 19_000;
  const tva = tvaDe(ht, taux);
  return {
    // Le mois couvert commence avant la loi ; le relevé est payé, donc facturé, après elle.
    couvreDu: "2026-12-01",
    couvreAu: "2027-01-01",
    emiseLe: "2027-01-05",
    ht,
    tva,
    timbre,
    ttc: ht + tva + timbre,
    tauxMillionnieme: taux,
    lignes: [{ libelle: "relevé", ht }],
    sommeDesLignes: ht,
  };
}

describe("l'observation parfaite, construite depuis la référence", () => {
  for (const [nom, scenario] of Object.entries(SCENARIOS))
    it(`satisfait les ${INVARIANTS.length} invariants : ${nom}`, () => {
      const { exec, obs } = observationParfaite(scenario);
      assert.deepEqual(tombes(exec, obs), []);
    });

  it("une facture de relevé payée après la loi garde le taux du mois couvert : I10 tient", () => {
    const { exec, obs } = observationParfaite(SCENARIOS["renouvellements"]!);
    const o = avecUneFactureDeReleve(
      obs,
      unReleveAuTaux(LOI_DE_TEST.avant.taux, LOI_DE_TEST.avant.timbre),
    );
    assert.ok(!tombes(exec, o).includes("I10"), "le taux du mois couvert est le bon");
  });

  it("un remboursement voulu par le script et constaté en base est toléré (C58)", () => {
    const { exec, obs } = observationParfaite(SCENARIOS["surplusRembourse"]!);
    assert.deepEqual(
      tombes({ ...exec, remboursementsVoulus: 1 }, { ...obs, remboursements: 1 }),
      [],
    );
  });

  it("contient bien ce que chaque scénario veut éprouver", () => {
    const att = (nom: string) => simuler(SCENARIOS[nom]!, regles);
    assert.equal(att("renouvellements").periodes.length, 3);
    assert.ok(att("montee").periodes.some((p) => p.cause === "montee" && p.deduction > 0));
    assert.equal(att("deuxMontees").periodes.filter((p) => p.cause === "montee").length, 2);
    assert.equal(att("descente").descentes.length, 1);
    assert.equal(att("resiliation").refus.length, 1);
    assert.ok(att("cabinet").releves.length > 0);
    assert.ok(att("renouvellements").periodes[2]!.taux === LOI_DE_TEST.apres.taux);
  });
});

describe("les mutations : chacune fait tomber l'invariant qui la voit", () => {
  const cas: Array<{
    nom: string;
    scenario: string;
    attendu: Invariant[];
    muter: (e: Execution, o: Observation) => [Execution, Observation];
  }> = [
    {
      nom: "un jour facturé deux fois (le renouvellement démarre la veille de la fin payée)",
      scenario: "renouvellements",
      attendu: ["I3", "I24"],
      muter: (e, o) => {
        const p = o.periodes[1]!;
        const veille = ajouterJours(p.du, -1);
        return [e, avecLaFacture(o, 1, { couvreDu: veille }, { du: veille })];
      },
    },
    {
      nom: "un arrondi décalé d'un millime sur la valeur non utilisée",
      scenario: "montee",
      attendu: ["I25", "I3"],
      muter: (e, o) => {
        const k = o.periodes.findIndex((p) => p.deduction > 0);
        const f = o.factures[k]!;
        return [
          e,
          avecLaFacture(
            o,
            k,
            { ht: f.ht + 1, tva: tvaDe(f.ht + 1, f.tauxMillionnieme), ttc: f.ttc + 1 },
            { deduction: o.periodes[k]!.deduction - 1 },
          ),
        ];
      },
    },
    {
      nom: "la déduction calculée sur le net payé, pas sur le prix brut",
      scenario: "deuxMontees",
      attendu: ["I25"],
      muter: (e, o) => {
        const k = o.periodes.length - 1;
        const p = o.periodes[k]!;
        return [e, avecLaFacture(o, k, {}, { deduction: p.deduction - 3, prixCycle: p.prixCycle })];
      },
    },
    {
      nom: "la période remplacée porte un autre prix brut que celui sur lequel la déduction est calculée",
      scenario: "montee",
      attendu: ["I25"],
      muter: (e, o) => [
        e,
        avecLaFacture(o, 0, {}, { prixCycle: o.periodes[0]!.prixCycle + 1_000 }),
      ],
    },
    {
      nom: "un taux de TVA lu à la mauvaise date (celui de la veille de la loi)",
      scenario: "renouvellements",
      attendu: ["I10", "I26"],
      muter: (e, o) => {
        const k = 2;
        const f = o.factures[k]!;
        const taux = LOI_DE_TEST.avant.taux;
        return [
          e,
          avecLaFacture(o, k, {
            tauxMillionnieme: taux,
            tva: tvaDe(f.ht, taux),
            ttc: f.ht + tvaDe(f.ht, taux) + f.timbre,
          }),
        ];
      },
    },
    {
      nom: "un timbre compté deux fois sur une période",
      scenario: "renouvellements",
      attendu: ["I10", "I24", "I26"],
      muter: (e, o) => {
        const f = o.factures[0]!;
        return [e, avecLaFacture(o, 0, { timbre: f.timbre * 2, ttc: f.ttc + f.timbre })];
      },
    },
    {
      nom: "la montée garde l'ancre de la période qu'elle remplace",
      scenario: "montee",
      attendu: ["I23"],
      muter: (e, o) => {
        const k = o.periodes.findIndex((p) => p.deduction > 0);
        const ancienne = o.periodes[0]!;
        return [e, avecLaFacture(o, k, {}, { ancre: ancienne.ancre })];
      },
    },
    {
      nom: "une facture émise dont le statut se modifie",
      scenario: "renouvellements",
      attendu: ["I28"],
      muter: (e, o) => [e, { ...o, mutations: { statut: false, montant: true, effacement: true } }],
    },
    {
      nom: "une facture qui change après son émission (empreinte)",
      scenario: "renouvellements",
      attendu: ["I28", "I25"],
      muter: (e, o) => [
        { ...e, photos: [new Map([["facture-0", "h-0"]])] },
        { ...o, empreintes: new Map([["facture-0", "h-modifiee"]]) },
      ],
    },
    {
      nom: "un paiement qui règle deux factures",
      scenario: "renouvellements",
      attendu: ["I1", "I8"],
      muter: (e, o) => [
        e,
        { ...o, paiements: o.paiements.map((p, i) => (i === 0 ? { ...p, factures: 2 } : p)) },
      ],
    },
    {
      nom: "une période payée sans ligne dans la table des périodes",
      scenario: "renouvellements",
      attendu: ["I24"],
      muter: (e, o) => [e, { ...o, table: o.table!.slice(1) }],
    },
    {
      nom: "une franchise créée pour la comptabilité qui arrive en cours de période",
      scenario: "cabinet",
      attendu: ["I27"],
      muter: (e, o) => [
        e,
        {
          ...o,
          acces: o.acces.map((a) => ({ ...a, franchiseHt: 4_000, franchiseJusquAu: "2027-01-01" })),
        },
      ],
    },
    {
      nom: "la comptabilité prend effet le jour de l'arrivée, au milieu d'une période payée",
      scenario: "cabinet",
      attendu: ["I27"],
      muter: (e, o) => [e, { ...o, acces: o.acces.map((a) => ({ ...a, effetDu: "2026-12-10" })) }],
    },
    {
      nom: "une société archivée que la licence compte encore (SOC-05)",
      scenario: "societeArchivee",
      attendu: ["I34"],
      muter: (e, o) => [
        {
          ...e,
          points: e.points!.map((x) =>
            x.etape.startsWith("societe_archivee")
              ? { ...x, observe: String(Number(x.observe) + 1) }
              : x,
          ),
        },
        o,
      ],
    },
    {
      nom: "une société rétablie que la licence ne recompte pas (SOC-05)",
      scenario: "societeRetablie",
      attendu: ["I34"],
      muter: (e, o) => [
        {
          ...e,
          points: e.points!.map((x) =>
            x.etape.startsWith("societe_retablie")
              ? { ...x, observe: String(Number(x.observe) - 1) }
              : x,
          ),
        },
        o,
      ],
    },
    {
      nom: "un archivage qui fait naître une facture (SOC-05)",
      scenario: "societeArchivee",
      attendu: ["I34"],
      muter: (e, o) => [
        {
          ...e,
          points: e.points!.map((x) =>
            x.etape === "aucune facture à l'archivage" ? { ...x, observe: "3" } : x,
          ),
        },
        o,
      ],
    },
    {
      nom: "le renouvellement qui compte encore la société archivée (SOC-05)",
      scenario: "societeArchivee",
      attendu: ["I3"],
      muter: (e, o) => {
        // Le renouvellement du 10 janvier est facturé 88 000 au lieu de 59 000 : la société compte encore.
        const k = o.periodes.length - 1;
        const ht = 88_000;
        const tva = tvaDe(ht, o.factures[k]!.tauxMillionnieme);
        return [
          e,
          avecLaFacture(
            o,
            k,
            {
              ht,
              tva,
              ttc: ht + tva + o.factures[k]!.timbre,
              lignes: [{ libelle: "renouvellement", ht }],
              sommeDesLignes: ht,
            },
            { prixCycle: ht },
          ),
        ];
      },
    },
    {
      nom: "une montée écrite quand la société est archivée (SOC-05)",
      scenario: "societeArchivee",
      attendu: ["I3"],
      muter: (e, o) => [
        e,
        {
          ...o,
          periodes: [...o.periodes, { ...o.periodes[o.periodes.length - 1]!, du: "2026-12-10" }],
          factures: [
            ...o.factures,
            { ...o.factures[o.factures.length - 1]!, id: "facture-en-trop" },
          ],
        },
      ],
    },
    {
      nom: "une descente qui prend effet tout de suite",
      scenario: "descente",
      attendu: ["I30"],
      muter: (e, o) => [
        e,
        { ...o, descentes: o.descentes.map((d) => ({ ...d, effetLe: "2026-12-10" })) },
      ],
    },
    {
      nom: "une montée acceptée après la résiliation",
      scenario: "resiliation",
      attendu: ["I31"],
      muter: (e, o) => [{ ...e, etapesRefusees: [] }, o],
    },
    {
      nom: "une facture née sans paiement (le robot émet)",
      scenario: "renouvellements",
      attendu: ["I5", "I29"],
      muter: (e, o) => [{ ...e, robotSansFacture: false }, o],
    },
    {
      nom: "une facture de relevé au taux du jour du paiement, payée après la loi de finances",
      scenario: "renouvellements",
      attendu: ["I10"],
      muter: (e, o) => [
        e,
        avecUneFactureDeReleve(o, unReleveAuTaux(LOI_DE_TEST.apres.taux, LOI_DE_TEST.avant.timbre)),
      ],
    },
    {
      nom: "un timbre arrondi au dinar : quatre cents millimes de trop",
      scenario: "renouvellements",
      attendu: ["I10"],
      muter: (e, o) => {
        const f = o.factures[0]!;
        return [e, avecLaFacture(o, 0, { timbre: f.timbre + 400, ttc: f.ttc + 400 })];
      },
    },
    {
      nom: "un avoir émis tout seul par le moteur",
      scenario: "renouvellements",
      attendu: ["I4"],
      muter: (e, o) => [e, { ...o, avoirsOuAnnulations: 1 }],
    },
    {
      nom: "une facture née sans paiement réel, vue dans la donnée",
      scenario: "renouvellements",
      attendu: ["I29"],
      muter: (e, o) => [e, avecLaFacture(o, 0, { paiements: [] })],
    },
    {
      nom: "deux montées d'un jour dont la somme n'égale plus le saut direct",
      scenario: "deuxMontees",
      attendu: ["I33", "I3"],
      muter: (e, o) => {
        const k = o.periodes.length - 1;
        const f = o.factures[k]!;
        return [
          e,
          avecLaFacture(o, k, {
            ht: f.ht + 2,
            tva: tvaDe(f.ht + 2, f.tauxMillionnieme),
            ttc: f.ttc + 2,
          }),
        ];
      },
    },
    {
      nom: "un prix lu à la grille du jour de la montée au lieu de celle du début de période",
      scenario: "renouvellements",
      attendu: ["I3"],
      muter: (e, o) => {
        const f = o.factures[1]!;
        const ht = f.ht + 2_000;
        return [
          e,
          avecLaFacture(o, 1, {
            ht,
            sommeDesLignes: ht,
            tva: tvaDe(ht, f.tauxMillionnieme),
            ttc: ht + tvaDe(ht, f.tauxMillionnieme) + f.timbre,
          }),
        ];
      },
    },
    {
      nom: "une facture née d'un passage dont rien n'est payé (C51)",
      scenario: "renouvellements",
      attendu: ["I5"],
      muter: (e, o) => [
        {
          ...e,
          points: [
            {
              invariant: "I5",
              etape: "le passage impayé du 2027-01-01",
              attendu: "1",
              observe: "2",
            },
          ],
        },
        o,
      ],
    },
    {
      nom: "un relevé établi pour un mois que rien ne justifie (relevé impayé, C51)",
      scenario: "cabinet",
      attendu: ["I6"],
      muter: (e, o) => [
        e,
        {
          ...o,
          lignesDeReleve: [
            ...o.lignesDeReleve,
            { ...o.lignesDeReleve[0]!, du: "2027-02-01", au: "2027-03-01" },
          ],
        },
      ],
    },
    {
      nom: "un relevé manqué jamais établi (T15)",
      scenario: "cabinet",
      attendu: ["I6"],
      muter: (e, o) => [e, { ...o, lignesDeReleve: [] }],
    },
    {
      nom: "une ligne de relevé fausse d'un seul millime (arrondi demi supérieur exact)",
      scenario: "cabinet",
      attendu: ["I6"],
      muter: (e, o) => [
        e,
        { ...o, lignesDeReleve: o.lignesDeReleve.map((l) => ({ ...l, ht: l.ht + 1 })) },
      ],
    },
    {
      nom: "une licence née avant la grille que rien ne déclare (R8, jamais de silence)",
      scenario: "avantLaGrille",
      attendu: ["I32"],
      muter: (e, o) => [e, { ...o, sansTarif: false }],
    },
    {
      nom: "un moteur qui ignore la descente programmée à la réactivation : la période neuve naît à l'offre haute (R3, R4, D2)",
      scenario: "descenteResilieeReactivee",
      attendu: ["I3"],
      muter: (e, o) => {
        const sans = observationParfaite(SCENARIOS["resilieeReactiveeSansDescente"]!).obs;
        const facture = {
          ...sans.factures[1]!,
          id: o.factures[1]!.id,
          numero: o.factures[1]!.numero,
        };
        return [
          e,
          {
            ...o,
            factures: o.factures.map((x, i) => (i === 1 ? facture : x)),
            periodes: o.periodes.map((x, i) => (i === 1 ? { ...sans.periodes[1]!, facture } : x)),
          },
        ];
      },
    },
    {
      nom: "le solde imputé à la période suivante diffère seul du constat (C57)",
      scenario: "surplusImpute",
      attendu: ["I3"],
      muter: (e, o) => [e, { ...o, solde: { ...o.solde, impute: o.solde.impute + 1 } }],
    },
    {
      nom: "le solde rendu par la tour diffère seul du constat (C58)",
      scenario: "surplusRembourse",
      attendu: ["I3"],
      muter: (e, o) => [e, { ...o, solde: { ...o.solde, rendu: o.solde.rendu + 1 } }],
    },
    {
      nom: "le solde créditeur restant diffère seul du constat (C57)",
      scenario: "surplusEnAttente",
      attendu: ["I3"],
      muter: (e, o) => [e, { ...o, soldeCrediteur: o.soldeCrediteur + 1 }],
    },
    {
      nom: "le second paiement n'est pas reçu : refusé sans trace, de l'argent qui s'évapore (C57)",
      scenario: "surplusImpute",
      attendu: ["I3"],
      muter: (e, o) => [e, { ...o, solde: { ...o.solde, recu: 0 }, soldeCrediteur: 0 }],
    },
    {
      nom: "le solde n'est pas imputé à la période suivante : il reste créditeur (C57)",
      scenario: "surplusImpute",
      attendu: ["I3"],
      muter: (e, o) => [
        e,
        {
          ...o,
          solde: { ...o.solde, impute: 0 },
          soldeCrediteur: o.soldeCrediteur + o.solde.impute,
        },
      ],
    },
    {
      nom: "le solde est rendu sans que la tour l'ait demandé (C58)",
      scenario: "surplusEnAttente",
      attendu: ["I3", "I4"],
      muter: (e, o) => [
        e,
        {
          ...o,
          solde: { ...o.solde, rendu: o.soldeCrediteur },
          soldeCrediteur: 0,
          remboursements: 1,
        },
      ],
    },
    {
      nom: "un second paiement qui fait naître une facture de plus (règle 1)",
      scenario: "surplusImpute",
      attendu: ["I3"],
      muter: (e, o) => [
        e,
        {
          ...o,
          factures: [...o.factures, { ...o.factures[0]!, id: "facture-en-plus", numero: "F-99" }],
          periodes: [
            ...o.periodes,
            { ...o.periodes[0]!, facture: { ...o.factures[0]!, id: "facture-en-plus" } },
          ],
        },
      ],
    },
    {
      nom: "l'argent d'un second paiement gardé sans facture (C52, C57)",
      scenario: "renouvellements",
      attendu: ["I3"],
      muter: (e, o) => [e, { ...o, tropPercu: 19_000 }],
    },
    {
      nom: "un remboursement que le script n'a pas demandé",
      scenario: "renouvellements",
      attendu: ["I4", "I31"],
      muter: (e, o) => [e, { ...o, remboursements: 1 }],
    },
    {
      nom: "un remboursement demandé par le script et jamais constaté (C58)",
      scenario: "surplusRembourse",
      attendu: ["I4"],
      muter: (e, o) => [e, { ...o, remboursements: 0 }],
    },
    {
      nom: "une descente refusée à la frontière observée comme programmée (C21)",
      scenario: "descenteRefuseeALaFrontiere",
      attendu: ["I30"],
      muter: (e, o) => [
        e,
        { ...o, descentes: o.descentes.map((d) => ({ ...d, statut: "programmee" })) },
      ],
    },
    {
      nom: "aucune descente en base alors que la règle en tient une (C22, T21)",
      scenario: "descenteImmediate",
      attendu: ["I30"],
      muter: (e, o) => [e, { ...o, descentes: [] }],
    },
    {
      nom: "une descente refusée à la demande que la base a acceptée (C21)",
      scenario: "descenteRefusee",
      attendu: ["I31"],
      muter: (e, o) => [{ ...e, etapesRefusees: [] }, o],
    },
    {
      nom: "une montée acceptée sur un périmètre coupé (C36)",
      scenario: "perimetreCoupe",
      attendu: ["I31"],
      muter: (e, o) => [{ ...e, etapesRefusees: [] }, o],
    },
    {
      nom: "une période née avant la fin de l'essai",
      scenario: "essai",
      attendu: ["I3"],
      muter: (e, o) => [e, { ...o, periodes: o.periodes.slice(1), factures: o.factures.slice(1) }],
    },
  ];

  for (const c of cas)
    it(`${c.nom}`, () => {
      const { exec, obs } = observationParfaite(SCENARIOS[c.scenario]!);
      assert.deepEqual(tombes(exec, obs), [], "le point de départ est parfait");
      const [e, o] = c.muter(exec, obs);
      const t = tombes(e, o);
      for (const i of c.attendu)
        assert.ok(t.includes(i), `${i} devait tomber ; tombés : ${t.join(", ") || "aucun"}`);
    });

  it("au moins cinq fautes de nature différente sont vues", () => {
    assert.ok(cas.length >= 5);
  });
});
