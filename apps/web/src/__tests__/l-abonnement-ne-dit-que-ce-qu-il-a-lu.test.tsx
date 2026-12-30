// @vitest-environment jsdom
/**
 * L'abonnement ne dit que ce qu'il a lu, et un geste refusé se dit là où il a été fait.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import {
  ARegler,
  AbonnementDeLaComptabilite,
  ChangerDOffre,
  MesFactures,
  MesProprietaires,
  MesRecharges,
  OffreDeLArrivee,
  PayerALAnnee,
  Resilier,
} from "@/components/malica/abonnement-pilote";

import { Route as Reglages } from "@/routes/_authenticated/pme.reglages";

import {
  contexteDeLaSociete,
  laisserArriver,
  laPanneSeDitEtSeRelit,
  lectureTombee,
  lEchecSeDit,
  monter as monterAvec,
  ouvrir,
  serveur,
} from "./ecran-et-serveur-simules";

/** La propriétaire principale : elle seule lit et change l'abonnement. */
const principale = () => {
  const contexte = contexteDeLaSociete();
  return contexteDeLaSociete({
    forfait: {
      ...contexte.forfait,
      ligne: { offre: "solo", statut: "active", titulaire: true } as never,
    },
  });
};
const monter = (contenu: React.ReactNode) => monterAvec(contenu, principale());

beforeEach(() => {
  serveur.remettreAZero();
  serveur.repond({
    "referential.socleParams": { moneyDecimals: 3 },
    "facturation.mesOffres": [],
    "facturation.maDescente": null,
  });
});
afterEach(cleanup);

describe("un passage à une autre offre, programmé", () => {
  it("dit pourquoi il n'a pas pu s'annuler, et reste affiché", async () => {
    serveur.repond({ "facturation.maDescente": { offre: "basic", le: "2027-01-15" } });
    serveur.tombe("facturation.annulerDescente");
    monter(<ChangerDOffre />);
    fireEvent.click(
      await screen.findByRole("button", { name: fr["pme.reglages.offres.descenteAnnuler"] }),
    );
    await lEchecSeDit();
    expect(screen.queryByText(/15 janvier 2027/)).not.toBeNull();
  });
});

const sansRecharge = {
  active: false,
  recharge_code: null,
  plafond_mois_ht: null,
  decide_le: null,
  disponible: true,
  inoperante: null,
};
const lire = (texte: string) => screen.queryByText(texte);

