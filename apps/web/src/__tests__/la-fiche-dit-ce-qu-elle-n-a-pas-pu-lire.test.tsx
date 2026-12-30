// @vitest-environment jsdom
/**
 * La fiche d'une pièce quand une de ses lectures échoue : la pièce elle-même, son contrôle, les
 * pièces liées, le changement de type — et une lecture lancée dont le réseau coupe la réponse.
 */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  COUPURE,
  laPanneSeDit,
  monterLEcran,
  panne,
  ranger,
  reessayerRelit,
  REFERENTIEL,
  simulerLeServeur,
} from "./ecran-de-la-societe";
import { fr } from "@malica/socle/messages-fr";

import { Route } from "@/routes/_authenticated/pme.piece.$pieceId";

const ID = "00000000-0000-4000-8000-0000000000a1";
const params = { pieceId: ID };

/** Une facture d'achat, dans la bibliothèque de la société. */
const PIECE = {
  id: ID,
  tenantId: "alpha",
  status: "capturee",
  vis: "entite",
  source: "photo",
  storagePath: "",
  documentKind: "facture_achat",
  documentKindStatut: "confirme",
  createdAt: "2026-11-02T10:00:00Z",
  versionCourante: ID,
};
const NON_LUE = { piece: PIECE, extraction: null, citations: [], tokens: [] };
const LUE = {
  ...NON_LUE,
  piece: { ...PIECE, status: "lue" },
  extraction: {
    id: "x1",
    contract: "extract.v1",
    createdAt: "2026-11-02T10:00:00Z",
    flags: [],
    payload: {
      issuer: "ORVANE",
      document_date: "2026-11-02",
      document_kind: "facture_achat",
      currency: "TND",
      lines: [],
      articles: [],
      other_charges: [],
      totals: { base_ht: "100.000", vat: "19.000", ttc: "119.000" },
    },
  },
};
/** Le jugement rend une case à vérifier : le nom de l'émetteur. */
const A_VERIFIER = {
  ok: true,
  proposition: { pivot: { approvable: true } },
  champsAVerifier: ["issuer"],
  champsCorriges: [],
};

const SAIN = {
  ...REFERENTIEL,
  "identite.monCabinet": { id: "cabinet", name: "Cabinet Orvane", tientLesLivres: false },
  "acces.monAcces": { role: "dirigeant", droits: ["envoi.cabinet", "piece.garder"] },
  "referentiel.fiscalCharges": [],
  "capture.dossier": LUE,
  "capture.piecesIssuesDe": [],
  "capture.piecesRattachees": [],
  "capture.paiementsDUnePiece": [],
  "capture.listAvecLecture": [],
  "collab.etatDesDemandes": [],
  "office.propositionDePiece": A_VERIFIER,
};

afterEach(ranger);

describe("la pièce", () => {
  it("ne se charge pas : la panne se dit, avec « Réessayer » et un retour", async () => {
    const serveur = simulerLeServeur({ ...SAIN, "capture.dossier": panne() });
    monterLEcran(Route, { params });
    await waitFor(() => expect(serveur.combien("capture.dossier")).toBe(1));
    await laPanneSeDit();
    // Le retour : un bouton, ou un lien vers la bibliothèque comme pour une pièce introuvable.
    expect(
      screen.queryByRole("button", { name: fr["pme.regler.retour"] }) ??
        document.querySelector("a"),
    ).not.toBeNull();
    await reessayerRelit(serveur, "capture.dossier", LUE);
    await waitFor(() => expect(document.body.textContent).toContain("ORVANE"));
  });
});

