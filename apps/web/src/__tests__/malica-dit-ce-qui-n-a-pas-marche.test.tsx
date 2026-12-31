// @vitest-environment jsdom
/**
 * Parler à Malica depuis l'espace société : chaque geste qui échoue se dit — ouvrir ou supprimer une
 * conversation, joindre un fichier, dicter — et rien de ce que la personne a préparé ne se perd.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { Route } from "@/routes/_authenticated/pme.malica";

import {
  lEchecSeDit,
  laPanneSeDitEtSeRelit,
  laisserArriver,
  lectureTombee,
  ouvrir,
  serveur,
} from "./ecran-et-serveur-simules";

const FIL = {
  id: "fil-7",
  titre: "Crédit de TVA",
  createdAt: "2026-11-08T09:00:00Z",
  updatedAt: "2026-11-08T09:01:00Z",
  messages: 2,
};
const entrer = () =>
  ouvrir({ route: Route, chemin: "/malica", sous: "/_authenticated/pme" }, "/pme/malica");

/** Malica répond : le flux du début à la fin. */
const repondre = (_q: unknown, on: (ev: unknown) => void) => {
  on({ type: "debut", conversationId: "fil-1" });
  on({
    type: "fin",
    fin: {
      conversationId: "fil-1",
      messageId: "m-1",
      titre: null,
      reponse: "Avant le 28.",
      sources: [],
      propositions: [],
      suggestions: [],
      chiffresRetires: 0,
      sansCitations: false,
    },
  });
};
async function joindre(choisi = new File(["%PDF"], "facture.pdf", { type: "application/pdf" })) {
  const champ = await waitFor(() => {
    const f = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(f).not.toBeNull();
    return f!;
  });
  fireEvent.change(champ, {
    target: { files: [choisi] },
  });
}
function demander(question: string) {
  const champ = screen.getByLabelText(fr["pme.malica.composer"]);
  fireEvent.change(champ, { target: { value: question } });
  fireEvent.submit(champ.closest("form")!);
}

beforeEach(() => {
  serveur.remettreAZero();
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  serveur.repond({
    "conversations.lister": [FIL],
    "conversations.microOuvert": true,
    "conseil.contexte": { cabinetId: null, cabinetNom: null, seuil: null, appelantMembre: true },
    "acces.monAcces": { role: "dirigeant", plateforme: false, droits: [] },
    "identity.monProfil": null,
    "facturation.fichesDesSocietes": [],
    "capture.listAvecLecture": [],
    "capture.listAvecLectureDesSocietes": [],
    "capture.register": "piece-1",
    "malica.demanderLaLecture": undefined,
    "malica.converser": repondre,
  });
});
afterEach(cleanup);