describe("la résiliation", () => {
  const LECTURE = "facturation.maResiliation";
  it("non lue, ne se propose pas comme si rien n'était prévu ; relue, sa date se dit", async () => {
    serveur.tombe(LECTURE);
    monter(<Resilier />);
    await lectureTombee(LECTURE);
    expect(lire(fr["pme.reglages.resilier"])).toBeNull();
    serveur.repond({ [LECTURE]: { effet_le: "2027-01-31", appliquee: false } });
    await laPanneSeDitEtSeRelit(LECTURE);
    await screen.findByText(/31 janvier 2027/);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("les recharges", () => {
  beforeEach(() =>
    serveur.repond({
      "facturation.paliersDeRecharge": [],
      "facturation.mesRecharges": [],
      "facturation.maRechargeAutomatique": sansRecharge,
    }),
  );
  const aucune = fr["pme.reglages.recharges.aucune"];
  const desactivee = fr["pme.reglages.recharges.auto.inactive"];

  it("lues, se disent telles qu'elles sont", async () => {
    monter(<MesRecharges />);
    await screen.findByText(aucune);
    await screen.findByText(desactivee);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("non lues, ne se disent pas absentes", async () => {
    serveur.tombe("facturation.mesRecharges");
    monter(<MesRecharges />);
    await laPanneSeDitEtSeRelit("facturation.mesRecharges");
    expect(lire(aucune)).toBeNull();
  });

  it("automatiques non lues, ne se disent ni désactivées ni à venir", async () => {
    serveur.tombe("facturation.maRechargeAutomatique");
    monter(<MesRecharges />);
    await laPanneSeDitEtSeRelit("facturation.maRechargeAutomatique");
    expect(lire(desactivee)).toBeNull();
    expect(lire(fr["pme.reglages.recharges.auto.indisponible"])).toBeNull();
  });

  it("en cours de lecture, ne se disent ni absentes ni désactivées", async () => {
    serveur.repond({
      "facturation.mesRecharges": () => new Promise(() => {}),
      "facturation.maRechargeAutomatique": () => new Promise(() => {}),
    });
    monter(<MesRecharges />);
    await screen.findAllByText(fr["common.loading"]);
    expect(lire(aucune)).toBeNull();
    expect(lire(desactivee)).toBeNull();
  });
});

describe("ce qui reste à régler", () => {
  const LECTURE = "facturation.reglementsAPayer";
  const bloc = {
    licence_id: "l1",
    societes: ["Alpha SARL"],
    membres: ["p1"],
    montant_ttc: "50.000",
    devise: "TND",
  };
  it("non lu, ne disparaît pas de la page", async () => {
    serveur.repond({ "facturation.mesPaiements": [] });
    serveur.tombe(LECTURE);
    monter(<ARegler />);
    await laPanneSeDitEtSeRelit(LECTURE);
    serveur.repond({ [LECTURE]: [bloc] });
    await laPanneSeDitEtSeRelit(LECTURE);
    await screen.findByText("Alpha SARL");
  });

  it("dont le détail n'est pas lu, garde son total et le dit", async () => {
    serveur.repond({ [LECTURE]: [bloc] });
    serveur.tombe("facturation.mesPaiements");
    monter(<ARegler />);
    await laPanneSeDitEtSeRelit("facturation.mesPaiements");
    expect(lire("Alpha SARL")).not.toBeNull();
  });

  it("lu et vide, ne montre rien", async () => {
    serveur.repond({ [LECTURE]: [], "facturation.mesPaiements": [] });
    monter(<ARegler />);
    await lectureTombee(LECTURE);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.querySelector("[data-a-regler]")).toBeNull();
  });
});

describe("les factures", () => {
  const vide = fr["pme.reglages.factures.vide"];
  it("non lues, ne laissent pas une page vide", async () => {
    serveur.repond({ "facturation.monSolde": null });
    serveur.tombe("facturation.mesFactures");
    monter(<MesFactures />);
    await laPanneSeDitEtSeRelit("facturation.mesFactures");
    expect(lire(vide)).toBeNull();
    serveur.repond({ "facturation.mesFactures": [] });
    await laPanneSeDitEtSeRelit("facturation.mesFactures");
    await screen.findByText(vide);
  });

  it("lues, disent que le solde ne l'est pas", async () => {
    serveur.repond({ "facturation.mesFactures": [] });
    serveur.tombe("facturation.monSolde");
    monter(<MesFactures />);
    await laPanneSeDitEtSeRelit("facturation.monSolde");
    expect(lire(vide)).not.toBeNull();
  });

  it("se disent non lues quand l'abonnement lui-même ne se lit pas", async () => {
    serveur.tombe("facturation.monForfait");
    const contexte = contexteDeLaSociete();
    monterAvec(
      <MesFactures />,
      contexteDeLaSociete({ forfait: { ...contexte.forfait, illisible: true } }),
    );
    await laPanneSeDitEtSeRelit("facturation.monForfait");
  });
});

describe("les offres", () => {
  it.each([
    ["la grille", "facturation.mesOffres"],
    ["le passage programmé", "facturation.maDescente"],
  ])("disent que %s ne s'est pas lu", async (_, lecture) => {
    serveur.tombe(lecture);
    monter(<ChangerDOffre />);
    await laPanneSeDitEtSeRelit(lecture);
  });

  it("ne disent pas « réservé au propriétaire principal » tant que l'abonnement n'est pas lu", async () => {
    const contexte = contexteDeLaSociete();
    monterAvec(
      <ChangerDOffre />,
      contexteDeLaSociete({ forfait: { ...contexte.forfait, enCours: true } }),
    );
    await laisserArriver();
    expect(lire(fr["pme.reglages.offres.principalSeul"])).toBeNull();
  });

  const payante = {
    code: "equipe",
    libelle: "Équipe",
    rang: 3,
    courant: false,
    empechement: null,
    prix_mensuel_ht: "70.000",
    prix_ttc: "84.300",
    lectures_par_organisation: 100,
    lectures_incluses: 100,
    organisations_incluses: 1,
    sieges_inclus: 2,
  };
  it("à l'arrivée, n'annoncent pas une somme à payer que le devis n'a pas dite", async () => {
    serveur.repond({
      "facturation.mesOffres": [payante],
      "facturation.monEssai": null,
      "facturation.moyensDePaiementEnLigne": { moyens: [], prestataire: null },
    });
    serveur.tombe("facturation.monteeDevis");
    monter(<OffreDeLArrivee offreSuggeree={null} onSuite={vi.fn()} onChoisie={vi.fn()} />);
    fireEvent.click(await screen.findByRole("radio", { name: /Équipe/ }));
    await laPanneSeDitEtSeRelit("facturation.monteeDevis");
    await laisserArriver();
    expect(screen.queryByRole("button", { name: /84,300/ })).toBeNull();
  });
});

describe("l'abonnement que la comptabilité propose", () => {
  it.each([
    ["la proposition", "facturation.abonnementsPourMoi"],
    ["l'offre plus légère", "facturation.descentePourMoi"],
  ])("dit que %s ne s'est pas lue", async (_, lecture) => {
    serveur.repond({ "facturation.abonnementsPourMoi": [], "facturation.descentePourMoi": null });
    serveur.tombe(lecture);
    monter(<AbonnementDeLaComptabilite tenantId="alpha" />);
    await laPanneSeDitEtSeRelit(lecture);
  });
});

describe("les montants", () => {
  it("de l'offre à l'année suivent la langue et la devise", async () => {
    serveur.repond({
      "facturation.monAnnuel": {
        en_cours: null,
        ferme: null,
        proposition: {
          offre: "solo",
          prix_mensuel_ht: "1250.5",
          montant_ht: "12505",
          ttc: null,
          mois_offerts: 2,
          du: "2027-01-01",
          au: "2027-12-31",
        },
      },
    });
    monter(<PayerALAnnee />);
    const detail = await screen.findByText(/vous payez 10 mois/);
    await waitFor(() => expect(detail.textContent).toMatch(/\b1\s250,500 TND/));
  });

  it("du plafond de la recharge automatique aussi, à la lecture comme à la saisie", async () => {
    serveur.repond({
      "facturation.paliersDeRecharge": [],
      "facturation.mesRecharges": [],
      "facturation.maRechargeAutomatique": {
        ...sansRecharge,
        active: true,
        recharge_code: "recharge_20",
        plafond_mois_ht: "1250.5",
      },
    });
    monter(<MesRecharges />);
    const ligne = await screen.findByText(/^Active :/);
    await waitFor(() => expect(ligne.textContent).toMatch(/\b1\s250,500 TND/));
    const champ = screen.getByLabelText<HTMLInputElement>(
      fr["pme.reglages.recharges.auto.plafond"],
    );
    expect(champ.value).toBe("1250,5");
  });
});

describe("l'année payée d'avance", () => {
  it("non lue, le dit au-dessus des offres", async () => {
    serveur.tombe("facturation.monAnnuel");
    ouvrir(
      { route: Reglages, chemin: "/reglages", sous: "/_authenticated/pme" },
      "/pme/reglages?page=abonnement",
      principale(),
    );
    await laPanneSeDitEtSeRelit("facturation.monAnnuel");
  });
});

describe("la page Abonnement, quand plusieurs lectures échouent", () => {
  const LECTURES = [
    "facturation.monAnnuel",
    "facturation.mesOffres",
    "facturation.mesRecharges",
    "facturation.reglementsAPayer",
    "facturation.monReport",
  ];
  const entrer = () =>
    ouvrir(
      { route: Reglages, chemin: "/reglages", sous: "/_authenticated/pme" },
      "/pme/reglages?page=abonnement",
      principale(),
    );

  it("les dit en un seul bloc, qui les relance toutes", async () => {
    for (const lecture of LECTURES) serveur.tombe(lecture);
    entrer();
    for (const lecture of LECTURES) await lectureTombee(lecture);
    await laisserArriver();
    const boutons = screen.getAllByRole("button", { name: fr["common.reessayer"] });
    expect(boutons).toHaveLength(1);
    const avant = LECTURES.map((lecture) => serveur.demandes(lecture).length);
    fireEvent.click(boutons[0]!);
    await waitFor(() =>
      LECTURES.forEach((lecture, i) =>
        expect(serveur.demandes(lecture).length).toBeGreaterThan(avant[i]!),
      ),
    );
  });

  it("ne compte aucune lecture reportée tant que le report n'est pas lu", async () => {
    const reportees = () =>
      screen.getByText(fr["pme.reglages.abo.reportees"]).previousElementSibling?.textContent;
    serveur.tombe("facturation.monReport");
    entrer();
    await lectureTombee("facturation.monReport");
    expect(reportees()).toBe("—");
    serveur.repond({ "facturation.monReport": { report: 0, actif: true } });
    await laPanneSeDitEtSeRelit("facturation.monReport");
    await waitFor(() => expect(reportees()).toBe("0"));
  });
});

describe("les propriétaires", () => {
  it("non lus, ne se disent pas à inviter", async () => {
    serveur.repond({ "auth.session": { id: "amel", email: "amel@essai.local" } });
    serveur.tombe("facturation.sieges");
    monter(<MesProprietaires onInviter={vi.fn()} />);
    fireEvent.click(
      await screen.findByRole("button", { name: fr["pme.reglages.proprietaires.transmettre"] }),
    );
    await laPanneSeDitEtSeRelit("facturation.sieges");
    expect(lire(fr["pme.reglages.proprietaires.dabord"])).toBeNull();
    expect(lire(fr["pme.reglages.proprietaires.inviter"])).toBeNull();
  });
});
