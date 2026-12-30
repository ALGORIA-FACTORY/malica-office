// @vitest-environment jsdom
/**
 * Le fil de Malica dans l'espace comptabilité : un avis, une conversation ouverte, renommée ou
 * supprimée qui n'a pas pu être enregistrée se dit ; l'avis non enregistré ne se donne pas pour noté.
 */
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./ecran-et-serveur-simules")).officeSimule,
}));

import { MalicaChat } from "@/components/malica/MalicaChat";

import {
  lEchecSeDit,
  laPanneSeDitEtSeRelit,
  lectureTombee,
  monter,
  serveur,
} from "./ecran-et-serveur-simules";

const FIL = {
  id: "fil-7",
  titre: "Crédit de TVA",
  createdAt: "2026-11-08T09:00:00Z",
  updatedAt: "2026-11-08T09:01:00Z",
  messages: 2,
};

beforeEach(() => {
  serveur.remettreAZero();
  Element.prototype.scrollTo = vi.fn() as unknown as typeof Element.prototype.scrollTo;
  serveur.repond({
    "conversations.lister": [FIL],
    "malica.converser": (_q: unknown, on: (ev: unknown) => void) => {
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
    },
  });
});
afterEach(cleanup);

const entrer = () => monter(<MalicaChat tenantId="client-1" technique />);
const bouton = (nom: string) => screen.getByRole("button", { name: nom });
async function voirLesConversations() {
  entrer();
  fireEvent.click(await screen.findByRole("button", { name: fr["malica.fils.voir"] }));
}
async function juger(verdict: string) {
  entrer();
  fireEvent.change(await screen.findByLabelText(fr["malica.chat.placeholder"]), {
    target: { value: "Quand déclarer ?" },
  });
  fireEvent.click(bouton(fr["malica.chat.send"]));
  fireEvent.click(await screen.findByRole("button", { name: verdict }));
}

describe("l'avis sur une réponse", () => {
  it("non enregistré ne se dit pas noté, et se redonne", async () => {
    serveur.tombe("conversations.juger");
    await juger(fr["malica.juge.juste"]);
    await lectureTombee("conversations.juger");
    expect(screen.queryByText(fr["malica.juge.merci.juste"])).toBeNull();
    expect(screen.queryByRole("button", { name: fr["malica.juge.juste"] })).not.toBeNull();
    await lEchecSeDit();
  });

  it("enregistré, remercie sans alerte", async () => {
    serveur.repond({ "conversations.juger": undefined });
    await juger(fr["malica.juge.juste"]);
    expect(await screen.findByText(fr["malica.juge.merci.juste"])).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("une conversation gardée", () => {
  it("qui ne s'ouvre pas le dit", async () => {
    serveur.tombe("conversations.ouvrir");
    await voirLesConversations();
    fireEvent.click(await screen.findByText(FIL.titre));
    await lectureTombee("conversations.ouvrir");
    await lEchecSeDit();
  });

  it("qui ne se renomme pas le dit", async () => {
    serveur.tombe("conversations.renommer");
    await voirLesConversations();
    fireEvent.click(await screen.findByRole("button", { name: fr["malica.fils.renommer"] }));
    fireEvent.change(screen.getByLabelText(fr["malica.fils.renommer"]), {
      target: { value: "TVA de novembre" },
    });
    fireEvent.click(bouton(fr["malica.fils.valider"]));
    await lectureTombee("conversations.renommer");
    await lEchecSeDit();
  });

  it("qui ne se supprime pas le dit", async () => {
    serveur.tombe("conversations.supprimer");
    await voirLesConversations();
    fireEvent.click(await screen.findByRole("button", { name: fr["malica.fils.supprimer"] }));
    fireEvent.click(bouton(fr["malica.fils.supprimer"]));
    await lectureTombee("conversations.supprimer");
    await lEchecSeDit();
  });
});

describe("la liste des conversations n'a pas pu être lue", () => {
  it("elle ne se dit pas vide : la panne se dit, et « Réessayer » la relit", async () => {
    serveur.tombe("conversations.lister");
    await voirLesConversations();
    await lectureTombee("conversations.lister");
    expect(screen.queryByText(fr["malica.fils.vide"])).toBeNull();
    await laPanneSeDitEtSeRelit("conversations.lister");
  });
});