describe("le contrôle de la lecture", () => {
  it("rendu, il montre les cases à vérifier", async () => {
    simulerLeServeur(SAIN);
    monterLEcran(Route, { params });
    await waitFor(() => expect(document.body.textContent).toContain("1 case à vérifier"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("en échec, la fiche le dit et le relance : les cases à vérifier ne se taisent pas", async () => {
    const serveur = simulerLeServeur({ ...SAIN, "office.propositionDePiece": panne() });
    monterLEcran(Route, { params });
    await waitFor(() => expect(serveur.combien("office.propositionDePiece")).toBe(1));
    await laPanneSeDit();
    await reessayerRelit(serveur, "office.propositionDePiece", A_VERIFIER);
    await waitFor(() => expect(document.body.textContent).toContain("1 case à vérifier"));
  });

  it("en échec, transmettre n'est pas LE geste que la fiche met en avant", async () => {
    const serveur = simulerLeServeur({ ...SAIN, "office.propositionDePiece": panne() });
    monterLEcran(Route, { params });
    await waitFor(() => expect(serveur.combien("office.propositionDePiece")).toBe(1));
    await waitFor(() => expect(document.querySelector(".f-dec")).not.toBeNull());
    // Laisse la réponse en erreur atteindre l'écran.
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector(".f-dec .pr")?.textContent ?? "").not.toContain(
      fr["pme.transmettre.action"],
    );
  });
});

describe("une pièce sans date", () => {
  const SANS_DATE = {
    ...LUE,
    extraction: {
      ...LUE.extraction,
      payload: { ...LUE.extraction.payload, document_date: null },
    },
  };
  const DATE = fr["pme.piece.decision.date"];
  const transmettre = () =>
    screen.getByRole<HTMLButtonElement>("button", { name: fr["pme.transmettre.action"] });

  it("contrôlée, elle demande sa date et peut se transmettre", async () => {
    simulerLeServeur({ ...SAIN, "capture.dossier": SANS_DATE });
    monterLEcran(Route, { params });
    await screen.findByRole("button", { name: DATE });
    fireEvent.click(await screen.findByRole("tab", { name: /Suivi/ }));
    await waitFor(() => expect(transmettre().disabled).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("son contrôle en échec se dit avec la date, et elle ne part pas sans lui", async () => {
    const serveur = simulerLeServeur({
      ...SAIN,
      "capture.dossier": SANS_DATE,
      "office.propositionDePiece": panne(),
    });
    monterLEcran(Route, { params });
    await waitFor(() =>
      expect(screen.queryByRole("alert")?.textContent).toContain(fr["pme.verif.jugementEchec"]),
    );
    expect(screen.getByRole("button", { name: DATE })).toBeTruthy();
    fireEvent.click(await screen.findByRole("tab", { name: /Suivi/ }));
    expect(transmettre().disabled).toBe(true);
    await reessayerRelit(serveur, "office.propositionDePiece", A_VERIFIER);
    await waitFor(() => expect(transmettre().disabled).toBe(false));
  });
});

/** La même, rendue par la comptabilité, et ce qu'elle a dit en la rendant. */
const RETOURNEE = {
  ...SAIN,
  "capture.dossier": { ...LUE, piece: { ...LUE.piece, vis: "partage", status: "retournee" } },
  "capture.retourDeLaPiece": {
    le: "2026-11-05T10:00:00Z",
    note: null,
    motif: "illisible",
    motifLibelle: "Photo illisible",
    geste: "reprendre_photo",
    chez: "cabinet",
    qui: "Cabinet Orvane",
    fait: false,
  },
};
/** Un écran par type de document : une attestation, sans rien d'autre à lire que la pièce. */
const PAR_TYPE = {
  "capture.vueDeLaLecture": {
    grille: "attestation_cnss",
    groupes: [],
    colonnes: [],
    rangees: [],
    fermeture: null,
    ecran: {
      famille: "social",
      groupeCle: null,
      controle: null,
      onglets: ["suivi"],
      echeancePosee: false,
    },
  },
};

describe("un écran par type de document", () => {
  it("la pièce lue, elle se transmet", async () => {
    simulerLeServeur({ ...SAIN, ...PAR_TYPE });
    monterLEcran(Route, { params });
    await screen.findByRole("button", { name: fr["pme.famille.geste.transmettre"] });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("la pièce ne se lit pas : la panne se dit à la place des gestes, et se relit", async () => {
    const serveur = simulerLeServeur({ ...SAIN, ...PAR_TYPE, "capture.dossier": panne() });
    monterLEcran(Route, { params });
    await waitFor(() => expect(serveur.combien("capture.dossier")).toBeGreaterThan(0));
    await laPanneSeDit();
    await reessayerRelit(serveur, "capture.dossier", LUE);
    await screen.findByRole("button", { name: fr["pme.famille.geste.transmettre"] });
  });
});

describe("le retour de la comptabilité ne se lit pas", () => {
  it.each([
    ["sur la fiche", {}],
    ["sur un écran par type", PAR_TYPE],
  ] as const)(
    "%s : la panne se dit, aucune décision ordinaire ne la remplace",
    async (_ou, vue) => {
      const serveur = simulerLeServeur({
        ...RETOURNEE,
        ...vue,
        "capture.retourDeLaPiece": panne(),
      });
      monterLEcran(Route, { params });
      await waitFor(() => expect(serveur.combien("capture.retourDeLaPiece")).toBe(1));
      await laPanneSeDit();
      expect(document.querySelector(".f-dec")).toBeNull();
      await reessayerRelit(
        serveur,
        "capture.retourDeLaPiece",
        RETOURNEE["capture.retourDeLaPiece"],
      );
      await screen.findByRole("button", { name: fr["pme.retour.renvoyer"] });
    },
  );
});

describe("une pièce retournée", () => {
  const renvoyer = () =>
    screen.findByRole<HTMLButtonElement>("button", { name: fr["pme.retour.renvoyer"] });

  it("se renvoie quand son contrôle est lu", async () => {
    simulerLeServeur(RETOURNEE);
    monterLEcran(Route, { params });
    await waitFor(async () => expect((await renvoyer()).disabled).toBe(false));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ne se renvoie pas tant que son contrôle se lit ; ses autres sorties restent", async () => {
    simulerLeServeur({
      ...RETOURNEE,
      "office.propositionDePiece": () => new Promise(() => {}),
    });
    monterLEcran(Route, { params });
    expect((await renvoyer()).disabled).toBe(true);
    const garder = screen.getByRole<HTMLButtonElement>("button", { name: fr["pme.retour.garder"] });
    expect(garder.disabled).toBe(false);
  });

  it("ne se renvoie pas sans contrôle : la panne se dit, et relue la pièce repart", async () => {
    const serveur = simulerLeServeur({ ...RETOURNEE, "office.propositionDePiece": panne() });
    monterLEcran(Route, { params });
    await renvoyer();
    await waitFor(() =>
      expect(screen.queryByRole("alert")?.textContent).toContain(fr["pme.verif.jugementEchec"]),
    );
    expect((await renvoyer()).disabled).toBe(true);
    await reessayerRelit(serveur, "office.propositionDePiece", A_VERIFIER);
    await waitFor(async () => expect((await renvoyer()).disabled).toBe(false));
  });
});

describe("les pièces liées", () => {
  const VIDE = fr["pme.piece.chaine.vide"];
  const ouvrirLeSuivi = async () =>
    fireEvent.click(await screen.findByRole("tab", { name: /Suivi/ }));

  it.each([
    ["rattachées", "capture.piecesRattachees"],
    ["nées de la pièce", "capture.piecesIssuesDe"],
  ] as const)("%s en échec : la panne se dit, pas une absence", async (_nom, methode) => {
    const serveur = simulerLeServeur({ ...SAIN, [methode]: panne() });
    monterLEcran(Route, { params });
    await ouvrirLeSuivi();
    expect(document.body.textContent).not.toContain(VIDE);
    await laPanneSeDit();
    await reessayerRelit(serveur, methode, []);
    await waitFor(() => expect(document.body.textContent).toContain(VIDE));
  });

  it("lues et absentes : l'écran dit qu'il n'y en a pas", async () => {
    simulerLeServeur(SAIN);
    monterLEcran(Route, { params });
    await ouvrirLeSuivi();
    await waitFor(() => expect(document.body.textContent).toContain(VIDE));
  });
});

describe("changer le type", () => {
  const ouvrirLaFenetre = async () => {
    fireEvent.click(
      await screen.findByRole("button", { name: new RegExp(fr["pme.piece.type.modifier"]) }),
    );
    return screen.findByRole("dialog", { name: fr["pme.type.titre"] });
  };

  it("en échec, l'erreur se lit dans la fenêtre restée ouverte", async () => {
    simulerLeServeur({ ...SAIN, "capture.preciser": panne() });
    monterLEcran(Route, { params });
    const fenetre = await ouvrirLaFenetre();
    fireEvent.click(await within(fenetre).findByRole("button", { name: /Banque/ }));
    // La page derrière la fenêtre l'écrit déjà : elle est cachée.
    await waitFor(() => expect(document.body.textContent).toContain(fr["common.error"]));
    const alerte = await within(screen.getByRole("dialog")).findByRole("alert");
    expect(alerte.textContent).toContain(fr["common.error"]);
  });
});

describe("changer le type, quand les dossiers ne se lisent pas", () => {
  const DOSSIERS = "referentiel.dossiers";

  it("la fenêtre le dit et les relit, au lieu de s'ouvrir vide", async () => {
    const serveur = simulerLeServeur({ ...SAIN, [DOSSIERS]: panne() });
    monterLEcran(Route, { params });
    fireEvent.click(
      await screen.findByRole("button", { name: new RegExp(fr["pme.piece.type.modifier"]) }),
    );
    const fenetre = await screen.findByRole("dialog", { name: fr["pme.type.titre"] });
    await within(fenetre).findByRole("alert");
    serveur.reponses[DOSSIERS] = REFERENTIEL[DOSSIERS];
    fireEvent.click(within(fenetre).getByRole("button", { name: fr["common.reessayer"] }));
    await within(fenetre).findByRole("button", { name: /Banque/ });
  });
});

describe("une lecture lancée, puis le réseau coupé", () => {
  const LANCER = `POST /malica/lectures/${ID}`;
  const OU_EN_EST = `GET /malica/lectures/${ID}`;

  /** La réponse prend le temps d'un aller-retour : l'écran se redessine avant elle. */
  const ouEnEst = (enCours: boolean) => async () => {
    await new Promise((r) => setTimeout(r, 40));
    return { enCours };
  };

  it("l'écran attend le résultat, et le montre : le serveur, lui, n'a pas arrêté", async () => {
    const serveur = simulerLeServeur({
      ...SAIN,
      "capture.dossier": NON_LUE,
      // Son fichier est arrivé : elle peut donc se lire.
      [`GET /pieces/${ID}/contenu`]: {},
      [LANCER]: COUPURE,
      [OU_EN_EST]: ouEnEst(false),
    });
    monterLEcran(Route, { params });
    const lire = await screen.findByRole("button", { name: fr["pme.read.run"] });
    await waitFor(() => expect(serveur.combien(OU_EN_EST)).toBe(1));
    // La réponse se perd ; la lecture, reçue par le serveur, tourne encore.
    serveur.reponses[OU_EN_EST] = ouEnEst(true);
    fireEvent.click(lire);
    await waitFor(() => expect(serveur.combien(LANCER)).toBe(1));
    await waitFor(() => expect(serveur.combien(OU_EN_EST)).toBeGreaterThan(1));
    expect(document.body.textContent).not.toContain(fr["common.horsLigne"]);
    // Elle dure : l'écran redemande où elle en est, tant qu'elle n'a pas fini.
    const deja = serveur.combien(OU_EN_EST);
    await waitFor(() => expect(serveur.combien(OU_EN_EST)).toBeGreaterThan(deja), {
      timeout: 8_000,
    });
    // Elle aboutit : la fiche la montre sans que la personne ne touche rien.
    serveur.reponses[OU_EN_EST] = ouEnEst(false);
    serveur.reponses["capture.dossier"] = LUE;
    await waitFor(() => expect(document.body.textContent).toContain("ORVANE"), { timeout: 8_000 });
  }, 25_000);
});