describe("une conversation gardée", () => {
  it("qui ne s'ouvre pas le dit", async () => {
    serveur.tombe("conversations.ouvrir");
    entrer();
    fireEvent.click(await screen.findByText(FIL.titre));
    await lectureTombee("conversations.ouvrir");
    await lEchecSeDit();
  });

  it("qui ne se supprime pas le dit, et reste dans la liste", async () => {
    serveur.tombe("conversations.supprimer");
    entrer();
    await screen.findByText(FIL.titre);
    fireEvent.click(screen.getByRole("button", { name: fr["malica.fils.supprimer"] }));
    fireEvent.click(
      within(document.querySelector<HTMLElement>(".del")!).getByRole("button", {
        name: fr["malica.fils.supprimer"],
      }),
    );
    await lectureTombee("conversations.supprimer");
    expect(screen.getByText(FIL.titre)).toBeTruthy();
    await lEchecSeDit();
  });

  it("qui s'ouvre montre ses messages, sans alerte", async () => {
    serveur.repond({
      "conversations.ouvrir": [
        { id: "m1", role: "user", contenu: "Quel est mon crédit ?", raisonnement: null },
        { id: "m2", role: "assistant", contenu: "Il est au dossier.", raisonnement: null },
      ],
    });
    entrer();
    fireEvent.click(await screen.findByText(FIL.titre));
    expect(await screen.findByText("Il est au dossier.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("la liste des conversations n'a pas pu être lue", () => {
  beforeEach(() => serveur.tombe("conversations.lister"));

  it("l'écran ne dit pas qu'aucune n'est gardée", async () => {
    entrer();
    await lectureTombee("conversations.lister");
    expect(screen.queryByText(fr["malica.fils.vide"])).toBeNull();
  });

  it("l'écran le dit, et « Réessayer » la relit", async () => {
    entrer();
    await laPanneSeDitEtSeRelit("conversations.lister");
  });

  it("une liste lue et vide dit toujours qu'aucune n'est gardée", async () => {
    serveur.repond({ "conversations.lister": [] });
    entrer();
    expect(await screen.findByText(fr["malica.fils.vide"])).toBeTruthy();
  });
});

describe("un fichier joint à une question", () => {
  it("qui ne se dépose pas le dit", async () => {
    serveur.tombe("capture.register");
    entrer();
    await joindre();
    await lectureTombee("capture.register");
    await lEchecSeDit();
  });

  it("dont la lecture ne démarre pas le dit aussi", async () => {
    serveur.tombe("malica.demanderLaLecture");
    entrer();
    await joindre();
    await lectureTombee("malica.demanderLaLecture");
    await lEchecSeDit();
  });

  it("dont la lecture n'a pas démarré se rejoint sans être déposé une seconde fois", async () => {
    serveur.tombe("malica.demanderLaLecture");
    entrer();
    const choisi = new File(["%PDF"], "facture.pdf", { type: "application/pdf", lastModified: 1 });
    await joindre(choisi);
    await lectureTombee("malica.demanderLaLecture");
    serveur.repond({ "malica.demanderLaLecture": undefined });
    await joindre(choisi);
    expect(await screen.findByRole("button", { name: /facture\.pdf/ })).toBeTruthy();
    expect(serveur.demandes("capture.register")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("dont le dépôt a coupé repart avec la même clé : la base n'en garde qu'un", async () => {
    serveur.tombe("capture.register");
    entrer();
    const choisi = new File(["%PDF"], "facture.pdf", { type: "application/pdf", lastModified: 1 });
    await joindre(choisi);
    await lectureTombee("capture.register");
    serveur.repond({ "capture.register": "piece-1" });
    await joindre(choisi);
    await screen.findByRole("button", { name: /facture\.pdf/ });
    const cles = serveur
      .demandes("capture.register")
      .map((a) => (a[0] as { idempotencyKey: string }).idempotencyKey);
    expect(cles).toHaveLength(2);
    expect(new Set(cles).size).toBe(1);
  });

  it("part avec elle, puis quitte la barre une fois la réponse reçue", async () => {
    entrer();
    await joindre();
    await screen.findByRole("button", { name: /facture\.pdf/ });
    demander("Quelle est la date limite ?");
    await screen.findByText("Avant le 28.");
    expect(serveur.demandes("malica.converser")[0]![0]).toMatchObject({ pieceIds: ["piece-1"] });
    await waitFor(() => expect(screen.queryByRole("button", { name: /facture\.pdf/ })).toBeNull());
  });

  it("reste joint quand la question n'a pas pu partir", async () => {
    serveur.tombe("malica.converser");
    entrer();
    await joindre();
    await screen.findByRole("button", { name: /facture\.pdf/ });
    demander("Quelle est la date limite ?");
    await lectureTombee("malica.converser");
    expect(screen.queryByRole("button", { name: /facture\.pdf/ })).not.toBeNull();
  });
});

describe("un envoi que Malica propose", () => {
  const PROPOSITION = {
    id: "p-1",
    action: "envoyer_au_cabinet",
    pieceId: "piece-9",
    libelle: "Facture d'électricité",
    raison: "Elle est lue.",
  };
  it("dont la pièce n'a pas pu être lue le dit, et « Réessayer » la relit", async () => {
    serveur.tombe("capture.listAvecLecture");
    serveur.repond({
      "conversations.ouvrir": [
        { id: "m1", role: "user", contenu: "Que reste-t-il ?" },
        { id: "m2", role: "assistant", contenu: "Une pièce.", propositions: [PROPOSITION] },
      ],
    });
    entrer();
    fireEvent.click(await screen.findByText(FIL.titre));
    await screen.findByText("Une pièce.");
    await laPanneSeDitEtSeRelit("capture.listAvecLecture");
  });
});

describe("la dictée", () => {
  let dictee: {
    onresult: ((e: unknown) => void) | null;
    onend: (() => void) | null;
    onerror: ((e: unknown) => void) | null;
  };
  beforeEach(() => {
    dictee = { onresult: null, onend: null, onerror: null };
    // `new` rend cet objet : l'épreuve parle à la place du navigateur.
    (window as unknown as Record<string, unknown>)["SpeechRecognition"] = function () {
      return Object.assign(dictee, { start() {}, stop() {}, abort() {} });
    };
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>)["SpeechRecognition"];
  });
  async function parler() {
    entrer();
    fireEvent.click(await screen.findByRole("button", { name: fr["pme.malica.voix.parler"] }));
    expect(screen.getByText(fr["pme.malica.voix.ecoute"])).toBeTruthy();
  }

  it.each([
    ["éteint à la tour", () => serveur.repond({ "conversations.microOuvert": false })],
    ["dont l'état ne se lit pas", () => serveur.tombe("conversations.microOuvert")],
  ])("ne propose pas un micro %s, et le clavier reste", async (_cas, regler) => {
    regler();
    entrer();
    await screen.findByText(FIL.titre);
    await laisserArriver();
    expect(screen.queryByRole("button", { name: fr["pme.malica.voix.parler"] })).toBeNull();
    expect(screen.getByLabelText(fr["pme.malica.composer"])).toBeTruthy();
  });

  it("dit que le micro est refusé, et n'annonce plus qu'elle écoute", async () => {
    await parler();
    // Le navigateur dit l'erreur, puis la fin.
    act(() => {
      dictee.onerror?.({ error: "not-allowed" });
      dictee.onend?.();
    });
    expect(screen.queryByText(fr["pme.malica.voix.ecoute"])).toBeNull();
    await lEchecSeDit();
  });

  it.each([
    ["not-allowed", "pme.malica.voix.refus.web"],
    ["audio-capture", "pme.malica.voix.sansMicro"],
    ["network", "pme.malica.voix.reseau"],
    ["no-speech", "pme.malica.voix.silence"],
    ["service-not-allowed", "pme.malica.voix.echec"],
  ] as const)("dit la raison de son arrêt (%s), et se relance", async (error, cle) => {
    await parler();
    act(() => {
      dictee.onerror?.({ error });
      dictee.onend?.();
    });
    expect(screen.getByRole("alert").textContent).toBe(fr[cle]);
    fireEvent.click(screen.getByRole("button", { name: fr["common.reessayer"] }));
    expect(screen.getByText(fr["pme.malica.voix.ecoute"])).toBeTruthy();
  });

  it("finie sans avoir rien entendu, n'annonce plus qu'elle écoute", async () => {
    await parler();
    act(() => dictee.onend?.());
    expect(screen.queryByText(fr["pme.malica.voix.ecoute"])).toBeNull();
  });

  it("garde ce qu'elle a entendu, sans alerte", async () => {
    await parler();
    act(() => {
      dictee.onresult?.({
        resultIndex: 0,
        results: [{ isFinal: true, 0: { transcript: "quand payer la TVA" } }],
      });
      dictee.onend?.();
    });
    expect(screen.getByText("« quand payer la TVA »")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
